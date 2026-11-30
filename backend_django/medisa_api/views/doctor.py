import os
import json
import time
import uuid
import hmac
import hashlib
import base64
import bcrypt
from datetime import datetime
from django.conf import settings
from django.utils import timezone
from django.db.models import Count, Sum, Q
from django.http import JsonResponse, HttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods
from ..models import (
    User, HealthProfile, Doctor, SymptomSession,
    TriageReport, Appointment, MedicalDocument, MedicationSchedule,
    Notification, PatientVital, Prescription, HospitalDepartment,
    Invoice, AuditLog, FamilyMember, LabOrder, MedicationLog, QueueToken
)
from .. import storage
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
def doctor_dashboard_view(request):
    """Return clinical hub KPIs, today's schedule, and urgent referrals."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'])
    if auth_err:
        return auth_err

    doctor_id = request.GET.get('doctor_id')
    user_id = request.GET.get('user_id')

    doctor = None
    if doctor_id:
        doctor = Doctor.objects.filter(id=int(doctor_id)).first()
    elif user_id:
        doctor = Doctor.objects.filter(user_id=int(user_id)).first()

    if not doctor:
        # Fallback to first doctor for demo testing
        doctor = Doctor.objects.first()

    if not doctor:
        return JsonResponse({'success': False, 'message': 'No doctor record found'}, status=404)

    now = timezone.now()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    today_end = now.replace(hour=23, minute=59, second=59, microsecond=999999)

    # Doctor specific stats
    total_appts = Appointment.objects.filter(doctor=doctor).count()
    pending_appts = Appointment.objects.filter(doctor=doctor, status='pending').count()
    completed_appts = Appointment.objects.filter(doctor=doctor, status='completed').count()
    today_appts = Appointment.objects.filter(doctor=doctor, appointment_date__gte=today_start).count()
    prescriptions_count = Prescription.objects.filter(doctor=doctor).count()

    # Today's appointments list
    today_list = Appointment.objects.filter(doctor=doctor).select_related('user').order_by('appointment_date')[:10]
    schedule_data = [
        {
            'id': a.id,
            'patient_id': a.user.id,
            'patient_name': f"{a.user.first_name} {a.user.last_name}",
            'patient_email': a.user.email,
            'appointment_date': a.appointment_date.isoformat(),
            'notes': a.notes or '',
            'clinical_notes': a.clinical_notes or '',
            'status': a.status
        }
        for a in today_list
    ]

    # Urgent referrals matching doctor's specialization
    urgent_reports = TriageReport.objects.filter(
        Q(urgency__in=['high', 'urgent']) | Q(recommended_specialist__icontains=doctor.specialization)
    ).select_related('user').order_by('-created_at')[:8]

    urgent_list = [
        {
            'id': r.id,
            'patient_id': r.user.id,
            'patient_name': f"{r.user.first_name} {r.user.last_name}",
            'condition': r.possible_condition,
            'urgency': r.urgency,
            'specialist_recommended': r.recommended_specialist,
            'created_at': r.created_at.isoformat()
        }
        for r in urgent_reports
    ]

    return JsonResponse({
        'success': True,
        'doctor': {
            'id': doctor.id,
            'name': doctor.doctor_name,
            'specialization': doctor.specialization,
            'hospital': doctor.hospital,
            'license_number': doctor.license_number or 'BMDC-DOC-8821'
        },
        'stats': {
            'total_appointments': total_appts,
            'pending_appointments': pending_appts,
            'completed_consultations': completed_appts,
            'today_appointments': today_appts,
            'prescriptions_issued': prescriptions_count
        },
        'schedule': schedule_data,
        'urgent_referrals': urgent_list
    })



@csrf_exempt
def doctor_appointments_view(request):
    """Doctor consultation agenda and clinical SOAP notes."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'])
    if auth_err:
        return auth_err

    doctor_id = request.GET.get('doctor_id')
    user_id = request.GET.get('user_id')

    doctor = None
    if doctor_id:
        doctor = Doctor.objects.filter(id=int(doctor_id)).first()
    elif user_id:
        doctor = Doctor.objects.filter(user_id=int(user_id)).first()
    if not doctor:
        doctor = Doctor.objects.first()

    if request.method == 'GET':
        status = request.GET.get('status')
        qs = Appointment.objects.filter(doctor=doctor).select_related('user').order_by('-appointment_date')
        if status:
            qs = qs.filter(status=status)

        data = [
            {
                'id': a.id,
                'patient_id': a.user.id,
                'patient_name': f"{a.user.first_name} {a.user.last_name}",
                'patient_email': a.user.email,
                'patient_phone': a.user.phone or '',
                'appointment_date': a.appointment_date.isoformat(),
                'notes': a.notes or '',
                'clinical_notes': a.clinical_notes or '',
                'status': a.status,
                'created_at': a.created_at.isoformat()
            }
            for a in qs
        ]
        return JsonResponse({'success': True, 'appointments': data})

    if request.method in ['POST', 'PUT']:
        data = get_request_data(request)
        appt_id = data.get('id')
        status = data.get('status')
        clinical_notes = data.get('clinical_notes')

        if not appt_id:
            return JsonResponse({'success': False, 'message': 'Appointment id required'}, status=400)

        appt = Appointment.objects.filter(id=int(appt_id)).select_related('user').first()
        if not appt:
            return JsonResponse({'success': False, 'message': 'Appointment not found'}, status=404)

        if status:
            appt.status = status
        if clinical_notes is not None:
            appt.clinical_notes = clinical_notes
        appt.save()

        # Send notification to patient
        if status == 'confirmed':
            Notification.objects.create(
                user=appt.user,
                title='Appointment Confirmed',
                message=f'{doctor.doctor_name} has confirmed your appointment for {appt.appointment_date.strftime("%b %d, %Y %I:%M %p")}.',
                type='appointment',
                link='/appointments'
            )
        elif status == 'completed':
            Notification.objects.create(
                user=appt.user,
                title='Consultation Completed',
                message=f'Your consultation with {doctor.doctor_name} has completed. Check doctor notes and medications.',
                type='appointment',
                link='/appointments'
            )

        return JsonResponse({'success': True, 'message': f'Appointment #{appt_id} updated'})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



@csrf_exempt
def doctor_prescriptions_view(request):
    """Electronic Prescription (E-Rx) builder & auto-syncing with patient schedule."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'])
    if auth_err:
        return auth_err

    if request.method == 'GET':
        doctor_id = request.GET.get('doctor_id')
        patient_id = request.GET.get('patient_id')

        qs = Prescription.objects.all().select_related('doctor', 'patient').order_by('-created_at')
        if doctor_id:
            qs = qs.filter(doctor_id=int(doctor_id))
        if patient_id:
            qs = qs.filter(patient_id=int(patient_id))

        data = [
            {
                'id': p.id,
                'prescription_code': p.prescription_code,
                'doctor_id': p.doctor.id,
                'doctor_name': p.doctor.doctor_name,
                'doctor_specialization': p.doctor.specialization,
                'doctor_hospital': p.doctor.hospital or '',
                'doctor_license': p.doctor.license_number or '',
                'patient_id': p.patient.id,
                'patient_name': f"{p.patient.first_name} {p.patient.last_name}",
                'patient_email': p.patient.email,
                'diagnosis': p.diagnosis,
                'clinical_notes': p.clinical_notes or '',
                'medications': p.medications_data,
                'advice': p.advice or '',
                'follow_up_date': p.follow_up_date.isoformat() if p.follow_up_date else None,
                'created_at': p.created_at.isoformat()
            }
            for p in qs[:50]
        ]
        return JsonResponse({'success': True, 'prescriptions': data})

    if request.method == 'POST':
        data = get_request_data(request)
        doctor_id = data.get('doctor_id')
        patient_id = data.get('patient_id')
        appointment_id = data.get('appointment_id')
        diagnosis = data.get('diagnosis', '').strip()
        clinical_notes = data.get('clinical_notes', '').strip()
        medications_data = data.get('medications', [])
        advice = data.get('advice', '').strip()
        follow_up_date = data.get('follow_up_date')

        if not patient_id or not diagnosis:
            return JsonResponse({'success': False, 'message': 'patient_id and diagnosis are required'}, status=400)

        doctor = None
        if doctor_id:
            doctor = Doctor.objects.filter(id=int(doctor_id)).first()
        if not doctor:
            doctor = Doctor.objects.first()

        patient = User.objects.filter(id=int(patient_id)).first()
        if not patient:
            return JsonResponse({'success': False, 'message': 'Patient not found'}, status=404)

        code = f"RX-{datetime.now().strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"

        rx = Prescription.objects.create(
            prescription_code=code,
            doctor=doctor,
            patient=patient,
            appointment_id=int(appointment_id) if appointment_id else None,
            diagnosis=diagnosis,
            clinical_notes=clinical_notes,
            medications_data=medications_data,
            advice=advice,
            follow_up_date=follow_up_date or None
        )

        # Auto-sync prescribed medicines to the patient's active MedicationSchedule!
        added_meds = []
        for med in medications_data:
            if isinstance(med, dict):
                m_name = med.get('name') or med.get('medicine_name')
                if m_name:
                    m_record = MedicationSchedule.objects.create(
                        user=patient,
                        medicine_name=m_name.strip(),
                        dosage=med.get('dosage', '').strip(),
                        frequency=normalize_frequency(med.get('frequency', 'once_daily')),
                        start_date=timezone.now().date(),
                        instructions=f"{med.get('timing', '')}. {med.get('instructions', '')}".strip(),
                        active=True
                    )
                    added_meds.append(m_record.id)

        # Dispatch in-app notification to the patient
        Notification.objects.create(
            user=patient,
            title='New Digital Prescription Issued',
            message=f'{doctor.doctor_name} has issued an electronic prescription ({code}) for {diagnosis}. Active medications updated in your schedule.',
            type='prescription',
            link='/medications'
        )

        # Log audit trail
        AuditLog.objects.create(
            action='E_PRESCRIPTION_ISSUED',
            actor=doctor.doctor_name,
            details=f"Issued prescription {code} to patient {patient.email} for diagnosis '{diagnosis}' with {len(added_meds)} medication(s)."
        )

        return JsonResponse({
            'success': True,
            'prescription_id': rx.id,
            'prescription_code': code,
            'synchronized_medications': len(added_meds)
        })

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



@csrf_exempt
def doctor_patients_view(request):
    """Patient directory with full longitudinal records for clinicians."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'])
    if auth_err:
        return auth_err

    q = request.GET.get('search', '').strip()
    patients_qs = User.objects.filter(role='patient').select_related('health_profile')
    if q:
        patients_qs = patients_qs.filter(Q(first_name__icontains=q) | Q(last_name__icontains=q) | Q(email__icontains=q))

    data = []
    for p in patients_qs[:50]:
        hp = getattr(p, 'health_profile', None)
        last_triage = TriageReport.objects.filter(user=p).order_by('-created_at').first()
        active_meds_count = MedicationSchedule.objects.filter(user=p, active=True).count()
        last_vital = PatientVital.objects.filter(user=p).order_by('-recorded_at').first()

        data.append({
            'id': p.id,
            'name': f"{p.first_name} {p.last_name}",
            'email': p.email,
            'phone': p.phone or '',
            'dob': p.dob.isoformat() if p.dob else None,
            'blood_group': hp.blood_group if hp else 'Unknown',
            'allergies': hp.allergies if hp else 'None reported',
            'chronic_conditions': hp.chronic_conditions if hp else 'None reported',
            'active_medications_count': active_meds_count,
            'last_triage_condition': last_triage.possible_condition if last_triage else None,
            'last_triage_urgency': last_triage.urgency if last_triage else None,
            'last_bp': f"{last_vital.systolic}/{last_vital.diastolic}" if last_vital and last_vital.systolic else None,
            'last_glucose': last_vital.blood_glucose if last_vital else None,
            'created_at': p.created_at.isoformat()
        })

    return JsonResponse({'success': True, 'patients': data})

