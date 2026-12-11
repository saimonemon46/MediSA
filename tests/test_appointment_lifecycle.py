#!/usr/bin/env python3
"""
test_appointment_lifecycle.py
Comprehensive tests for real-life appointment scheduling, slot enforcement,
double-booking prevention, fee payments, rescheduling, tiered refunds, and
doctor patient history / clinical dossier access with RBAC.
"""

import json
import os
import sys
import unittest
from datetime import datetime, time, timedelta
from decimal import Decimal
from unittest.mock import patch

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'backend_django'))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'medisa_backend.settings')

import django
django.setup()

from django.test import RequestFactory
from django.utils import timezone

from medisa_api.models import (
    Appointment,
    AppointmentEvent,
    Doctor,
    DoctorAvailability,
    HealthProfile,
    Invoice,
    LabOrder,
    MedicalDocument,
    PatientVital,
    Prescription,
    TriageReport,
    User,
)
from medisa_api.views import (
    admin_appointments_view,
    admin_doctors_view,
    admin_patient_history_view,
    admin_patients_view,
    appointment_cancel_view,
    appointment_history_view,
    appointment_pay_view,
    appointment_reschedule_view,
    appointments_view,
    doctor_appointments_view,
    doctor_detail_view,
    doctor_patient_history_view,
    doctor_schedule_view,
    doctor_slots_view,
    doctors_resolve_view,
    doctors_view,
    hash_password,
    invoices_view,
    issue_auth_token,
    patient_prescriptions_view,
    register_view,
)


def _next_matching_date(target_weekdays, min_days_ahead=3):
    today = timezone.localdate()
    for offset in range(min_days_ahead, min_days_ahead + 14):
        cand = today + timedelta(days=offset)
        if cand.weekday() in target_weekdays:
            return cand
    raise RuntimeError('No matching date found')


class TestAppointmentLifecycle(unittest.TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        suffix = os.urandom(3).hex()
        self.patient = User.objects.create(
            first_name='Test',
            last_name='Patient',
            email=f'appt_patient_{suffix}@example.com',
            password_hash=hash_password('Pass123!'),
            role='patient',
        )
        HealthProfile.objects.create(
            user=self.patient,
            blood_group='O+',
            allergies='Penicillin',
            chronic_conditions='Asthma',
        )
        self.other_patient = User.objects.create(
            first_name='Second',
            last_name='Patient',
            email=f'appt_other_{suffix}@example.com',
            password_hash=hash_password('Pass123!'),
            role='patient',
        )
        self.doctor_user = User.objects.create(
            first_name='Schedule',
            last_name='Doctor',
            email=f'appt_doc_{suffix}@medisa.com',
            password_hash=hash_password('Pass123!'),
            role='doctor',
        )
        self.doctor = Doctor.objects.create(
            user=self.doctor_user,
            verification_tier='verified_partner',
            doctor_name=f'Dr. Evening Schedule {suffix}',
            specialization='Cardiologist',
            hospital='MediSA Specialty Chamber',
            location='Dhaka',
            consultation_fee=Decimal('1200.00'),
            is_active=True,
        )

        # Configure Sun(6), Mon(0), Tue(1), Wed(2), Thu(3) 17:00 - 20:00 (30-min slots)
        self._apply_evening_schedule()

    def tearDown(self):
        Appointment.objects.filter(doctor=self.doctor).delete()
        Invoice.objects.filter(patient__in=[self.patient, self.other_patient]).delete()
        TriageReport.objects.filter(user=self.patient).delete()
        MedicalDocument.objects.filter(user=self.patient).delete()
        PatientVital.objects.filter(user=self.patient).delete()
        Prescription.objects.filter(patient=self.patient).delete()
        LabOrder.objects.filter(patient=self.patient).delete()
        DoctorAvailability.objects.filter(doctor=self.doctor).delete()
        self.doctor.delete()
        self.doctor_user.delete()
        self.patient.delete()
        self.other_patient.delete()

    def _apply_evening_schedule(self):
        schedules = [
            {
                'day_of_week': d,
                'start_time': '17:00',
                'end_time': '20:00',
                'slot_duration_mins': 30,
                'chamber_name': 'MediSA Evening Chamber',
                'is_active': True,
            }
            for d in (6, 0, 1, 2, 3)
        ]
        req = self.factory.post(
            '/api/doctor/schedule',
            data=json.dumps({
                'doctor_id': self.doctor.id,
                'consultation_fee': '1200.00',
                'schedules': schedules,
            }),
            content_type='application/json',
        )
        resp = doctor_schedule_view(req)
        self.assertEqual(resp.status_code, 200)
        return json.loads(resp.content.decode('utf-8'))

    def test_01_doctor_evening_schedule_and_slot_generation(self):
        open_date = _next_matching_date({6, 0, 1, 2, 3}, min_days_ahead=3)
        off_date = _next_matching_date({4}, min_days_ahead=1)  # Friday is off

        req = self.factory.get(f'/api/doctors/{self.doctor.id}/slots?date={open_date.isoformat()}')
        resp = doctor_slots_view(req, self.doctor.id)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['has_structured_schedule'])
        self.assertEqual(len(data['slots']), 6)
        self.assertEqual([s['time'] for s in data['slots']], ['17:00', '17:30', '18:00', '18:30', '19:00', '19:30'])
        self.assertTrue(all(s['available'] for s in data['slots']))

        # Off-day returns 0 slots
        off_resp = doctor_slots_view(
            self.factory.get(f'/api/doctors/{self.doctor.id}/slots?date={off_date.isoformat()}'),
            self.doctor.id,
        )
        off_data = json.loads(off_resp.content.decode('utf-8'))
        self.assertEqual(len(off_data['slots']), 0)

    def test_02_reject_out_of_hours_and_double_booking(self):
        open_date = _next_matching_date({6, 0, 1, 2, 3}, min_days_ahead=3)
        off_date = _next_matching_date({4}, min_days_ahead=1)

        # 1. Off-day (Friday) rejected -> 400
        off_req = self.factory.post(
            '/api/appointments',
            data=json.dumps({
                'user_id': self.patient.id,
                'doctor_id': self.doctor.id,
                'doctor_source': 'db',
                'appointment_date': f'{off_date.isoformat()}T17:00',
            }),
            content_type='application/json',
        )
        self.assertEqual(appointments_view(off_req).status_code, 400)

        # 2. Out-of-hours (10:00 AM instead of 5 PM-8 PM) rejected -> 400
        ooh_req = self.factory.post(
            '/api/appointments',
            data=json.dumps({
                'user_id': self.patient.id,
                'doctor_id': self.doctor.id,
                'doctor_source': 'db',
                'appointment_date': f'{open_date.isoformat()}T10:00',
            }),
            content_type='application/json',
        )
        self.assertEqual(appointments_view(ooh_req).status_code, 400)

        # 3. Valid 17:30 booking succeeds -> creates Invoice + AppointmentEvent
        slot_dt = f'{open_date.isoformat()}T17:30'
        ok_req = self.factory.post(
            '/api/appointments',
            data=json.dumps({
                'user_id': self.patient.id,
                'doctor_id': self.doctor.id,
                'doctor_source': 'db',
                'appointment_date': slot_dt,
                'consultation_type': 'telemedicine',
                'notes': 'Palpitations check',
            }),
            content_type='application/json',
        )
        ok_resp = appointments_view(ok_req)
        self.assertEqual(ok_resp.status_code, 200)
        ok_data = json.loads(ok_resp.content.decode('utf-8'))
        appt_id = ok_data['appointment_id']
        self.assertTrue(Invoice.objects.filter(invoice_id=ok_data['invoice_id'], appointment_id=appt_id).exists())
        self.assertTrue(AppointmentEvent.objects.filter(appointment_id=appt_id, event_type='booked').exists())

        # 4. Double-booking same 17:30 slot rejected -> 409 Conflict
        dup_req = self.factory.post(
            '/api/appointments',
            data=json.dumps({
                'user_id': self.other_patient.id,
                'doctor_id': self.doctor.id,
                'doctor_source': 'db',
                'appointment_date': slot_dt,
            }),
            content_type='application/json',
        )
        self.assertEqual(appointments_view(dup_req).status_code, 409)

        # 5. Live slot list marks 17:30 unavailable (booked)
        slots_resp = doctor_slots_view(
            self.factory.get(f'/api/doctors/{self.doctor.id}/slots?date={open_date.isoformat()}'),
            self.doctor.id,
        )
        slots_data = json.loads(slots_resp.content.decode('utf-8'))
        slot_1730 = next(s for s in slots_data['slots'] if s['time'] == '17:30')
        self.assertFalse(slot_1730['available'])
        self.assertEqual(slot_1730['reason'], 'booked')

    def test_03_fee_payment_reschedule_and_limit(self):
        open_date = _next_matching_date({6, 0, 1, 2, 3}, min_days_ahead=3)
        slot_1 = f'{open_date.isoformat()}T17:00'
        slot_2 = f'{open_date.isoformat()}T18:00'
        slot_3 = f'{open_date.isoformat()}T18:30'
        slot_4 = f'{open_date.isoformat()}T19:00'

        book_resp = appointments_view(self.factory.post(
            '/api/appointments',
            data=json.dumps({
                'user_id': self.patient.id,
                'doctor_id': self.doctor.id,
                'doctor_source': 'db',
                'appointment_date': slot_1,
            }),
            content_type='application/json',
        ))
        appt_id = json.loads(book_resp.content.decode('utf-8'))['appointment_id']

        # Pay fee via bKash -> settles invoice and confirms appointment
        pay_resp = appointment_pay_view(
            self.factory.post(
                f'/api/appointments/{appt_id}/pay',
                data=json.dumps({'payment_method': 'bKash'}),
                content_type='application/json',
            ),
            appt_id,
        )
        self.assertEqual(pay_resp.status_code, 200)
        pay_data = json.loads(pay_resp.content.decode('utf-8'))
        self.assertEqual(pay_data['appointment']['payment_status'], 'paid')
        self.assertEqual(pay_data['appointment']['status'], 'confirmed')
        self.assertTrue(pay_data['transaction_ref'].startswith('TXN-BKASH-'))

        # Duplicate payment rejected -> 400
        dup_pay = appointment_pay_view(
            self.factory.post(
                f'/api/appointments/{appt_id}/pay',
                data=json.dumps({'payment_method': 'Nagad'}),
                content_type='application/json',
            ),
            appt_id,
        )
        self.assertEqual(dup_pay.status_code, 400)

        # Reschedule #1: 17:00 -> 18:00 (preserves paid status, frees 17:00)
        r1 = appointment_reschedule_view(
            self.factory.post(
                f'/api/appointments/{appt_id}/reschedule',
                data=json.dumps({'appointment_date': slot_2, 'reason': 'Traffic delay'}),
                content_type='application/json',
            ),
            appt_id,
        )
        self.assertEqual(r1.status_code, 200)
        r1_data = json.loads(r1.content.decode('utf-8'))
        self.assertEqual(r1_data['appointment']['status'], 'rescheduled')
        self.assertEqual(r1_data['appointment']['payment_status'], 'paid')
        self.assertEqual(r1_data['appointment']['reschedule_count'], 1)

        # Old 17:00 slot is now open for another patient!
        book_old = appointments_view(self.factory.post(
            '/api/appointments',
            data=json.dumps({
                'user_id': self.other_patient.id,
                'doctor_id': self.doctor.id,
                'doctor_source': 'db',
                'appointment_date': slot_1,
            }),
            content_type='application/json',
        ))
        self.assertEqual(book_old.status_code, 200)

        # Reschedule #2: 18:00 -> 18:30 succeeds
        r2 = appointment_reschedule_view(
            self.factory.post(
                f'/api/appointments/{appt_id}/reschedule',
                data=json.dumps({'appointment_date': slot_3, 'reason': 'Second change'}),
                content_type='application/json',
            ),
            appt_id,
        )
        self.assertEqual(r2.status_code, 200)

        # Reschedule #3 by patient exceeds max limit (2) -> 400
        r3 = appointment_reschedule_view(
            self.factory.post(
                f'/api/appointments/{appt_id}/reschedule',
                data=json.dumps({'appointment_date': slot_4, 'reason': 'Third change'}),
                content_type='application/json',
            ),
            appt_id,
        )
        self.assertEqual(r3.status_code, 400)

        # History endpoint captures full event log
        hist_resp = appointment_history_view(
            self.factory.get(f'/api/appointments/{appt_id}/history'),
            appt_id,
        )
        hist_data = json.loads(hist_resp.content.decode('utf-8'))
        event_types = [e['event_type'] for e in hist_data['events']]
        self.assertIn('booked', event_types)
        self.assertIn('paid', event_types)
        self.assertEqual(event_types.count('rescheduled'), 2)

    def test_04_tiered_cancellation_refund_policies(self):
        tz = timezone.get_current_timezone()
        now = timezone.now()

        def make_paid_appt(delta_hours, paid=True):
            target_dt = (now + timedelta(hours=delta_hours)).replace(minute=0, second=0, microsecond=0)
            appt = Appointment.objects.create(
                user=self.patient,
                doctor=self.doctor,
                appointment_date=target_dt,
                fee_amount=Decimal('1200.00'),
                payment_status='paid' if paid else 'unpaid',
                status='confirmed' if paid else 'pending',
            )
            inv = Invoice.objects.create(
                invoice_id=f"INV-TEST-{os.urandom(3).hex().upper()}",
                patient=self.patient,
                doctor=self.doctor,
                appointment=appt,
                amount=Decimal('1200.00'),
                currency='BDT',
                status='paid' if paid else 'pending',
                payment_method='bKash' if paid else None,
            )
            return appt, inv

        # 1. Unpaid cancel -> invoice cancelled, refund 0.00
        a_unpaid, inv_unpaid = make_paid_appt(48, paid=False)
        resp_u = appointment_cancel_view(
            self.factory.post(f'/api/appointments/{a_unpaid.id}/cancel', data=json.dumps({'reason': 'Changed mind'}), content_type='application/json'),
            a_unpaid.id,
        )
        self.assertEqual(resp_u.status_code, 200)
        inv_unpaid.refresh_from_db()
        self.assertEqual(inv_unpaid.status, 'cancelled')
        self.assertEqual(json.loads(resp_u.content.decode('utf-8'))['refund']['refund_amount'], '0.00')

        # 2. Patient >= 24h -> 100% full refund
        a_full, inv_full = make_paid_appt(36, paid=True)
        resp_f = appointment_cancel_view(
            self.factory.post(f'/api/appointments/{a_full.id}/cancel', data=json.dumps({'reason': 'Early cancel'}), content_type='application/json'),
            a_full.id,
        )
        self.assertEqual(resp_f.status_code, 200)
        data_f = json.loads(resp_f.content.decode('utf-8'))
        self.assertEqual(data_f['refund']['refund_percent'], 100)
        self.assertEqual(data_f['refund']['refund_amount'], '1200.00')
        inv_full.refresh_from_db()
        self.assertEqual(inv_full.status, 'refunded')

        # 3. Patient 2-24h -> 50% partial refund
        a_half, inv_half = make_paid_appt(10, paid=True)
        resp_h = appointment_cancel_view(
            self.factory.post(f'/api/appointments/{a_half.id}/cancel', data=json.dumps({'reason': 'Late notice'}), content_type='application/json'),
            a_half.id,
        )
        self.assertEqual(resp_h.status_code, 200)
        data_h = json.loads(resp_h.content.decode('utf-8'))
        self.assertEqual(data_h['refund']['refund_percent'], 50)
        self.assertEqual(data_h['refund']['refund_amount'], '600.00')
        inv_half.refresh_from_db()
        self.assertEqual(inv_half.status, 'partially_refunded')

        # 4. Patient < 2h -> 0% ineligible refund
        a_late, inv_late = make_paid_appt(1.2, paid=True)
        resp_l = appointment_cancel_view(
            self.factory.post(f'/api/appointments/{a_late.id}/cancel', data=json.dumps({'reason': 'Too late'}), content_type='application/json'),
            a_late.id,
        )
        self.assertEqual(resp_l.status_code, 200)
        data_l = json.loads(resp_l.content.decode('utf-8'))
        self.assertEqual(data_l['refund']['refund_percent'], 0)
        self.assertEqual(data_l['refund']['refund_status'], 'ineligible')
        inv_late.refresh_from_db()
        self.assertEqual(inv_late.status, 'paid')

        # 5. Doctor cancel < 2h -> 100% full refund
        a_doc, inv_doc = make_paid_appt(1.2, paid=True)
        resp_d = doctor_appointments_view(
            self.factory.put(
                f'/api/doctor/appointments?doctor_id={self.doctor.id}',
                data=json.dumps({'id': a_doc.id, 'action': 'cancel', 'reason': 'Doctor emergency'}),
                content_type='application/json',
            )
        )
        self.assertEqual(resp_d.status_code, 200)
        data_d = json.loads(resp_d.content.decode('utf-8'))
        self.assertEqual(data_d['refund']['refund_percent'], 100)
        self.assertEqual(data_d['refund']['refund_amount'], '1200.00')
        inv_doc.refresh_from_db()
        self.assertEqual(inv_doc.status, 'refunded')

    @patch.dict(os.environ, {'ENFORCE_API_AUTH': 'true'})
    def test_05_doctor_patient_history_dossier_and_rbac(self):
        TriageReport.objects.create(
            user=self.patient,
            possible_condition='Hypertensive Crisis Screening',
            urgency='high',
            recommended_specialist='Cardiologist',
            symptoms_listed=['Chest tightness', 'Headache'],
            reasoning='Elevated BP reading with headache.',
        )
        MedicalDocument.objects.create(
            user=self.patient,
            original_name='ecg_scan.pdf',
            stored_name=f'ecg_{os.urandom(3).hex()}.pdf',
            file_path='documents/ecg_scan.pdf',
            document_type='ECG Report',
            ai_analysis={'summary': 'Normal sinus rhythm'},
        )
        PatientVital.objects.create(user=self.patient, systolic=138, diastolic=88, heart_rate=80)
        LabOrder.objects.create(patient=self.patient, doctor=self.doctor, test_name='Troponin I', abnormal_flag=False)

        p_token = issue_auth_token(self.patient)
        d_token = issue_auth_token(self.doctor_user)

        # Patient cannot access doctor patient history endpoint -> 403
        forbidden_resp = doctor_patient_history_view(
            self.factory.get(
                f'/api/doctor/patients/{self.patient.id}/history',
                HTTP_AUTHORIZATION=f'Bearer {p_token}',
            ),
            self.patient.id,
        )
        self.assertEqual(forbidden_resp.status_code, 403)

        # Doctor accesses complete patient clinical dossier -> 200
        ok_resp = doctor_patient_history_view(
            self.factory.get(
                f'/api/doctor/patients/{self.patient.id}/history',
                HTTP_AUTHORIZATION=f'Bearer {d_token}',
            ),
            self.patient.id,
        )
        self.assertEqual(ok_resp.status_code, 200)
        payload = json.loads(ok_resp.content.decode('utf-8'))
        self.assertTrue(payload['success'])
        self.assertEqual(payload['patient']['allergies'], 'Penicillin')
        self.assertEqual(len(payload['triage_reports']), 1)
        self.assertEqual(len(payload['documents']), 1)
        self.assertEqual(len(payload['vitals']), 1)
        self.assertEqual(len(payload['lab_orders']), 1)

    def test_06_invoice_pay_syncs_appointment(self):
        open_date = _next_matching_date({6, 0, 1, 2, 3}, min_days_ahead=5)
        book_resp = appointments_view(self.factory.post(
            '/api/appointments',
            data=json.dumps({
                'user_id': self.patient.id,
                'doctor_id': self.doctor.id,
                'doctor_source': 'db',
                'appointment_date': f'{open_date.isoformat()}T19:30',
            }),
            content_type='application/json',
        ))
        book_data = json.loads(book_resp.content.decode('utf-8'))
        appt_id = book_data['appointment_id']
        inv_id = book_data['invoice_id']

        pay_inv_resp = invoices_view(self.factory.post(
            '/api/invoices',
            data=json.dumps({'action': 'pay', 'invoice_id': inv_id, 'payment_method': 'Card'}),
            content_type='application/json',
        ))
        self.assertEqual(pay_inv_resp.status_code, 200)
        appt = Appointment.objects.get(pk=appt_id)
        self.assertEqual(appt.payment_status, 'paid')
        self.assertEqual(appt.status, 'confirmed')

    def test_07_two_tier_directory_and_admin_verify(self):
        self.doctor.verification_tier = 'verified_partner'
        self.doctor.city = 'Dhaka'
        self.doctor.save(update_fields=['verification_tier', 'city'])

        unclaimed = Doctor.objects.create(
            verification_tier='directory_unclaimed',
            doctor_name=f'Dr. AAA Unclaimed {os.urandom(2).hex()}',
            specialization='Cardiologist',
            hospital='Aalok Healthcare Ltd.',
            city='Dhaka',
            location='Dhaka',
            consultation_fee=Decimal('800.00'),
            is_active=True,
        )
        try:
            # 1. Directory endpoint sorts verified_partner before directory_unclaimed even if unclaimed name is alphabetically earlier
            dir_resp = doctors_view(self.factory.get('/api/doctors?specialization=Cardiologist&page=1&page_size=20'))
            self.assertEqual(dir_resp.status_code, 200)
            dir_data = json.loads(dir_resp.content.decode('utf-8'))
            tiers = [d['verification_tier'] for d in dir_data['doctors']]
            self.assertIn('verified_partner', tiers)
            first_unclaimed_idx = next((i for i, t in enumerate(tiers) if t == 'directory_unclaimed'), len(tiers))
            last_verified_idx = max((i for i, t in enumerate(tiers) if t == 'verified_partner'), default=-1)
            self.assertLess(last_verified_idx, first_unclaimed_idx)

            # 2. Upfront payment blocked for directory_unclaimed doctor
            open_date = _next_matching_date({6, 0, 1, 2, 3}, min_days_ahead=4)
            blocked_req = self.factory.post(
                '/api/appointments',
                data=json.dumps({
                    'user_id': self.patient.id,
                    'doctor_id': unclaimed.id,
                    'doctor_source': 'db',
                    'appointment_date': f'{open_date.isoformat()}T18:00',
                    'pay_now': True,
                    'payment_method': 'bKash',
                }),
                content_type='application/json',
            )
            self.assertEqual(appointments_view(blocked_req).status_code, 400)

            # 3. Slot request without upfront payment succeeds as pending with can_pay=False
            req_ok = self.factory.post(
                '/api/appointments',
                data=json.dumps({
                    'user_id': self.patient.id,
                    'doctor_id': unclaimed.id,
                    'doctor_source': 'db',
                    'appointment_date': f'{open_date.isoformat()}T18:00',
                    'preferred_window': 'Evening (5 PM - 8 PM)',
                    'notes': 'Requesting chamber slot',
                }),
                content_type='application/json',
            )
            ok_resp = appointments_view(req_ok)
            self.assertEqual(ok_resp.status_code, 200)
            ok_data = json.loads(ok_resp.content.decode('utf-8'))
            self.assertFalse(ok_data['appointment']['can_pay'])
            self.assertIn('[Preferred: Evening (5 PM - 8 PM)]', ok_data['appointment']['notes'])

            # Direct pay attempt while pending is blocked -> 400
            pay_blocked = appointment_pay_view(
                self.factory.post(
                    f"/api/appointments/{ok_data['appointment_id']}/pay",
                    data=json.dumps({'payment_method': 'bKash'}),
                    content_type='application/json',
                ),
                ok_data['appointment_id'],
            )
            self.assertEqual(pay_blocked.status_code, 400)

            # 4. Admin verifies unclaimed doctor -> promotes to verified_partner + creates default 5 PM-8 PM schedule
            verify_resp = admin_doctors_view(self.factory.post(
                '/api/admin/doctors',
                data=json.dumps({'id': unclaimed.id, 'action': 'verify', 'consultation_fee': '1000.00'}),
                content_type='application/json',
            ))
            self.assertEqual(verify_resp.status_code, 200)
            unclaimed.refresh_from_db()
            self.assertEqual(unclaimed.verification_tier, 'verified_partner')
            self.assertTrue(unclaimed.schedules.filter(is_active=True).exists())
        finally:
            Appointment.objects.filter(doctor=unclaimed).delete()
            DoctorAvailability.objects.filter(doctor=unclaimed).delete()
            unclaimed.delete()

    def test_08_doctor_detail_and_frag_batch_resolve(self):
        detail_resp = doctor_detail_view(
            self.factory.get(f'/api/doctors/{self.doctor.id}'),
            self.doctor.id,
        )
        self.assertEqual(detail_resp.status_code, 200)
        detail_data = json.loads(detail_resp.content.decode('utf-8'))
        self.assertTrue(detail_data['success'])
        self.assertEqual(detail_data['doctor']['id'], self.doctor.id)
        self.assertTrue(detail_data['has_structured_schedule'])
        self.assertEqual(detail_data['doctor']['consultation_fee'], '1200.00')

        # Resolve a batch containing both a CSV/FRAG doctor matching DB and a brand-new CSV entry
        suffix = os.urandom(2).hex()
        resolve_resp = doctors_resolve_view(self.factory.post(
            '/api/doctors/resolve',
            data=json.dumps({
                'doctors': [
                    {
                        'id': 999999,
                        'source': 'csv',
                        'doctor_name': f'Prof. Dr. Resolve Test {suffix}',
                        'specialization': 'Neurologist',
                        'chamber': 'Square Hospitals Ltd., Dhanmondi, Dhaka',
                        'location': 'Dhaka',
                        'experience': '14 years',
                        'match_score': 94,
                        'match_reason': 'High clinical relevance',
                    }
                ]
            }),
            content_type='application/json',
        ))
        self.assertEqual(resolve_resp.status_code, 200)
        res_data = json.loads(resolve_resp.content.decode('utf-8'))
        self.assertTrue(res_data['success'])
        self.assertEqual(len(res_data['doctors']), 1)
        resolved = res_data['doctors'][0]
        try:
            self.assertEqual(resolved['source'], 'db')
            self.assertEqual(resolved['match_score'], 94)
            self.assertEqual(resolved['match_reason'], 'High clinical relevance')
            self.assertTrue(Decimal(resolved['consultation_fee']) >= Decimal('800.00'))
            self.assertTrue(Doctor.objects.filter(pk=resolved['id']).exists())
        finally:
            Doctor.objects.filter(pk=resolved['id']).delete()

    def test_09_admin_appointments_desk_and_unclaimed_confirmation(self):
        unclaimed = Doctor.objects.create(
            verification_tier='directory_unclaimed',
            doctor_name=f'Dr. Desk Unclaimed {os.urandom(2).hex()}',
            specialization='Orthopedics',
            hospital='Popular Diagnostic Center',
            city='Dhaka',
            consultation_fee=Decimal('900.00'),
            is_active=True,
        )
        try:
            open_date = _next_matching_date({6, 0, 1, 2, 3}, min_days_ahead=4)
            book_resp = appointments_view(self.factory.post(
                '/api/appointments',
                data=json.dumps({
                    'user_id': self.patient.id,
                    'doctor_id': unclaimed.id,
                    'doctor_source': 'db',
                    'appointment_date': f'{open_date.isoformat()}T18:00',
                    'preferred_window': 'Evening (5 PM - 8 PM)',
                }),
                content_type='application/json',
            ))
            self.assertEqual(book_resp.status_code, 200)
            appt_id = json.loads(book_resp.content.decode('utf-8'))['appointment_id']

            # Admin filters pending directory requests
            list_resp = admin_appointments_view(self.factory.get('/api/admin/appointments?status=requests'))
            self.assertEqual(list_resp.status_code, 200)
            list_data = json.loads(list_resp.content.decode('utf-8'))
            self.assertTrue(any(a['id'] == appt_id for a in list_data['appointments']))

            # Admin confirms slot and updates fee to 1050.00 -> unlocks patient payment
            conf_dt = f'{open_date.isoformat()}T18:30'
            conf_resp = admin_appointments_view(self.factory.post(
                '/api/admin/appointments',
                data=json.dumps({
                    'id': appt_id,
                    'action': 'confirm',
                    'appointment_date': conf_dt,
                    'fee_amount': '1050.00',
                    'note': 'Confirmed with chamber manager',
                }),
                content_type='application/json',
            ))
            self.assertEqual(conf_resp.status_code, 200)
            conf_data = json.loads(conf_resp.content.decode('utf-8'))
            self.assertEqual(conf_data['appointment']['status'], 'confirmed')
            self.assertTrue(conf_data['appointment']['can_pay'])
            self.assertEqual(conf_data['appointment']['fee_amount'], '1050.00')

            inv = Invoice.objects.get(appointment_id=appt_id)
            self.assertEqual(inv.amount, Decimal('1050.00'))

            # Now patient payment succeeds for confirmed directory booking
            pay_resp = appointment_pay_view(
                self.factory.post(
                    f'/api/appointments/{appt_id}/pay',
                    data=json.dumps({'payment_method': 'Nagad'}),
                    content_type='application/json',
                ),
                appt_id,
            )
            self.assertEqual(pay_resp.status_code, 200)
            self.assertEqual(json.loads(pay_resp.content.decode('utf-8'))['appointment']['payment_status'], 'paid')

            # Admin cancel issues 100% refund
            can_resp = admin_appointments_view(self.factory.post(
                '/api/admin/appointments',
                data=json.dumps({'id': appt_id, 'action': 'cancel', 'reason': 'Chamber maintenance'}),
                content_type='application/json',
            ))
            self.assertEqual(can_resp.status_code, 200)
            can_data = json.loads(can_resp.content.decode('utf-8'))
            self.assertEqual(can_data['refund']['refund_percent'], 100)
            self.assertEqual(can_data['refund']['refund_amount'], '1050.00')
        finally:
            Invoice.objects.filter(appointment__doctor=unclaimed).delete()
            Appointment.objects.filter(doctor=unclaimed).delete()
            unclaimed.delete()

    @patch.dict(os.environ, {'ENFORCE_API_AUTH': 'true'})
    def test_10_admin_patient_history_and_patient_prescriptions_rbac(self):
        admin_user = User.objects.create(
            first_name='Desk',
            last_name='Admin',
            email=f'desk_admin_{os.urandom(3).hex()}@medisa.com',
            password_hash=hash_password('Pass123!'),
            role='admin',
        )
        rx = Prescription.objects.create(
            prescription_code=f'RX-{os.urandom(3).hex().upper()}',
            patient=self.patient,
            doctor=self.doctor,
            diagnosis='Essential Hypertension',
            medications_data=[{'name': 'Amlodipine', 'dosage': '5mg'}],
            advice='Monitor morning BP daily',
        )
        try:
            a_token = issue_auth_token(admin_user)
            p_token = issue_auth_token(self.patient)
            other_token = issue_auth_token(self.other_patient)

            # Patient blocked from admin patient history -> 403
            forbid = admin_patient_history_view(
                self.factory.get(
                    f'/api/admin/patients/{self.patient.id}/history',
                    HTTP_AUTHORIZATION=f'Bearer {p_token}',
                ),
                self.patient.id,
            )
            self.assertEqual(forbid.status_code, 403)

            # Admin patient registry list -> 200
            reg_resp = admin_patients_view(
                self.factory.get(
                    f'/api/admin/patients?search={self.patient.email}',
                    HTTP_AUTHORIZATION=f'Bearer {a_token}',
                )
            )
            self.assertEqual(reg_resp.status_code, 200)
            reg_data = json.loads(reg_resp.content.decode('utf-8'))
            self.assertTrue(any(p['id'] == self.patient.id for p in reg_data['patients']))

            # Admin longitudinal history -> includes adherence_summary and billing_summary
            hist_resp = admin_patient_history_view(
                self.factory.get(
                    f'/api/admin/patients/{self.patient.id}/history',
                    HTTP_AUTHORIZATION=f'Bearer {a_token}',
                ),
                self.patient.id,
            )
            self.assertEqual(hist_resp.status_code, 200)
            hist_data = json.loads(hist_resp.content.decode('utf-8'))
            self.assertIn('adherence_summary', hist_data)
            self.assertIn('billing_summary', hist_data)
            self.assertEqual(len(hist_data['prescriptions']), 1)

            # Patient prescriptions endpoint: owner allowed, other patient forbidden
            rx_forbid = patient_prescriptions_view(
                self.factory.get(
                    f'/api/prescriptions?user_id={self.patient.id}',
                    HTTP_AUTHORIZATION=f'Bearer {other_token}',
                )
            )
            self.assertEqual(rx_forbid.status_code, 403)

            rx_ok = patient_prescriptions_view(
                self.factory.get(
                    f'/api/prescriptions?user_id={self.patient.id}',
                    HTTP_AUTHORIZATION=f'Bearer {p_token}',
                )
            )
            self.assertEqual(rx_ok.status_code, 200)
            rx_data = json.loads(rx_ok.content.decode('utf-8'))
            self.assertEqual(rx_data['prescriptions'][0]['prescription_code'], rx.prescription_code)
        finally:
            rx.delete()
            admin_user.delete()

    def test_11_doctor_claim_directory_profile_on_register(self):
        suffix = os.urandom(3).hex()
        unclaimed = Doctor.objects.create(
            verification_tier='directory_unclaimed',
            doctor_name=f'Dr. Claimable {suffix}',
            specialization='Dermatologist',
            hospital='Labaid Specialized Hospital',
            city='Dhaka',
            consultation_fee=Decimal('900.00'),
            is_active=True,
        )
        created_user = None
        try:
            reg_resp = register_view(self.factory.post(
                '/api/auth/register',
                data=json.dumps({
                    'first_name': 'Claimable',
                    'last_name': suffix,
                    'email': f'claim_{suffix}@medisa.com',
                    'password': 'password123',
                    'role': 'doctor',
                    'claim_doctor_id': unclaimed.id,
                }),
                content_type='application/json',
            ))
            self.assertEqual(reg_resp.status_code, 200)
            reg_data = json.loads(reg_resp.content.decode('utf-8'))
            self.assertTrue(reg_data['success'])
            created_user = User.objects.get(pk=reg_data['user']['id'])
            unclaimed.refresh_from_db()
            self.assertEqual(unclaimed.user_id, created_user.id)
            self.assertEqual(unclaimed.verification_tier, 'claimed')
            self.assertTrue(unclaimed.schedules.filter(is_active=True).exists())
        finally:
            DoctorAvailability.objects.filter(doctor=unclaimed).delete()
            unclaimed.delete()
            if created_user:
                HealthProfile.objects.filter(user=created_user).delete()
                created_user.delete()


if __name__ == '__main__':
    unittest.main()
