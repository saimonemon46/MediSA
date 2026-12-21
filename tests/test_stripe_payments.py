#!/usr/bin/env python3
"""
test_stripe_payments.py
Unit tests for Stripe Test Mode payment gateway integration:
1. Missing key -> 503; live key (sk_live_...) blocked -> 400
2. Session initiation -> calls Stripe Checkout Sessions API, creates PaymentTransaction(gateway='stripe_test')
3. Success callback -> verifies session, settles Invoice & Appointment, auto-confirms appointment, redirects
4. Duplicate webhook (checkout.session.completed) is idempotent
5. Amount mismatch -> validation_failed and redirect with status=failed
6. Cancel callback -> marks cancelled without settling invoice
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
    payment_status_view,
    stripe_cancel_view,
    stripe_config_view,
    stripe_init_view,
    stripe_success_view,
    stripe_webhook_view,
)


class StripeTestModeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.factory = RequestFactory()
        cls.patient = User.objects.create(
            first_name='Stripe',
            last_name='Tester',
            email=f'stripe.tester.{os.urandom(3).hex()}@example.com',
            password_hash=hash_password('TestPass123!'),
            role='patient',
            phone='01711000222',
        )
        cls.doctor = Doctor.objects.create(
            doctor_name='Dr. Stripe Cardiologist',
            specialization='Cardiology',
            hospital='Evercare Hospital',
            consultation_fee=Decimal('1500.00'),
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

    def _create_pending_appointment_and_invoice(self, amount='1500.00'):
        appt = Appointment.objects.create(
            user=self.patient,
            doctor=self.doctor,
            appointment_date=timezone.now() + timedelta(days=3),
            status='pending',
            payment_status='unpaid',
            fee_amount=Decimal(amount),
            consultation_type='in_person',
        )
        inv = Invoice.objects.create(
            invoice_id=f"INV-STRP-{os.urandom(3).hex().upper()}",
            patient=self.patient,
            doctor=self.doctor,
            appointment=appt,
            service_type=f"{self.doctor.specialization} Consultation ({self.doctor.doctor_name})",
            amount=Decimal(amount),
            currency='BDT',
            status='pending',
        )
        return appt, inv

    def test_01_missing_key_returns_503_and_live_key_blocked(self):
        _, inv = self._create_pending_appointment_and_invoice()
        with patch.dict(
            os.environ,
            {
                'STRIPE_SECRET_KEY': '',
                'STRIPE_ALLOW_LIVE': 'false',
            },
        ):
            cfg_resp = stripe_config_view(self.factory.get('/api/payments/stripe/config'))
            self.assertEqual(cfg_resp.status_code, 200)
            cfg_data = json.loads(cfg_resp.content.decode('utf-8'))
            self.assertFalse(cfg_data['configured'])
            self.assertFalse(cfg_data['is_test_mode'])

            req = self.factory.post(
                '/api/payments/stripe/init',
                data=json.dumps({'invoice_id': inv.invoice_id, 'return_to': 'invoices'}),
                content_type='application/json',
                HTTP_AUTHORIZATION=f'Bearer {self.token}',
            )
            resp = stripe_init_view(req)
            self.assertEqual(resp.status_code, 503)

        with patch.dict(
            os.environ,
            {
                'STRIPE_SECRET_KEY': 'sk_live_blocked_example_key',
                'STRIPE_ALLOW_LIVE': 'false',
            },
        ):
            req_live = self.factory.post(
                '/api/payments/stripe/init',
                data=json.dumps({'invoice_id': inv.invoice_id, 'return_to': 'invoices'}),
                content_type='application/json',
                HTTP_AUTHORIZATION=f'Bearer {self.token}',
            )
            resp_live = stripe_init_view(req_live)
            self.assertEqual(resp_live.status_code, 400)
            self.assertIn('Live Stripe keys are blocked', json.loads(resp_live.content.decode('utf-8'))['message'])

    def test_02_init_success_and_idempotent_webhook(self):
        appt, inv = self._create_pending_appointment_and_invoice('1500.00')
        mock_init_resp = MagicMock()
        mock_init_resp.status_code = 200
        mock_init_resp.json.return_value = {
            'id': 'cs_test_a1b2c3d4',
            'url': 'https://checkout.stripe.com/c/pay/cs_test_a1b2c3d4',
        }

        with patch.dict(
            os.environ,
            {
                'STRIPE_SECRET_KEY': 'sk_test_51MockKeyForUnitTestsOnly',
                'STRIPE_WEBHOOK_SECRET': '',
                'STRIPE_ALLOW_LIVE': 'false',
                'STRIPE_BACKEND_URL': 'http://localhost:8082',
                'STRIPE_FRONTEND_URL': 'http://localhost:3000',
            },
        ), patch('medisa_api.stripe_service.requests.post', return_value=mock_init_resp) as mock_post:
            init_req = self.factory.post(
                '/api/payments/stripe/init',
                data=json.dumps({'appointment_id': appt.id, 'return_to': 'appointments'}),
                content_type='application/json',
                HTTP_AUTHORIZATION=f'Bearer {self.token}',
            )
            init_resp = stripe_init_view(init_req)
            self.assertEqual(init_resp.status_code, 200)
            init_data = json.loads(init_resp.content.decode('utf-8'))
            self.assertTrue(init_data['success'])
            self.assertEqual(init_data['gateway'], 'stripe')
            self.assertTrue(init_data['is_test_mode'])
            self.assertEqual(init_data['gateway_url'], 'https://checkout.stripe.com/c/pay/cs_test_a1b2c3d4')
            tran_id = init_data['tran_id']

            mock_post.assert_called_once()
            self.assertEqual(mock_post.call_args[0][0], 'https://api.stripe.com/v1/checkout/sessions')

            txn = PaymentTransaction.objects.get(tran_id=tran_id)
            self.assertEqual(txn.gateway, 'stripe_test')
            self.assertEqual(txn.session_key, 'cs_test_a1b2c3d4')

            mock_get_resp = MagicMock()
            mock_get_resp.status_code = 200
            mock_get_resp.json.return_value = {
                'id': 'cs_test_a1b2c3d4',
                'payment_status': 'paid',
                'amount_total': 150000,
                'currency': 'bdt',
                'payment_intent': {
                    'id': 'pi_test_999888',
                    'payment_method': {
                        'card': {'brand': 'visa', 'last4': '4242'},
                    },
                },
            }

            with patch('medisa_api.stripe_service.requests.get', return_value=mock_get_resp) as mock_get:
                cb_req = self.factory.get(
                    f'/api/payments/stripe/success?session_id=cs_test_a1b2c3d4&tran_id={tran_id}'
                )
                cb_resp = stripe_success_view(cb_req)
                self.assertEqual(cb_resp.status_code, 302)
                parsed = urlparse(cb_resp['Location'])
                self.assertEqual(parsed.path, '/payment/result')
                qs = parse_qs(parsed.query)
                self.assertEqual(qs['status'], ['success'])
                self.assertEqual(qs['gateway'], ['stripe'])
                self.assertEqual(qs['tran_id'], [tran_id])
                self.assertEqual(qs['return_to'], ['appointments'])
                mock_get.assert_called_once()

                # Duplicate webhook should be idempotent and not call Stripe API again
                wh_req = self.factory.post(
                    '/api/payments/stripe/webhook',
                    data=json.dumps({
                        'type': 'checkout.session.completed',
                        'data': {
                            'object': {
                                'id': 'cs_test_a1b2c3d4',
                                'client_reference_id': tran_id,
                                'metadata': {'tran_id': tran_id},
                            }
                        },
                    }),
                    content_type='application/json',
                )
                wh_resp = stripe_webhook_view(wh_req)
                self.assertEqual(wh_resp.status_code, 200)
                self.assertTrue(json.loads(wh_resp.content.decode('utf-8'))['success'])
                self.assertEqual(mock_get.call_count, 1)

        inv.refresh_from_db()
        appt.refresh_from_db()
        txn.refresh_from_db()
        self.assertEqual(inv.status, 'paid')
        self.assertEqual(inv.transaction_ref, tran_id)
        self.assertEqual(appt.payment_status, 'paid')
        self.assertEqual(appt.status, 'confirmed')
        self.assertEqual(txn.status, 'validated')
        self.assertEqual(txn.val_id, 'pi_test_999888')

        status_req = self.factory.get(
            f'/api/payments/status/{tran_id}',
            HTTP_AUTHORIZATION=f'Bearer {self.token}',
        )
        status_resp = payment_status_view(status_req, tran_id)
        self.assertEqual(status_resp.status_code, 200)
        status_data = json.loads(status_resp.content.decode('utf-8'))
        self.assertEqual(status_data['transaction']['status'], 'validated')
        self.assertEqual(status_data['transaction']['gateway'], 'stripe_test')

    def test_03_amount_mismatch_rejected(self):
        appt, inv = self._create_pending_appointment_and_invoice('1500.00')
        txn = PaymentTransaction.objects.create(
            tran_id=f"STRP-{os.urandom(5).hex().upper()}",
            invoice=inv,
            appointment=appt,
            patient=self.patient,
            gateway='stripe_test',
            amount=Decimal('1500.00'),
            currency='BDT',
            session_key='cs_test_tamper_1',
            status='initiated',
            return_to='invoices',
        )

        mock_get_resp = MagicMock()
        mock_get_resp.status_code = 200
        mock_get_resp.json.return_value = {
            'id': 'cs_test_tamper_1',
            'payment_status': 'paid',
            'amount_total': 10000,  # 100.00 BDT instead of 1500.00
            'currency': 'bdt',
        }

        with patch.dict(
            os.environ,
            {
                'STRIPE_SECRET_KEY': 'sk_test_51MockKeyForUnitTestsOnly',
                'STRIPE_FRONTEND_URL': 'http://localhost:3000',
            },
        ), patch('medisa_api.stripe_service.requests.get', return_value=mock_get_resp):
            cb_resp = stripe_success_view(
                self.factory.get(f'/api/payments/stripe/success?session_id=cs_test_tamper_1&tran_id={txn.tran_id}')
            )
            self.assertEqual(cb_resp.status_code, 302)
            qs = parse_qs(urlparse(cb_resp['Location']).query)
            self.assertEqual(qs['status'], ['failed'])
            self.assertEqual(qs['gateway'], ['stripe'])

        inv.refresh_from_db()
        appt.refresh_from_db()
        txn.refresh_from_db()
        self.assertEqual(inv.status, 'pending')
        self.assertEqual(appt.payment_status, 'unpaid')
        self.assertEqual(txn.status, 'validation_failed')

    def test_04_cancel_callback_marks_cancelled(self):
        appt, inv = self._create_pending_appointment_and_invoice('900.00')
        txn = PaymentTransaction.objects.create(
            tran_id=f"STRP-{os.urandom(5).hex().upper()}",
            invoice=inv,
            appointment=appt,
            patient=self.patient,
            gateway='stripe_test',
            amount=Decimal('900.00'),
            currency='BDT',
            status='initiated',
            return_to='appointments',
        )
        resp = stripe_cancel_view(self.factory.get(f'/api/payments/stripe/cancel?tran_id={txn.tran_id}'))
        self.assertEqual(resp.status_code, 302)
        qs = parse_qs(urlparse(resp['Location']).query)
        self.assertEqual(qs['status'], ['cancelled'])
        self.assertEqual(qs['gateway'], ['stripe'])
        txn.refresh_from_db()
        inv.refresh_from_db()
        self.assertEqual(txn.status, 'cancelled')
        self.assertEqual(inv.status, 'pending')


if __name__ == '__main__':
    unittest.main(verbosity=2)
