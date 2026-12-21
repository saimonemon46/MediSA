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

