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
from django.db import transaction
from django.utils import timezone
from django.db.models import Case, Count, IntegerField, Sum, Q, Value, When
from django.http import JsonResponse, HttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods
from ..models import (
    User, HealthProfile, Doctor, DoctorAvailability, SymptomSession,
    TriageReport, Appointment, AppointmentEvent, MedicalDocument, MedicationSchedule,
    Notification, PatientVital, Prescription, HospitalDepartment,
    Invoice, AuditLog, FamilyMember, LabOrder, MedicationLog, QueueToken
)
from .. import storage
from ..appointment_service import (
    cancel_appointment,
    format_doctor_availability_summary,
    get_doctor_slots_for_date,
    parse_appointment_datetime,
    parse_date_param,
    pay_appointment_fee,
    record_appointment_event,
    reschedule_appointment,
    serialize_appointment,
    serialize_schedule,
    validate_appointment_slot,
)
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


def dashboard_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    user_id = request.GET.get('user_id')
    if not user_id:
        return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)
    auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
    if auth_err:
        return auth_err

    try:
        user_id = int(user_id)
        family_member_id = parse_family_member_id(request)
        sc = apply_family_filter(SymptomSession.objects.filter(user_id=user_id), family_member_id).count()

        now = timezone.now()
        start_of_month = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        rc = apply_family_filter(TriageReport.objects.filter(user_id=user_id, created_at__gte=start_of_month), family_member_id).count()

        mc = apply_family_filter(MedicationSchedule.objects.filter(user_id=user_id, active=True), family_member_id).count()
        ac = apply_family_filter(Appointment.objects.filter(user_id=user_id, appointment_date__gte=now).exclude(status='cancelled'), family_member_id).count()

        recent = apply_family_filter(TriageReport.objects.filter(user_id=user_id), family_member_id).order_by('-created_at')[:5]
        recent_reports = [
            {
                'id': r.id,
                'possible_condition': r.possible_condition,
                'urgency': r.urgency,
                'created_at': r.created_at.isoformat()
            }
            for r in recent
        ]

        # Latest Vitals summary for dashboard personalization
        latest_vital = apply_family_filter(PatientVital.objects.filter(user_id=user_id), family_member_id).order_by('-recorded_at').first()
        vital_summary = None
        if latest_vital:
            vital_summary = {
                'bp': f"{latest_vital.systolic}/{latest_vital.diastolic}" if latest_vital.systolic and latest_vital.diastolic else None,
                'glucose': latest_vital.blood_glucose,
                'heart_rate': latest_vital.heart_rate,
                'bmi': latest_vital.bmi,
                'recorded_at': latest_vital.recorded_at.isoformat()
            }

        # Next upcoming appointment
        next_appt = apply_family_filter(
            Appointment.objects.filter(user_id=user_id, appointment_date__gte=now).exclude(status='cancelled'),
            family_member_id
        ).select_related('doctor').order_by('appointment_date').first()
        next_appt_info = None
        if next_appt:
            next_appt_info = {
                'id': next_appt.id,
                'doctor_name': next_appt.doctor.doctor_name,
                'specialization': next_appt.doctor.specialization,
                'date': next_appt.appointment_date.isoformat(),
                'status': next_appt.status
            }

        # Unread notifications count
        unread_notifs = Notification.objects.filter(user_id=user_id, is_read=False).count()

        return JsonResponse({
            'success': True,
            'sessions': sc,
            'reports': rc,
            'medications': mc,
            'appointments': ac,
            'recent_reports': recent_reports,
            'latest_vitals': vital_summary,
            'next_appointment': next_appt_info,
            'unread_notifications': unread_notifs
        })
    except Exception as e:
        return JsonResponse({'success': False, 'message': str(e)}, status=500)



@csrf_exempt
def appointments_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    if request.method == 'GET':
        user_id = request.GET.get('user_id')
        if not user_id:
            return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)
        auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
        if auth_err:
            return auth_err

        family_member_id = parse_family_member_id(request)
        appts = apply_family_filter(
            Appointment.objects.filter(user_id=int(user_id)),
            family_member_id
        ).select_related('doctor', 'user').prefetch_related('invoices', 'events').order_by('-appointment_date')
        data = [serialize_appointment(a, include_events=True, viewer_role='patient') for a in appts]
        return JsonResponse({'success': True, 'appointments': data})

    if request.method == 'POST':
        data = get_request_data(request)
        user_id = data.get('user_id')
        auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
        if auth_err:
            return auth_err
        family_member_id = parse_family_member_id(request, data)
        doctor_id = data.get('doctor_id')
        doctor_source = str(data.get('doctor_source', 'db')).lower()
        doctor_name = data.get('doctor_name', '').strip()
        specialization = data.get('specialization', '').strip() or 'Medicine Specialist'
        hospital = data.get('hospital', '').strip()
        location = data.get('location', '').strip()
        contact = data.get('contact', '').strip()
        appt_date_raw = data.get('appointment_date', '').strip()
        notes = data.get('notes', '').strip()
        consultation_type = str(data.get('consultation_type', 'in_person')).strip().lower()
        if consultation_type not in ('in_person', 'telemedicine'):
            consultation_type = 'in_person'
        pay_now = str(data.get('pay_now', '')).strip().lower() in ('1', 'true', 'yes') or data.get('pay_now') is True
        payment_method = (data.get('payment_method') or 'bKash').strip()

        if not user_id or not appt_date_raw:
            return JsonResponse({'success': False, 'message': 'user_id and appointment_date are required'}, status=400)

        patient = User.objects.filter(id=int(user_id)).first()
        if not patient:
            return JsonResponse({'success': False, 'message': 'Patient not found'}, status=404)

        try:
            parsed_dt = parse_appointment_datetime(appt_date_raw)
        except ValueError as exc:
            return JsonResponse({'success': False, 'message': str(exc)}, status=400)

        resolved_doctor = None
        # Only look up by integer PK when source is DB and doctor_id is strictly numeric
        if doctor_id is not None and doctor_source in ('db', 'django') and str(doctor_id).strip().isdigit():
            resolved_doctor = Doctor.objects.filter(id=int(str(doctor_id).strip())).first()

        if not resolved_doctor and doctor_name:
            resolved_doctor = Doctor.objects.filter(
                doctor_name__iexact=doctor_name,
                specialization__iexact=specialization
            ).first()
            if not resolved_doctor:
                resolved_doctor = Doctor.objects.filter(doctor_name__iexact=doctor_name).first()

            if not resolved_doctor:
                resolved_doctor = Doctor.objects.create(
                    doctor_name=doctor_name,
                    specialization=specialization,
                    hospital=hospital,
                    location=location,
                    availability=data.get('availability', '').strip() or 'Schedule by request',
                    education=data.get('education', '').strip() or None,
                    experience=data.get('experience', '').strip() or None,
                    contact=contact,
                    bio='Imported from the recommendation directory during appointment booking.',
                    is_active=True
                )

        if not resolved_doctor:
            return JsonResponse({'success': False, 'message': 'Could not resolve doctor details.'}, status=400)

        if pay_now and resolved_doctor.verification_tier == 'directory_unclaimed':
            return JsonResponse({
                'success': False,
                'message': 'Upfront payment is disabled for unverified directory doctors until the clinic confirms your slot.',
            }, status=400)

        preferred_window = str(data.get('preferred_window') or '').strip()
        if preferred_window and resolved_doctor.verification_tier == 'directory_unclaimed':
            notes = f"[Preferred: {preferred_window}] {notes}".strip()

        valid_slot, slot_duration, err_msg, err_code = validate_appointment_slot(resolved_doctor, parsed_dt)
        if not valid_slot:
            return JsonResponse({'success': False, 'message': err_msg}, status=err_code)

        with transaction.atomic():
            appt = Appointment.objects.create(
                user=patient,
                family_member_id=family_member_id,
                doctor=resolved_doctor,
                appointment_date=parsed_dt,
                consultation_type=consultation_type,
                duration_mins=slot_duration,
                fee_amount=resolved_doctor.consultation_fee,
                payment_status='unpaid',
                notes=notes,
                status='pending'
            )

            # Auto-create consultation billing invoice linked to appointment
            inv = Invoice.objects.create(
                invoice_id=f"INV-{datetime.now().strftime('%Y%m%d')}-{uuid.uuid4().hex[:5].upper()}",
                patient=patient,
                doctor=resolved_doctor,
                appointment=appt,
                service_type=f"{resolved_doctor.specialization} Consultation ({resolved_doctor.doctor_name})",
                amount=resolved_doctor.consultation_fee,
                currency='BDT',
                status='pending'
            )

            patient_full = f"{patient.first_name} {patient.last_name}"
            record_appointment_event(
                appt,
                'booked',
                actor_role='patient',
                actor_name=patient_full,
                details=f"Scheduled {consultation_type.replace('_', ' ')} consultation for {parsed_dt.strftime('%b %d, %Y %I:%M %p')}.",
                metadata={'consultation_type': consultation_type, 'fee_amount': str(resolved_doctor.consultation_fee), 'invoice_id': inv.invoice_id},
            )

        if pay_now:
            pay_ok, pay_msg, pay_code, paid_inv = pay_appointment_fee(
                appt,
                payment_method=payment_method,
                actor_role='patient',
                actor_name=f"{patient.first_name} {patient.last_name}",
            )
            if not pay_ok:
                return JsonResponse({'success': False, 'message': pay_msg}, status=pay_code)
            inv = paid_inv
        else:
            Notification.objects.create(
                user=patient,
                title='Appointment Requested',
                message=f'Your appointment request with {resolved_doctor.doctor_name} for {parsed_dt.strftime("%b %d, %Y %I:%M %p")} is pending confirmation.',
                type='appointment',
                link='/appointments'
            )
            if resolved_doctor.user:
                Notification.objects.create(
                    user=resolved_doctor.user,
                    title='New Patient Consultation Request',
                    message=f'New booking from {patient.first_name} {patient.last_name} for {parsed_dt.strftime("%b %d, %Y %I:%M %p")}.',
                    type='appointment',
                    link='/doctor/appointments'
                )

        appt = Appointment.objects.select_related('doctor', 'user').prefetch_related('invoices', 'events').get(pk=appt.pk)
        return JsonResponse({
            'success': True,
            'appointment_id': appt.id,
            'doctor_id': resolved_doctor.id,
            'invoice_id': inv.invoice_id,
            'appointment': serialize_appointment(appt, include_events=True, viewer_role='patient'),
        })

    if request.method == 'PUT':
        data = get_request_data(request)
        appt_id = data.get('id')
        if not appt_id:
            return JsonResponse({'success': False, 'message': 'id is required'}, status=400)

        appt = Appointment.objects.filter(id=int(appt_id)).select_related('doctor', 'user').prefetch_related('invoices', 'events').first()
        if not appt:
            return JsonResponse({'success': False, 'message': 'Appointment not found'}, status=404)

        auth_err = require_auth_if_enabled(request, owner_user_id=appt.user_id)
        if auth_err:
            return auth_err

        claims = verify_auth_token(request)
        actor_role = claims.get('role') if claims else 'patient'
        action = str(data.get('action') or '').strip().lower()
        status = str(data.get('status') or '').strip()

        if action == 'pay':
            ok, msg, code, paid_inv = pay_appointment_fee(
                appt,
                payment_method=data.get('payment_method', 'bKash'),
                actor_role=actor_role,
            )
            if not ok:
                return JsonResponse({'success': False, 'message': msg}, status=code)
            appt = Appointment.objects.select_related('doctor', 'user').prefetch_related('invoices', 'events').get(pk=appt.pk)
            return JsonResponse({
                'success': True,
                'message': msg,
                'invoice_id': paid_inv.invoice_id,
                'transaction_ref': paid_inv.transaction_ref,
                'appointment': serialize_appointment(appt, include_events=True, viewer_role=actor_role),
            })

        if action == 'reschedule':
            raw_new_date = data.get('appointment_date') or data.get('new_date')
            try:
                new_dt = parse_appointment_datetime(raw_new_date)
            except ValueError as exc:
                return JsonResponse({'success': False, 'message': str(exc)}, status=400)
            ok, msg, code = reschedule_appointment(
                appt,
                new_dt,
                actor_role=actor_role,
                reason=data.get('reason', ''),
            )
            if not ok:
                return JsonResponse({'success': False, 'message': msg}, status=code)
            appt = Appointment.objects.select_related('doctor', 'user').prefetch_related('invoices', 'events').get(pk=appt.pk)
            return JsonResponse({
                'success': True,
                'message': msg,
                'appointment': serialize_appointment(appt, include_events=True, viewer_role=actor_role),
            })

        if action == 'cancel' or (not action and status == 'cancelled'):
            ok, msg, code, policy = cancel_appointment(
                appt,
                actor_role=actor_role,
                reason=data.get('reason') or data.get('cancellation_reason', ''),
            )
            if not ok:
                return JsonResponse({'success': False, 'message': msg}, status=code)
            appt = Appointment.objects.select_related('doctor', 'user').prefetch_related('invoices', 'events').get(pk=appt.pk)
            return JsonResponse({
                'success': True,
                'message': msg,
                'refund': {
                    'eligible': policy['eligible'],
                    'refund_percent': policy['refund_percent'],
                    'refund_amount': str(policy['refund_amount']),
                    'refund_status': policy['refund_status'],
                    'policy_note': policy['policy_note'],
                },
                'appointment': serialize_appointment(appt, include_events=True, viewer_role=actor_role),
            })

        clinical_notes = data.get('clinical_notes')
        if not status and clinical_notes is None:
            return JsonResponse({'success': False, 'message': 'id and status or action required'}, status=400)

        if status:
            appt.status = status
        if clinical_notes is not None:
            appt.clinical_notes = clinical_notes
        appt.save()

        if status:
            record_appointment_event(
                appt,
                status,
                actor_role=actor_role,
                details=f"Appointment status changed to {status}.",
            )
            Notification.objects.create(
                user=appt.user,
                title=f'Appointment {status.title()}',
                message=f'Your appointment #{appt.id} with {appt.doctor.doctor_name} is now {status}.',
                type='appointment',
                link='/appointments'
            )

        appt = Appointment.objects.select_related('doctor', 'user').prefetch_related('invoices', 'events').get(pk=appt.pk)
        return JsonResponse({'success': True, 'appointment': serialize_appointment(appt, include_events=True, viewer_role=actor_role)})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)


@csrf_exempt
def appointment_pay_view(request, appt_id):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method not in ('POST', 'PUT'):
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    appt = Appointment.objects.filter(id=int(appt_id)).select_related('doctor', 'user').prefetch_related('invoices', 'events').first()
    if not appt:
        return JsonResponse({'success': False, 'message': 'Appointment not found'}, status=404)

    auth_err = require_auth_if_enabled(request, owner_user_id=appt.user_id)
    if auth_err:
        return auth_err

    data = get_request_data(request)
    claims = verify_auth_token(request)
    actor_role = claims.get('role') if claims else 'patient'

    ok, msg, code, inv = pay_appointment_fee(
        appt,
        payment_method=data.get('payment_method', 'bKash'),
        actor_role=actor_role,
    )
    if not ok:
        return JsonResponse({'success': False, 'message': msg}, status=code)

    appt = Appointment.objects.select_related('doctor', 'user').prefetch_related('invoices', 'events').get(pk=appt.pk)
    return JsonResponse({
        'success': True,
        'message': msg,
        'invoice_id': inv.invoice_id,
        'transaction_ref': inv.transaction_ref,
        'appointment': serialize_appointment(appt, include_events=True, viewer_role=actor_role),
    })


@csrf_exempt
def appointment_reschedule_view(request, appt_id):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method not in ('POST', 'PUT'):
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    appt = Appointment.objects.filter(id=int(appt_id)).select_related('doctor', 'user').prefetch_related('invoices', 'events').first()
    if not appt:
        return JsonResponse({'success': False, 'message': 'Appointment not found'}, status=404)

    auth_err = require_auth_if_enabled(request, owner_user_id=appt.user_id)
    if auth_err:
        return auth_err

    data = get_request_data(request)
    claims = verify_auth_token(request)
    actor_role = claims.get('role') if claims else 'patient'

    try:
        new_dt = parse_appointment_datetime(data.get('appointment_date') or data.get('new_date'))
    except ValueError as exc:
        return JsonResponse({'success': False, 'message': str(exc)}, status=400)

    ok, msg, code = reschedule_appointment(
        appt,
        new_dt,
        actor_role=actor_role,
        reason=data.get('reason', ''),
    )
    if not ok:
        return JsonResponse({'success': False, 'message': msg}, status=code)

    appt = Appointment.objects.select_related('doctor', 'user').prefetch_related('invoices', 'events').get(pk=appt.pk)
    return JsonResponse({
        'success': True,
        'message': msg,
        'appointment': serialize_appointment(appt, include_events=True, viewer_role=actor_role),
    })


@csrf_exempt
def appointment_cancel_view(request, appt_id):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method not in ('POST', 'PUT'):
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    appt = Appointment.objects.filter(id=int(appt_id)).select_related('doctor', 'user').prefetch_related('invoices', 'events').first()
    if not appt:
        return JsonResponse({'success': False, 'message': 'Appointment not found'}, status=404)

    auth_err = require_auth_if_enabled(request, owner_user_id=appt.user_id)
    if auth_err:
        return auth_err

    data = get_request_data(request)
    claims = verify_auth_token(request)
    actor_role = claims.get('role') if claims else 'patient'

    ok, msg, code, policy = cancel_appointment(
        appt,
        actor_role=actor_role,
        reason=data.get('reason') or data.get('cancellation_reason', ''),
    )
    if not ok:
        return JsonResponse({'success': False, 'message': msg}, status=code)

    appt = Appointment.objects.select_related('doctor', 'user').prefetch_related('invoices', 'events').get(pk=appt.pk)
    return JsonResponse({
        'success': True,
        'message': msg,
        'refund': {
            'eligible': policy['eligible'],
            'refund_percent': policy['refund_percent'],
            'refund_amount': str(policy['refund_amount']),
            'refund_status': policy['refund_status'],
            'policy_note': policy['policy_note'],
        },
        'appointment': serialize_appointment(appt, include_events=True, viewer_role=actor_role),
    })


@csrf_exempt
def appointment_history_view(request, appt_id):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'GET':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    appt = Appointment.objects.filter(id=int(appt_id)).select_related('doctor', 'user').prefetch_related('invoices', 'events').first()
    if not appt:
        return JsonResponse({'success': False, 'message': 'Appointment not found'}, status=404)

    auth_err = require_auth_if_enabled(request, owner_user_id=appt.user_id)
    if auth_err:
        return auth_err

    claims = verify_auth_token(request)
    viewer_role = claims.get('role') if claims else 'patient'
    serialized = serialize_appointment(appt, include_events=True, viewer_role=viewer_role)
    return JsonResponse({
        'success': True,
        'appointment': serialized,
        'events': serialized.get('events', []),
    })


@csrf_exempt
def doctor_slots_view(request, doctor_id):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'GET':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    doctor = Doctor.objects.filter(id=int(doctor_id), is_active=True).prefetch_related('schedules').first()
    if not doctor:
        return JsonResponse({'success': False, 'message': 'Doctor not found'}, status=404)

    try:
        target_date = parse_date_param(request.GET.get('date'))
    except ValueError:
        return JsonResponse({'success': False, 'message': 'Invalid date format (expected YYYY-MM-DD)'}, status=400)

    exclude_raw = request.GET.get('exclude_appointment_id')
    exclude_id = int(exclude_raw) if exclude_raw and str(exclude_raw).isdigit() else None
    slots_payload = get_doctor_slots_for_date(doctor, target_date, exclude_appointment_id=exclude_id)
    return JsonResponse({'success': True, **slots_payload})



@csrf_exempt
def reports_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    if request.method == 'GET':
        user_id = request.GET.get('user_id')
        if not user_id:
            return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)
        auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
        if auth_err:
            return auth_err

        family_member_id = parse_family_member_id(request)
        report_id = request.GET.get('id')
        if report_id:
            r = TriageReport.objects.filter(user_id=int(user_id), id=int(report_id)).first()
            if not r:
                return JsonResponse({'success': True, 'report': None})
            return JsonResponse({
                'success': True,
                'report': {
                    'id': r.id,
                    'user_id': r.user_id,
                    'family_member_id': r.family_member_id,
                    'session_id': r.session_id,
                    'possible_condition': r.possible_condition,
                    'urgency': r.urgency,
                    'recommended_specialist': r.recommended_specialist,
                    'reasoning': r.reasoning,
                    'guidance': r.guidance,
                    'explanation': r.explanation,
                    'image_analysis': r.image_analysis,
                    'image_path': r.image_path,
                    'symptoms_listed': r.symptoms_listed or [],
                    'differential_diagnoses': r.differential_diagnoses or [],
                    'urgency_assessment': r.urgency_assessment or {},
                    'created_at': r.created_at.isoformat()
                }
            })

        reports = apply_family_filter(
            TriageReport.objects.filter(user_id=int(user_id)),
            family_member_id
        ).order_by('-created_at')
        data = [
            {
                'id': r.id,
                'user_id': r.user_id,
                'family_member_id': r.family_member_id,
                'session_id': r.session_id,
                'possible_condition': r.possible_condition,
                'urgency': r.urgency,
                'recommended_specialist': r.recommended_specialist,
                'reasoning': r.reasoning,
                'guidance': r.guidance,
                'explanation': r.explanation,
                'image_analysis': r.image_analysis,
                'image_path': r.image_path,
                'symptoms_listed': r.symptoms_listed or [],
                'differential_diagnoses': r.differential_diagnoses or [],
                'urgency_assessment': r.urgency_assessment or {},
                'created_at': r.created_at.isoformat()
            }
            for r in reports
        ]
        return JsonResponse({'success': True, 'reports': data})

    if request.method == 'POST':
        data = get_request_data(request)
        user_id = data.get('user_id')
        auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
        if auth_err:
            return auth_err
        family_member_id = parse_family_member_id(request, data)
        condition = data.get('possible_condition', '').strip()
        if not user_id or not condition:
            return JsonResponse({'success': False, 'message': 'Missing required fields: user_id and possible_condition'}, status=400)

        symptoms = data.get('symptoms_listed', [])
        if isinstance(symptoms, str):
            try:
                symptoms = json.loads(symptoms)
            except Exception:
                symptoms = [symptoms]

        img_analysis = data.get('image_analysis')
        if isinstance(img_analysis, str):
            try:
                img_analysis = json.loads(img_analysis)
            except Exception:
                pass

        diff_dx = data.get('differential_diagnoses') or []
        if isinstance(diff_dx, str):
            try:
                diff_dx = json.loads(diff_dx)
            except Exception:
                diff_dx = []

        urgency_assess = data.get('urgency_assessment') or {}
        if isinstance(urgency_assess, str):
            try:
                urgency_assess = json.loads(urgency_assess)
            except Exception:
                urgency_assess = {}

        session_id = data.get('session_id') or f"SESS-{uuid.uuid4().hex[:8].upper()}"
        SymptomSession.objects.get_or_create(
            user_id=int(user_id),
            session_id=session_id,
            defaults={
                'family_member_id': family_member_id,
                'primary_symptom': ', '.join(symptoms) if isinstance(symptoms, list) and symptoms else condition,
                'status': 'completed',
            }
        )

        urgency = data.get('urgency', 'medium')
        report = TriageReport.objects.create(
            user_id=int(user_id),
            family_member_id=family_member_id,
            session_id=session_id,
            possible_condition=condition,
            urgency=urgency,
            recommended_specialist=data.get('recommended_specialist', ''),
            reasoning=data.get('reasoning', ''),
            guidance=data.get('guidance', ''),
            explanation=data.get('explanation', ''),
            symptoms_listed=symptoms or [],
            differential_diagnoses=diff_dx if isinstance(diff_dx, list) else [],
            urgency_assessment=urgency_assess if isinstance(urgency_assess, dict) else {},
            image_analysis=img_analysis,
            image_path=data.get('image_path') or None
        )

        # Trigger notification if urgent
        if urgency in ['high', 'urgent']:
            Notification.objects.create(
                user_id=int(user_id),
                title='High Urgency Triage Assessment',
                message=f'Your recent symptom assessment flagged high urgency for {condition}. We strongly recommend scheduling with a specialist promptly.',
                type='triage_alert',
                link=f'/doctors?specialization={data.get("recommended_specialist", "")}'
            )

        return JsonResponse({'success': True, 'report_id': report.id})

    if request.method == 'PUT':
        data = get_request_data(request)
        report_id = data.get('id')
        if not report_id:
            return JsonResponse({'success': False, 'message': 'id required'}, status=400)

        img_analysis = data.get('image_analysis')
        if isinstance(img_analysis, str):
            try:
                img_analysis = json.loads(img_analysis)
            except Exception:
                pass

        TriageReport.objects.filter(id=int(report_id)).update(image_analysis=img_analysis)
        return JsonResponse({'success': True, 'message': 'Report updated with image analysis'})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



@csrf_exempt
def medications_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    if request.method == 'GET':
        user_id = request.GET.get('user_id')
        if not user_id:
            return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)
        auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
        if auth_err:
            return auth_err

        family_member_id = parse_family_member_id(request)
        meds = apply_family_filter(
            MedicationSchedule.objects.filter(user_id=int(user_id), active=True),
            family_member_id
        ).select_related('document').order_by('-created_at')

        data = [
            {
                'id': m.id,
                'user_id': m.user_id,
                'family_member_id': m.family_member_id,
                'document_id': m.document_id,
                'document_name': m.document.original_name if m.document else None,
                'medicine_name': m.medicine_name,
                'dosage': m.dosage or '',
                'frequency': m.frequency,
                'start_date': m.start_date.isoformat(),
                'end_date': m.end_date.isoformat() if m.end_date else None,
                'instructions': m.instructions or '',
                'active': 1 if m.active else 0,
                'created_at': m.created_at.isoformat()
            }
            for m in meds
        ]
        return JsonResponse({'success': True, 'medications': data})

    if request.method == 'POST':
        data = get_request_data(request)
        family_member_id = parse_family_member_id(request, data)
        if 'medications' in data and isinstance(data['medications'], list):
            parent_uid = data.get('user_id')
            parent_doc = data.get('document_id')
            ids = []
            for item in data['medications']:
                if not isinstance(item, dict):
                    continue
                uid = item.get('user_id') or parent_uid
                name = item.get('medicine_name') or item.get('name')
                if not uid or not name:
                    continue
                m = MedicationSchedule.objects.create(
                    user_id=int(uid),
                    family_member_id=parse_family_member_id(request, item) or family_member_id,
                    document_id=item.get('document_id') or parent_doc or None,
                    medicine_name=name.strip(),
                    dosage=item.get('dosage', '').strip(),
                    frequency=normalize_frequency(item.get('frequency', 'once_daily')),
                    start_date=item.get('start_date') or timezone.now().date(),
                    end_date=item.get('end_date') or None,
                    instructions=item.get('instructions', '').strip(),
                    active=True
                )
                ids.append(m.id)
            return JsonResponse({'success': len(ids) > 0, 'medication_ids': ids, 'count': len(ids)})

        uid = data.get('user_id')
        name = data.get('medicine_name') or data.get('name')
        if not uid or not name:
            return JsonResponse({'success': False, 'message': 'user_id and medicine_name required'}, status=400)

        m = MedicationSchedule.objects.create(
            user_id=int(uid),
            family_member_id=family_member_id,
            document_id=data.get('document_id') or None,
            medicine_name=name.strip(),
            dosage=data.get('dosage', '').strip(),
            frequency=normalize_frequency(data.get('frequency', 'once_daily')),
            start_date=data.get('start_date') or timezone.now().date(),
            end_date=data.get('end_date') or None,
            instructions=data.get('instructions', '').strip(),
            active=True
        )
        return JsonResponse({'success': True, 'medication_id': m.id})

    if request.method == 'PUT':
        data = get_request_data(request)
        med_id = data.get('id')
        uid = data.get('user_id')
        if not med_id or not uid:
            return JsonResponse({'success': False, 'message': 'id and user_id required'}, status=400)

        update_kwargs = {
            'medicine_name': data.get('medicine_name', '').strip(),
            'dosage': data.get('dosage', '').strip(),
            'frequency': normalize_frequency(data.get('frequency', 'once_daily')),
            'start_date': data.get('start_date') or timezone.now().date(),
            'end_date': data.get('end_date') or None,
            'instructions': data.get('instructions', '').strip(),
        }
        MedicationSchedule.objects.filter(id=int(med_id), user_id=int(uid)).update(**update_kwargs)
        return JsonResponse({'success': True})

    if request.method == 'DELETE':
        data = get_request_data(request)
        med_id = data.get('id')
        uid = data.get('user_id')
        if not med_id:
            return JsonResponse({'success': False, 'message': 'id required'}, status=400)

        qs = MedicationSchedule.objects.filter(id=int(med_id))
        if uid:
            qs = qs.filter(user_id=int(uid))
        qs.update(active=False)
        return JsonResponse({'success': True})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



@csrf_exempt
def upload_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    if request.method == 'GET':
        user_id = request.GET.get('user_id')
        if not user_id:
            return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)
        auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
        if auth_err:
            return auth_err

        doc_id = request.GET.get('id')
        if doc_id:
            d = MedicalDocument.objects.filter(user_id=int(user_id), id=int(doc_id)).first()
            if not d:
                return JsonResponse({'success': True, 'document': None})
            return JsonResponse({
                'success': True,
                'document': {
                    'id': d.id,
                    'original_name': d.original_name,
                    'stored_name': d.stored_name,
                    'file_path': d.file_path,
                    'document_type': d.document_type,
                    'file_size': d.file_size,
                    'mime_type': d.mime_type,
                    'ai_analysis': d.ai_analysis,
                    'uploaded_at': d.uploaded_at.isoformat()
                }
            })

        docs = MedicalDocument.objects.filter(user_id=int(user_id)).order_by('-uploaded_at')
        data = [
            {
                'id': d.id,
                'original_name': d.original_name,
                'stored_name': d.stored_name,
                'file_path': d.file_path,
                'document_type': d.document_type,
                'file_size': d.file_size,
                'mime_type': d.mime_type,
                'ai_analysis': d.ai_analysis,
                'uploaded_at': d.uploaded_at.isoformat()
            }
            for d in docs
        ]
        return JsonResponse({'success': True, 'documents': data})

    if request.method == 'POST':
        user_id = request.POST.get('user_id')
        auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
        if auth_err:
            return auth_err
        if not user_id:
            return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)

        if 'document' not in request.FILES:
            return JsonResponse({'success': False, 'message': 'No file uploaded or upload error'}, status=400)

        file = request.FILES['document']
        allowed = ['application/pdf', 'application/x-pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp']
        if file.content_type not in allowed:
            return JsonResponse({'success': False, 'message': 'Invalid file type. Only PDF, JPG, PNG, WEBP allowed.'}, status=400)
        if file.size > 15 * 1024 * 1024:
            return JsonResponse({'success': False, 'message': 'File too large. Maximum 15MB.'}, status=400)

        ext = os.path.splitext(file.name)[1]
        filename = f"doc_{user_id}_{int(time.time())}_{uuid.uuid4().hex[:8]}{ext}"
        object_key = f"documents/user_{user_id}/{filename}"
        file_bytes = file.read()

        stored = storage.upload_bytes(object_key, file_bytes, content_type=file.content_type)

        doc = MedicalDocument.objects.create(
            user_id=int(user_id),
            original_name=file.name,
            stored_name=filename,
            file_path=stored['object_key'],
            file_size=file.size,
            mime_type=file.content_type
        )

        return JsonResponse({
            'success': True,
            'id': doc.id,
            'path': stored['object_key'],
            'url': f"/uploads/{stored['object_key']}",
            'storage_backend': stored['backend'],
            'name': file.name
        })

    if request.method == 'PUT':
        data = get_request_data(request)
        doc_id = data.get('id')
        if not doc_id:
            return JsonResponse({'success': False, 'message': 'id required'}, status=400)

        doc_type = data.get('document_type', 'Unknown')
        analysis = data.get('ai_analysis')
        MedicalDocument.objects.filter(id=int(doc_id)).update(
            document_type=doc_type or 'Unknown',
            ai_analysis=analysis
        )
        return JsonResponse({'success': True})

    if request.method == 'DELETE':
        data = get_request_data(request)
        doc_id = data.get('id')
        uid = data.get('user_id')
        if not doc_id or not uid:
            return JsonResponse({'success': False, 'message': 'id and user_id required'}, status=400)

        doc = MedicalDocument.objects.filter(id=int(doc_id), user_id=int(uid)).first()
        if not doc:
            return JsonResponse({'success': False, 'message': 'Document not found'}, status=404)

        storage.delete_object(doc.file_path)
        doc.delete()
        return JsonResponse({'success': True})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



@csrf_exempt
def serve_storage_view(request, object_key):
    """Stream uploaded OCR documents and symptom images from MinIO (or local fallback)."""

    auth_err = require_auth_if_enabled(request)
    if auth_err:
        return auth_err
    result = storage.download_bytes(object_key)
    if result is None:
        return JsonResponse({'success': False, 'message': 'File not found'}, status=404)
    content, content_type = result
    response = HttpResponse(content, content_type=content_type)
    response['Content-Disposition'] = f'inline; filename="{os.path.basename(object_key)}"'
    return response



@csrf_exempt
def sessions_view(request):
    """Create or list triage SymptomSession records."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    if request.method == 'GET':
        user_id = request.GET.get('user_id')
        if not user_id:
            return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)
        auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
        if auth_err:
            return auth_err
        family_member_id = parse_family_member_id(request)
        sessions = apply_family_filter(
            SymptomSession.objects.filter(user_id=int(user_id)),
            family_member_id
        ).order_by('-created_at')[:30]
        return JsonResponse({
            'success': True,
            'sessions': [
                {
                    'id': s.id,
                    'session_id': s.session_id,
                    'primary_symptom': s.primary_symptom or '',
                    'status': s.status,
                    'family_member_id': s.family_member_id,
                    'created_at': s.created_at.isoformat(),
                }
                for s in sessions
            ]
        })

    if request.method == 'POST':
        data = get_request_data(request)
        user_id = data.get('user_id')
        auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
        if auth_err:
            return auth_err
        session_id = (data.get('session_id') or '').strip()
        if not user_id or not session_id:
            return JsonResponse({'success': False, 'message': 'user_id and session_id required'}, status=400)
        family_member_id = parse_family_member_id(request, data)
        session, _ = SymptomSession.objects.update_or_create(
            user_id=int(user_id),
            session_id=session_id,
            defaults={
                'family_member_id': family_member_id,
                'primary_symptom': data.get('primary_symptom', ''),
                'status': data.get('status', 'active'),
            }
        )
        return JsonResponse({'success': True, 'id': session.id, 'session_id': session.session_id})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



def doctors_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    spec = request.GET.get('specialization', '').strip()
    loc = (request.GET.get('city') or request.GET.get('location') or '').strip()
    q = request.GET.get('search', '').strip()
    tier = request.GET.get('tier', 'all').strip().lower()
    ids_raw = request.GET.get('ids', '').strip()

    try:
        page = max(1, int(request.GET.get('page', 1)))
    except (TypeError, ValueError):
        page = 1
    try:
        page_size = min(100, max(1, int(request.GET.get('page_size', 24))))
    except (TypeError, ValueError):
        page_size = 24

    base_qs = Doctor.objects.filter(is_active=True)
    verified_count = base_qs.filter(verification_tier='verified_partner').count()
    directory_count = base_qs.filter(verification_tier='directory_unclaimed').count()

    qs = base_qs.annotate(
        tier_rank=Case(
            When(verification_tier='verified_partner', then=Value(0)),
            When(verification_tier='claimed', then=Value(1)),
            default=Value(2),
            output_field=IntegerField(),
        )
    )

    if ids_raw:
        id_list = [int(x) for x in ids_raw.split(',') if x.strip().isdigit()]
        if id_list:
            qs = qs.filter(id__in=id_list)
    if tier in ('verified_partner', 'claimed', 'directory_unclaimed'):
        qs = qs.filter(verification_tier=tier)
    if spec:
        qs = qs.filter(specialization__icontains=spec)
    if loc:
        qs = qs.filter(Q(city__icontains=loc) | Q(location__icontains=loc) | Q(area__icontains=loc))
    if q:
        qs = qs.filter(
            Q(doctor_name__icontains=q)
            | Q(specialization__icontains=q)
            | Q(focus_areas__icontains=q)
            | Q(hospital__icontains=q)
        )

    total = qs.count()
    total_pages = max(1, (total + page_size - 1) // page_size)
    offset = (page - 1) * page_size

    page_qs = qs.order_by('tier_rank', '-experience_years', 'doctor_name').prefetch_related('schedules')[offset:offset + page_size]

    doctors = []
    for d in page_qs:
        active_scheds = [serialize_schedule(s) for s in d.schedules.all() if s.is_active]
        doctors.append({
            'id': d.id,
            'doctor_name': d.doctor_name,
            'specialization': d.specialization,
            'hospital': d.hospital or '',
            'location': d.location or '',
            'city': d.city or '',
            'area': d.area or '',
            'focus_areas': d.focus_areas or '',
            'verification_tier': d.verification_tier,
            'availability': d.availability or '',
            'education': d.education or '',
            'experience': d.experience or '',
            'experience_years': d.experience_years,
            'contact': d.contact or '',
            'bio': d.bio or '',
            'consultation_fee': str(d.consultation_fee),
            'license_number': d.license_number or '',
            'has_structured_schedule': bool(active_scheds),
            'schedules': active_scheds,
        })

    return JsonResponse({
        'success': True,
        'doctors': doctors,
        'total': total,
        'page': page,
        'page_size': page_size,
        'total_pages': total_pages,
        'verified_count': verified_count,
        'directory_count': directory_count,
    })

