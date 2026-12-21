#!/usr/bin/env python3
"""
test_sslcommerz_payments.py
Unit tests for SSLCommerz Sandbox payment gateway integration:
1. Missing credentials -> 503
2. Session initiation -> creates PaymentTransaction, calls sandbox URL, returns gateway_url
3. Success callback -> validates val_id, settles Invoice & Appointment, redirects to /payment/result
4. Idempotent duplicate IPN + success callback
5. Amount tampering detection -> rejects settlement & redirects with status=failed
6. Fail & cancel callbacks -> updates transaction status without settling invoice
"""

import json
import os
import sys
import unittest
from datetime import timedelta
from decimal import Decimal
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'backend_django'))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'medisa_backend.settings')

import django
django.setup()

from django.test import RequestFactory
from django.utils import timezone

from medisa_api.models import Appointment, Doctor, Invoice, PaymentTransaction, User
from medisa_api.views import (
    hash_password,
    issue_auth_token,
    sslcommerz_cancel_view,
    sslcommerz_config_view,
    sslcommerz_fail_view,
    sslcommerz_init_view,
    sslcommerz_ipn_view,
    sslcommerz_status_view,
    sslcommerz_success_view,
)


class SslcommerzSandboxTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.factory = RequestFactory()
        cls.patient = User.objects.create(
            first_name='SSL',
            last_name='Tester',
            email=f'ssl.tester.{os.urandom(3).hex()}@example.com',
            password_hash=hash_password('TestPass123!'),
            role='patient',
            phone='01711000111',
        )
        cls.doctor = Doctor.objects.create(
            doctor_name='Dr. Sandbox Cardiologist',
            specialization='Cardiology',
            hospital='Square Hospital',
            consultation_fee=Decimal('1200.00'),
            verification_tier='verified_partner',
        )
        cls.token = issue_auth_token(cls.patient)

    @classmethod
    def tearDownClass(cls):
        PaymentTransaction.objects.filter(patient=cls.patient).delete()
        Invoice.objects.filter(patient=cls.patient).delete()
        Appointment.objects.filter(user=cls.patient).delete()
        cls.doctor.delete()
        cls.patient.delete()
        super().tearDownClass()

    def _create_pending_appointment_and_invoice(self, amount='1200.00'):
        appt = Appointment.objects.create(
            user=self.patient,
            doctor=self.doctor,
            appointment_date=timezone.now() + timedelta(days=2),
            status='pending',
            payment_status='unpaid',
            fee_amount=Decimal(amount),
            consultation_type='in_person',
        )
        inv = Invoice.objects.create(
            invoice_id=f"INV-SSLC-{os.urandom(3).hex().upper()}",
            patient=self.patient,
            doctor=self.doctor,
            appointment=appt,
            service_type=f"{self.doctor.specialization} Consultation ({self.doctor.doctor_name})",
            amount=Decimal(amount),
            currency='BDT',
            status='pending',
        )
        return appt, inv

    def test_01_missing_credentials_returns_503(self):
        _, inv = self._create_pending_appointment_and_invoice()
        with patch.dict(
            os.environ,
            {
                'SSLCOMMERZ_STORE_ID': '',
                'SSLCOMMERZ_STORE_PASSWD': '',
                'SSLCOMMERZ_IS_SANDBOX': 'true',
            },
        ):
            cfg_req = self.factory.get('/api/payments/sslcommerz/config')
            cfg_resp = sslcommerz_config_view(cfg_req)
            self.assertEqual(cfg_resp.status_code, 200)
            cfg_data = json.loads(cfg_resp.content.decode('utf-8'))
            self.assertFalse(cfg_data['configured'])
            self.assertTrue(cfg_data['is_sandbox'])

            req = self.factory.post(
                '/api/payments/sslcommerz/init',
                data=json.dumps({'invoice_id': inv.invoice_id, 'return_to': 'invoices'}),
                content_type='application/json',
                HTTP_AUTHORIZATION=f'Bearer {self.token}',
            )
            resp = sslcommerz_init_view(req)
            self.assertEqual(resp.status_code, 503)
            data = json.loads(resp.content.decode('utf-8'))
            self.assertFalse(data['success'])
            self.assertIn('not configured', data['message'])

    def test_02_init_and_success_callback_settles_invoice_and_appointment(self):
        appt, inv = self._create_pending_appointment_and_invoice('1200.00')
        mock_init_resp = MagicMock()
        mock_init_resp.json.return_value = {
            'status': 'SUCCESS',
            'sessionkey': 'SESS-SANDBOX-12345',
            'GatewayPageURL': 'https://sandbox.sslcommerz.com/EasyCheckOut/test-session-123',
        }

        with patch.dict(
            os.environ,
            {
                'SSLCOMMERZ_STORE_ID': 'medisatest123',
                'SSLCOMMERZ_STORE_PASSWD': 'medisatest123@ssl',
                'SSLCOMMERZ_IS_SANDBOX': 'true',
                'SSLCOMMERZ_BACKEND_URL': 'http://localhost:8082',
                'SSLCOMMERZ_FRONTEND_URL': 'http://localhost:3000',
            },
        ), patch('medisa_api.sslcommerz_service.requests.post', return_value=mock_init_resp) as mock_post:
            init_req = self.factory.post(
                '/api/payments/sslcommerz/init',
                data=json.dumps({'appointment_id': appt.id, 'return_to': 'appointments'}),
                content_type='application/json',
                HTTP_AUTHORIZATION=f'Bearer {self.token}',
            )
            init_resp = sslcommerz_init_view(init_req)
            self.assertEqual(init_resp.status_code, 200)
            init_data = json.loads(init_resp.content.decode('utf-8'))
            self.assertTrue(init_data['success'])
            self.assertEqual(
                init_data['gateway_url'],
                'https://sandbox.sslcommerz.com/EasyCheckOut/test-session-123',
            )
            self.assertTrue(init_data['is_sandbox'])
            tran_id = init_data['tran_id']

            mock_post.assert_called_once()
            called_url = mock_post.call_args[0][0]
            self.assertEqual(called_url, 'https://sandbox.sslcommerz.com/gwprocess/v4/api.php')

            txn = PaymentTransaction.objects.get(tran_id=tran_id)
            self.assertEqual(txn.status, 'initiated')
            self.assertEqual(txn.invoice_id, inv.id)

            mock_val_resp = MagicMock()
            mock_val_resp.json.return_value = {
                'status': 'VALID',
                'tran_id': tran_id,
                'val_id': 'VAL-SANDBOX-999',
                'amount': '1200.00',
                'currency': 'BDT',
                'bank_tran_id': 'BANK-TXN-888',
                'card_type': 'BKASH-BKash',
                'card_brand': 'MOBILEBANKING',
                'card_issuer': 'bKash',
            }

            with patch('medisa_api.sslcommerz_service.requests.get', return_value=mock_val_resp) as mock_get:
                cb_req = self.factory.post(
                    '/api/payments/sslcommerz/success',
                    data={'tran_id': tran_id, 'val_id': 'VAL-SANDBOX-999'},
                )
                cb_resp = sslcommerz_success_view(cb_req)
                self.assertEqual(cb_resp.status_code, 302)
                parsed = urlparse(cb_resp['Location'])
                self.assertEqual(parsed.path, '/payment/result')
                qs = parse_qs(parsed.query)
                self.assertEqual(qs['status'], ['success'])
                self.assertEqual(qs['tran_id'], [tran_id])
                self.assertEqual(qs['return_to'], ['appointments'])
                mock_get.assert_called_once()

                # Duplicate IPN should be idempotent and not call validator again
                ipn_req = self.factory.post(
                    '/api/payments/sslcommerz/ipn',
                    data={'tran_id': tran_id, 'val_id': 'VAL-SANDBOX-999', 'status': 'VALID'},
                )
                ipn_resp = sslcommerz_ipn_view(ipn_req)
                self.assertEqual(ipn_resp.status_code, 200)
                ipn_data = json.loads(ipn_resp.content.decode('utf-8'))
                self.assertTrue(ipn_data['success'])
                self.assertEqual(mock_get.call_count, 1)

        inv.refresh_from_db()
        appt.refresh_from_db()
        txn.refresh_from_db()
        self.assertEqual(inv.status, 'paid')
        self.assertEqual(inv.transaction_ref, tran_id)
        self.assertEqual(appt.payment_status, 'paid')
        self.assertEqual(appt.status, 'confirmed')
        self.assertEqual(txn.status, 'validated')
        self.assertEqual(txn.val_id, 'VAL-SANDBOX-999')

        status_req = self.factory.get(
            f'/api/payments/sslcommerz/status/{tran_id}',
            HTTP_AUTHORIZATION=f'Bearer {self.token}',
        )
        status_resp = sslcommerz_status_view(status_req, tran_id)
        self.assertEqual(status_resp.status_code, 200)
        status_data = json.loads(status_resp.content.decode('utf-8'))
        self.assertEqual(status_data['transaction']['status'], 'validated')

    def test_03_amount_tampering_rejected(self):
        appt, inv = self._create_pending_appointment_and_invoice('1200.00')
        txn = PaymentTransaction.objects.create(
            tran_id=f"SSLC-{os.urandom(5).hex().upper()}",
            invoice=inv,
            appointment=appt,
            patient=self.patient,
            gateway='sslcommerz_sandbox',
            amount=Decimal('1200.00'),
            currency='BDT',
            status='initiated',
            return_to='invoices',
        )

        mock_val_resp = MagicMock()
        mock_val_resp.json.return_value = {
            'status': 'VALID',
            'tran_id': txn.tran_id,
            'val_id': 'VAL-TAMPER-1',
            'amount': '100.00',
            'currency': 'BDT',
        }

        with patch.dict(
            os.environ,
            {
                'SSLCOMMERZ_STORE_ID': 'medisatest123',
                'SSLCOMMERZ_STORE_PASSWD': 'medisatest123@ssl',
                'SSLCOMMERZ_IS_SANDBOX': 'true',
                'SSLCOMMERZ_FRONTEND_URL': 'http://localhost:3000',
            },
        ), patch('medisa_api.sslcommerz_service.requests.get', return_value=mock_val_resp):
            cb_req = self.factory.post(
                '/api/payments/sslcommerz/success',
                data={'tran_id': txn.tran_id, 'val_id': 'VAL-TAMPER-1'},
            )
            cb_resp = sslcommerz_success_view(cb_req)
            self.assertEqual(cb_resp.status_code, 302)
            qs = parse_qs(urlparse(cb_resp['Location']).query)
            self.assertEqual(qs['status'], ['failed'])

        inv.refresh_from_db()
        appt.refresh_from_db()
        txn.refresh_from_db()
        self.assertEqual(inv.status, 'pending')
        self.assertEqual(appt.payment_status, 'unpaid')
        self.assertEqual(txn.status, 'validation_failed')

    def test_04_fail_and_cancel_callbacks_do_not_settle_invoice(self):
        appt1, inv1 = self._create_pending_appointment_and_invoice('800.00')
        txn_fail = PaymentTransaction.objects.create(
            tran_id=f"SSLC-{os.urandom(5).hex().upper()}",
            invoice=inv1,
            appointment=appt1,
            patient=self.patient,
            amount=Decimal('800.00'),
            status='initiated',
            return_to='invoices',
        )
        fail_resp = sslcommerz_fail_view(
            self.factory.post('/api/payments/sslcommerz/fail', data={'tran_id': txn_fail.tran_id, 'error': 'Insufficient funds'})
        )
        self.assertEqual(fail_resp.status_code, 302)
        self.assertEqual(parse_qs(urlparse(fail_resp['Location']).query)['status'], ['failed'])
        txn_fail.refresh_from_db()
        inv1.refresh_from_db()
        self.assertEqual(txn_fail.status, 'failed')
        self.assertEqual(inv1.status, 'pending')

        appt2, inv2 = self._create_pending_appointment_and_invoice('900.00')
        txn_cancel = PaymentTransaction.objects.create(
            tran_id=f"SSLC-{os.urandom(5).hex().upper()}",
            invoice=inv2,
            appointment=appt2,
            patient=self.patient,
            amount=Decimal('900.00'),
            status='initiated',
            return_to='appointments',
        )
        cancel_resp = sslcommerz_cancel_view(
            self.factory.post('/api/payments/sslcommerz/cancel', data={'tran_id': txn_cancel.tran_id})
        )
        self.assertEqual(cancel_resp.status_code, 302)
        self.assertEqual(parse_qs(urlparse(cancel_resp['Location']).query)['status'], ['cancelled'])
        txn_cancel.refresh_from_db()
        inv2.refresh_from_db()
        self.assertEqual(txn_cancel.status, 'cancelled')
        self.assertEqual(inv2.status, 'pending')


if __name__ == '__main__':
    unittest.main(verbosity=2)
