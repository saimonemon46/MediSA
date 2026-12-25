import json
import os
import time
from unittest.mock import patch

from django.test import RequestFactory, TestCase

from .models import BedAdmission, ClinicalReport, Doctor, HospitalDepartment, Prescription, User
from .views import (
    admin_overview_view,
    bed_admissions_view,
    clinical_report_softcopy_view,
    dashboard_view,
    doctor_dashboard_view,
    doctor_patient_history_view,
    doctor_patients_view,
    doctor_prescriptions_view,
    doctor_reports_view,
    hash_password,
    hospital_beds_view,
    issue_auth_token,
    patient_clinical_reports_view,
    patient_prescriptions_view,
    prescription_softcopy_view,
    verify_auth_token,
    verify_password,
)


class SecurityAndAuthTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.patient = User.objects.create(
            first_name='Alice',
            last_name='Patient',
            email='alice@example.com',
            password_hash=hash_password('StrongPass!99'),
            role='patient',
        )
        self.other_patient = User.objects.create(
            first_name='Bob',
            last_name='Other',
            email='bob@example.com',
            password_hash=hash_password('OtherPass!99'),
            role='patient',
        )
        self.doctor = User.objects.create(
            first_name='Doc',
            last_name='Smith',
            email='doc@example.com',
            password_hash=hash_password('DocPass!99'),
            role='doctor',
        )
        self.doctor_profile = Doctor.objects.create(
            user=self.doctor,
            doctor_name='Dr. Doc Smith',
            specialization='Cardiology',
        )
        self.admin = User.objects.create(
            first_name='Admin',
            last_name='User',
            email='admin@example.com',
            password_hash=hash_password('AdminPass!99'),
            role='admin',
        )

    def test_verify_password_rejects_backdoor_and_malformed_hashes(self):
        self.assertTrue(verify_password('StrongPass!99', self.patient.password_hash))
        self.assertFalse(verify_password('password123', 'not-a-valid-bcrypt-hash'))
        self.assertFalse(verify_password('password123', 'password123'))
        self.assertFalse(verify_password('', self.patient.password_hash))

    def test_token_expiration_enforced(self):
        token = issue_auth_token(self.patient)
        req = self.factory.get('/api/dashboard', HTTP_AUTHORIZATION=f'Bearer {token}')
        self.assertIsNotNone(verify_auth_token(req))

        with patch('medisa_api.views.helpers.time.time', return_value=int(time.time()) + 90000):
            self.assertIsNone(verify_auth_token(req))

    @patch.dict(os.environ, {'ENFORCE_API_AUTH': 'true'})
    def test_enforce_auth_blocks_unauthenticated_and_idor(self):
        # Unauthenticated request -> 401
        req_unauth = self.factory.get(f'/api/dashboard?user_id={self.patient.id}')
        resp_unauth = dashboard_view(req_unauth)
        self.assertEqual(resp_unauth.status_code, 401)

        # Patient trying to access another patient's dashboard -> 403 (IDOR blocked)
        p_token = issue_auth_token(self.patient)
        req_idor = self.factory.get(
            f'/api/dashboard?user_id={self.other_patient.id}',
            HTTP_AUTHORIZATION=f'Bearer {p_token}',
        )
        resp_idor = dashboard_view(req_idor)
        self.assertEqual(resp_idor.status_code, 403)

        # Patient accessing own dashboard -> 200
        req_own = self.factory.get(
            f'/api/dashboard?user_id={self.patient.id}',
            HTTP_AUTHORIZATION=f'Bearer {p_token}',
        )
        resp_own = dashboard_view(req_own)
        self.assertEqual(resp_own.status_code, 200)
        self.assertTrue(json.loads(resp_own.content)['success'])

    @patch.dict(os.environ, {'ENFORCE_API_AUTH': 'true'})
    def test_role_based_access_control(self):
        p_token = issue_auth_token(self.patient)
        d_token = issue_auth_token(self.doctor)
        a_token = issue_auth_token(self.admin)

        # Patient cannot access doctor or admin endpoints
        self.assertEqual(
            doctor_dashboard_view(self.factory.get('/api/doctor/dashboard', HTTP_AUTHORIZATION=f'Bearer {p_token}')).status_code,
            403,
        )
        self.assertEqual(
            admin_overview_view(self.factory.get('/api/admin/overview', HTTP_AUTHORIZATION=f'Bearer {p_token}')).status_code,
            403,
        )

        # Doctor can access doctor endpoint, not admin endpoint
        self.assertEqual(
            doctor_dashboard_view(self.factory.get(f'/api/doctor/dashboard?doctor_id={self.doctor_profile.id}', HTTP_AUTHORIZATION=f'Bearer {d_token}')).status_code,
            200,
        )
        self.assertEqual(
            admin_overview_view(self.factory.get('/api/admin/overview', HTTP_AUTHORIZATION=f'Bearer {d_token}')).status_code,
            403,
        )

        # Admin can access admin endpoint
        self.assertEqual(
            admin_overview_view(self.factory.get('/api/admin/overview', HTTP_AUTHORIZATION=f'Bearer {a_token}')).status_code,
            200,
        )


class ClinicalReportAndIsolationTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        pw = hash_password('Pass!12345')
        self.patient = User.objects.create(
            first_name='John',
            last_name='Doe',
            email='john.visit@example.com',
            password_hash=pw,
            role='patient',
        )
        self.other_patient = User.objects.create(
            first_name='Sarah',
            last_name='Rahman',
            email='sarah.visit@example.com',
            password_hash=pw,
            role='patient',
        )
        self.doc_user_a = User.objects.create(
            first_name='Rahim',
            last_name='Ahmed',
            email='doc.a@medisa.com',
            password_hash=pw,
            role='doctor',
        )
        self.doc_user_b = User.objects.create(
            first_name='Nasrin',
            last_name='Islam',
            email='doc.b@medisa.com',
            password_hash=pw,
            role='doctor',
        )
        self.doctor_a = Doctor.objects.create(
            user=self.doc_user_a,
            doctor_name='Dr. Rahim Ahmed',
            specialization='Cardiologist',
            hospital='Dhaka Medical College Hospital',
            license_number='BMDC-A-101',
        )
        self.doctor_b = Doctor.objects.create(
            user=self.doc_user_b,
            doctor_name='Dr. Nasrin Islam',
            specialization='Dermatologist',
            hospital='Square Hospital Dhaka',
            license_number='BMDC-B-202',
        )

    def _post_json(self, view_fn, path, payload, token=None):
        headers = {'HTTP_AUTHORIZATION': f'Bearer {token}'} if token else {}
        req = self.factory.post(
            path,
            data=json.dumps(payload),
            content_type='application/json',
            **headers,
        )
        return view_fn(req)

    def test_multi_visit_report_generation_pdf_and_search(self):
        tok_a = issue_auth_token(self.doc_user_a)
        with patch.dict(os.environ, {'ENFORCE_API_AUTH': 'true'}):
            r1 = self._post_json(
                doctor_reports_view,
                '/api/doctor/reports',
                {
                    'patient_id': self.patient.id,
                    'report_type': 'consultation',
                    'diagnosis': 'Stage 1 Hypertension',
                    'chief_complaint': 'Mild headache and elevated BP',
                    'vitals_snapshot': {'bp': '142/90 mmHg', 'heart_rate': 82},
                    'treatment_plan': 'Low salt diet and Amlodipine 5mg',
                },
                token=tok_a,
            )
            self.assertEqual(r1.status_code, 201)
            d1 = json.loads(r1.content)
            self.assertEqual(d1['report']['visit_number'], 1)
            self.assertGreater(d1['report']['softcopy_size'], 100)

            r2 = self._post_json(
                doctor_reports_view,
                '/api/doctor/reports',
                {
                    'patient_id': self.patient.id,
                    'report_type': 'follow_up',
                    'diagnosis': 'Controlled Hypertension',
                    'chief_complaint': '2nd visit follow-up',
                },
                token=tok_a,
            )
            self.assertEqual(r2.status_code, 201)
            d2 = json.loads(r2.content)
            self.assertEqual(d2['report']['visit_number'], 2)
            self.assertEqual(d2['report']['total_visits_with_doctor'], 2)

            # Verify valid PDF softcopy bytes
            pdf_req = self.factory.get(
                f"/api/clinical-reports/{d1['report']['id']}/softcopy",
                HTTP_AUTHORIZATION=f'Bearer {tok_a}',
            )
            pdf_res = clinical_report_softcopy_view(pdf_req, d1['report']['id'])
            self.assertEqual(pdf_res.status_code, 200)
            self.assertEqual(pdf_res['Content-Type'], 'application/pdf')
            self.assertTrue(pdf_res.content.startswith(b'%PDF-1.4'))

            # Search by numeric ID, #ID, PAT-ID, and full name
            for q in (str(self.patient.id), f"#{self.patient.id}", f"PAT-{self.patient.id}", 'John Doe'):
                s_req = self.factory.get(
                    '/api/doctor/reports',
                    data={'search': q},
                    HTTP_AUTHORIZATION=f'Bearer {tok_a}',
                )
                s_res = doctor_reports_view(s_req)
                self.assertEqual(s_res.status_code, 200)
                s_data = json.loads(s_res.content)
                self.assertEqual(len(s_data['reports']), 2, f'Expected 2 visits for query {q}')

                p_req = self.factory.get(
                    '/api/doctor/patients',
                    data={'search': q},
                    HTTP_AUTHORIZATION=f'Bearer {tok_a}',
                )
                p_res = doctor_patients_view(p_req)
                self.assertEqual(p_res.status_code, 200)
                p_data = json.loads(p_res.content)
                self.assertEqual(len(p_data['patients']), 1)
                self.assertEqual(p_data['patients'][0]['id'], self.patient.id)

    def test_strict_per_doctor_isolation_and_patient_visibility(self):
        tok_a = issue_auth_token(self.doc_user_a)
        tok_b = issue_auth_token(self.doc_user_b)
        tok_pat = issue_auth_token(self.patient)
        tok_other_pat = issue_auth_token(self.other_patient)

        with patch.dict(os.environ, {'ENFORCE_API_AUTH': 'true'}):
            # Doctor A and Doctor B both treat the SAME patient
            res_a = self._post_json(
                doctor_reports_view,
                '/api/doctor/reports',
                {'patient_id': self.patient.id, 'diagnosis': 'Cardiology Dx'},
                token=tok_a,
            )
            res_b = self._post_json(
                doctor_reports_view,
                '/api/doctor/reports',
                {'patient_id': self.patient.id, 'diagnosis': 'Dermatology Dx'},
                token=tok_b,
            )
            rep_a_id = json.loads(res_a.content)['report']['id']
            rep_b_id = json.loads(res_b.content)['report']['id']

            # Doctor A also issues an E-Rx, Doctor B issues an E-Rx
            rx_a_res = self._post_json(
                doctor_prescriptions_view,
                '/api/doctor/prescriptions',
                {
                    'patient_id': self.patient.id,
                    'diagnosis': 'Cardiology Rx',
                    'medications': [{'name': 'Amlodipine', 'dosage': '5mg', 'frequency': 'once_daily'}],
                },
                token=tok_a,
            )
            rx_b_res = self._post_json(
                doctor_prescriptions_view,
                '/api/doctor/prescriptions',
                {
                    'patient_id': self.patient.id,
                    'diagnosis': 'Dermatology Rx',
                    'medications': [{'name': 'Cetirizine', 'dosage': '10mg', 'frequency': 'once_daily'}],
                },
                token=tok_b,
            )
            rx_a_id = json.loads(rx_a_res.content)['prescription_id']
            rx_b_id = json.loads(rx_b_res.content)['prescription_id']

            # Doctor A tries to list reports even spoofing doctor_id=doctor_b.id -> only sees Doctor A's report
            list_a = doctor_reports_view(
                self.factory.get(
                    f'/api/doctor/reports?doctor_id={self.doctor_b.id}&patient_id={self.patient.id}',
                    HTTP_AUTHORIZATION=f'Bearer {tok_a}',
                )
            )
            reports_a = json.loads(list_a.content)['reports']
            self.assertEqual(len(reports_a), 1)
            self.assertEqual(reports_a[0]['id'], rep_a_id)

            # Doctor A tries to fetch Doctor B's softcopy -> 403 Forbidden
            forbid_rep = clinical_report_softcopy_view(
                self.factory.get(f'/api/clinical-reports/{rep_b_id}/softcopy', HTTP_AUTHORIZATION=f'Bearer {tok_a}'),
                rep_b_id,
            )
            self.assertEqual(forbid_rep.status_code, 403)

            forbid_rx = prescription_softcopy_view(
                self.factory.get(f'/api/prescriptions/{rx_b_id}/softcopy', HTTP_AUTHORIZATION=f'Bearer {tok_a}'),
                rx_b_id,
            )
            self.assertEqual(forbid_rx.status_code, 403)

            # Doctor A's prescription list is strictly scoped to Doctor A
            rx_list_a = doctor_prescriptions_view(
                self.factory.get(
                    f'/api/doctor/prescriptions?doctor_id={self.doctor_b.id}',
                    HTTP_AUTHORIZATION=f'Bearer {tok_a}',
                )
            )
            rx_items_a = json.loads(rx_list_a.content)['prescriptions']
            self.assertEqual([x['id'] for x in rx_items_a], [rx_a_id])

            # Doctor A's patient history dossier only exposes Doctor A's reports & prescriptions
            hist_a = doctor_patient_history_view(
                self.factory.get(f'/api/doctor/patients/{self.patient.id}/history', HTTP_AUTHORIZATION=f'Bearer {tok_a}'),
                self.patient.id,
            )
            hist_data = json.loads(hist_a.content)
            self.assertEqual([r['id'] for r in hist_data['clinical_reports']], [rep_a_id])
            self.assertEqual([p['id'] for p in hist_data['prescriptions']], [rx_a_id])

            # Patient sees BOTH Doctor A and Doctor B reports & prescriptions
            pat_reps = patient_clinical_reports_view(
                self.factory.get(f'/api/clinical-reports?user_id={self.patient.id}', HTTP_AUTHORIZATION=f'Bearer {tok_pat}')
            )
            self.assertEqual(pat_reps.status_code, 200)
            self.assertEqual({r['id'] for r in json.loads(pat_reps.content)['reports']}, {rep_a_id, rep_b_id})

            pat_rxs = patient_prescriptions_view(
                self.factory.get(f'/api/prescriptions?user_id={self.patient.id}', HTTP_AUTHORIZATION=f'Bearer {tok_pat}')
            )
            self.assertEqual(pat_rxs.status_code, 200)
            self.assertEqual({p['id'] for p in json.loads(pat_rxs.content)['prescriptions']}, {rx_a_id, rx_b_id})

            # Patient can download softcopy from both doctors
            ok_pat_pdf = clinical_report_softcopy_view(
                self.factory.get(f'/api/clinical-reports/{rep_b_id}/softcopy', HTTP_AUTHORIZATION=f'Bearer {tok_pat}'),
                rep_b_id,
            )
            self.assertEqual(ok_pat_pdf.status_code, 200)
            self.assertTrue(ok_pat_pdf.content.startswith(b'%PDF-1.4'))

            # Another patient cannot download John's softcopy -> 403
            forbid_other = clinical_report_softcopy_view(
                self.factory.get(f'/api/clinical-reports/{rep_a_id}/softcopy', HTTP_AUTHORIZATION=f'Bearer {tok_other_pat}'),
                rep_a_id,
            )
            self.assertEqual(forbid_other.status_code, 403)

    @patch.dict(os.environ, {'ENFORCE_API_AUTH': 'true'})
    def test_bed_admission_three_role_lifecycle(self):
        admin_user = User.objects.create(
            first_name='Admin',
            last_name='Desk',
            email='admin.beds@medisa.com',
            password_hash=hash_password('AdminPass!99'),
            role='admin',
        )
        dept = HospitalDepartment.objects.create(
            name='Cardiology & Coronary Care',
            hospital_name='MediSA Central',
            head_doctor=self.doctor_a,
            total_beds=10,
            occupied_beds=4,
        )
        tok_pat = issue_auth_token(self.patient)
        tok_other = issue_auth_token(self.other_patient)
        tok_doc = issue_auth_token(self.doc_user_a)
        tok_admin = issue_auth_token(admin_user)

        # 1. Patient reads live bed availability and submits bed request
        beds_res = hospital_beds_view(
            self.factory.get('/api/erp/beds', HTTP_AUTHORIZATION=f'Bearer {tok_pat}')
        )
        self.assertEqual(beds_res.status_code, 200)
        beds_data = json.loads(beds_res.content)
        self.assertEqual(beds_data['summary']['available_beds'], 6)

        create_res = bed_admissions_view(
            self.factory.post(
                '/api/erp/bed-admissions',
                data=json.dumps({
                    'department_id': dept.id,
                    'patient_id': self.patient.id,
                    'urgency': 'urgent',
                    'reason': 'Chest tightness needing telemetry',
                }),
                content_type='application/json',
                HTTP_AUTHORIZATION=f'Bearer {tok_pat}',
            )
        )
        self.assertEqual(create_res.status_code, 201)
        adm = json.loads(create_res.content)['admission']
        adm_id = adm['id']
        self.assertEqual(adm['status'], 'requested')

        # 2. Duplicate active request by same patient -> 409
        dup_res = bed_admissions_view(
            self.factory.post(
                '/api/erp/bed-admissions',
                data=json.dumps({
                    'department_id': dept.id,
                    'patient_id': self.patient.id,
                    'reason': 'Second request',
                }),
                content_type='application/json',
                HTTP_AUTHORIZATION=f'Bearer {tok_pat}',
            )
        )
        self.assertEqual(dup_res.status_code, 409)

        # 3. Patient cannot self-admit; another patient cannot view or cancel
        self_admit_res = bed_admissions_view(
            self.factory.patch(
                '/api/erp/bed-admissions',
                data=json.dumps({'id': adm_id, 'action': 'admit'}),
                content_type='application/json',
                HTTP_AUTHORIZATION=f'Bearer {tok_pat}',
            )
        )
        self.assertEqual(self_admit_res.status_code, 403)

        other_get_res = bed_admissions_view(
            self.factory.get(
                f'/api/erp/bed-admissions?patient_id={self.patient.id}',
                HTTP_AUTHORIZATION=f'Bearer {tok_other}',
            )
        )
        self.assertEqual(other_get_res.status_code, 403)

        other_cancel_res = bed_admissions_view(
            self.factory.patch(
                '/api/erp/bed-admissions',
                data=json.dumps({'id': adm_id, 'action': 'cancel'}),
                content_type='application/json',
                HTTP_AUTHORIZATION=f'Bearer {tok_other}',
            )
        )
        self.assertEqual(other_cancel_res.status_code, 403)

        # 4. Admin approves & admits -> occupied_beds increments by 1
        admit_res = bed_admissions_view(
            self.factory.patch(
                '/api/erp/bed-admissions',
                data=json.dumps({'id': adm_id, 'action': 'admit', 'bed_number': 'CARD-05'}),
                content_type='application/json',
                HTTP_AUTHORIZATION=f'Bearer {tok_admin}',
            )
        )
        self.assertEqual(admit_res.status_code, 200)
        adm = json.loads(admit_res.content)['admission']
        self.assertEqual(adm['status'], 'admitted')
        self.assertEqual(adm['bed_number'], 'CARD-05')
        dept.refresh_from_db()
        self.assertEqual(dept.occupied_beds, 5)

        # 5. Doctor requests discharge with clinical notes
        doc_clr_res = bed_admissions_view(
            self.factory.patch(
                '/api/erp/bed-admissions',
                data=json.dumps({
                    'id': adm_id,
                    'action': 'request_discharge',
                    'clinical_notes': 'Stable for 24h, cleared for home discharge.',
                }),
                content_type='application/json',
                HTTP_AUTHORIZATION=f'Bearer {tok_doc}',
            )
        )
        self.assertEqual(doc_clr_res.status_code, 200)
        adm = json.loads(doc_clr_res.content)['admission']
        self.assertEqual(adm['status'], 'discharge_requested')
        self.assertIn('Stable for 24h', adm['clinical_notes'])

        # 6. Admin finalizes discharge -> occupied_beds decrements back to 4
        disch_res = bed_admissions_view(
            self.factory.patch(
                '/api/erp/bed-admissions',
                data=json.dumps({'id': adm_id, 'action': 'discharge'}),
                content_type='application/json',
                HTTP_AUTHORIZATION=f'Bearer {tok_admin}',
            )
        )
        self.assertEqual(disch_res.status_code, 200)
        adm = json.loads(disch_res.content)['admission']
        self.assertEqual(adm['status'], 'discharged')
        self.assertIsNotNone(adm['discharged_at'])
        dept.refresh_from_db()
        self.assertEqual(dept.occupied_beds, 4)
        self.assertEqual(BedAdmission.objects.filter(id=adm_id, status='discharged').count(), 1)
