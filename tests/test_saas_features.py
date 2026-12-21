#!/usr/bin/env python3
"""
test_saas_features.py
Comprehensive verification test suite for MediSA Healthcare SaaS & ERP features.
"""

import os
import sys
import json
import unittest

# Configure Django environment
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'backend_django'))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'medisa_backend.settings')

import django
django.setup()

from django.test import RequestFactory
from medisa_api.models import (
    User, Doctor, Appointment, Prescription, MedicationSchedule,
    Notification, PatientVital, HospitalDepartment, Invoice
)
from medisa_api.views import (
    login_view, register_view,
    doctor_dashboard_view, doctor_appointments_view,
    doctor_prescriptions_view, doctor_patients_view,
    admin_overview_view, admin_doctors_view,
    admin_hospital_erp_view, admin_analytics_view,
    vitals_view, notifications_view, emergency_card_view,
    invoices_view
)

# Test FastAPI Clinical Co-Pilot
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'fastapi_ai'))
from routes.triage import clinical_copilot
from models.schemas import ClinicalCopilotRequest
import asyncio


class TestMediSASaaSFeatures(unittest.TestCase):
    def setUp(self):
        self.factory = RequestFactory()

    def test_01_multi_role_authentication(self):
        """Verify Admin, Doctor, and Patient logins return role-specific data."""
        # 1. Admin login
        req = self.factory.post(
            '/api/auth/login',
            data=json.dumps({'email': 'admin@medisa.com', 'password': 'password123'}),
            content_type='application/json'
        )
        resp = login_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertEqual(data['user']['role'], 'admin')

        # 2. Doctor login
        req = self.factory.post(
            '/api/auth/login',
            data=json.dumps({'email': 'dr.rahim@medisa.com', 'password': 'password123'}),
            content_type='application/json'
        )
        resp = login_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertEqual(data['user']['role'], 'doctor')
        self.assertIn('doctor', data)
        self.assertIn('Cardiologist', data['doctor']['specialization'])

        # 3. Patient login
        req = self.factory.post(
            '/api/auth/login',
            data=json.dumps({'email': 'john.doe@example.com', 'password': 'password123'}),
            content_type='application/json'
        )
        resp = login_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertEqual(data['user']['role'], 'patient')

    def test_02_doctor_clinical_workspace(self):
        """Verify doctor dashboard, appointments, and patient directory."""
        doc = Doctor.objects.first()
        self.assertIsNotNone(doc)

        # 1. Doctor Dashboard KPIs
        req = self.factory.get(f'/api/doctor/dashboard?doctor_id={doc.id}')
        resp = doctor_dashboard_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertIn('stats', data)
        self.assertIn('today_appointments', data['stats'])

        # 2. Doctor Appointments List
        req = self.factory.get(f'/api/doctor/appointments?doctor_id={doc.id}')
        resp = doctor_appointments_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertIsInstance(data['appointments'], list)

        # 3. Doctor Patient Directory
        req = self.factory.get('/api/doctor/patients')
        resp = doctor_patients_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertGreaterEqual(len(data['patients']), 1)

    def test_03_doctor_erx_and_medication_sync(self):
        """Verify doctor E-Rx issuance auto-syncs to patient schedule and creates notification."""
        patient = User.objects.filter(role='patient').first()
        doctor = Doctor.objects.first()
        self.assertIsNotNone(patient)
        self.assertIsNotNone(doctor)

        med_name = f"TestDrug-{os.urandom(3).hex()}"
        payload = {
            'doctor_id': doctor.id,
            'patient_id': patient.id,
            'diagnosis': 'Clinical Test Syndrome',
            'clinical_notes': 'Normal heart sounds, mild tachypnea',
            'medications': [
                {'name': med_name, 'dosage': '250mg', 'frequency': 'twice_daily', 'duration': '5 days', 'timing': 'After meals'}
            ],
            'advice': 'Drink 2L water daily.'
        }
        req = self.factory.post(
            '/api/doctor/prescriptions',
            data=json.dumps(payload),
            content_type='application/json'
        )
        resp = doctor_prescriptions_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertTrue(data['prescription_code'].startswith('RX-'))

        # Check that medication was automatically added to MedicationSchedule!
        med_schedule_entry = MedicationSchedule.objects.filter(user=patient, medicine_name=med_name, active=True).first()
        self.assertIsNotNone(med_schedule_entry)
        self.assertEqual(med_schedule_entry.dosage, '250mg')

        # Check that patient received an in-app Notification!
        notif = Notification.objects.filter(user=patient, type='prescription').first()
        self.assertIsNotNone(notif)
        self.assertIn(doctor.doctor_name, notif.message)

    def test_04_admin_panel_and_hospital_erp(self):
        """Verify Admin KPIs, Doctor Onboarding, and Hospital ERP Bed Allocations."""
        # 1. Admin overview KPIs
        req = self.factory.get('/api/admin/overview')
        resp = admin_overview_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertIn('total_patients', data['metrics'])
        self.assertIn('total_beds', data['metrics'])

        # 2. Onboard new doctor
        doc_name = f"Dr. New Specialist {os.urandom(2).hex()}"
        onboard_payload = {
            'doctor_name': doc_name,
            'specialization': 'Endocrinology',
            'hospital': 'Dhaka Medical College Hospital',
            'license_number': 'BMDC-TEST-99',
            'consultation_fee': 1000.00
        }
        req = self.factory.post(
            '/api/admin/doctors',
            data=json.dumps(onboard_payload),
            content_type='application/json'
        )
        resp = admin_doctors_view(req)
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(json.loads(resp.content.decode('utf-8'))['success'])
        self.assertTrue(Doctor.objects.filter(doctor_name=doc_name).exists())

        # 3. Hospital ERP Departments and Live Intake Board
        req = self.factory.get('/api/admin/hospital-erp')
        resp = admin_hospital_erp_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertIn('departments', data)
        self.assertIn('live_queue', data)

    def test_05_personalization_vitals_and_emergency_card(self):
        """Verify Vitals telemetry logging, BMI calculation, and Emergency Medical ID."""
        patient = User.objects.filter(role='patient').first()
        self.assertIsNotNone(patient)

        # 1. Log Vitals
        vitals_payload = {
            'user_id': patient.id,
            'systolic': 122,
            'diastolic': 78,
            'blood_glucose': 5.5,
            'heart_rate': 72,
            'temperature': 98.6,
            'weight': 70.0,
            'height': 175.0, # BMI should be ~22.9
            'notes': 'Automated unit test vital check'
        }
        req = self.factory.post(
            '/api/vitals',
            data=json.dumps(vitals_payload),
            content_type='application/json'
        )
        resp = vitals_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertEqual(data['bmi'], 22.9)

        # 2. Emergency Medical ID
        req = self.factory.get(f'/api/emergency-card?user_id={patient.id}')
        resp = emergency_card_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        card = data['emergency_card']
        self.assertEqual(card['name'], f"{patient.first_name} {patient.last_name}")
        self.assertIn('blood_group', card)
        self.assertIn('emergency_hotline', card)

    def test_06_fastapi_clinical_copilot(self):
        """Verify FastAPI Clinical Co-Pilot generates structured SOAP briefing and red flags."""
        req_obj = ClinicalCopilotRequest(
            patient_name="John Doe",
            age=32,
            gender="Male",
            symptoms="Acute chest tightness, left arm discomfort, shortness of breath",
            triage_condition="Probable Acute Angina / Dyspnea",
            allergies="Penicillin",
            chronic_conditions="Mild Hypertension",
            vital_signs={"systolic": 145, "diastolic": 92, "heart_rate": 88, "blood_glucose": 6.2}
        )
        res = asyncio.run(clinical_copilot(req_obj))
        self.assertTrue(res['success'])
        self.assertIn('soap', res)
        self.assertIn('John Doe', res['soap']['subjective'])
        # Verify red flags detected cardiorespiratory concern and hypertension stage 2
        self.assertTrue(any('Cardiorespiratory concern' in rf for rf in res['red_flags']))
        self.assertTrue(any('Stage 2 Hypertension' in rf for rf in res['red_flags']))
        # Verify drug contraindications flagged penicillin
        self.assertTrue(any('Penicillin' in ci for ci in res['drug_interaction_warnings']))


if __name__ == '__main__':
    unittest.main()
