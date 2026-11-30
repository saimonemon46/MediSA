import os
import uuid
from datetime import timedelta
from django.core.management.base import BaseCommand
from django.utils import timezone
from medisa_api.models import (
    User, HealthProfile, Doctor, Appointment,
    TriageReport, MedicationSchedule, Notification,
    PatientVital, Prescription, HospitalDepartment,
    Invoice, AuditLog, FamilyMember, LabOrder, MedicationLog, QueueToken
)
from medisa_api.views import hash_password


class Command(BaseCommand):
    help = 'Seeds multi-role users, hospital ERP departments, vitals, prescriptions, and notifications.'

    def handle(self, *args, **options):
        self.stdout.write("Seeding MediSA Healthcare SaaS & ERP Data...")
        pw_hash = hash_password('password123')

        # 1. Admin Account
        admin_user, created = User.objects.get_or_create(
            email='admin@medisa.com',
            defaults={
                'first_name': 'Hospital',
                'last_name': 'Administrator',
                'phone': '+8801811223344',
                'role': 'admin',
                'password_hash': pw_hash
            }
        )
        if not created and admin_user.role != 'admin':
            admin_user.role = 'admin'
            admin_user.save()
        HealthProfile.objects.get_or_create(user=admin_user)
        self.stdout.write(f"  [OK] Admin User: {admin_user.email} (Role: {admin_user.role})")

        # 2. Patient Account (John Doe)
        patient_user, created = User.objects.get_or_create(
            email='john.doe@example.com',
            defaults={
                'first_name': 'John',
                'last_name': 'Doe',
                'phone': '+8801712345678',
                'role': 'patient',
                'password_hash': pw_hash
            }
        )
        hp, _ = HealthProfile.objects.get_or_create(user=patient_user)
        hp.blood_group = 'B+'
        hp.allergies = 'Penicillin, Dust mite'
        hp.chronic_conditions = 'Mild Hypertension'
        hp.emergency_contact = '+8801712345678 (Spouse - Sarah)'
        hp.save()
        self.stdout.write(f"  [OK] Patient User: {patient_user.email} (Role: {patient_user.role})")

        # 3. Doctor User & Link (Dr. Rahim Ahmed)
        doctor_user, created = User.objects.get_or_create(
            email='dr.rahim@medisa.com',
            defaults={
                'first_name': 'Rahim',
                'last_name': 'Ahmed',
                'phone': '+8801711111111',
                'role': 'doctor',
                'password_hash': pw_hash
            }
        )
        if not created and doctor_user.role != 'doctor':
            doctor_user.role = 'doctor'
            doctor_user.save()

        doc_record = Doctor.objects.filter(doctor_name__icontains='Rahim').first()
        if not doc_record:
            doc_record = Doctor.objects.create(
                user=doctor_user,
                doctor_name='Dr. Rahim Ahmed',
                specialization='Cardiologist',
                department='Cardiology',
                hospital='Dhaka Medical College Hospital',
                location='Dhaka',
                availability='Mon-Fri 10:00 AM - 2:00 PM',
                education='MBBS, FCPS (Cardiology), MD',
                experience='14 years',
                contact='+8801711111111',
                bio='Senior Consultant Cardiologist specializing in interventional cardiology and preventative cardiovascular health.',
                license_number='BMDC-DOC-7712',
                consultation_fee=800.00,
                is_active=True
            )
        else:
            doc_record.user = doctor_user
            doc_record.license_number = 'BMDC-DOC-7712'
            doc_record.consultation_fee = 800.00
            doc_record.department = 'Cardiology'
            doc_record.save()
        self.stdout.write(f"  [OK] Doctor User: {doctor_user.email} -> {doc_record.doctor_name}")

        # 4. Hospital ERP Departments & Bed Allocation
        departments_data = [
            {'name': 'Cardiology & Coronary Care', 'total_beds': 35, 'occupied_beds': 28, 'intake': 12, 'head': doc_record},
            {'name': 'Emergency & Intensive Care (ICU)', 'total_beds': 20, 'occupied_beds': 17, 'intake': 26, 'head': doc_record},
            {'name': 'Internal Medicine & Fever Care', 'total_beds': 45, 'occupied_beds': 34, 'intake': 19, 'head': None},
            {'name': 'Pediatrics & Neonatal Care', 'total_beds': 25, 'occupied_beds': 14, 'intake': 8, 'head': None},
            {'name': 'General Surgery & Trauma', 'total_beds': 30, 'occupied_beds': 21, 'intake': 11, 'head': None},
        ]
        for dept in departments_data:
            HospitalDepartment.objects.update_or_create(
                name=dept['name'],
                hospital_name='Dhaka Medical College Hospital',
                defaults={
                    'total_beds': dept['total_beds'],
                    'occupied_beds': dept['occupied_beds'],
                    'emergency_intake_count': dept['intake'],
                    'head_doctor': dept['head']
                }
            )
        self.stdout.write(f"  [OK] Hospital ERP: 5 Departments & Bed Allocations seeded")

        # 5. Patient Vitals History for John Doe
        now = timezone.now()
        vitals_samples = [
            {'sys': 124, 'dia': 82, 'glu': 5.8, 'hr': 74, 'temp': 98.6, 'w': 74.0, 'h': 175.0, 'bmi': 24.2, 'delta': 10},
            {'sys': 128, 'dia': 84, 'glu': 6.1, 'hr': 78, 'temp': 98.4, 'w': 74.4, 'h': 175.0, 'bmi': 24.3, 'delta': 5},
            {'sys': 132, 'dia': 86, 'glu': 6.3, 'hr': 80, 'temp': 98.8, 'w': 74.8, 'h': 175.0, 'bmi': 24.4, 'delta': 2},
            {'sys': 136, 'dia': 88, 'glu': 6.5, 'hr': 82, 'temp': 99.0, 'w': 75.0, 'h': 175.0, 'bmi': 24.5, 'delta': 0},
        ]
        for v in vitals_samples:
            PatientVital.objects.get_or_create(
                user=patient_user,
                systolic=v['sys'],
                diastolic=v['dia'],
                blood_glucose=v['glu'],
                heart_rate=v['hr'],
                temperature=v['temp'],
                weight=v['w'],
                height=v['h'],
                bmi=v['bmi'],
                defaults={'recorded_at': now - timedelta(days=v['delta']), 'notes': 'Routine home check-in'}
            )
        self.stdout.write(f"  [OK] Patient Vitals: 4 Telemetry logs seeded")

        # 6. Notifications for John Doe
        notifs = [
            {
                'title': 'High Urgency Triage Alert',
                'message': 'Your recent symptom assessment flagged high urgency for cardiac symptoms. Please consult Dr. Rahim Ahmed promptly.',
                'type': 'triage_alert',
                'link': '/doctors?specialization=Cardiologist',
                'read': False
            },
            {
                'title': 'Medication Reminder: Evening Dose',
                'message': 'Time for your evening dose of Amlodipine 5mg. Take after dinner with water.',
                'type': 'medication',
                'link': '/medications',
                'read': False
            },
            {
                'title': 'Appointment Confirmed',
                'message': 'Dr. Rahim Ahmed confirmed your consultation appointment for Thursday at 10:30 AM.',
                'type': 'appointment',
                'link': '/appointments',
                'read': True
            },
            {
                'title': 'Digital E-Rx Issued',
                'message': 'Dr. Rahim Ahmed has issued electronic prescription RX-20261120-A89F. Medications updated.',
                'type': 'prescription',
                'link': '/medications',
                'read': True
            }
        ]
        for n in notifs:
            Notification.objects.get_or_create(
                user=patient_user,
                title=n['title'],
                defaults={
                    'message': n['message'],
                    'type': n['type'],
                    'link': n['link'],
                    'is_read': n['read'],
                    'created_at': now
                }
            )
        self.stdout.write(f"  [OK] Notifications: 4 In-app alerts seeded")

        # 7. Sample Prescription & Medication Schedule Sync
        code = 'RX-20261120-A89F'
        rx, _ = Prescription.objects.get_or_create(
            prescription_code=code,
            defaults={
                'doctor': doc_record,
                'patient': patient_user,
                'diagnosis': 'Stage 1 Hypertension & Angina Pectoris Evaluation',
                'clinical_notes': 'Patient reports intermittent exertion dyspnea and blood pressure spikes. Prescribed calcium channel blocker and lifestyle modification.',
                'medications_data': [
                    {'name': 'Amlodipine Besylate', 'dosage': '5mg', 'frequency': 'once_daily', 'duration': '30 days', 'timing': 'After dinner', 'instructions': 'Check BP every Monday'},
                    {'name': 'Aspirin Cardio', 'dosage': '75mg', 'frequency': 'once_daily', 'duration': '30 days', 'timing': 'After breakfast', 'instructions': 'Take with a full glass of water'}
                ],
                'advice': 'Limit salt intake to <5g/day. Walk 30 minutes daily. Follow up in 4 weeks.',
                'follow_up_date': (now + timedelta(days=28)).date()
            }
        )
        # Ensure active medications exist
        MedicationSchedule.objects.get_or_create(
            user=patient_user,
            medicine_name='Amlodipine Besylate',
            defaults={
                'dosage': '5mg',
                'frequency': 'once_daily',
                'start_date': now.date(),
                'instructions': 'After dinner. Check BP every Monday',
                'active': True
            }
        )
        self.stdout.write(f"  [OK] Prescription: {code} seeded & synchronized with patient medication schedule")

        # 8. Billing Invoices
        Invoice.objects.get_or_create(
            invoice_id='INV-2026-00101',
            defaults={
                'patient': patient_user,
                'doctor': doc_record,
                'service_type': 'Cardiology Specialist Consultation & Digital Triage',
                'amount': 800.00,
                'currency': 'BDT',
                'status': 'paid'
            }
        )
        Invoice.objects.get_or_create(
            invoice_id='INV-2026-00102',
            defaults={
                'patient': patient_user,
                'doctor': None,
                'service_type': 'MediSA AI Pro Health Plan (Monthly SaaS)',
                'amount': 450.00,
                'currency': 'BDT',
                'status': 'paid'
            }
        )
        self.stdout.write(f"  [OK] Invoicing: 2 SaaS billing invoices seeded")

        # 9. Audit Logs
        AuditLog.objects.get_or_create(
            action='PLATFORM_INITIALIZATION',
            actor='System SuperAdmin',
            defaults={
                'details': 'MediSA 2.0 Healthcare SaaS & ERP multi-tenant infrastructure initialized.',
                'timestamp': now
            }
        )

        # 10. Family Members for John Doe
        FamilyMember.objects.get_or_create(
            primary_user=patient_user,
            full_name='Aryan Doe',
            defaults={
                'relationship': 'Child',
                'dob': (now - timedelta(days=365 * 8)).date(),
                'gender': 'Male',
                'blood_group': 'B+',
                'allergies': 'Peanuts, Shellfish',
                'chronic_conditions': 'Childhood Allergic Rhinitis'
            }
        )
        FamilyMember.objects.get_or_create(
            primary_user=patient_user,
            full_name='Robert Doe',
            defaults={
                'relationship': 'Parent',
                'dob': (now - timedelta(days=365 * 67)).date(),
                'gender': 'Male',
                'blood_group': 'O+',
                'allergies': 'Sulfa drugs',
                'chronic_conditions': 'Type 2 Diabetes, Glaucoma'
            }
        )
        self.stdout.write(f"  [OK] Family Members: 2 Dependents seeded for {patient_user.email}")

        # 11. Diagnostic Lab Requisitions
        LabOrder.objects.get_or_create(
            patient=patient_user,
            test_name='Complete Blood Count (CBC) with Platelet Count',
            defaults={
                'doctor': doc_record,
                'category': 'Pathology / Hematology',
                'urgency': 'urgent',
                'status': 'completed',
                'results_summary': 'Hemoglobin: 13.8 g/dL (Normal). Platelet count: 88,000/uL (ABNORMAL LOW - Thrombocytopenia warning). WBC: 6,400/uL.',
                'abnormal_flag': True
            }
        )
        LabOrder.objects.get_or_create(
            patient=patient_user,
            test_name='12-Lead Electrocardiogram (ECG)',
            defaults={
                'doctor': doc_record,
                'category': 'Cardiology & Electrophysiology',
                'urgency': 'routine',
                'status': 'ordered',
                'results_summary': '',
                'abnormal_flag': False
            }
        )
        self.stdout.write(f"  [OK] Lab Orders: 2 Diagnostic requisitions seeded")

        # 12. Medication Adherence Logs (7-day compliance)
        med_schedule = MedicationSchedule.objects.filter(user=patient_user, active=True).first()
        if med_schedule:
            for day_offset in range(7):
                log_date = (now - timedelta(days=day_offset)).date()
                MedicationLog.objects.get_or_create(
                    user=patient_user,
                    medication=med_schedule,
                    date=log_date,
                    slot='morning',
                    defaults={'taken': True if day_offset != 2 else False}
                )
            self.stdout.write(f"  [OK] Pill Tracker: 7-day adherence logs seeded (~86% compliance)")

        # 13. OPD Live Queue Tokens
        QueueToken.objects.get_or_create(
            token_number='CARD-101',
            defaults={
                'department': 'Cardiology OPD Room 104',
                'doctor': doc_record,
                'patient': patient_user,
                'status': 'calling',
                'estimated_wait_mins': 0
            }
        )
        QueueToken.objects.get_or_create(
            token_number='CARD-102',
            defaults={
                'department': 'Cardiology OPD Room 104',
                'doctor': doc_record,
                'patient': patient_user,
                'status': 'waiting',
                'estimated_wait_mins': 15
            }
        )
        self.stdout.write(f"  [OK] OPD Queue Tokens: CARD-101 (Calling) & CARD-102 (Waiting) seeded")

        self.stdout.write(self.style.SUCCESS("[SUCCESS] MediSA SaaS & ERP Database Seeding Complete!"))
