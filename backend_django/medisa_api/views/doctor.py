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
from django.db import transaction
from django.utils import timezone
from django.db.models import Count, Sum, Q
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
    build_patient_history_payload,
    cancel_appointment,
    confirm_appointment,
    format_doctor_availability_summary,
    get_doctor_slots_for_date,
    parse_appointment_datetime,
    parse_date_param,
    pay_appointment_fee,
    record_appointment_event,
    reschedule_appointment,
    serialize_appointment,
    serialize_schedule,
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


def _resolve_doctor(request, data=None):
    doctor_id = request.GET.get('doctor_id') or (data.get('doctor_id') if isinstance(data, dict) else None)
    user_id = request.GET.get('user_id') or (data.get('user_id') if isinstance(data, dict) else None)
    doctor = None
    if doctor_id:
        doctor = Doctor.objects.filter(id=int(doctor_id)).first()
    elif user_id:
        doctor = Doctor.objects.filter(user_id=int(user_id)).first()
    if not doctor:
        claims = verify_auth_token(request)
        if claims and claims.get('user_id'):
            doctor = Doctor.objects.filter(user_id=int(claims['user_id'])).first()
    if not doctor:
        doctor = Doctor.objects.first()
    return doctor


def _parse_hhmm(raw):
    text = str(raw or '').strip()
    for fmt in ('%H:%M', '%H:%M:%S'):
        try:
            return datetime.strptime(text, fmt).time()
        except ValueError:
            continue
    raise ValueError(f"Invalid time format '{raw}' (expected HH:MM)")


@csrf_exempt
def doctor_dashboard_view(request):
    """Return clinical hub KPIs, today's schedule, and urgent referrals."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'])
    if auth_err:
        return auth_err

    doctor = _resolve_doctor(request)
    if not doctor:
        return JsonResponse({'success': False, 'message': 'No doctor record found'}, status=404)

    now = timezone.now()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)

    # Doctor specific stats
    total_appts = Appointment.objects.filter(doctor=doctor).count()
    pending_appts = Appointment.objects.filter(doctor=doctor, status='pending').count()
    completed_appts = Appointment.objects.filter(doctor=doctor, status='completed').count()
    today_appts = Appointment.objects.filter(doctor=doctor, appointment_date__gte=today_start).exclude(status='cancelled').count()
    upcoming_appts = Appointment.objects.filter(doctor=doctor, appointment_date__gte=now, status__in=('pending', 'confirmed', 'rescheduled')).count()
    paid_appts = Appointment.objects.filter(doctor=doctor, payment_status='paid').count()
    today_rev = (
        Invoice.objects.filter(
            doctor=doctor,
            status__in=('paid', 'partially_refunded'),
            paid_at__gte=today_start,
        ).aggregate(total=Sum('amount'))['total']
        or Decimal('0.00')
    )
    prescriptions_count = Prescription.objects.filter(doctor=doctor).count()

    # Today's / upcoming appointments list
    today_list = (
        Appointment.objects.filter(doctor=doctor)
        .select_related('user', 'doctor', 'family_member', 'triage_report')
        .prefetch_related('invoices', 'events')
        .order_by('appointment_date')[:10]
    )
    schedule_data = [
        serialize_appointment(a, include_events=False, viewer_role='doctor')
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
            'availability': doctor.availability or '',
            'consultation_fee': str(doctor.consultation_fee),
            'license_number': doctor.license_number or 'BMDC-DOC-8821'
        },
        'stats': {
            'total_appointments': total_appts,
            'pending_appointments': pending_appts,
            'completed_consultations': completed_appts,
            'today_appointments': today_appts,
            'upcoming_appointments': upcoming_appts,
            'paid_appointments': paid_appts,
            'today_revenue_bdt': float(today_rev),
            'prescriptions_issued': prescriptions_count
        },
        'schedule': schedule_data,
        'urgent_referrals': urgent_list
    })


@csrf_exempt
def doctor_appointments_view(request):
    """Doctor consultation agenda, rescheduling, cancellation/refunds, and SOAP notes."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'])
    if auth_err:
        return auth_err

    req_data = get_request_data(request) if request.method in ['POST', 'PUT'] else None
    doctor = _resolve_doctor(request, data=req_data)
    if not doctor:
        return JsonResponse({'success': False, 'message': 'No doctor record found'}, status=404)

    if request.method == 'GET':
        status = request.GET.get('status')
        patient_id = request.GET.get('patient_id')
        qs = (
            Appointment.objects.filter(doctor=doctor)
            .select_related('user', 'doctor', 'family_member', 'triage_report')
            .prefetch_related('invoices', 'events')
            .order_by('-appointment_date')
        )
        if status and status != 'all':
            qs = qs.filter(status=status)
        if patient_id and str(patient_id).isdigit():
            qs = qs.filter(user_id=int(patient_id))

        appts = list(qs)
        patient_ids = {a.user_id for a in appts}
        triage_counts = {
            row['user_id']: row['cnt']
            for row in TriageReport.objects.filter(user_id__in=patient_ids).values('user_id').annotate(cnt=Count('id'))
        }
        doc_counts = {
            row['user_id']: row['cnt']
            for row in MedicalDocument.objects.filter(user_id__in=patient_ids).values('user_id').annotate(cnt=Count('id'))
        }
        latest_triage_map = {}
        for r in TriageReport.objects.filter(user_id__in=patient_ids).order_by('user_id', '-created_at'):
            if r.user_id not in latest_triage_map:
                latest_triage_map[r.user_id] = r

        data = []
        for a in appts:
            item = serialize_appointment(a, include_events=True, viewer_role='doctor')
            latest_r = latest_triage_map.get(a.user_id)
            item['patient_triage_count'] = triage_counts.get(a.user_id, 0)
            item['latest_triage_condition'] = latest_r.possible_condition if latest_r else None
            item['latest_triage_urgency'] = latest_r.urgency if latest_r else None
            item['patient_documents_count'] = doc_counts.get(a.user_id, 0)
            data.append(item)
        return JsonResponse({'success': True, 'appointments': data})

    if request.method in ['POST', 'PUT']:
        data = req_data or {}
        appt_id = data.get('id')
        action = str(data.get('action') or '').strip().lower()
        status = str(data.get('status') or '').strip()
        clinical_notes = data.get('clinical_notes')

        if not appt_id:
            return JsonResponse({'success': False, 'message': 'Appointment id required'}, status=400)

        appt = (
            Appointment.objects.filter(id=int(appt_id))
            .select_related('user', 'doctor', 'family_member', 'triage_report')
            .prefetch_related('invoices', 'events')
            .first()
        )
        if not appt:
            return JsonResponse({'success': False, 'message': 'Appointment not found'}, status=404)

        claims = verify_auth_token(request)
        caller_role = claims.get('role') if claims else 'doctor'
        if caller_role != 'admin' and appt.doctor_id != doctor.id:
            return JsonResponse({'success': False, 'message': "Cannot modify another physician's appointment."}, status=403)

        if action == 'confirm':
            raw_new_dt = data.get('appointment_date') or data.get('new_date')
            new_dt = None
            if raw_new_dt:
                try:
                    new_dt = parse_appointment_datetime(raw_new_dt)
                except ValueError as exc:
                    return JsonResponse({'success': False, 'message': str(exc)}, status=400)
            ok, msg, code = confirm_appointment(
                appt,
                actor_role='doctor',
                actor_name=doctor.doctor_name,
                new_dt=new_dt,
                fee_amount=data.get('fee_amount'),
                note=data.get('note', ''),
            )
            if not ok:
                return JsonResponse({'success': False, 'message': msg}, status=code)
            appt = Appointment.objects.select_related('user', 'doctor', 'family_member', 'triage_report').prefetch_related('invoices', 'events').get(pk=appt.pk)
            return JsonResponse({
                'success': True,
                'message': msg,
                'appointment': serialize_appointment(appt, include_events=True, viewer_role='doctor'),
            })

        if action in ('collect_payment', 'pay'):
            ok, msg, code, paid_inv = pay_appointment_fee(
                appt,
                payment_method=data.get('payment_method', 'Cash (Chamber Desk)'),
                actor_role='doctor',
                actor_name=doctor.doctor_name,
            )
            if not ok:
                return JsonResponse({'success': False, 'message': msg}, status=code)
            appt = Appointment.objects.select_related('user', 'doctor', 'family_member', 'triage_report').prefetch_related('invoices', 'events').get(pk=appt.pk)
            return JsonResponse({
                'success': True,
                'message': msg,
                'invoice_id': paid_inv.invoice_id,
                'transaction_ref': paid_inv.transaction_ref,
                'appointment': serialize_appointment(appt, include_events=True, viewer_role='doctor'),
            })

        if action == 'reschedule':
            try:
                new_dt = parse_appointment_datetime(data.get('appointment_date') or data.get('new_date'))
            except ValueError as exc:
                return JsonResponse({'success': False, 'message': str(exc)}, status=400)
            ok, msg, code = reschedule_appointment(
                appt,
                new_dt,
                actor_role='doctor',
                actor_name=doctor.doctor_name,
                reason=data.get('reason', ''),
            )
            if not ok:
                return JsonResponse({'success': False, 'message': msg}, status=code)
            appt = Appointment.objects.select_related('user', 'doctor', 'family_member', 'triage_report').prefetch_related('invoices', 'events').get(pk=appt.pk)
            return JsonResponse({
                'success': True,
                'message': msg,
                'appointment': serialize_appointment(appt, include_events=True, viewer_role='doctor'),
            })

        if action == 'cancel' or status == 'cancelled':
            ok, msg, code, policy = cancel_appointment(
                appt,
                actor_role='doctor',
                actor_name=doctor.doctor_name,
                reason=data.get('reason') or data.get('cancellation_reason', ''),
            )
            if not ok:
                return JsonResponse({'success': False, 'message': msg}, status=code)
            appt = Appointment.objects.select_related('user', 'doctor', 'family_member', 'triage_report').prefetch_related('invoices', 'events').get(pk=appt.pk)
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
                'appointment': serialize_appointment(appt, include_events=True, viewer_role='doctor'),
            })

        if status:
            appt.status = status
        if clinical_notes is not None:
            appt.clinical_notes = clinical_notes
        appt.save()

        if status:
            record_appointment_event(
                appt,
                status,
                actor_role='doctor',
                actor_name=doctor.doctor_name,
                details=f"Appointment marked as {status} by {doctor.doctor_name}.",
            )
        if clinical_notes is not None:
            record_appointment_event(
                appt,
                'notes_updated',
                actor_role='doctor',
                actor_name=doctor.doctor_name,
                details='Updated SOAP clinical consultation notes.',
            )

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
        elif status == 'no_show':
            Notification.objects.create(
                user=appt.user,
                title='Missed Appointment (No Show)',
                message=f'Your appointment #{appt.id} with {doctor.doctor_name} was marked as no-show.',
                type='appointment',
                link='/appointments'
            )

        appt = Appointment.objects.select_related('user', 'doctor', 'family_member', 'triage_report').prefetch_related('invoices', 'events').get(pk=appt.pk)
        return JsonResponse({
            'success': True,
            'message': f'Appointment #{appt_id} updated',
            'appointment': serialize_appointment(appt, include_events=True, viewer_role='doctor'),
        })

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)


def apply_doctor_schedules(doctor, schedules_input, fee_raw=None):
    """Validate and apply weekly chamber schedules and optional fee for a Doctor.

    Returns (ok: bool, result_or_error_msg, status_code: int).
    """
    if fee_raw is not None and str(fee_raw).strip() != '':
        try:
            fee_val = Decimal(str(fee_raw).strip()).quantize(Decimal('0.01'))
            if fee_val < Decimal('0.00'):
                return False, 'consultation_fee must be >= 0', 400
            doctor.consultation_fee = fee_val
        except (InvalidOperation, ValueError):
            return False, 'Invalid consultation_fee', 400

    parsed_rows = []
    if schedules_input is not None:
        if not isinstance(schedules_input, list):
            return False, 'schedules must be a list', 400
        seen_keys = set()
        for idx, item in enumerate(schedules_input):
            if not isinstance(item, dict):
                return False, f'Invalid schedule entry at index {idx}', 400
            try:
                day = int(item.get('day_of_week'))
            except (TypeError, ValueError):
                return False, f'Invalid day_of_week at index {idx}', 400
            if day < 0 or day > 6:
                return False, 'day_of_week must be between 0 (Monday) and 6 (Sunday)', 400

            try:
                start_t = _parse_hhmm(item.get('start_time'))
                end_t = _parse_hhmm(item.get('end_time'))
            except ValueError as exc:
                return False, str(exc), 400

            if start_t >= end_t:
                return False, 'start_time must be earlier than end_time', 400

            try:
                slot_dur = int(item.get('slot_duration_mins', 30))
            except (TypeError, ValueError):
                return False, 'Invalid slot_duration_mins', 400
            if slot_dur not in (10, 15, 20, 30, 45, 60):
                return False, 'slot_duration_mins must be one of 10, 15, 20, 30, 45, 60', 400

            key = (day, start_t)
            if key in seen_keys:
                return False, 'Duplicate schedule window for same day and start_time', 400
            seen_keys.add(key)

            parsed_rows.append(
                DoctorAvailability(
                    doctor=doctor,
                    day_of_week=day,
                    start_time=start_t,
                    end_time=end_t,
                    slot_duration_mins=slot_dur,
                    chamber_name=(item.get('chamber_name') or doctor.hospital or '').strip() or None,
                    is_active=bool(item.get('is_active', True)),
                )
            )

    with transaction.atomic():
        doctor.save()
        if schedules_input is not None:
            doctor.schedules.all().delete()
            if parsed_rows:
                DoctorAvailability.objects.bulk_create(parsed_rows)
        summary = format_doctor_availability_summary(doctor)

    active_schedules = [serialize_schedule(s) for s in doctor.schedules.filter(is_active=True)]
    return True, {
        'availability': summary,
        'consultation_fee': str(doctor.consultation_fee),
        'schedules': active_schedules,
    }, 200


@csrf_exempt
def doctor_schedule_view(request):
    """Manage a doctor's weekly chamber availability windows and consultation fee."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'])
    if auth_err:
        return auth_err

    req_data = get_request_data(request) if request.method in ('POST', 'PUT') else None
    doctor = _resolve_doctor(request, data=req_data)
    if not doctor:
        return JsonResponse({'success': False, 'message': 'No doctor record found'}, status=404)

    if request.method == 'GET':
        try:
            target_date = parse_date_param(request.GET.get('date'))
        except ValueError:
            return JsonResponse({'success': False, 'message': 'Invalid date format (expected YYYY-MM-DD)'}, status=400)
        payload = get_doctor_slots_for_date(doctor, target_date)
        return JsonResponse({
            'success': True,
            'doctor': {
                'id': doctor.id,
                'name': doctor.doctor_name,
                'specialization': doctor.specialization,
                'hospital': doctor.hospital or '',
                'consultation_fee': str(doctor.consultation_fee),
                'availability': doctor.availability or '',
            },
            **payload,
        })

    if request.method in ('POST', 'PUT'):
        data = req_data or {}
        ok, res, code = apply_doctor_schedules(
            doctor,
            data.get('schedules'),
            fee_raw=data.get('consultation_fee'),
        )
        if not ok:
            return JsonResponse({'success': False, 'message': res}, status=code)
        return JsonResponse({
            'success': True,
            'message': 'Chamber availability schedule updated.',
            **res,
        })

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)


@csrf_exempt
def doctor_patient_history_view(request, patient_id):
    """Return full longitudinal patient dossier for doctors: triage reports, documents, visits, labs, Rx, vitals, adherence, billing."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'GET':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'])
    if auth_err:
        return auth_err

    patient = User.objects.filter(id=int(patient_id)).select_related('health_profile').first()
    if not patient:
        return JsonResponse({'success': False, 'message': 'Patient not found'}, status=404)

    return JsonResponse(build_patient_history_payload(patient, viewer_role='doctor'))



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
        appt_qs = Appointment.objects.filter(user=p)
        appointments_count = appt_qs.count()
        last_appt = appt_qs.order_by('-appointment_date').first()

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
            'appointments_count': appointments_count,
            'last_visit_date': last_appt.appointment_date.isoformat() if last_appt else None,
            'last_triage_condition': last_triage.possible_condition if last_triage else None,
            'last_triage_urgency': last_triage.urgency if last_triage else None,
            'last_bp': f"{last_vital.systolic}/{last_vital.diastolic}" if last_vital and last_vital.systolic else None,
            'last_glucose': last_vital.blood_glucose if last_vital else None,
            'created_at': p.created_at.isoformat()
        })

    return JsonResponse({'success': True, 'patients': data})

