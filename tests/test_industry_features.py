#!/usr/bin/env python3
"""
test_industry_features.py
Verification test suite for Advanced Benchmark Features:
- Medication Adherence & Pill Tracker (ERPNext / Bahmni)
- Diagnostic Lab Requisitions & Abnormal Flags (OpenEMR)
- Hospital OPD Live Queue Token Manager (Bahmni)
- Family Health Profiles & Dependents (Epic MyChart)
"""

import os
import sys
import json
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'backend_django'))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'medisa_backend.settings')

import django
django.setup()

from django.test import RequestFactory
from medisa_api.models import User, Doctor, MedicationSchedule, FamilyMember, LabOrder, MedicationLog, QueueToken
from medisa_api.views import (
    family_members_view, lab_orders_view,
    medication_adherence_view, queue_token_view
)


class TestIndustryBenchmarkFeatures(unittest.TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.patient = User.objects.filter(email='john.doe@example.com').first() or User.objects.filter(role='patient').first()
        self.doctor = Doctor.objects.first()

    def test_01_family_profiles(self):
        """Verify adding and retrieving family dependents."""
        # 1. Get family members
        req = self.factory.get(f'/api/family?user_id={self.patient.id}')
        resp = family_members_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertGreaterEqual(len(data['family_members']), 1)

        # 2. Add new dependent
        dep_name = f"Dependent-{os.urandom(2).hex()}"
        payload = {
            'user_id': self.patient.id,
            'full_name': dep_name,
            'relationship': 'Spouse',
            'blood_group': 'O+',
            'allergies': 'Penicillin'
        }
        req = self.factory.post(
            '/api/family',
            data=json.dumps(payload),
            content_type='application/json'
        )
        resp = family_members_view(req)
        self.assertEqual(resp.status_code, 200)
        res_data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(res_data['success'])
        self.assertTrue(FamilyMember.objects.filter(full_name=dep_name).exists())

    def test_02_diagnostic_lab_orders(self):
        """Verify lab order requisitions, retrieval, and abnormal finding flags."""
        # 1. Order new diagnostic test
        test_name = f"Dengue NS1 Antigen Antigen-{os.urandom(2).hex()}"
        payload = {
            'patient_id': self.patient.id,
            'doctor_id': self.doctor.id,
            'test_name': test_name,
            'category': 'Pathology / Serology',
            'urgency': 'urgent'
        }
        req = self.factory.post(
            '/api/lab-orders',
            data=json.dumps(payload),
            content_type='application/json'
        )
        resp = lab_orders_view(req)
        self.assertEqual(resp.status_code, 200)
        res_data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(res_data['success'])
        lo_id = res_data['lab_order_id']

        # 2. Update with abnormal findings
        update_payload = {
            'id': lo_id,
            'status': 'completed',
            'results_summary': 'Platelets: 75,000/uL (CRITICAL LOW)',
            'abnormal_flag': True
        }
        req = self.factory.post(
            '/api/lab-orders',
            data=json.dumps(update_payload),
            content_type='application/json'
        )
        resp = lab_orders_view(req)
        self.assertEqual(resp.status_code, 200)

        lo = LabOrder.objects.get(id=lo_id)
        self.assertEqual(lo.status, 'completed')
        self.assertTrue(lo.abnormal_flag)

    def test_03_medication_adherence_tracker(self):
        """Verify daily dose tracking and adherence percentage calculation."""
        med = MedicationSchedule.objects.filter(user=self.patient, active=True).first()
        self.assertIsNotNone(med)

        # 1. Mark dose as taken
        payload = {
            'user_id': self.patient.id,
            'medication_id': med.id,
            'slot': 'morning',
            'taken': True
        }
        req = self.factory.post(
            '/api/medications/adherence',
            data=json.dumps(payload),
            content_type='application/json'
        )
        resp = medication_adherence_view(req)
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(json.loads(resp.content.decode('utf-8'))['success'])

        # 2. Check adherence overview
        req = self.factory.get(f'/api/medications/adherence?user_id={self.patient.id}')
        resp = medication_adherence_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertIn('compliance_percentage', data)
        self.assertIn('today_schedule', data)
        self.assertGreater(data['compliance_percentage'], 0)

    def test_04_hospital_opd_queue(self):
        """Verify OPD queue tokens, issue token, and advance queue (call next)."""
        # 1. Issue new token
        payload = {
            'patient_id': self.patient.id,
            'doctor_id': self.doctor.id,
            'department': 'Cardiology OPD'
        }
        req = self.factory.post(
            '/api/erp/queue-tokens',
            data=json.dumps(payload),
            content_type='application/json'
        )
        resp = queue_token_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertTrue(data['token_number'].startswith('CARD-'))

        # 2. Call next patient in queue
        call_payload = {
            'action': 'call_next',
            'doctor_id': self.doctor.id
        }
        req = self.factory.post(
            '/api/erp/queue-tokens',
            data=json.dumps(call_payload),
            content_type='application/json'
        )
        resp = queue_token_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])

        # 3. Get queue list
        req = self.factory.get(f'/api/erp/queue-tokens?doctor_id={self.doctor.id}')
        resp = queue_token_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertIn('queue', data)
        self.assertIn('currently_calling', data)


if __name__ == '__main__':
    unittest.main()
