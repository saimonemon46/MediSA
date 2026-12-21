import re
import uuid
from datetime import datetime, time, timedelta
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.utils import timezone

from .models import (
    Appointment,
    AppointmentEvent,
    AuditLog,
    ClinicalReport,
    DoctorAvailability,
    FamilyMember,
    Invoice,
    LabOrder,
    MedicalDocument,
    MedicationLog,
    MedicationSchedule,
    Notification,
    PatientVital,
    Prescription,
    TriageReport,
)

ACTIVE_SLOT_STATUSES = ('pending', 'confirmed', 'rescheduled')
MAX_PATIENT_RESCHEDULES = 2

DAY_NAMES = {
    0: 'Monday',
    1: 'Tuesday',
    2: 'Wednesday',
    3: 'Thursday',
    4: 'Friday',
    5: 'Saturday',
    6: 'Sunday',
}

DAY_SHORT = {
    0: 'Mon',
    1: 'Tue',
    2: 'Wed',
    3: 'Thu',
    4: 'Fri',
    5: 'Sat',
    6: 'Sun',
}

# Bangladesh clinical week order: Sunday through Saturday
BD_WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5]


def _fmt_time_12h(t):
    return t.strftime('%I:%M %p').lstrip('0')


def parse_appointment_datetime(raw_value):
    """Parse an ISO date/datetime string into a timezone-aware datetime."""
    if isinstance(raw_value, datetime):
        dt = raw_value
    else:
        text = str(raw_value or '').strip()
        if not text:
            raise ValueError('appointment_date is required')
        if text.endswith('Z'):
            text = text[:-1] + '+00:00'
        try:
            dt = datetime.fromisoformat(text)
        except ValueError:
            dt = None
            for fmt in ('%Y-%m-%d %H:%M:%S', '%Y-%m-%d %H:%M', '%Y-%m-%dT%H:%M'):
                try:
                    dt = datetime.strptime(text, fmt)
                    break
                except ValueError:
                    continue
            if dt is None:
                raise ValueError(f'Invalid appointment_date format: {raw_value}')

    tz = timezone.get_current_timezone()
    if timezone.is_naive(dt):
        dt = timezone.make_aware(dt, tz)
    else:
        dt = dt.astimezone(tz)
    return dt.replace(second=0, microsecond=0)


def parse_date_param(raw_value):
    """Parse YYYY-MM-DD into a date object."""
    text = str(raw_value or '').strip()
    if not text:
        return timezone.localdate()
    return datetime.strptime(text[:10], '%Y-%m-%d').date()


def serialize_schedule(sched):
    return {
        'id': sched.id,
        'day_of_week': sched.day_of_week,
        'day_name': DAY_NAMES.get(sched.day_of_week, 'Day'),
        'day_short': DAY_SHORT.get(sched.day_of_week, 'Day'),
        'start_time': sched.start_time.strftime('%H:%M'),
        'end_time': sched.end_time.strftime('%H:%M'),
        'start_label': _fmt_time_12h(sched.start_time),
        'end_label': _fmt_time_12h(sched.end_time),
        'slot_duration_mins': sched.slot_duration_mins,
        'chamber_name': sched.chamber_name or '',
        'is_active': sched.is_active,
    }


def format_doctor_availability_summary(doctor):
    """Build a human-readable availability summary from active schedules and persist on Doctor."""
    active = list(doctor.schedules.filter(is_active=True))
    if not active:
        return doctor.availability or 'Schedule by request'

    order_idx = {d: i for i, d in enumerate(BD_WEEK_ORDER)}
    active.sort(key=lambda s: (order_idx.get(s.day_of_week, s.day_of_week), s.start_time))

    groups = []
    for sched in active:
        window = (sched.start_time, sched.end_time)
        idx = order_idx.get(sched.day_of_week, sched.day_of_week)
        if (
            groups
            and groups[-1]['window'] == window
            and groups[-1]['last_idx'] + 1 == idx
        ):
            groups[-1]['days'].append(sched.day_of_week)
            groups[-1]['last_idx'] = idx
        else:
            groups.append({'window': window, 'days': [sched.day_of_week], 'last_idx': idx})

    parts = []
    for g in groups:
        days = g['days']
        if len(days) == 1:
            day_label = DAY_SHORT[days[0]]
        elif len(days) == 2:
            day_label = f"{DAY_SHORT[days[0]]}, {DAY_SHORT[days[1]]}"
        else:
            day_label = f"{DAY_SHORT[days[0]]}-{DAY_SHORT[days[-1]]}"
        start_t, end_t = g['window']
        parts.append(f"{day_label} {_fmt_time_12h(start_t)} - {_fmt_time_12h(end_t)}")

    summary = '; '.join(parts)
    if doctor.availability != summary:
        doctor.availability = summary
        doctor.save(update_fields=['availability'])
    return summary


def _booked_intervals_for_date(doctor, target_date, exclude_appointment_id=None):
    tz = timezone.get_current_timezone()
    day_start = timezone.make_aware(datetime.combine(target_date, time.min), tz)
    day_end = day_start + timedelta(days=1)
    qs = Appointment.objects.filter(
        doctor=doctor,
        status__in=ACTIVE_SLOT_STATUSES,
        appointment_date__gte=day_start,
        appointment_date__lt=day_end,
    )
    if exclude_appointment_id is not None:
        qs = qs.exclude(id=int(exclude_appointment_id))

    intervals = []
    for appt in qs:
        start_dt = timezone.localtime(appt.appointment_date, tz) if timezone.is_aware(appt.appointment_date) else timezone.make_aware(appt.appointment_date, tz)
        dur = appt.duration_mins or 30
        intervals.append((start_dt, start_dt + timedelta(minutes=dur)))
    return intervals


def _slots_for_single_date(doctor, target_date, active_schedules, now, exclude_appointment_id=None):
    tz = timezone.get_current_timezone()
    day_scheds = [s for s in active_schedules if s.day_of_week == target_date.weekday()]
    if not day_scheds:
        return []

    booked_intervals = _booked_intervals_for_date(doctor, target_date, exclude_appointment_id=exclude_appointment_id)
    slots = []

    for sched in sorted(day_scheds, key=lambda s: s.start_time):
        slot_start = timezone.make_aware(datetime.combine(target_date, sched.start_time), tz)
        window_end = timezone.make_aware(datetime.combine(target_date, sched.end_time), tz)
        step = timedelta(minutes=sched.slot_duration_mins or 30)

        while slot_start + step <= window_end:
            slot_end = slot_start + step
            is_booked = any(b_start < slot_end and b_end > slot_start for b_start, b_end in booked_intervals)
            is_past = slot_start <= now
            reason = 'booked' if is_booked else ('past' if is_past else None)
            slots.append({
                'time': slot_start.strftime('%H:%M'),
                'label': _fmt_time_12h(slot_start.time()),
                'end_label': _fmt_time_12h(slot_end.time()),
                'datetime': slot_start.strftime('%Y-%m-%dT%H:%M'),
                'duration_mins': sched.slot_duration_mins or 30,
                'chamber_name': sched.chamber_name or doctor.hospital or '',
                'available': not is_booked and not is_past,
                'reason': reason,
            })
            slot_start = slot_end

    return slots


def get_doctor_slots_for_date(doctor, target_date, exclude_appointment_id=None):
    """Return available slots for target_date plus upcoming open dates and weekly schedules."""
    active_schedules = list(doctor.schedules.filter(is_active=True).order_by('day_of_week', 'start_time'))
    now = timezone.now()
    today = timezone.localdate()

    slots = _slots_for_single_date(
        doctor,
        target_date,
        active_schedules,
        now,
        exclude_appointment_id=exclude_appointment_id,
    )

    next_available_dates = []
    if active_schedules:
        for offset in range(0, 21):
            candidate = today + timedelta(days=offset)
            day_slots = _slots_for_single_date(
                doctor,
                candidate,
                active_schedules,
                now,
                exclude_appointment_id=exclude_appointment_id,
            )
            open_count = sum(1 for s in day_slots if s['available'])
            if open_count > 0:
                next_available_dates.append({
                    'date': candidate.isoformat(),
                    'label': candidate.strftime('%a, %b %d'),
                    'open_slots': open_count,
                })
                if len(next_available_dates) >= 7:
                    break

    return {
        'doctor_id': doctor.id,
        'doctor_name': doctor.doctor_name,
        'specialization': doctor.specialization,
        'consultation_fee': str(doctor.consultation_fee),
        'availability_summary': doctor.availability or format_doctor_availability_summary(doctor),
        'date': target_date.isoformat(),
        'day_name': DAY_NAMES.get(target_date.weekday(), ''),
        'has_structured_schedule': bool(active_schedules),
        'schedules': [serialize_schedule(s) for s in active_schedules],
        'slots': slots,
        'open_slots_count': sum(1 for s in slots if s['available']),
        'next_available_dates': next_available_dates,
    }


def validate_appointment_slot(doctor, appt_dt, exclude_appointment_id=None):
    """Validate chamber schedule hours and prevent double-booking.

    Returns (is_valid: bool, duration_mins: int, error_message: str|None, status_code: int).
    """
    active_schedules = list(doctor.schedules.filter(is_active=True).order_by('day_of_week', 'start_time'))
    tz = timezone.get_current_timezone()
    local_dt = timezone.localtime(appt_dt, tz) if timezone.is_aware(appt_dt) else timezone.make_aware(appt_dt, tz)

    if not active_schedules:
        if local_dt > timezone.now():
            slot_end = local_dt + timedelta(minutes=30)
            booked_intervals = _booked_intervals_for_date(
                doctor,
                local_dt.date(),
                exclude_appointment_id=exclude_appointment_id,
            )
            if any(b_start < slot_end and b_end > local_dt for b_start, b_end in booked_intervals):
                return (
                    False,
                    30,
                    "This time slot is already booked. Please choose another available time.",
                    409,
                )
        return True, 30, None, 200

    day_scheds = [s for s in active_schedules if s.day_of_week == local_dt.weekday()]

    if not day_scheds:
        summary = doctor.availability or format_doctor_availability_summary(doctor)
        return (
            False,
            30,
            f"{doctor.doctor_name} is not available on {local_dt.strftime('%A')}. Available hours: {summary}.",
            400,
        )

    req_mins = local_dt.hour * 60 + local_dt.minute
    matched_sched = None
    for s in day_scheds:
        dur = s.slot_duration_mins or 30
        start_mins = s.start_time.hour * 60 + s.start_time.minute
        end_mins = s.end_time.hour * 60 + s.end_time.minute
        if start_mins <= req_mins and req_mins + dur <= end_mins and (req_mins - start_mins) % dur == 0:
            matched_sched = s
            break

    if not matched_sched:
        windows = ', '.join(
            f"{_fmt_time_12h(s.start_time)} - {_fmt_time_12h(s.end_time)} ({s.slot_duration_mins}-min slots)"
            for s in day_scheds
        )
        return (
            False,
            day_scheds[0].slot_duration_mins or 30,
            f"Selected time is outside chamber hours on {local_dt.strftime('%A')} ({windows}).",
            400,
        )

    slot_dur = matched_sched.slot_duration_mins or 30
    slot_end = local_dt + timedelta(minutes=slot_dur)
    booked_intervals = _booked_intervals_for_date(
        doctor,
        local_dt.date(),
        exclude_appointment_id=exclude_appointment_id,
    )
    if any(b_start < slot_end and b_end > local_dt for b_start, b_end in booked_intervals):
        return (
            False,
            slot_dur,
            "This time slot is already booked. Please choose another available slot.",
            409,
        )

    return True, slot_dur, None, 200


def calculate_refund_policy(appointment, actor_role='patient', now=None):
    """Compute real-life tiered cancellation refund policy."""
    now = now or timezone.now()
    fee = Decimal(str(appointment.fee_amount or appointment.doctor.consultation_fee or '0.00')).quantize(Decimal('0.01'))

    if appointment.payment_status != 'paid':
        return {
            'eligible': False,
            'refund_percent': 0,
            'refund_amount': Decimal('0.00'),
            'refund_status': 'none',
            'policy_note': 'No payment collected; pending invoice will be cancelled.',
        }

    if actor_role in ('doctor', 'admin'):
        return {
            'eligible': True,
            'refund_percent': 100,
            'refund_amount': fee,
            'refund_status': 'processed',
            'policy_note': 'Full 100% refund — cancelled by provider/clinic.',
        }

    hours_until = (appointment.appointment_date - now).total_seconds() / 3600.0
    if hours_until >= 24.0:
        return {
            'eligible': True,
            'refund_percent': 100,
            'refund_amount': fee,
            'refund_status': 'processed',
            'policy_note': 'Full 100% refund (cancelled 24+ hours before appointment).',
        }
    if hours_until >= 2.0:
        half_fee = (fee * Decimal('0.50')).quantize(Decimal('0.01'))
        return {
            'eligible': True,
            'refund_percent': 50,
            'refund_amount': half_fee,
            'refund_status': 'partial',
            'policy_note': '50% partial refund (cancelled between 2 and 24 hours before appointment).',
        }
    return {
        'eligible': False,
        'refund_percent': 0,
        'refund_amount': Decimal('0.00'),
        'refund_status': 'ineligible',
        'policy_note': 'Non-refundable (cancelled less than 2 hours before appointment).',
    }


def record_appointment_event(appointment, event_type, actor_role='system', actor_name=None, details='', metadata=None):
    return AppointmentEvent.objects.create(
        appointment=appointment,
        event_type=event_type,
        actor_role=actor_role or 'system',
        actor_name=actor_name or '',
        details=details,
        metadata=metadata or {},
    )


@transaction.atomic
def pay_appointment_fee(appointment, payment_method='bKash', actor_role='patient', actor_name=None, transaction_ref=None):
    """Collect consultation fee, settle linked Invoice, auto-confirm pending appointment."""
    appt = Appointment.objects.select_for_update().select_related('doctor', 'user').get(pk=appointment.pk)

    if appt.status in ('cancelled', 'completed', 'no_show'):
        return False, f"Cannot pay fee for a {appt.status} appointment.", 400, None

    if appt.doctor.verification_tier == 'directory_unclaimed' and appt.status == 'pending':
        return (
            False,
            'Upfront payment is disabled for unverified directory doctors until the clinic confirms your slot.',
            400,
            None,
        )

    if appt.payment_status == 'paid':
        return False, 'Consultation fee has already been paid for this appointment.', 400, None

    method = ((payment_method or 'bKash').strip() or 'bKash')[:40]
    clean_method = re.sub(r'[^A-Z0-9]', '', method.upper())[:8] or 'PAY'
    now = timezone.now()
    txn_ref = (transaction_ref or '').strip() or f"TXN-{clean_method}-{now.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
    fee = Decimal(str(appt.fee_amount or appt.doctor.consultation_fee or '500.00')).quantize(Decimal('0.01'))

    inv = appt.invoices.order_by('-created_at').first()
    if not inv:
        inv = Invoice.objects.create(
            invoice_id=f"INV-{now.strftime('%Y%m%d')}-{uuid.uuid4().hex[:5].upper()}",
            patient=appt.user,
            doctor=appt.doctor,
            appointment=appt,
            service_type=f"{appt.doctor.specialization} Consultation ({appt.doctor.doctor_name})",
            amount=fee,
            currency='BDT',
            status='pending',
        )

    inv.status = 'paid'
    inv.payment_method = method
    inv.transaction_ref = txn_ref
    inv.paid_at = now
    inv.save()

    appt.fee_amount = fee
    appt.payment_status = 'paid'
    auto_confirmed = False
    if appt.status == 'pending':
        appt.status = 'confirmed'
        auto_confirmed = True
    appt.save()

    payer_label = actor_name or f"{appt.user.first_name} {appt.user.last_name}"
    record_appointment_event(
        appt,
        'paid',
        actor_role=actor_role,
        actor_name=payer_label,
        details=f"Paid ৳{fee} BDT via {method} (Ref: {txn_ref}).",
        metadata={'invoice_id': inv.invoice_id, 'payment_method': method, 'transaction_ref': txn_ref, 'amount': str(fee)},
    )
    if auto_confirmed:
        record_appointment_event(
            appt,
            'confirmed',
            actor_role='system',
            actor_name='MediSA Billing',
            details='Appointment automatically confirmed upon fee payment.',
        )

    Notification.objects.create(
        user=appt.user,
        title='Payment Confirmed & Receipt Issued',
        message=(
            f"Paid ৳{fee} BDT via {method} for {appt.doctor.doctor_name} "
            f"({appt.appointment_date.strftime('%b %d, %Y %I:%M %p')}). Ref: {txn_ref}."
        ),
        type='appointment',
        link='/appointments',
    )
    if appt.doctor.user:
        Notification.objects.create(
            user=appt.doctor.user,
            title='Paid Consultation Confirmed',
            message=(
                f"{appt.user.first_name} {appt.user.last_name} paid consultation fee (৳{fee} BDT) "
                f"for {appt.appointment_date.strftime('%b %d, %Y %I:%M %p')}."
            ),
            type='appointment',
            link='/doctor/appointments',
        )

    AuditLog.objects.create(
        action='APPOINTMENT_FEE_PAID',
        actor=payer_label,
        details=f"Appointment #{appt.id} paid ৳{fee} BDT via {method} ({txn_ref}), Invoice {inv.invoice_id}.",
    )

    return True, 'Payment completed successfully.', 200, inv


@transaction.atomic
def reschedule_appointment(appointment, new_dt, actor_role='patient', actor_name=None, reason=''):
    """Reschedule appointment to a valid open slot while preserving existing payment/invoice."""
    appt = Appointment.objects.select_for_update().select_related('doctor', 'user').get(pk=appointment.pk)

    if appt.status in ('cancelled', 'completed', 'no_show'):
        return False, f"Cannot reschedule a {appt.status} appointment.", 400

    if actor_role == 'patient' and appt.reschedule_count >= MAX_PATIENT_RESCHEDULES:
        return (
            False,
            f"Maximum patient reschedule limit ({MAX_PATIENT_RESCHEDULES}) reached. Please cancel or contact clinic.",
            400,
        )

    if new_dt == appt.appointment_date:
        return False, 'Please choose a different date or time slot to reschedule.', 400

    valid, slot_dur, err_msg, code = validate_appointment_slot(
        appt.doctor,
        new_dt,
        exclude_appointment_id=appt.id,
    )
    if not valid:
        return False, err_msg, code

    old_dt = appt.appointment_date
    appt.rescheduled_from = old_dt
    appt.appointment_date = new_dt
    appt.duration_mins = slot_dur
    appt.reschedule_count += 1
    appt.status = 'rescheduled'
    appt.save()

    actor_label = actor_name or (appt.doctor.doctor_name if actor_role == 'doctor' else f"{appt.user.first_name} {appt.user.last_name}")
    reason_text = (reason or '').strip()
    detail_msg = (
        f"Rescheduled from {old_dt.strftime('%b %d, %Y %I:%M %p')} to "
        f"{new_dt.strftime('%b %d, %Y %I:%M %p')}."
    )
    if reason_text:
        detail_msg += f" Reason: {reason_text}"

    record_appointment_event(
        appt,
        'rescheduled',
        actor_role=actor_role,
        actor_name=actor_label,
        details=detail_msg,
        metadata={
            'from': old_dt.isoformat(),
            'to': new_dt.isoformat(),
            'reason': reason_text,
            'reschedule_count': appt.reschedule_count,
        },
    )

    Notification.objects.create(
        user=appt.user,
        title='Appointment Rescheduled',
        message=f"Appointment #{appt.id} with {appt.doctor.doctor_name} moved to {new_dt.strftime('%b %d, %Y %I:%M %p')}.",
        type='appointment',
        link='/appointments',
    )
    if appt.doctor.user:
        Notification.objects.create(
            user=appt.doctor.user,
            title='Appointment Rescheduled',
            message=f"{appt.user.first_name} {appt.user.last_name}'s consultation moved to {new_dt.strftime('%b %d, %Y %I:%M %p')}.",
            type='appointment',
            link='/doctor/appointments',
        )

    AuditLog.objects.create(
        action='APPOINTMENT_RESCHEDULED',
        actor=actor_label,
        details=f"Appointment #{appt.id} moved from {old_dt.isoformat()} to {new_dt.isoformat()} ({reason_text or 'no reason'}).",
    )

    return True, detail_msg, 200


@transaction.atomic
def cancel_appointment(appointment, actor_role='patient', actor_name=None, reason=''):
    """Cancel an appointment and apply tiered refund policy to appointment and invoice."""
    appt = Appointment.objects.select_for_update().select_related('doctor', 'user').get(pk=appointment.pk)

    if appt.status in ('cancelled', 'completed'):
        return False, f"Appointment is already {appt.status}.", 400, None

    now = timezone.now()
    was_paid = appt.payment_status == 'paid'
    policy = calculate_refund_policy(appt, actor_role=actor_role, now=now)
    reason_text = (reason or '').strip()

    appt.status = 'cancelled'
    appt.cancelled_by = actor_role
    appt.cancellation_reason = reason_text
    appt.cancelled_at = now
    appt.refund_amount = policy['refund_amount']
    appt.refund_status = policy['refund_status']

    if policy['refund_amount'] > Decimal('0.00'):
        appt.refunded_at = now
        appt.payment_status = 'refunded' if policy['refund_percent'] == 100 else 'partial_refund'
    appt.save()

    inv = appt.invoices.order_by('-created_at').first()
    if inv:
        if not was_paid:
            inv.status = 'cancelled'
            inv.refund_reason = reason_text or policy['policy_note']
            inv.save()
        elif policy['refund_percent'] == 100:
            inv.status = 'refunded'
            inv.refund_amount = policy['refund_amount']
            inv.refund_reason = reason_text or policy['policy_note']
            inv.refunded_at = now
            inv.save()
        elif policy['refund_percent'] > 0:
            inv.status = 'partially_refunded'
            inv.refund_amount = policy['refund_amount']
            inv.refund_reason = reason_text or policy['policy_note']
            inv.refunded_at = now
            inv.save()

    actor_label = actor_name or (appt.doctor.doctor_name if actor_role == 'doctor' else f"{appt.user.first_name} {appt.user.last_name}")
    cancel_detail = f"Cancelled by {actor_role}." + (f" Reason: {reason_text}" if reason_text else '')
    record_appointment_event(
        appt,
        'cancelled',
        actor_role=actor_role,
        actor_name=actor_label,
        details=cancel_detail,
        metadata={'cancelled_by': actor_role, 'reason': reason_text, 'policy_note': policy['policy_note']},
    )

    if policy['refund_amount'] > Decimal('0.00'):
        record_appointment_event(
            appt,
            'refunded',
            actor_role='system',
            actor_name='MediSA Billing',
            details=f"Refunded ৳{policy['refund_amount']} BDT ({policy['refund_percent']}%): {policy['policy_note']}",
            metadata={
                'refund_percent': policy['refund_percent'],
                'refund_amount': str(policy['refund_amount']),
                'refund_status': policy['refund_status'],
            },
        )

    refund_summary = (
        f" Refund of ৳{policy['refund_amount']} BDT ({policy['refund_percent']}%) processed."
        if policy['refund_amount'] > Decimal('0.00')
        else f" {policy['policy_note']}"
    )
    Notification.objects.create(
        user=appt.user,
        title='Appointment Cancelled',
        message=f"Appointment #{appt.id} with {appt.doctor.doctor_name} has been cancelled.{refund_summary}",
        type='appointment',
        link='/appointments',
    )
    if appt.doctor.user:
        Notification.objects.create(
            user=appt.doctor.user,
            title='Appointment Cancelled',
            message=f"Appointment #{appt.id} ({appt.user.first_name} {appt.user.last_name}) was cancelled by {actor_role}.",
            type='appointment',
            link='/doctor/appointments',
        )

    AuditLog.objects.create(
        action='APPOINTMENT_CANCELLED',
        actor=actor_label,
        details=f"Appointment #{appt.id} cancelled by {actor_role}. {policy['policy_note']} Refund: ৳{policy['refund_amount']}.",
    )

    return True, f"Appointment cancelled.{refund_summary}", 200, policy


@transaction.atomic
def confirm_appointment(appointment, actor_role='admin', actor_name=None, new_dt=None, fee_amount=None, note=''):
    """Confirm a pending/rescheduled appointment (including directory slot requests), optionally adjusting slot & fee."""
    appt = (
        Appointment.objects.select_for_update()
        .select_related('doctor', 'user')
        .get(pk=appointment.pk)
    )

    if appt.status in ('cancelled', 'completed', 'no_show'):
        return False, f"Cannot confirm a {appt.status} appointment.", 400

    slot_changed = False
    if new_dt is not None and new_dt != appt.appointment_date:
        valid, slot_dur, err_msg, code = validate_appointment_slot(
            appt.doctor,
            new_dt,
            exclude_appointment_id=appt.id,
        )
        if not valid:
            return False, err_msg, code
        appt.appointment_date = new_dt
        appt.duration_mins = slot_dur
        slot_changed = True

    if fee_amount is not None and str(fee_amount).strip() != '' and appt.payment_status != 'paid':
        try:
            fee_val = Decimal(str(fee_amount).strip()).quantize(Decimal('0.01'))
            if fee_val < Decimal('0.00'):
                return False, 'Consultation fee must be >= 0.', 400
            appt.fee_amount = fee_val
            inv = appt.invoices.order_by('-created_at').first()
            if inv and inv.status == 'pending':
                inv.amount = fee_val
                inv.save(update_fields=['amount'])
        except (InvalidOperation, ValueError):
            return False, 'Invalid consultation fee amount.', 400

    appt.status = 'confirmed'
    appt.save()

    actor_label = actor_name or (appt.doctor.doctor_name if actor_role == 'doctor' else 'Hospital Admin')
    note_text = (note or '').strip()
    detail_msg = (
        f"Slot confirmed for {appt.appointment_date.strftime('%b %d, %Y %I:%M %p')} "
        f"(Fee: ৳{appt.fee_amount} BDT)."
    )
    if slot_changed:
        detail_msg = f"Updated and confirmed slot for {appt.appointment_date.strftime('%b %d, %Y %I:%M %p')} (Fee: ৳{appt.fee_amount} BDT)."
    if note_text:
        detail_msg += f" Note: {note_text}"

    record_appointment_event(
        appt,
        'confirmed',
        actor_role=actor_role,
        actor_name=actor_label,
        details=detail_msg,
        metadata={
            'appointment_date': appt.appointment_date.isoformat(),
            'fee_amount': str(appt.fee_amount),
            'note': note_text,
        },
    )

    pay_hint = (
        f" Consultation fee (৳{appt.fee_amount} BDT) is now open for online payment in Appointments."
        if appt.payment_status != 'paid'
        else ''
    )
    Notification.objects.create(
        user=appt.user,
        title='Appointment Slot Confirmed',
        message=(
            f"Your appointment #{appt.id} with {appt.doctor.doctor_name} is confirmed for "
            f"{appt.appointment_date.strftime('%b %d, %Y %I:%M %p')}.{pay_hint}"
        ),
        type='appointment',
        link='/appointments',
    )
    if appt.doctor.user and actor_role != 'doctor':
        Notification.objects.create(
            user=appt.doctor.user,
            title='Clinic Confirmed Consultation Slot',
            message=(
                f"Appointment #{appt.id} with {appt.user.first_name} {appt.user.last_name} "
                f"confirmed for {appt.appointment_date.strftime('%b %d, %Y %I:%M %p')}."
            ),
            type='appointment',
            link='/doctor/appointments',
        )

    AuditLog.objects.create(
        action='APPOINTMENT_CONFIRMED',
        actor=actor_label,
        details=f"Confirmed Appointment #{appt.id} with {appt.doctor.doctor_name} for {appt.appointment_date.isoformat()}.",
    )

    return True, detail_msg, 200


def serialize_appointment(appt, include_events=True, viewer_role='patient'):
    invoices = list(appt.invoices.all())
    latest_inv = invoices[0] if invoices else None
    policy = calculate_refund_policy(appt, actor_role=viewer_role)
    can_modify = appt.status in ACTIVE_SLOT_STATUSES
    can_reschedule = can_modify and (viewer_role != 'patient' or appt.reschedule_count < MAX_PATIENT_RESCHEDULES)
    fam_member = getattr(appt, 'family_member', None) if appt.family_member_id else None
    triage_rep = getattr(appt, 'triage_report', None) if getattr(appt, 'triage_report_id', None) else None

    payload = {
        'id': appt.id,
        'user_id': appt.user_id,
        'family_member_id': appt.family_member_id,
        'family_member_name': fam_member.full_name if fam_member else None,
        'triage_report_id': getattr(appt, 'triage_report_id', None),
        'triage_report_condition': triage_rep.possible_condition if triage_rep else None,
        'triage_report_urgency': triage_rep.urgency if triage_rep else None,
        'doctor_id': appt.doctor_id,
        'patient_id': appt.user_id,
        'patient_name': f"{appt.user.first_name} {appt.user.last_name}",
        'patient_email': appt.user.email,
        'patient_phone': appt.user.phone or '',
        'appointment_date': appt.appointment_date.isoformat(),
        'consultation_type': appt.consultation_type,
        'duration_mins': appt.duration_mins,
        'notes': appt.notes or '',
        'clinical_notes': appt.clinical_notes or '',
        'status': appt.status,
        'fee_amount': str(appt.fee_amount),
        'consultation_fee': str(appt.fee_amount or appt.doctor.consultation_fee),
        'payment_status': appt.payment_status,
        'reschedule_count': appt.reschedule_count,
        'max_patient_reschedules': MAX_PATIENT_RESCHEDULES,
        'reschedules_remaining': max(0, MAX_PATIENT_RESCHEDULES - appt.reschedule_count),
        'rescheduled_from': appt.rescheduled_from.isoformat() if appt.rescheduled_from else None,
        'cancellation_reason': appt.cancellation_reason or '',
        'cancelled_by': appt.cancelled_by or '',
        'cancelled_at': appt.cancelled_at.isoformat() if appt.cancelled_at else None,
        'refund_amount': str(appt.refund_amount),
        'refund_status': appt.refund_status,
        'refunded_at': appt.refunded_at.isoformat() if appt.refunded_at else None,
        'invoice_id': latest_inv.invoice_id if latest_inv else None,
        'invoice_status': latest_inv.status if latest_inv else None,
        'payment_method': latest_inv.payment_method if latest_inv else None,
        'transaction_ref': latest_inv.transaction_ref if latest_inv else None,
        'can_pay': can_modify and appt.payment_status != 'paid' and not (
            appt.doctor.verification_tier == 'directory_unclaimed' and appt.status == 'pending'
        ),
        'can_reschedule': can_reschedule,
        'can_cancel': can_modify,
        'doctor_verification_tier': appt.doctor.verification_tier,
        'doctor_has_account': bool(appt.doctor.user_id),
        'refund_preview': {
            'eligible': policy['eligible'],
            'refund_percent': policy['refund_percent'],
            'refund_amount': str(policy['refund_amount']),
            'refund_status': policy['refund_status'],
            'policy_note': policy['policy_note'],
        },
        'doctor_name': appt.doctor.doctor_name,
        'specialization': appt.doctor.specialization,
        'hospital': appt.doctor.hospital or '',
        'location': appt.doctor.location or '',
        'doctor_city': appt.doctor.city or appt.doctor.location or '',
        'doctor_area': appt.doctor.area or '',
        'doctor_education': appt.doctor.education or '',
        'doctor_experience': appt.doctor.experience or '',
        'contact': appt.doctor.contact or '',
        'created_at': appt.created_at.isoformat(),
        'updated_at': appt.updated_at.isoformat() if appt.updated_at else appt.created_at.isoformat(),
    }

    if include_events:
        events = sorted(appt.events.all(), key=lambda e: e.created_at)
        payload['events'] = [
            {
                'id': ev.id,
                'event_type': ev.event_type,
                'actor_role': ev.actor_role,
                'actor_name': ev.actor_name or '',
                'details': ev.details or '',
                'metadata': ev.metadata or {},
                'created_at': ev.created_at.isoformat(),
            }
            for ev in events
        ]

    return payload


def build_patient_history_payload(patient, viewer_role='doctor', doctor=None):
    """Build complete longitudinal patient dossier (clinical, adherence, and billing) for doctors & admins."""
    hp = getattr(patient, 'health_profile', None)
    family = [
        {
            'id': fm.id,
            'full_name': fm.full_name,
            'relationship': fm.relationship,
            'dob': fm.dob.isoformat() if fm.dob else None,
            'gender': fm.gender,
            'blood_group': fm.blood_group or '',
            'allergies': fm.allergies or '',
            'chronic_conditions': fm.chronic_conditions or '',
        }
        for fm in FamilyMember.objects.filter(primary_user=patient)
    ]

    triage_reports = [
        {
            'id': r.id,
            'session_id': r.session_id,
            'family_member_id': r.family_member_id,
            'possible_condition': r.possible_condition,
            'urgency': r.urgency,
            'recommended_specialist': r.recommended_specialist or '',
            'reasoning': r.reasoning or '',
            'guidance': r.guidance or '',
            'explanation': r.explanation or '',
            'symptoms_listed': r.symptoms_listed or [],
            'differential_diagnoses': r.differential_diagnoses or [],
            'urgency_assessment': r.urgency_assessment or {},
            'image_analysis': r.image_analysis,
            'image_path': r.image_path,
            'created_at': r.created_at.isoformat(),
        }
        for r in TriageReport.objects.filter(user=patient).order_by('-created_at')
    ]

    appointments = [
        serialize_appointment(a, include_events=True, viewer_role=viewer_role)
        for a in Appointment.objects.filter(user=patient)
        .select_related('doctor', 'user', 'family_member', 'triage_report')
        .prefetch_related('invoices', 'events')
        .order_by('-appointment_date')
    ]

    rx_qs = Prescription.objects.filter(patient=patient).select_related('doctor').order_by('-created_at')
    if viewer_role == 'doctor' and doctor is not None:
        rx_qs = rx_qs.filter(doctor=doctor)

    prescriptions = [
        {
            'id': p.id,
            'prescription_code': p.prescription_code,
            'doctor_id': p.doctor_id,
            'doctor_name': p.doctor.doctor_name,
            'doctor_specialization': p.doctor.specialization,
            'appointment_id': p.appointment_id,
            'diagnosis': p.diagnosis,
            'clinical_notes': p.clinical_notes or '',
            'medications': p.medications_data or [],
            'advice': p.advice or '',
            'follow_up_date': p.follow_up_date.isoformat() if p.follow_up_date else None,
            'softcopy_filename': p.softcopy_filename or f"{p.prescription_code}.pdf",
            'softcopy_size': p.softcopy_size or 0,
            'softcopy_url': f"/api/prescriptions/{p.id}/softcopy",
            'download_url': f"/api/prescriptions/{p.id}/softcopy?download=1",
            'created_at': p.created_at.isoformat(),
        }
        for p in rx_qs
    ]

    crep_qs = ClinicalReport.objects.filter(patient=patient).select_related('doctor', 'prescription').order_by('-visit_date', '-created_at')
    if viewer_role == 'doctor' and doctor is not None:
        crep_qs = crep_qs.filter(doctor=doctor)

    clinical_reports = [
        {
            'id': cr.id,
            'report_code': cr.report_code,
            'doctor_id': cr.doctor_id,
            'doctor_name': cr.doctor.doctor_name,
            'doctor_specialization': cr.doctor.specialization,
            'doctor_hospital': cr.doctor.hospital or '',
            'appointment_id': cr.appointment_id,
            'prescription_id': cr.prescription_id,
            'prescription_code': cr.prescription.prescription_code if cr.prescription else None,
            'visit_number': cr.visit_number,
            'visit_date': cr.visit_date.isoformat(),
            'report_type': cr.report_type,
            'report_type_label': cr.get_report_type_display(),
            'title': cr.title,
            'chief_complaint': cr.chief_complaint or '',
            'examination_findings': cr.examination_findings or '',
            'diagnosis': cr.diagnosis,
            'vitals_snapshot': cr.vitals_snapshot or {},
            'medications_summary': cr.medications_summary or [],
            'treatment_plan': cr.treatment_plan or '',
            'recommendations': cr.recommendations or '',
            'follow_up_date': cr.follow_up_date.isoformat() if cr.follow_up_date else None,
            'softcopy_filename': cr.softcopy_filename or f"{cr.report_code}.pdf",
            'softcopy_size': cr.softcopy_size or 0,
            'softcopy_url': f"/api/clinical-reports/{cr.id}/softcopy",
            'download_url': f"/api/clinical-reports/{cr.id}/softcopy?download=1",
            'created_at': cr.created_at.isoformat(),
        }
        for cr in crep_qs
    ]

    lab_orders = [
        {
            'id': lo.id,
            'test_name': lo.test_name,
            'category': lo.category,
            'urgency': lo.urgency,
            'status': lo.status,
            'results_summary': lo.results_summary or '',
            'abnormal_flag': lo.abnormal_flag,
            'doctor_name': lo.doctor.doctor_name if lo.doctor else '',
            'created_at': lo.created_at.isoformat(),
        }
        for lo in LabOrder.objects.filter(patient=patient).select_related('doctor').order_by('-created_at')
    ]

    documents = []
    for doc in MedicalDocument.objects.filter(user=patient).order_by('-uploaded_at'):
        clean_path = (doc.file_path or '').lstrip('/')
        doc_url = f"/{clean_path}" if clean_path.startswith('uploads/') else f"/uploads/{clean_path}"
        documents.append({
            'id': doc.id,
            'original_name': doc.original_name,
            'document_type': doc.document_type,
            'file_path': doc.file_path,
            'url': doc_url,
            'file_size': doc.file_size,
            'mime_type': doc.mime_type,
            'ai_analysis': doc.ai_analysis,
            'uploaded_at': doc.uploaded_at.isoformat(),
        })

    vitals = [
        {
            'id': v.id,
            'systolic': v.systolic,
            'diastolic': v.diastolic,
            'blood_glucose': v.blood_glucose,
            'heart_rate': v.heart_rate,
            'temperature': v.temperature,
            'weight': v.weight,
            'height': v.height,
            'bmi': v.bmi,
            'notes': v.notes or '',
            'recorded_at': v.recorded_at.isoformat(),
        }
        for v in PatientVital.objects.filter(user=patient).order_by('-recorded_at')[:15]
    ]

    medications = [
        {
            'id': m.id,
            'medicine_name': m.medicine_name,
            'dosage': m.dosage or '',
            'frequency': m.frequency,
            'start_date': m.start_date.isoformat() if m.start_date else None,
            'end_date': m.end_date.isoformat() if m.end_date else None,
            'instructions': m.instructions or '',
            'active': m.active,
        }
        for m in MedicationSchedule.objects.filter(user=patient).order_by('-active', '-created_at')
    ]

    now_date = timezone.localdate()
    week_ago = now_date - timedelta(days=7)
    active_med_ids = list(
        MedicationSchedule.objects.filter(user=patient, active=True).values_list('id', flat=True)
    )
    week_logs = MedicationLog.objects.filter(
        user=patient,
        date__gte=week_ago,
        medication_id__in=active_med_ids,
    )
    total_doses = week_logs.count()
    taken_doses = week_logs.filter(taken=True).count()
    compliance_pct = round((taken_doses / total_doses) * 100, 1) if total_doses > 0 else 0.0
    taken_dates = set(week_logs.filter(taken=True).values_list('date', flat=True))
    streak_days = 0
    cursor = now_date if now_date in taken_dates else (now_date - timedelta(days=1))
    while cursor in taken_dates:
        streak_days += 1
        cursor = cursor - timedelta(days=1)

    invoices_qs = Invoice.objects.filter(patient=patient).select_related('doctor').order_by('-created_at')
    all_invoices = list(invoices_qs)
    total_billed = sum((inv.amount or Decimal('0.00')) for inv in all_invoices if inv.status != 'cancelled')
    total_paid = sum(
        ((inv.amount or Decimal('0.00')) - (inv.refund_amount or Decimal('0.00')))
        for inv in all_invoices
        if inv.status in ('paid', 'partially_refunded')
    )
    total_pending = sum((inv.amount or Decimal('0.00')) for inv in all_invoices if inv.status == 'pending')
    total_refunded = sum((inv.refund_amount or Decimal('0.00')) for inv in all_invoices)

    billing_invoices = [
        {
            'id': inv.id,
            'invoice_id': inv.invoice_id,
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
            'created_at': inv.created_at.isoformat(),
        }
        for inv in all_invoices[:20]
    ]

    return {
        'success': True,
        'patient': {
            'id': patient.id,
            'name': f"{patient.first_name} {patient.last_name}",
            'email': patient.email,
            'phone': patient.phone or '',
            'dob': patient.dob.isoformat() if patient.dob else None,
            'blood_group': hp.blood_group if hp and hp.blood_group else 'Not recorded',
            'allergies': hp.allergies if hp and hp.allergies else 'None reported',
            'chronic_conditions': hp.chronic_conditions if hp and hp.chronic_conditions else 'None reported',
            'emergency_contact': hp.emergency_contact if hp and hp.emergency_contact else 'Not recorded',
        },
        'family_members': family,
        'triage_reports': triage_reports,
        'appointments': appointments,
        'clinical_reports': clinical_reports,
        'prescriptions': prescriptions,
        'lab_orders': lab_orders,
        'documents': documents,
        'vitals': vitals,
        'medications': medications,
        'adherence_summary': {
            'compliance_percentage': compliance_pct,
            'streak_days': streak_days,
            'doses_taken': taken_doses,
            'total_doses': total_doses,
        },
        'billing_summary': {
            'total_billed': str(Decimal(total_billed).quantize(Decimal('0.01'))),
            'total_paid': str(Decimal(total_paid).quantize(Decimal('0.01'))),
            'total_pending': str(Decimal(total_pending).quantize(Decimal('0.01'))),
            'total_refunded': str(Decimal(total_refunded).quantize(Decimal('0.01'))),
            'invoices': billing_invoices,
        },
    }
