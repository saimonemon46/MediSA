import json
import os
import time
from unittest.mock import patch

from django.test import RequestFactory, TestCase

from .models import Doctor, User
from .views import (
    admin_overview_view,
    dashboard_view,
    doctor_dashboard_view,
    hash_password,
    issue_auth_token,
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
