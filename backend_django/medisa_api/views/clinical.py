import os
import re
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
from django.db.models import Count, Sum, Q
from django.http import JsonResponse, HttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods
from ..models import (
    User, HealthProfile, Doctor, SymptomSession,
    TriageReport, Appointment, MedicalDocument, MedicationSchedule,
    Notification, PatientVital, Prescription, HospitalDepartment,
    BedAdmission, Invoice, AuditLog, FamilyMember, LabOrder, MedicationLog, QueueToken
)
from .. import storage
from ..appointment_service import pay_appointment_fee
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
def vitals_view(request):
    """Vitals telemetry tracking & automatic BMI computation."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    req_data = get_request_data(request) if request.method in ('POST', 'DELETE') else {}
    user_id = request.GET.get('user_id') or req_data.get('user_id')
    if not user_id:
        return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)
    auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
    if auth_err:
        return auth_err

    family_member_id = parse_family_member_id(request, req_data)

    if request.method == 'GET':
        vitals = apply_family_filter(
            PatientVital.objects.filter(user_id=int(user_id)),
            family_member_id
        ).order_by('-recorded_at')[:30]
        data = [
            {
                'id': v.id,
                'family_member_id': v.family_member_id,
                'systolic': v.systolic,
                'diastolic': v.diastolic,
                'bp': f"{v.systolic}/{v.diastolic}" if v.systolic and v.diastolic else '—',
                'blood_glucose': v.blood_glucose,
                'heart_rate': v.heart_rate,
                'temperature': v.temperature,
                'weight': v.weight,
                'height': v.height,
                'bmi': v.bmi,
                'recorded_at': v.recorded_at.isoformat(),
                'notes': v.notes or ''
            }
            for v in vitals
        ]
        return JsonResponse({'success': True, 'vitals': data})

    if request.method == 'POST':
        data = req_data
        systolic = data.get('systolic')
        diastolic = data.get('diastolic')
        glucose = data.get('blood_glucose')
        hr = data.get('heart_rate')
        temp = data.get('temperature')
        weight = data.get('weight')
        height = data.get('height')
        notes = data.get('notes', '').strip()

        bmi = None
        if weight and height:
            try:
                w = float(weight)
                h_m = float(height) / 100.0
                if h_m > 0:
                    bmi = round(w / (h_m * h_m), 1)
            except Exception:
                pass

        vital = PatientVital.objects.create(
            user_id=int(user_id),
            family_member_id=family_member_id,
            systolic=int(systolic) if systolic else None,
            diastolic=int(diastolic) if diastolic else None,
            blood_glucose=float(glucose) if glucose else None,
            heart_rate=int(hr) if hr else None,
            temperature=float(temp) if temp else None,
            weight=float(weight) if weight else None,
            height=float(height) if height else None,
            bmi=bmi,
            notes=notes
        )

        # Proactive health warning notification if blood pressure or glucose is critical
        if systolic and int(systolic) >= 140:
            Notification.objects.create(
                user_id=int(user_id),
                title='Elevated Blood Pressure Alert',
                message=f'Your recorded systolic blood pressure of {systolic} mmHg is in the hypertension stage 2 range. Please consult your physician.',
                type='triage_alert',
                link='/vitals'
            )

        return JsonResponse({
            'success': True,
            'vital_id': vital.id,
            'bmi': bmi
        })

    if request.method == 'DELETE':
        vital_id = req_data.get('id') or request.GET.get('id')
        if not vital_id:
            return JsonResponse({'success': False, 'message': 'id required'}, status=400)
        PatientVital.objects.filter(id=int(vital_id), user_id=int(user_id)).delete()
        return JsonResponse({'success': True})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



@csrf_exempt
def notifications_view(request):
    """In-app notifications feed with mark-as-read support."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    user_id = request.GET.get('user_id') or (get_request_data(request).get('user_id') if request.method == 'POST' else None)
    auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
    if auth_err:
        return auth_err
    if not user_id:
        return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)

    if request.method == 'GET':
        notifs = Notification.objects.filter(user_id=int(user_id)).order_by('-created_at')[:25]
        unread_count = Notification.objects.filter(user_id=int(user_id), is_read=False).count()

        data = [
            {
                'id': n.id,
                'title': n.title,
                'message': n.message,
                'type': n.type,
                'link': n.link or '#',
                'is_read': n.is_read,
                'created_at': n.created_at.isoformat()
            }
            for n in notifs
        ]
        return JsonResponse({'success': True, 'notifications': data, 'unread_count': unread_count})

    if request.method == 'POST':
        data = get_request_data(request)
        notif_id = data.get('notification_id')
        mark_all = data.get('mark_all_read')

        if mark_all:
            Notification.objects.filter(user_id=int(user_id)).update(is_read=True)
            return JsonResponse({'success': True, 'message': 'All notifications marked as read'})

        if notif_id:
            Notification.objects.filter(user_id=int(user_id), id=int(notif_id)).update(is_read=True)
            return JsonResponse({'success': True, 'message': 'Notification marked as read'})

        return JsonResponse({'success': False, 'message': 'notification_id or mark_all_read required'}, status=400)

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



@csrf_exempt
def emergency_card_view(request):
    """Digital Emergency Medical ID for primary user or dependent family member."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    user_id = request.GET.get('user_id')
    if not user_id:
        return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)
    auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
    if auth_err:
        return auth_err

    user = User.objects.filter(id=int(user_id)).select_related('health_profile').first()
    if not user:
        return JsonResponse({'success': False, 'message': 'User not found'}, status=404)

    family_member_id = parse_family_member_id(request)
    if family_member_id:
        member = FamilyMember.objects.filter(id=family_member_id, primary_user=user).first()
        if not member:
            return JsonResponse({'success': False, 'message': 'Family member not found'}, status=404)
        hp = getattr(user, 'health_profile', None)
        active_meds = list(MedicationSchedule.objects.filter(user=user, family_member=member, active=True).values_list('medicine_name', flat=True)[:5])
        last_vital = PatientVital.objects.filter(user=user, family_member=member).order_by('-recorded_at').first()
        card_data = {
            'patient_id': f"MEDISA-F-{member.id:05d}",
            'name': f"{member.full_name} ({member.relationship})",
            'dob': member.dob.isoformat() if member.dob else 'Not recorded',
            'blood_group': member.blood_group or 'Not recorded',
            'allergies': member.allergies or 'None recorded',
            'chronic_conditions': member.chronic_conditions or 'None recorded',
            'emergency_contact': (hp.emergency_contact if hp and hp.emergency_contact else None) or user.phone or 'Not recorded',
            'active_medications': active_meds,
            'latest_bp': f"{last_vital.systolic}/{last_vital.diastolic} mmHg" if last_vital and last_vital.systolic else 'Not recorded',
            'emergency_hotline': '999 (National Emergency Bangladesh) / 10678 (Directorate of Health)'
        }
        return JsonResponse({'success': True, 'emergency_card': card_data})

    hp = getattr(user, 'health_profile', None)
    active_meds = list(MedicationSchedule.objects.filter(user=user, family_member__isnull=True, active=True).values_list('medicine_name', flat=True)[:5])
    last_vital = PatientVital.objects.filter(user=user, family_member__isnull=True).order_by('-recorded_at').first()

    card_data = {
        'patient_id': f"MEDISA-P-{user.id:05d}",
        'name': f"{user.first_name} {user.last_name}",
        'dob': user.dob.isoformat() if user.dob else 'Not recorded',
        'blood_group': hp.blood_group if hp and hp.blood_group else 'Not recorded',
        'allergies': hp.allergies if hp and hp.allergies else 'None recorded',
        'chronic_conditions': hp.chronic_conditions if hp and hp.chronic_conditions else 'None recorded',
        'emergency_contact': hp.emergency_contact if hp and hp.emergency_contact else (user.phone or 'Not recorded'),
        'active_medications': active_meds,
        'latest_bp': f"{last_vital.systolic}/{last_vital.diastolic} mmHg" if last_vital and last_vital.systolic else 'Not recorded',
        'emergency_hotline': '999 (National Emergency Bangladesh) / 10678 (Directorate of Health)'
    }

    return JsonResponse({'success': True, 'emergency_card': card_data})



@csrf_exempt
def invoices_view(request):
    """SaaS billing statements, receipts, fee settlement, and refund status."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    if request.method == 'GET':
        user_id = request.GET.get('user_id')
        if user_id:
            auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
            if auth_err:
                return auth_err
        else:
            auth_err = require_auth_if_enabled(request, allowed_roles=['admin', 'doctor'])
            if auth_err:
                return auth_err

        qs = Invoice.objects.all().select_related('patient', 'doctor', 'appointment').order_by('-created_at')
        if user_id:
            qs = qs.filter(patient_id=int(user_id))

        data = [
            {
                'id': inv.id,
                'invoice_id': inv.invoice_id,
                'patient_id': inv.patient.id,
                'patient_name': f"{inv.patient.first_name} {inv.patient.last_name}",
                'doctor_name': inv.doctor.doctor_name if inv.doctor else 'Hospital Platform',
                'appointment_id': inv.appointment_id,
                'service_type': inv.service_type,
                'amount': str(inv.amount),
                'currency': inv.currency,
                'status': inv.status,
                'payment_method': inv.payment_method or '',
                'transaction_ref': inv.transaction_ref or '',
                'paid_at': inv.paid_at.isoformat() if inv.paid_at else None,
                'refund_amount': str(inv.refund_amount),
                'refund_reason': inv.refund_reason or '',
                'refunded_at': inv.refunded_at.isoformat() if inv.refunded_at else None,
                'created_at': inv.created_at.isoformat()
            }
            for inv in qs[:50]
        ]
        return JsonResponse({'success': True, 'invoices': data})

    if request.method in ('POST', 'PUT'):
        data = get_request_data(request)
        action = str(data.get('action') or 'pay').strip().lower()
        inv_id_raw = data.get('invoice_id') or data.get('id')
        payment_method = (data.get('payment_method') or 'bKash').strip() or 'bKash'

        if action != 'pay' or not inv_id_raw:
            return JsonResponse({'success': False, 'message': 'invoice_id and action=pay required'}, status=400)

        inv = None
        if str(inv_id_raw).isdigit():
            inv = Invoice.objects.filter(id=int(inv_id_raw)).select_related('patient', 'doctor', 'appointment').first()
        if not inv:
            inv = Invoice.objects.filter(invoice_id=str(inv_id_raw).strip()).select_related('patient', 'doctor', 'appointment').first()
        if not inv:
            return JsonResponse({'success': False, 'message': 'Invoice not found'}, status=404)

        auth_err = require_auth_if_enabled(request, owner_user_id=inv.patient_id)
        if auth_err:
            return auth_err

        if inv.appointment:
            claims = verify_auth_token(request)
            actor_role = claims.get('role') if claims else 'patient'
            ok, msg, code, updated_inv = pay_appointment_fee(
                inv.appointment,
                payment_method=payment_method,
                actor_role=actor_role,
            )
            if not ok:
                return JsonResponse({'success': False, 'message': msg}, status=code)
            return JsonResponse({
                'success': True,
                'message': msg,
                'invoice_id': updated_inv.invoice_id,
                'transaction_ref': updated_inv.transaction_ref,
                'status': updated_inv.status,
            })

        if inv.status == 'paid':
            return JsonResponse({'success': False, 'message': 'Invoice is already paid'}, status=400)
        if inv.status in ('cancelled', 'refunded'):
            return JsonResponse({'success': False, 'message': f'Cannot pay a {inv.status} invoice'}, status=400)

        now = timezone.now()
        clean_method = re.sub(r'[^A-Z0-9]', '', payment_method.upper())[:8] or 'PAY'
        txn_ref = f"TXN-{clean_method}-{now.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
        inv.status = 'paid'
        inv.payment_method = payment_method
        inv.transaction_ref = txn_ref
        inv.paid_at = now
        inv.save()

        return JsonResponse({
            'success': True,
            'message': 'Invoice paid successfully.',
            'invoice_id': inv.invoice_id,
            'transaction_ref': inv.transaction_ref,
            'status': inv.status,
        })

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



@csrf_exempt
def family_members_view(request):
    """Manage family proxy profiles for dependent care."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    req_data = get_request_data(request) if request.method in ('POST', 'PUT', 'DELETE') else {}
    user_id = request.GET.get('user_id') or req_data.get('user_id')
    if not user_id:
        return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)
    auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
    if auth_err:
        return auth_err

    if request.method == 'GET':
        members = FamilyMember.objects.filter(primary_user_id=int(user_id))
        data = [
            {
                'id': m.id,
                'full_name': m.full_name,
                'relationship': m.relationship,
                'dob': m.dob.isoformat() if m.dob else None,
                'gender': m.gender,
                'blood_group': m.blood_group or 'Unknown',
                'allergies': m.allergies or 'None',
                'chronic_conditions': m.chronic_conditions or 'None',
                'created_at': m.created_at.isoformat()
            }
            for m in members
        ]
        return JsonResponse({'success': True, 'family_members': data})

    if request.method == 'POST':
        data = req_data
        name = data.get('full_name', '').strip()
        relationship = data.get('relationship', 'Dependent').strip()
        if not name:
            return JsonResponse({'success': False, 'message': 'full_name is required'}, status=400)

        member = FamilyMember.objects.create(
            primary_user_id=int(user_id),
            full_name=name,
            relationship=relationship,
            dob=data.get('dob') or None,
            gender=data.get('gender', 'Other'),
            blood_group=data.get('blood_group', 'Unknown'),
            allergies=data.get('allergies', ''),
            chronic_conditions=data.get('chronic_conditions', '')
        )
        return JsonResponse({'success': True, 'member_id': member.id, 'full_name': member.full_name})

    if request.method == 'PUT':
        data = req_data
        member_id = data.get('id')
        if not member_id:
            return JsonResponse({'success': False, 'message': 'id required'}, status=400)
        member = FamilyMember.objects.filter(id=int(member_id), primary_user_id=int(user_id)).first()
        if not member:
            return JsonResponse({'success': False, 'message': 'Family member not found'}, status=404)
        for field in ('full_name', 'relationship', 'gender', 'blood_group', 'allergies', 'chronic_conditions'):
            if field in data and data[field] is not None:
                setattr(member, field, str(data[field]).strip())
        if 'dob' in data:
            member.dob = data['dob'] or None
        member.save()
        return JsonResponse({'success': True})

    if request.method == 'DELETE':
        data = req_data
        member_id = data.get('id') or request.GET.get('id')
        if not member_id:
            return JsonResponse({'success': False, 'message': 'id required'}, status=400)
        FamilyMember.objects.filter(id=int(member_id), primary_user_id=int(user_id)).delete()
        return JsonResponse({'success': True})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



@csrf_exempt
def lab_orders_view(request):
    """Clinician laboratory test orders & abnormal flag indicators."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    auth_err = require_auth_if_enabled(request)
    if auth_err:
        return auth_err

    if request.method == 'GET':
        patient_id = request.GET.get('patient_id') or request.GET.get('user_id')
        doctor_id = request.GET.get('doctor_id')
        family_member_id = parse_family_member_id(request)

        qs = LabOrder.objects.all().select_related('patient', 'doctor').order_by('-created_at')
        if patient_id:
            qs = qs.filter(patient_id=int(patient_id))
            if 'family_member_id' in request.GET:
                qs = apply_family_filter(qs, family_member_id)
        if doctor_id:
            qs = qs.filter(doctor_id=int(doctor_id))

        data = [
            {
                'id': lo.id,
                'patient_id': lo.patient.id,
                'family_member_id': lo.family_member_id,
                'patient_name': f"{lo.patient.first_name} {lo.patient.last_name}",
                'doctor_id': lo.doctor.id if lo.doctor else None,
                'doctor_name': lo.doctor.doctor_name if lo.doctor else 'Hospital Pathologist',
                'test_name': lo.test_name,
                'category': lo.category,
                'urgency': lo.urgency,
                'status': lo.status,
                'results_summary': lo.results_summary or '',
                'abnormal_flag': lo.abnormal_flag,
                'created_at': lo.created_at.isoformat()
            }
            for lo in qs[:40]
        ]
        return JsonResponse({'success': True, 'lab_orders': data})

    if request.method == 'POST':
        data = get_request_data(request)
        order_id = data.get('id')

        # Update existing lab order results
        if order_id:
            lo = LabOrder.objects.filter(id=int(order_id)).first()
            if not lo:
                return JsonResponse({'success': False, 'message': 'Lab order not found'}, status=404)
            if 'status' in data:
                lo.status = data['status']
            if 'results_summary' in data:
                lo.results_summary = data['results_summary']
            if 'abnormal_flag' in data:
                lo.abnormal_flag = bool(data['abnormal_flag'])
            lo.save()

            if lo.abnormal_flag:
                Notification.objects.create(
                    user=lo.patient,
                    title='Abnormal Lab Investigation Result',
                    message=f'Results for {lo.test_name} have an abnormal finding flag. Please discuss with your clinician.',
                    type='triage_alert',
                    link='/lab-orders'
                )
            return JsonResponse({'success': True, 'message': 'Lab order updated'})

        # Create new lab test requisition
        patient_id = data.get('patient_id') or data.get('user_id')
        family_member_id = parse_family_member_id(request, data)
        test_name = data.get('test_name', '').strip()
        if not patient_id or not test_name:
            return JsonResponse({'success': False, 'message': 'patient_id and test_name required'}, status=400)

        doctor_id = data.get('doctor_id')
        doctor = Doctor.objects.filter(id=int(doctor_id)).first() if doctor_id else Doctor.objects.first()

        lo = LabOrder.objects.create(
            patient_id=int(patient_id),
            family_member_id=family_member_id,
            doctor=doctor,
            test_name=test_name,
            category=data.get('category', 'Pathology'),
            urgency=data.get('urgency', 'routine'),
            status='ordered',
            results_summary=data.get('results_summary', ''),
            abnormal_flag=bool(data.get('abnormal_flag', False))
        )

        Notification.objects.create(
            user_id=int(patient_id),
            title='Diagnostic Lab Requisition Ordered',
            message=f'{doctor.doctor_name if doctor else "Clinician"} has requested test: {test_name}. Please provide sample at the diagnostic lab.',
            type='system',
            link='/lab-orders'
        )

        return JsonResponse({'success': True, 'lab_order_id': lo.id})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



@csrf_exempt
def medication_adherence_view(request):
    """Daily pill compliance checklist, streak, and weekly adherence score."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    req_data = get_request_data(request) if request.method == 'POST' else {}
    user_id = request.GET.get('user_id') or req_data.get('user_id')
    if not user_id:
        return JsonResponse({'success': False, 'message': 'user_id required'}, status=400)
    auth_err = require_auth_if_enabled(request, owner_user_id=user_id)
    if auth_err:
        return auth_err

    family_member_id = parse_family_member_id(request, req_data)
    now_date = timezone.now().date()

    if request.method == 'GET':
        active_meds = apply_family_filter(
            MedicationSchedule.objects.filter(user_id=int(user_id), active=True),
            family_member_id
        )
        med_ids = list(active_meds.values_list('id', flat=True))
        today_logs = MedicationLog.objects.filter(user_id=int(user_id), date=now_date, medication_id__in=med_ids)
        logged_map = {(log.medication_id, log.slot): log.taken for log in today_logs}

        today_schedule = []
        for m in active_meds:
            freq = m.frequency.lower()
            assigned_slots = ['morning']
            if 'twice' in freq or 'bid' in freq:
                assigned_slots = ['morning', 'evening']
            elif 'three' in freq or 'tid' in freq:
                assigned_slots = ['morning', 'afternoon', 'evening']
            elif 'four' in freq or 'qid' in freq:
                assigned_slots = ['morning', 'afternoon', 'evening', 'bedtime']

            for s in assigned_slots:
                today_schedule.append({
                    'medication_id': m.id,
                    'medicine_name': m.medicine_name,
                    'dosage': m.dosage,
                    'instructions': m.instructions,
                    'slot': s,
                    'taken': logged_map.get((m.id, s), False)
                })

        week_ago = now_date - timezone.timedelta(days=7)
        week_logs = MedicationLog.objects.filter(user_id=int(user_id), date__gte=week_ago, medication_id__in=med_ids)
        total_doses = week_logs.count()
        taken_doses = week_logs.filter(taken=True).count()
        compliance_pct = round((taken_doses / total_doses) * 100, 1) if total_doses > 0 else 0.0

        # Compute consecutive days with >=1 taken dose ending today/yesterday
        taken_dates = set(week_logs.filter(taken=True).values_list('date', flat=True))
        streak_days = 0
        cursor = now_date if now_date in taken_dates else (now_date - timezone.timedelta(days=1))
        while cursor in taken_dates:
            streak_days += 1
            cursor = cursor - timezone.timedelta(days=1)

        return JsonResponse({
            'success': True,
            'compliance_percentage': compliance_pct,
            'streak_days': streak_days,
            'doses_taken': taken_doses,
            'total_doses': total_doses,
            'today_schedule': today_schedule
        })

    if request.method == 'POST':
        data = req_data
        med_id = data.get('medication_id')
        slot = data.get('slot', 'morning')
        taken = bool(data.get('taken', True))

        if not med_id:
            return JsonResponse({'success': False, 'message': 'medication_id required'}, status=400)

        log, _ = MedicationLog.objects.update_or_create(
            user_id=int(user_id),
            medication_id=int(med_id),
            date=now_date,
            slot=slot,
            defaults={'taken': taken, 'taken_at': timezone.now()}
        )
        return JsonResponse({'success': True, 'log_id': log.id, 'taken': log.taken})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)



@csrf_exempt
def queue_token_view(request):
    """OPD waiting room live token queue and clinician calling controls."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'] if request.method != 'GET' else None)
    if auth_err:
        return auth_err

    if request.method == 'GET':
        doctor_id = request.GET.get('doctor_id')
        patient_id = request.GET.get('patient_id') or request.GET.get('user_id')
        dept = request.GET.get('department')

        qs = QueueToken.objects.all().select_related('doctor', 'patient').order_by('created_at')
        if doctor_id:
            qs = qs.filter(doctor_id=int(doctor_id))
        elif dept:
            qs = qs.filter(department__icontains=dept)
        if patient_id:
            qs = qs.filter(patient_id=int(patient_id))

        tokens = [
            {
                'id': t.id,
                'token_number': t.token_number,
                'doctor_id': t.doctor_id,
                'doctor_name': t.doctor.doctor_name,
                'department': t.department,
                'patient_name': f"{t.patient.first_name} {t.patient.last_name}",
                'patient_id': t.patient.id,
                'status': t.status,
                'estimated_wait_mins': t.estimated_wait_mins,
                'created_at': t.created_at.isoformat()
            }
            for t in qs
        ]

        calling_token = next((t['token_number'] for t in tokens if t['status'] in ['calling', 'in_consultation']), 'None')

        return JsonResponse({
            'success': True,
            'currently_calling': calling_token,
            'queue': tokens
        })

    if request.method == 'POST':
        data = get_request_data(request)
        action = data.get('action')

        if action == 'call_next':
            doctor_id = data.get('doctor_id')
            qs = QueueToken.objects.all()
            if doctor_id:
                qs = qs.filter(doctor_id=int(doctor_id))

            qs.filter(status='calling').update(status='completed')

            next_token = qs.filter(status='waiting').order_by('created_at').first()
            if next_token:
                next_token.status = 'calling'
                next_token.save()

                Notification.objects.create(
                    user=next_token.patient,
                    title='OPD Token Called!',
                    message=f'Your token {next_token.token_number} is being called now by {next_token.doctor.doctor_name}. Please proceed to {next_token.department}.',
                    type='appointment',
                    link='/opd-queue'
                )
                return JsonResponse({'success': True, 'called_token': next_token.token_number})
            return JsonResponse({'success': True, 'message': 'No more waiting patients in queue'})

        if action == 'update_status':
            token_id = data.get('id') or data.get('token_id')
            new_status = (data.get('status') or '').strip()
            if not token_id or new_status not in ('waiting', 'calling', 'in_consultation', 'completed'):
                return JsonResponse({'success': False, 'message': 'Valid token id and status required'}, status=400)
            tok = QueueToken.objects.filter(id=int(token_id)).select_related('patient', 'doctor').first()
            if not tok:
                return JsonResponse({'success': False, 'message': 'Token not found'}, status=404)
            tok.status = new_status
            tok.save()
            if new_status == 'calling':
                Notification.objects.create(
                    user=tok.patient,
                    title='OPD Token Called!',
                    message=f'Your token {tok.token_number} is being called now by {tok.doctor.doctor_name}.',
                    type='appointment',
                    link='/opd-queue'
                )
            return JsonResponse({'success': True, 'token_number': tok.token_number, 'status': tok.status})

        # Issue new token for patient
        patient_id = data.get('patient_id') or data.get('user_id')
        doctor_id = data.get('doctor_id')
        dept = data.get('department', 'Cardiology OPD')

        if not patient_id:
            return JsonResponse({'success': False, 'message': 'patient_id required'}, status=400)

        doctor = None
        if doctor_id:
            doctor = Doctor.objects.filter(id=int(doctor_id)).first()
        if not doctor and dept:
            keyword = dept.split()[0]
            doctor = Doctor.objects.filter(
                Q(department__icontains=keyword) | Q(specialization__icontains=keyword),
                is_active=True
            ).first()
        if not doctor:
            doctor = Doctor.objects.filter(is_active=True).first() or Doctor.objects.first()

        count = QueueToken.objects.count() + 1
        code_prefix = dept[:4].upper().replace(' ', '')
        tok_num = f"{code_prefix}-{count:03d}"

        waiting_ahead = QueueToken.objects.filter(status='waiting', doctor=doctor).count()
        token = QueueToken.objects.create(
            department=dept,
            doctor=doctor,
            patient_id=int(patient_id),
            token_number=tok_num,
            status='waiting',
            estimated_wait_mins=(waiting_ahead + 1) * 10
        )
        return JsonResponse({'success': True, 'token_id': token.id, 'token_number': tok_num, 'doctor_name': doctor.doctor_name if doctor else ''})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)


def _serialize_bed_admission(adm):
    return {
        'id': adm.id,
        'admission_code': adm.admission_code,
        'patient_id': adm.patient_id,
        'patient_name': f"{adm.patient.first_name} {adm.patient.last_name}".strip() or adm.patient.email,
        'patient_email': adm.patient.email,
        'department_id': adm.department_id,
        'department_name': adm.department.name,
        'hospital_name': adm.department.hospital_name,
        'attending_doctor_id': adm.attending_doctor_id,
        'attending_doctor_name': adm.attending_doctor.doctor_name if adm.attending_doctor else 'Unassigned',
        'requested_by_role': adm.requested_by_role,
        'bed_number': adm.bed_number or '',
        'urgency': adm.urgency,
        'status': adm.status,
        'reason': adm.reason or '',
        'clinical_notes': adm.clinical_notes or '',
        'admin_notes': adm.admin_notes or '',
        'admitted_at': adm.admitted_at.isoformat() if adm.admitted_at else None,
        'discharged_at': adm.discharged_at.isoformat() if adm.discharged_at else None,
        'created_at': adm.created_at.isoformat(),
        'updated_at': adm.updated_at.isoformat(),
    }


def _notify_admins(title, message, link='/admin/hospital-erp'):
    for admin_user in User.objects.filter(role='admin'):
        Notification.objects.create(
            user=admin_user,
            title=title,
            message=message,
            type='system',
            link=link,
        )


def _generate_bed_number(dept):
    prefix = ''.join(c for c in (dept.name or 'WARD').upper() if c.isalnum())[:4] or 'WARD'
    return f"{prefix}-B{dept.occupied_beds:02d}"


@csrf_exempt
def hospital_beds_view(request):
    """Read-only hospital bed capacity endpoint shared across Patient, Doctor, and Admin roles."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'GET':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    auth_err = require_auth_if_enabled(request)
    if auth_err:
        return auth_err

    depts = list(HospitalDepartment.objects.all().select_related('head_doctor'))
    departments = []
    total_beds = 0
    occupied_beds = 0
    for d in depts:
        avail = max(0, d.total_beds - d.occupied_beds)
        occ_pct = round((d.occupied_beds / d.total_beds) * 100, 1) if d.total_beds else 0.0
        if avail == 0:
            status_label = 'Full'
        elif occ_pct >= 80:
            status_label = 'Limited'
        else:
            status_label = 'Available'
        total_beds += d.total_beds
        occupied_beds += d.occupied_beds
        departments.append({
            'id': d.id,
            'name': d.name,
            'hospital_name': d.hospital_name,
            'head_doctor': d.head_doctor.doctor_name if d.head_doctor else 'Unassigned',
            'head_doctor_id': d.head_doctor_id,
            'total_beds': d.total_beds,
            'occupied_beds': d.occupied_beds,
            'available_beds': avail,
            'occupancy_percentage': occ_pct,
            'status_label': status_label,
        })

    available_beds = max(0, total_beds - occupied_beds)
    occupancy_rate = round((occupied_beds / total_beds) * 100, 1) if total_beds else 0.0

    return JsonResponse({
        'success': True,
        'departments': departments,
        'summary': {
            'total_beds': total_beds,
            'occupied_beds': occupied_beds,
            'available_beds': available_beds,
            'occupancy_rate': occupancy_rate,
        },
    })


@csrf_exempt
def bed_admissions_view(request):
    """Manage hospital bed requests, admissions, clinical notes, and discharges across roles."""
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)

    if request.method == 'GET':
        claims = verify_auth_token(request)
        patient_id = request.GET.get('patient_id') or request.GET.get('user_id')
        doctor_id = request.GET.get('doctor_id')
        department_id = request.GET.get('department_id')
        status_filter = (request.GET.get('status') or '').strip()

        if claims and claims.get('role') == 'patient':
            target_owner = patient_id or claims.get('user_id')
            auth_err = require_auth_if_enabled(request, owner_user_id=target_owner)
            if auth_err:
                return auth_err
            patient_id = str(claims.get('user_id'))
        elif patient_id:
            auth_err = require_auth_if_enabled(request, owner_user_id=patient_id)
            if auth_err:
                return auth_err
        else:
            auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'])
            if auth_err:
                return auth_err

        qs = BedAdmission.objects.select_related('patient', 'department', 'attending_doctor').order_by('-created_at')
        if patient_id:
            try:
                qs = qs.filter(patient_id=int(patient_id))
            except (TypeError, ValueError):
                return JsonResponse({'success': False, 'message': 'Invalid patient_id'}, status=400)
        if doctor_id:
            try:
                did = int(doctor_id)
                qs = qs.filter(Q(attending_doctor_id=did) | Q(attending_doctor__user_id=did))
            except (TypeError, ValueError):
                return JsonResponse({'success': False, 'message': 'Invalid doctor_id'}, status=400)
        if department_id:
            try:
                qs = qs.filter(department_id=int(department_id))
            except (TypeError, ValueError):
                return JsonResponse({'success': False, 'message': 'Invalid department_id'}, status=400)
        if status_filter and status_filter != 'all':
            qs = qs.filter(status=status_filter)

        return JsonResponse({
            'success': True,
            'admissions': [_serialize_bed_admission(a) for a in qs],
        })

    if request.method == 'POST':
        data = get_request_data(request)
        claims = verify_auth_token(request)
        actor_role = claims.get('role') if claims else (data.get('requested_by_role') or 'patient').strip().lower()
        if actor_role not in ('patient', 'doctor', 'admin'):
            actor_role = 'patient'

        department_id = data.get('department_id')
        if not department_id:
            return JsonResponse({'success': False, 'message': 'department_id is required'}, status=400)
        try:
            dept = HospitalDepartment.objects.select_related('head_doctor', 'head_doctor__user').filter(id=int(department_id)).first()
        except (TypeError, ValueError):
            dept = None
        if not dept:
            return JsonResponse({'success': False, 'message': 'Hospital department not found'}, status=404)

        raw_patient_id = data.get('patient_id') or data.get('user_id')
        if not raw_patient_id and claims and claims.get('role') == 'patient':
            raw_patient_id = claims.get('user_id')
        if not raw_patient_id:
            return JsonResponse({'success': False, 'message': 'patient_id is required'}, status=400)
        try:
            patient = User.objects.filter(id=int(raw_patient_id)).first()
        except (TypeError, ValueError):
            patient = None
        if not patient:
            return JsonResponse({'success': False, 'message': 'Patient not found'}, status=404)

        if actor_role == 'patient':
            auth_err = require_auth_if_enabled(request, owner_user_id=patient.id)
        elif actor_role == 'doctor':
            auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'])
        else:
            auth_err = require_auth_if_enabled(request, allowed_roles=['admin'])
        if auth_err:
            return auth_err

        if BedAdmission.objects.filter(
            patient=patient,
            status__in=['requested', 'admitted', 'discharge_requested'],
        ).exists():
            return JsonResponse(
                {'success': False, 'message': 'Patient already has an active bed request or admission.'},
                status=409,
            )

        attending_doctor = None
        doc_id_raw = data.get('doctor_id') or data.get('attending_doctor_id')
        if doc_id_raw:
            try:
                did = int(doc_id_raw)
                attending_doctor = Doctor.objects.select_related('user').filter(Q(id=did) | Q(user_id=did)).first()
            except (TypeError, ValueError):
                attending_doctor = None
        if not attending_doctor:
            attending_doctor = dept.head_doctor

        urgency = (data.get('urgency') or 'routine').strip().lower()
        if urgency not in ('routine', 'urgent', 'emergency'):
            urgency = 'routine'

        reason = (data.get('reason') or '').strip()
        clinical_notes = (data.get('clinical_notes') or '').strip()
        admin_notes = (data.get('admin_notes') or '').strip()
        admission_code = f"BED-{timezone.now().strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
        admit_immediately = str(data.get('admit_immediately', 'true')).strip().lower() not in ('false', '0', 'no')
        patient_name = f"{patient.first_name} {patient.last_name}".strip() or patient.email

        if actor_role == 'admin' and admit_immediately:
            with transaction.atomic():
                dept_locked = HospitalDepartment.objects.select_for_update().get(id=dept.id)
                if dept_locked.occupied_beds >= dept_locked.total_beds:
                    return JsonResponse(
                        {'success': False, 'message': 'No available beds in this department'},
                        status=400,
                    )
                dept_locked.occupied_beds += 1
                dept_locked.save(update_fields=['occupied_beds'])
                bed_number = (data.get('bed_number') or '').strip() or _generate_bed_number(dept_locked)
                adm = BedAdmission.objects.create(
                    admission_code=admission_code,
                    patient=patient,
                    department=dept_locked,
                    attending_doctor=attending_doctor,
                    requested_by_role='admin',
                    bed_number=bed_number,
                    urgency=urgency,
                    status='admitted',
                    reason=reason,
                    clinical_notes=clinical_notes,
                    admin_notes=admin_notes,
                    admitted_at=timezone.now(),
                )

            Notification.objects.create(
                user=patient,
                title='Hospital Bed Assigned',
                message=f"You have been admitted to {dept.name} (Bed {adm.bed_number}). Admission code: {adm.admission_code}.",
                type='system',
                link='/hospital-beds',
            )
            if attending_doctor and attending_doctor.user:
                Notification.objects.create(
                    user=attending_doctor.user,
                    title='New Inpatient Admitted',
                    message=f"{patient_name} was admitted to {dept.name} (Bed {adm.bed_number}).",
                    type='system',
                    link='/doctor/beds',
                )
            AuditLog.objects.create(
                action='BED_ADMITTED',
                actor='Hospital Admin',
                details=f"Directly admitted {patient_name} to {dept.name} ({adm.bed_number}, {adm.admission_code}).",
            )
        else:
            adm = BedAdmission.objects.create(
                admission_code=admission_code,
                patient=patient,
                department=dept,
                attending_doctor=attending_doctor,
                requested_by_role=actor_role,
                urgency=urgency,
                status='requested',
                reason=reason,
                clinical_notes=clinical_notes,
                admin_notes=admin_notes,
            )
            _notify_admins(
                title=f"New Bed Request ({urgency.upper()})",
                message=f"{patient_name} requested a bed in {dept.name} ({adm.admission_code}, requested by {actor_role}).",
                link='/admin/hospital-erp',
            )
            if actor_role == 'doctor':
                Notification.objects.create(
                    user=patient,
                    title='Doctor Recommended Admission',
                    message=f"Your physician recommended a bed in {dept.name} ({adm.admission_code}). Awaiting hospital desk assignment.",
                    type='system',
                    link='/hospital-beds',
                )
            elif actor_role == 'patient' and attending_doctor and attending_doctor.user:
                Notification.objects.create(
                    user=attending_doctor.user,
                    title='Patient Requested Ward Bed',
                    message=f"{patient_name} submitted a {urgency} bed request for {dept.name} ({adm.admission_code}).",
                    type='system',
                    link='/doctor/beds',
                )
            AuditLog.objects.create(
                action='BED_REQUESTED',
                actor=f"{actor_role.title()} ({patient_name})",
                details=f"Requested {urgency} bed in {dept.name} ({adm.admission_code}).",
            )

        adm = BedAdmission.objects.select_related('patient', 'department', 'attending_doctor').get(id=adm.id)
        return JsonResponse({'success': True, 'admission': _serialize_bed_admission(adm)}, status=201)

    if request.method == 'PATCH':
        data = get_request_data(request)
        adm_id = data.get('id') or data.get('admission_id')
        action = (data.get('action') or '').strip().lower()
        if not adm_id or not action:
            return JsonResponse({'success': False, 'message': 'admission id and action are required'}, status=400)

        try:
            adm = BedAdmission.objects.select_related(
                'patient', 'department', 'attending_doctor', 'attending_doctor__user'
            ).filter(id=int(adm_id)).first()
        except (TypeError, ValueError):
            adm = None
        if not adm:
            return JsonResponse({'success': False, 'message': 'Bed admission record not found'}, status=404)

        claims = verify_auth_token(request)
        actor_role = claims.get('role') if claims else (data.get('actor_role') or '').strip().lower()
        patient_name = f"{adm.patient.first_name} {adm.patient.last_name}".strip() or adm.patient.email

        if action == 'admit':
            auth_err = require_auth_if_enabled(request, allowed_roles=['admin'])
            if auth_err:
                return auth_err
            if adm.status != 'requested':
                return JsonResponse({'success': False, 'message': 'Only requested admissions can be approved.'}, status=400)

            with transaction.atomic():
                dept_locked = HospitalDepartment.objects.select_for_update().get(id=adm.department_id)
                if dept_locked.occupied_beds >= dept_locked.total_beds:
                    return JsonResponse({'success': False, 'message': 'No available beds in this department'}, status=400)
                dept_locked.occupied_beds += 1
                dept_locked.save(update_fields=['occupied_beds'])
                adm.bed_number = (data.get('bed_number') or '').strip() or _generate_bed_number(dept_locked)
                doc_id_raw = data.get('attending_doctor_id') or data.get('doctor_id')
                if doc_id_raw:
                    try:
                        did = int(doc_id_raw)
                        doc_obj = Doctor.objects.select_related('user').filter(Q(id=did) | Q(user_id=did)).first()
                        if doc_obj:
                            adm.attending_doctor = doc_obj
                    except (TypeError, ValueError):
                        pass
                if 'admin_notes' in data:
                    adm.admin_notes = (data.get('admin_notes') or '').strip()
                adm.status = 'admitted'
                adm.admitted_at = timezone.now()
                adm.save()

            Notification.objects.create(
                user=adm.patient,
                title='Bed Request Approved',
                message=f"You have been assigned Bed {adm.bed_number} in {adm.department.name} ({adm.admission_code}).",
                type='system',
                link='/hospital-beds',
            )
            if adm.attending_doctor and adm.attending_doctor.user:
                Notification.objects.create(
                    user=adm.attending_doctor.user,
                    title='Patient Admitted to Ward',
                    message=f"{patient_name} admitted to {adm.department.name}, Bed {adm.bed_number} ({adm.admission_code}).",
                    type='system',
                    link='/doctor/beds',
                )
            AuditLog.objects.create(
                action='BED_ADMITTED',
                actor='Hospital Admin',
                details=f"Approved {adm.admission_code} for {patient_name}: {adm.department.name} Bed {adm.bed_number}.",
            )

        elif action == 'request_discharge':
            auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'])
            if auth_err:
                return auth_err
            if adm.status != 'admitted':
                return JsonResponse({'success': False, 'message': 'Only admitted patients can be cleared for discharge.'}, status=400)
            if 'clinical_notes' in data:
                adm.clinical_notes = (data.get('clinical_notes') or '').strip()
            adm.status = 'discharge_requested'
            adm.save()

            _notify_admins(
                title='Discharge Clearance Submitted',
                message=f"Doctor cleared {patient_name} ({adm.department.name}, Bed {adm.bed_number or 'N/A'}) for discharge.",
                link='/admin/hospital-erp',
            )
            Notification.objects.create(
                user=adm.patient,
                title='Cleared for Discharge',
                message=f"Your attending doctor cleared you for discharge from {adm.department.name}. Hospital desk will finalize shortly.",
                type='system',
                link='/hospital-beds',
            )
            AuditLog.objects.create(
                action='BED_DISCHARGE_REQUESTED',
                actor='Doctor' if actor_role != 'admin' else 'Hospital Admin',
                details=f"Cleared {adm.admission_code} ({patient_name}) for discharge.",
            )

        elif action == 'update_notes':
            auth_err = require_auth_if_enabled(request, allowed_roles=['doctor', 'admin'])
            if auth_err:
                return auth_err
            if 'clinical_notes' in data:
                adm.clinical_notes = (data.get('clinical_notes') or '').strip()
            if 'admin_notes' in data:
                adm.admin_notes = (data.get('admin_notes') or '').strip()
            adm.save()

        elif action == 'discharge':
            auth_err = require_auth_if_enabled(request, allowed_roles=['admin'])
            if auth_err:
                return auth_err
            if adm.status not in ('admitted', 'discharge_requested'):
                return JsonResponse({'success': False, 'message': 'Only admitted patients can be discharged.'}, status=400)

            with transaction.atomic():
                dept_locked = HospitalDepartment.objects.select_for_update().get(id=adm.department_id)
                dept_locked.occupied_beds = max(0, dept_locked.occupied_beds - 1)
                dept_locked.save(update_fields=['occupied_beds'])
                if 'admin_notes' in data:
                    adm.admin_notes = (data.get('admin_notes') or '').strip()
                adm.status = 'discharged'
                adm.discharged_at = timezone.now()
                adm.save()

            Notification.objects.create(
                user=adm.patient,
                title='Discharged from Hospital',
                message=f"Your discharge from {adm.department.name} ({adm.admission_code}) is complete.",
                type='system',
                link='/hospital-beds',
            )
            if adm.attending_doctor and adm.attending_doctor.user:
                Notification.objects.create(
                    user=adm.attending_doctor.user,
                    title='Inpatient Discharged',
                    message=f"{patient_name} was discharged from {adm.department.name} ({adm.admission_code}).",
                    type='system',
                    link='/doctor/beds',
                )
            AuditLog.objects.create(
                action='BED_DISCHARGED',
                actor='Hospital Admin',
                details=f"Discharged {patient_name} from {adm.department.name} ({adm.admission_code}, Bed {adm.bed_number}).",
            )

        elif action == 'cancel':
            auth_err = require_auth_if_enabled(request, owner_user_id=adm.patient_id)
            if auth_err:
                return auth_err
            if adm.status != 'requested':
                return JsonResponse({'success': False, 'message': 'Only pending bed requests can be cancelled.'}, status=400)
            if 'admin_notes' in data:
                adm.admin_notes = (data.get('admin_notes') or '').strip()
            adm.status = 'cancelled'
            adm.save()

            if actor_role in ('admin', 'doctor'):
                Notification.objects.create(
                    user=adm.patient,
                    title='Bed Request Cancelled',
                    message=f"Your bed request {adm.admission_code} for {adm.department.name} was cancelled.",
                    type='system',
                    link='/hospital-beds',
                )
            else:
                _notify_admins(
                    title='Bed Request Cancelled by Patient',
                    message=f"{patient_name} cancelled bed request {adm.admission_code} for {adm.department.name}.",
                    link='/admin/hospital-erp',
                )
            AuditLog.objects.create(
                action='BED_CANCELLED',
                actor=actor_role.title() if actor_role else 'User',
                details=f"Cancelled bed request {adm.admission_code} for {patient_name}.",
            )

        else:
            return JsonResponse({'success': False, 'message': f'Unsupported action: {action}'}, status=400)

        adm = BedAdmission.objects.select_related('patient', 'department', 'attending_doctor').get(id=adm.id)
        return JsonResponse({'success': True, 'admission': _serialize_bed_admission(adm)})

    return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

