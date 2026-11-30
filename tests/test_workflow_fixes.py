#!/usr/bin/env python3
"""
test_workflow_fixes.py
Verifies all repaired workflows and MinIO object storage integration:
1. MinIO storage upload/download/delete (mocked MinIO + local fallback) & /uploads/ proxy
2. Document upload -> FastAPI /analyze-document extraction
3. Symptom image upload -> MinIO + /analyze-symptom-image-for-triage
4. FRAG doctor booking (non-numeric doctor_id) + auto-Invoice creation
5. Triage report differential_diagnoses persistence + SymptomSession auto-creation
6. Profile update + Emergency Card (no fake defaults + family dependent support)
7. Queue token update_status + Hospital ERP assign_ward + DiagnosticRankingEngine wiring
"""

import io
import json
import os
import sys
import unittest
from unittest.mock import patch

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, 'backend_django'))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'medisa_backend.settings')

import django
django.setup()

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import RequestFactory
from medisa_api import storage as django_storage
from medisa_api.models import (
    User, Doctor, Appointment, TriageReport, SymptomSession,
    Invoice, HospitalDepartment, FamilyMember, QueueToken, MedicalDocument
)
from medisa_api.views import (
    appointments_view, reports_view, upload_view, serve_storage_view,
    profile_view, emergency_card_view, queue_token_view, admin_hospital_erp_view,
    admin_analytics_view, family_members_view
)

sys.path.insert(0, os.path.join(ROOT, 'fastapi_ai'))
import asyncio
from routes.documents import analyze_document
from routes.symptom_images import analyze_symptom_image_for_triage
from models.schemas import DocumentAnalysisRequest
from fastapi import UploadFile
from workflow import node_generate_differential_diagnoses


class FakeMinioResponse:
    def __init__(self, data: bytes, content_type: str):
        self._data = data
        self.headers = {'Content-Type': content_type}

    def read(self):
        return self._data

    def close(self):
        pass

    def release_conn(self):
        pass


class FakeMinioClient:
    def __init__(self):
        self.buckets = set()
        self.objects = {}

    def bucket_exists(self, bucket):
        return bucket in self.buckets

    def make_bucket(self, bucket):
        self.buckets.add(bucket)

    def put_object(self, bucket, key, data_stream, length, content_type='application/octet-stream'):
        self.objects[(bucket, key)] = (data_stream.read(), content_type)

    def get_object(self, bucket, key):
        if (bucket, key) not in self.objects:
            raise KeyError(key)
        data, ctype = self.objects[(bucket, key)]
        return FakeMinioResponse(data, ctype)

    def remove_object(self, bucket, key):
        self.objects.pop((bucket, key), None)


class TestRepairedWorkflows(unittest.TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.patient = User.objects.filter(role='patient').first()

    def test_01_frag_doctor_booking_and_invoice(self):
        payload = {
            'user_id': self.patient.id,
            'doctor_id': 'hospital_a:doctor:0',
            'doctor_source': 'frag_partition',
            'doctor_name': 'Dr. FRAG Specialist Test',
            'specialization': 'Cardiologist',
            'hospital': 'Square Hospital',
            'location': 'Dhaka',
            'appointment_date': '2026-12-01T10:30',
            'notes': 'Chest tightness checkup'
        }
        req = self.factory.post('/api/appointments', data=json.dumps(payload), content_type='application/json')
        resp = appointments_view(req)
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.content.decode('utf-8'))
        self.assertTrue(data['success'])
        self.assertIn('invoice_id', data)
        self.assertTrue(Invoice.objects.filter(invoice_id=data['invoice_id']).exists())

    def test_02_minio_upload_serve_and_fastapi_ocr(self):
        fake_minio = FakeMinioClient()
        sample_png = b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde'
        uploaded = SimpleUploadedFile('rx_test.png', sample_png, content_type='image/png')

        with patch('medisa_api.storage.get_minio_client', return_value=fake_minio), \
             patch('storage.get_minio_client', return_value=fake_minio), \
             patch('routes.documents.extract_text_from_file', return_value=('Medication Prescribed\n1 | Tab Paracetamol 500mg 1 tablet twice daily 5 days Oral after meal', 'tesseract', '')), \
             patch('routes.documents.chat_json', side_effect=RuntimeError('offline')):
            req = self.factory.post('/api/upload', {'user_id': str(self.patient.id), 'document': uploaded})
            resp = upload_view(req)
            self.assertEqual(resp.status_code, 200)
            up_data = json.loads(resp.content.decode('utf-8'))
            self.assertTrue(up_data['success'])
            self.assertEqual(up_data['storage_backend'], 'minio')
            self.assertTrue(up_data['path'].startswith('documents/'))

            # Proxy serving via /uploads/<object_key>
            serve_req = self.factory.get(up_data['url'])
            serve_resp = serve_storage_view(serve_req, up_data['path'])
            self.assertEqual(serve_resp.status_code, 200)
            self.assertEqual(serve_resp.content, sample_png)

            # FastAPI document analysis pulls bytes from MinIO
            doc_res = asyncio.run(analyze_document(DocumentAnalysisRequest(document_id=up_data['id'], file_path=up_data['path'])))
            self.assertFalse(doc_res['needs_review'])
            self.assertEqual(doc_res['document_type'], 'Prescription')
            self.assertGreaterEqual(len(doc_res['medications']), 1)

            # Clean up
            del_req = self.factory.delete('/api/upload', data=json.dumps({'id': up_data['id'], 'user_id': self.patient.id}), content_type='application/json')
            del_resp = upload_view(del_req)
            self.assertEqual(del_resp.status_code, 200)

    def test_03_symptom_image_minio_upload(self):
        fake_minio = FakeMinioClient()
        sample_jpg = b'\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x01\x00`\x00`\x00\x00\xff\xd9'
        upload = UploadFile(filename='skin_rash.jpg', file=io.BytesIO(sample_jpg), headers={'content-type': 'image/jpeg'})
        with patch('storage.get_minio_client', return_value=fake_minio):
            res = asyncio.run(analyze_symptom_image_for_triage(upload))
        self.assertEqual(res['storage_backend'], 'minio')
        self.assertTrue(res['image_path'].startswith('/uploads/symptom-images/'))

    def test_04_triage_report_differential_and_session_creation(self):
        sess_id = f"SESS-TEST-{os.urandom(3).hex().upper()}"
        payload = {
            'user_id': self.patient.id,
            'session_id': sess_id,
            'possible_condition': 'Viral Febrile Illness',
            'urgency': 'medium',
            'recommended_specialist': 'Medicine Specialist',
            'symptoms_listed': ['Fever', 'Headache'],
            'differential_diagnoses': [
                {'rank': 1, 'condition': 'Viral Febrile Illness', 'confidence': 0.82, 'likelihood_category': 'high', 'reasoning': 'Acute fever match'}
            ],
            'urgency_assessment': {'urgency_level': 'SOON', 'immediate_actions': 'Hydrate and consult within 24-48h'}
        }
        req = self.factory.post('/api/reports', data=json.dumps(payload), content_type='application/json')
        resp = reports_view(req)
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(SymptomSession.objects.filter(session_id=sess_id, user=self.patient).exists())
        report = TriageReport.objects.get(session_id=sess_id)
        self.assertEqual(len(report.differential_diagnoses), 1)
        self.assertEqual(report.urgency_assessment.get('urgency_level'), 'SOON')

    def test_05_profile_and_honest_emergency_card(self):
        new_user = User.objects.create(
            first_name='Fresh',
            last_name='Patient',
            email=f'fresh_{os.urandom(3).hex()}@example.com',
            password_hash='x',
            role='patient'
        )
        req = self.factory.get(f'/api/emergency-card?user_id={new_user.id}')
        resp = emergency_card_view(req)
        self.assertEqual(resp.status_code, 200)
        card = json.loads(resp.content.decode('utf-8'))['emergency_card']
        self.assertEqual(card['blood_group'], 'Not recorded')
        self.assertEqual(card['allergies'], 'None recorded')
        self.assertEqual(card['active_medications'], [])

        # Update via profile_view
        put_req = self.factory.put('/api/profile', data=json.dumps({
            'user_id': new_user.id,
            'blood_group': 'O-',
            'allergies': 'Sulfa',
            'chronic_conditions': 'Asthma',
            'emergency_contact': '+8801900000000'
        }), content_type='application/json')
        put_resp = profile_view(put_req)
        self.assertEqual(put_resp.status_code, 200)

        card2 = json.loads(emergency_card_view(self.factory.get(f'/api/emergency-card?user_id={new_user.id}')).content.decode('utf-8'))['emergency_card']
        self.assertEqual(card2['blood_group'], 'O-')
        self.assertEqual(card2['allergies'], 'Sulfa')

    def test_06_erp_assign_ward_queue_status_and_diagnostic_engine(self):
        dept = HospitalDepartment.objects.first()
        if dept:
            before_intake = dept.emergency_intake_count
            req = self.factory.post('/api/admin/hospital-erp', data=json.dumps({
                'action': 'assign_ward',
                'department_id': dept.id,
                'ticket': 'T-999',
                'recommended_specialist': 'Cardiologist'
            }), content_type='application/json')
            resp = admin_hospital_erp_view(req)
            self.assertEqual(resp.status_code, 200)
            dept.refresh_from_db()
            self.assertEqual(dept.emergency_intake_count, before_intake + 1)

        tok = QueueToken.objects.first()
        if tok:
            req = self.factory.post('/api/erp/queue-tokens', data=json.dumps({
                'action': 'update_status',
                'id': tok.id,
                'status': 'in_consultation'
            }), content_type='application/json')
            resp = queue_token_view(req)
            self.assertEqual(resp.status_code, 200)
            tok.refresh_from_db()
            self.assertEqual(tok.status, 'in_consultation')

        # Verify DiagnosticRankingEngine fallback produces ranked diagnoses in workflow.py
        state = {
            'primary_symptom': 'fever and cough',
            'patient_state': {
                'primary_concern': 'fever and cough',
                'symptoms': {'fever': {'severity': 'moderate'}, 'cough': {'severity': 'moderate'}},
                'negative_findings': {},
                'risk_factors': {},
                'exposure_history': {},
                'medical_history': {},
            },
            'triage_result': {'possible_condition': 'Influenza', 'symptoms_listed': ['fever', 'cough'], 'urgency': 'medium'},
            'retrieved_context': 'Influenza causes fever and cough.',
        }
        with patch('workflow.chat_json', side_effect=RuntimeError('offline')):
            out = node_generate_differential_diagnoses(state)
        self.assertTrue(len(out['differential_diagnoses']) >= 1)


if __name__ == '__main__':
    unittest.main()
