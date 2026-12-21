import os
import json
import time
import uuid
import hmac
import hashlib
import base64
import bcrypt
from datetime import datetime, time as dt_time
from decimal import Decimal, InvalidOperation
from django.conf import settings
from django.utils import timezone
from django.db.models import Count, Sum, Q
from django.http import JsonResponse, HttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods
from ..models import (
    User, HealthProfile, Doctor, DoctorAvailability, SymptomSession,
    TriageReport, Appointment, MedicalDocument, MedicationSchedule,
    Notification, PatientVital, Prescription, HospitalDepartment,
    Invoice, AuditLog, FamilyMember, LabOrder, MedicationLog, QueueToken
)
from .. import storage
from ..appointment_service import format_doctor_availability_summary
from .helpers import (
    issue_auth_token,
    verify_auth_token,
    require_auth_if_enabled,
    parse_family_member_id,
    apply_family_filter,
    get_request_data,
    verify_password,
    hash_password,
    normalize_frequency,
)


@csrf_exempt
def login_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'POST':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    data = get_request_data(request)
    email = data.get('email', '').strip()
    password = data.get('password', '')

    if not email or not password:
        return JsonResponse({'success': False, 'message': 'Email and password are required.'})

    try:
        user = User.objects.filter(email__iexact=email).first()
        if not user or not verify_password(password, user.password_hash):
            return JsonResponse({'success': False, 'message': 'Invalid email or password.'})

        user.last_login = timezone.now()
        user.save(update_fields=['last_login'])

        resp = {
            'success': True,
            'token': issue_auth_token(user),
            'user': {
                'id': user.id,
                'first_name': user.first_name,
                'last_name': user.last_name,
                'email': user.email,
                'role': user.role
            }
        }

        # If user is a doctor, attach linked doctor profile info
        doctor = Doctor.objects.filter(user=user).first()
        if not doctor and user.role == 'doctor':
            doctor = Doctor.objects.filter(doctor_name__icontains=user.last_name).first()
        if doctor:
            resp['doctor'] = {
                'id': doctor.id,
                'doctor_name': doctor.doctor_name,
                'specialization': doctor.specialization,
                'hospital': doctor.hospital or '',
                'license_number': doctor.license_number or '',
                'consultation_fee': str(doctor.consultation_fee),
                'verification_tier': doctor.verification_tier,
            }

        return JsonResponse(resp)
    except Exception as e:
        return JsonResponse({'success': False, 'message': f'Server error: {str(e)}'}, status=500)


@csrf_exempt
def demo_doctors_view(request):
    """List all doctor accounts linked to a Doctor profile for quick dev/demo login."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'GET':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    qs = Doctor.objects.filter(user__isnull=False).select_related('user').order_by('id')
    return JsonResponse({
        'success': True,
        'doctors': [
            {
                'user_id': d.user_id,
                'doctor_id': d.id,
                'email': d.user.email,
                'doctor_name': d.doctor_name,
                'specialization': d.specialization,
                'hospital': d.hospital or '',
                'verification_tier': d.verification_tier,
            }
            for d in qs
        ],
    })



@csrf_exempt
def register_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'POST':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    data = get_request_data(request)
    first_name = data.get('first_name', '').strip()
    last_name = data.get('last_name', '').strip()
    email = data.get('email', '').strip()
    phone = data.get('phone', '').strip()
    dob = data.get('dob', '').strip() or None
    password = data.get('password', '')
    role = data.get('role', 'patient').strip().lower()
    if role not in ['patient', 'doctor', 'admin']:
        role = 'patient'

    if not first_name or not last_name or not email or not password:
        return JsonResponse({'success': False, 'message': 'All required fields must be filled.'})
    if len(password) < 8:
        return JsonResponse({'success': False, 'message': 'Password must be at least 8 characters.'})

    if User.objects.filter(email__iexact=email).exists():
        return JsonResponse({'success': False, 'message': 'An account with this email already exists.'})

    try:
        pw_hash = hash_password(password)
        user = User.objects.create(
            first_name=first_name,
            last_name=last_name,
            email=email,
            phone=phone,
            dob=dob,
            password_hash=pw_hash,
            role=role
        )
        HealthProfile.objects.create(user=user)

        doctor_info = None
        if role == 'doctor':
            claim_doctor_id = data.get('claim_doctor_id')
            doctor = None
            if claim_doctor_id and str(claim_doctor_id).strip().isdigit():
                candidate = Doctor.objects.filter(
                    id=int(str(claim_doctor_id).strip()),
                    user__isnull=True,
                ).first()
                if candidate:
                    doctor = candidate
                    doctor.user = user
                    doctor.verification_tier = 'claimed'
                    doctor.is_active = True
                    if phone:
                        doctor.contact = phone
                    if data.get('license_number') and str(data.get('license_number')).strip():
                        doctor.license_number = str(data.get('license_number')).strip()
                    elif not doctor.license_number:
                        doctor.license_number = f'BMDC-{uuid.uuid4().hex[:6].upper()}'
                    if data.get('consultation_fee') not in (None, ''):
                        try:
                            doctor.consultation_fee = Decimal(str(data['consultation_fee'])).quantize(Decimal('0.01'))
                        except (InvalidOperation, ValueError):
                            pass
                    doctor.save()

            if not doctor:
                specialization = (data.get('specialization') or 'General Medicine').strip() or 'General Medicine'
                hospital = (data.get('hospital') or 'Dhaka Medical College Hospital').strip() or 'Dhaka Medical College Hospital'
                city = (data.get('city') or 'Dhaka').strip() or 'Dhaka'
                license_number = (data.get('license_number') or f'BMDC-{uuid.uuid4().hex[:6].upper()}').strip()
                try:
                    fee_val = Decimal(str(data.get('consultation_fee') or '800.00')).quantize(Decimal('0.01'))
                except (InvalidOperation, ValueError):
                    fee_val = Decimal('800.00')
                doctor = Doctor.objects.create(
                    user=user,
                    verification_tier='claimed',
                    doctor_name=f"Dr. {first_name} {last_name}",
                    specialization=specialization,
                    department=specialization,
                    hospital=hospital,
                    city=city,
                    location=city,
                    license_number=license_number,
                    consultation_fee=fee_val,
                    contact=phone or '+8801700000000',
                    bio=f"Specialist in {specialization} at {hospital}.",
                    is_active=True
                )

            if not doctor.schedules.filter(is_active=True).exists():
                for day in (6, 0, 1, 2, 3):
                    DoctorAvailability.objects.get_or_create(
                        doctor=doctor,
                        day_of_week=day,
                        start_time=dt_time(17, 0),
                        defaults={
                            'end_time': dt_time(20, 0),
                            'slot_duration_mins': 30,
                            'chamber_name': doctor.hospital or 'Main Chamber',
                            'is_active': True,
                        },
                    )
                format_doctor_availability_summary(doctor)

            doctor_info = {
                'id': doctor.id,
                'doctor_name': doctor.doctor_name,
                'specialization': doctor.specialization,
                'hospital': doctor.hospital or '',
                'license_number': doctor.license_number or '',
                'consultation_fee': str(doctor.consultation_fee),
                'verification_tier': doctor.verification_tier,
            }

        # Welcome notification
        Notification.objects.create(
            user=user,
            title='Welcome to MediSA Health Platform',
            message=f'Welcome {first_name}! Your account is active. Explore AI symptom triage, digital prescriptions, and vital tracking.',
            type='system',
            link='/dashboard' if role == 'patient' else ('/doctor/dashboard' if role == 'doctor' else '/admin/dashboard')
        )

        resp = {
            'success': True,
            'token': issue_auth_token(user),
            'user': {
                'id': user.id,
                'first_name': user.first_name,
                'last_name': user.last_name,
                'email': user.email,
                'role': user.role
            }
        }
        if doctor_info:
            resp['doctor'] = doctor_info

        return JsonResponse(resp)
    except Exception as e:
        return JsonResponse({'success': False, 'message': f'Registration failed: {str(e)}'}, status=500)



@csrf_exempt
def profile_view(request):
    """Read and update User profile and HealthProfile medical baseline."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    data = get_request_data(request) if request.method in ('POST', 'PUT') else {}
    user_id = request.GET.get('user_id') or data.get('user_id')
    if not user_id:
        return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)
    auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
    if auth_err:
        return auth_err

    user = User.objects.filter(id=int(user_id)).first()
    if not user:
        return JsonResponse({'success': False, 'message': 'User not found'}, status=404)

    hp, _ = HealthProfile.objects.get_or_create(user=user)

    if request.method == 'GET':
        return JsonResponse({
            'success': True,
            'profile': {
                'user_id': user.id,
                'first_name': user.first_name,
                'last_name': user.last_name,
                'email': user.email,
                'phone': user.phone or '',
                'dob': user.dob.isoformat() if user.dob else '',
                'role': user.role,
                'blood_group': hp.blood_group or '',
                'allergies': hp.allergies or '',
                'chronic_conditions': hp.chronic_conditions or '',
                'emergency_contact': hp.emergency_contact or '',
            }
        })

    if request.method in ('POST', 'PUT'):
        for field in ('first_name', 'last_name', 'phone'):
            if field in data and data[field] is not None:
                setattr(user, field, str(data[field]).strip())
        if 'dob' in data:
            user.dob = str(data['dob']).strip() or None
        user.save()

        for field in ('blood_group', 'allergies', 'chronic_conditions', 'emergency_contact'):
            if field in data and data[field] is not None:
                setattr(hp, field, str(data[field]).strip() or None)
        hp.save()

        return JsonResponse({'success': True, 'message': 'Health profile updated'})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



def health_view(request):
    return JsonResponse({'status': 'ok', 'service': 'MediSA Django Backend', 'version': '2.0.0-saas'})

