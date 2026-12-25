import uuid
from datetime import datetime, time, timedelta
from decimal import Decimal
from django.core.management.base import BaseCommand
from django.utils import timezone
from medisa_api.models import (
    User, HealthProfile, Doctor, DoctorAvailability, Appointment, AppointmentEvent,
    TriageReport, MedicationSchedule, Notification, MedicalDocument,
    PatientVital, Prescription, ClinicalReport, HospitalDepartment,
    BedAdmission, Invoice, AuditLog, FamilyMember, LabOrder, MedicationLog, QueueToken
)
from medisa_api import storage
from medisa_api.appointment_service import format_doctor_availability_summary
from medisa_api.pdf_generator import (
    store_clinical_report_softcopy,
    store_medical_document_softcopy,
    store_prescription_softcopy,
)
from medisa_api.views import hash_password


def _find_chamber_dt(valid_days, hour, minute, min_days_ahead=1, past=False):
    tz = timezone.get_current_timezone()
    today = timezone.localdate()
    step = -1 if past else 1
    start = abs(min_days_ahead)
    for offset in range(start, start + 14):
        cand_date = today + timedelta(days=step * offset)
        if cand_date.weekday() in valid_days:
            return timezone.make_aware(datetime.combine(cand_date, time(hour, minute)), tz)
    cand_date = today + timedelta(days=step * start)
    return timezone.make_aware(datetime.combine(cand_date, time(hour, minute)), tz)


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

        doc_record = (
            Doctor.objects.filter(user=doctor_user).first()
            or Doctor.objects.filter(doctor_name__iexact='Dr. Rahim Ahmed').first()
        )
        if not doc_record:
            doc_record = Doctor.objects.create(
                user=doctor_user,
                doctor_name='Dr. Rahim Ahmed',
                specialization='Cardiologist',
                department='Cardiology',
                hospital='Dhaka Medical College Hospital',
                location='Dhaka',
                availability='Sun-Thu 5:00 PM - 8:00 PM; Sat 10:00 AM - 1:00 PM',
                education='MBBS, FCPS (Cardiology), MD',
                experience='14 years',
                contact='+8801711111111',
                bio='Senior Consultant Cardiologist specializing in interventional cardiology and preventative cardiovascular health.',
                license_number='BMDC-DOC-7712',
                consultation_fee=Decimal('1200.00'),
                is_active=True
            )
        else:
            doc_record.user = doctor_user
            doc_record.license_number = 'BMDC-DOC-7712'
            doc_record.consultation_fee = Decimal('1200.00')
            doc_record.department = 'Cardiology'
            doc_record.verification_tier = 'verified_partner'
            doc_record.city = 'Dhaka'
            doc_record.experience_years = 14.0
            doc_record.save()
        self.stdout.write(f"  [OK] Doctor User: {doctor_user.email} -> {doc_record.doctor_name}")

        # Ensure verified partner specialists exist with structured DoctorAvailability & portal accounts
        doctor_catalog = [
            {
                'doctor_name': 'Dr. Rahim Ahmed',
                'portal_email': 'dr.rahim@medisa.com',
                'license': 'BMDC-DOC-7712',
                'specialization': 'Cardiologist',
                'department': 'Cardiology',
                'hospital': 'Dhaka Medical College Hospital',
                'location': 'Dhaka',
                'education': 'MBBS, FCPS (Cardiology), MD',
                'experience': '14 years',
                'experience_years': 14.0,
                'focus_areas': 'Interventional Cardiology, Hypertension, Heart Failure, ECG Evaluation',
                'contact': '+8801711111111',
                'bio': 'Senior consultant in cardiovascular diseases and interventional cardiology.',
                'fee': Decimal('1200.00'),
                'schedules': [
                    (6, time(17, 0), time(20, 0), 30),
                    (0, time(17, 0), time(20, 0), 30),
                    (1, time(17, 0), time(20, 0), 30),
                    (2, time(17, 0), time(20, 0), 30),
                    (3, time(17, 0), time(20, 0), 30),
                    (5, time(10, 0), time(13, 0), 30),
                ],
            },
            {
                'doctor_name': 'Dr. Nasrin Islam',
                'portal_email': 'dr.nasrin@medisa.com',
                'license': 'BMDC-DOC-7715',
                'specialization': 'Medicine Specialist',
                'department': 'Internal Medicine',
                'hospital': 'Square Hospital',
                'location': 'Dhaka',
                'education': 'MBBS, MD (Internal Medicine)',
                'experience': '10 years',
                'experience_years': 10.0,
                'focus_areas': 'General Medicine, Viral Fever, Dengue, Diabetes Care, Preventive Medicine',
                'contact': '+8801722222222',
                'bio': 'Specialist in complex internal medicine, infectious diseases, and diabetes care.',
                'fee': Decimal('1000.00'),
                'schedules': [
                    (6, time(16, 0), time(20, 0), 30),
                    (0, time(16, 0), time(20, 0), 30),
                    (1, time(16, 0), time(20, 0), 30),
                    (2, time(16, 0), time(20, 0), 30),
                    (3, time(16, 0), time(20, 0), 30),
                ],
            },
            {
                'doctor_name': 'Dr. Karim Hossain',
                'portal_email': 'dr.karim@medisa.com',
                'license': 'BMDC-DOC-7719',
                'specialization': 'Neurologist',
                'department': 'Neurology',
                'hospital': 'BIRDEM General Hospital',
                'location': 'Dhaka',
                'education': 'MBBS, FCPS (Neurology)',
                'experience': '15 years',
                'experience_years': 15.0,
                'focus_areas': 'Migraine, Stroke Recovery, Neuropathy, Epilepsy, Vertigo',
                'contact': '+8801733333333',
                'bio': 'Expert in migraine management, stroke recovery, and neuropathy.',
                'fee': Decimal('1500.00'),
                'schedules': [
                    (0, time(17, 0), time(20, 0), 30),
                    (1, time(17, 0), time(20, 0), 30),
                    (2, time(17, 0), time(20, 0), 30),
                    (5, time(17, 0), time(20, 0), 30),
                ],
            },
            {
                'doctor_name': 'Dr. Fatema Begum',
                'portal_email': 'dr.fatema@medisa.com',
                'license': 'BMDC-DOC-7724',
                'specialization': 'Pediatrician',
                'department': 'Pediatrics',
                'hospital': 'Dhaka Shishu Hospital',
                'location': 'Dhaka',
                'education': 'MBBS, DCH, FCPS (Pediatrics)',
                'experience': '8 years',
                'experience_years': 8.0,
                'focus_areas': 'Neonatal Care, Childhood Immunization, Pediatric Respiratory Care',
                'contact': '+8801744444444',
                'bio': 'Dedicated pediatrician specializing in neonatal and child health care.',
                'fee': Decimal('800.00'),
                'schedules': [
                    (5, time(9, 0), time(13, 0), 20),
                    (6, time(9, 0), time(13, 0), 20),
                    (0, time(9, 0), time(13, 0), 20),
                    (1, time(9, 0), time(13, 0), 20),
                    (2, time(9, 0), time(13, 0), 20),
                    (3, time(9, 0), time(13, 0), 20),
                ],
            },
            {
                'doctor_name': 'Dr. Arif Siddiqui',
                'portal_email': 'dr.arif@medisa.com',
                'license': 'BMDC-DOC-7731',
                'specialization': 'Dermatologist',
                'department': 'Dermatology',
                'hospital': 'Evercare Hospital Dhaka',
                'location': 'Dhaka',
                'education': 'MBBS, DDV, FCPS (Dermatology)',
                'experience': '11 years',
                'experience_years': 11.0,
                'focus_areas': 'Atopic Dermatitis, Skin Allergies, Acne, Fungal Infections',
                'contact': '+8801755555555',
                'bio': 'Specializes in allergy testing, inflammatory skin diseases, and dermatologic surgery.',
                'fee': Decimal('1200.00'),
                'schedules': [
                    (5, time(17, 0), time(21, 0), 30),
                    (6, time(17, 0), time(21, 0), 30),
                    (0, time(17, 0), time(21, 0), 30),
                    (1, time(17, 0), time(21, 0), 30),
                    (2, time(17, 0), time(21, 0), 30),
                    (3, time(17, 0), time(21, 0), 30),
                ],
            },
            {
                'doctor_name': 'Dr. Tariq Rahman',
                'portal_email': 'dr.tariq@medisa.com',
                'license': 'BMDC-DOC-7738',
                'specialization': 'Gastroenterologist',
                'department': 'Gastroenterology',
                'hospital': 'Labaid Specialized Hospital',
                'location': 'Dhaka',
                'education': 'MBBS, MD (Gastroenterology)',
                'experience': '14 years',
                'experience_years': 14.0,
                'focus_areas': 'GERD, Peptic Ulcer, Liver Disease, Endoscopy, Abdominal Pain',
                'contact': '+8801766666666',
                'bio': 'Consultant in gastrointestinal disorders, endoscopy, and liver pathology.',
                'fee': Decimal('1100.00'),
                'schedules': [
                    (6, time(17, 0), time(20, 0), 30),
                    (0, time(17, 0), time(20, 0), 30),
                    (1, time(17, 0), time(20, 0), 30),
                    (2, time(17, 0), time(20, 0), 30),
                ],
            },
            {
                'doctor_name': 'Dr. Mahmudul Hasan',
                'portal_email': 'dr.mahmudul@medisa.com',
                'license': 'BMDC-DOC-7801',
                'specialization': 'Orthopedic Surgeon',
                'department': 'Orthopedics',
                'hospital': 'Evercare Hospital Dhaka',
                'location': 'Dhaka',
                'education': 'MBBS, MS (Orthopedics), FACS',
                'experience': '13 years',
                'experience_years': 13.0,
                'focus_areas': 'Fracture Management, Knee Arthroscopy, Spine Pain, Sports Injury',
                'contact': '+8801777777101',
                'bio': 'Senior orthopedic and trauma surgeon specializing in joint replacement and sports injuries.',
                'fee': Decimal('1300.00'),
                'schedules': [
                    (6, time(17, 0), time(20, 0), 30),
                    (0, time(17, 0), time(20, 0), 30),
                    (2, time(17, 0), time(20, 0), 30),
                    (3, time(17, 0), time(20, 0), 30),
                ],
            },
            {
                'doctor_name': 'Dr. Farhana Yasmin',
                'portal_email': 'dr.farhana@medisa.com',
                'license': 'BMDC-DOC-7802',
                'specialization': 'Gynecologist & Obstetrician',
                'department': 'Gynecology & Obstetrics',
                'hospital': 'Square Hospital',
                'location': 'Dhaka',
                'education': 'MBBS, FCPS (OBGYN), MCPS',
                'experience': '12 years',
                'experience_years': 12.0,
                'focus_areas': 'Antenatal Care, PCOS Management, High-Risk Pregnancy, Reproductive Health',
                'contact': '+8801777777102',
                'bio': 'Consultant obstetrician and gynecologist focused on maternal-fetal care and PCOS.',
                'fee': Decimal('1200.00'),
                'schedules': [
                    (6, time(16, 0), time(19, 30), 30),
                    (1, time(16, 0), time(19, 30), 30),
                    (3, time(16, 0), time(19, 30), 30),
                    (5, time(10, 0), time(13, 0), 30),
                ],
            },
            {
                'doctor_name': 'Dr. Kamrul Islam',
                'portal_email': 'dr.kamrul@medisa.com',
                'license': 'BMDC-DOC-7803',
                'specialization': 'Otolaryngologists (ENT)',
                'department': 'ENT & Head-Neck Surgery',
                'hospital': 'Parkview Hospital Chattogram',
                'location': 'Chattogram',
                'education': 'MBBS, DLO, FCPS (ENT)',
                'experience': '11 years',
                'experience_years': 11.0,
                'focus_areas': 'Sinusitis, Tonsillitis, Hearing Loss, Vertigo, Ear Infections',
                'contact': '+8801877777103',
                'bio': 'ENT specialist managing chronic sinusitis, tonsillar disease, and hearing disorders in Chattogram.',
                'fee': Decimal('900.00'),
                'schedules': [
                    (6, time(17, 0), time(20, 0), 30),
                    (0, time(17, 0), time(20, 0), 30),
                    (1, time(17, 0), time(20, 0), 30),
                    (3, time(17, 0), time(20, 0), 30),
                ],
            },
            {
                'doctor_name': 'Dr. Sabrina Sultana',
                'portal_email': 'dr.sabrina@medisa.com',
                'license': 'BMDC-DOC-7804',
                'specialization': 'Pulmonologist',
                'department': 'Respiratory Medicine',
                'hospital': 'United Hospital Dhaka',
                'location': 'Dhaka',
                'education': 'MBBS, MD (Chest Diseases)',
                'experience': '10 years',
                'experience_years': 10.0,
                'focus_areas': 'Asthma, COPD, Pneumonia, Chronic Cough, Sleep Apnea',
                'contact': '+8801777777104',
                'bio': 'Respiratory medicine consultant specializing in asthma, COPD, and pulmonary diagnostics.',
                'fee': Decimal('1200.00'),
                'schedules': [
                    (6, time(17, 0), time(20, 0), 30),
                    (0, time(17, 0), time(20, 0), 30),
                    (2, time(17, 0), time(20, 0), 30),
                    (5, time(11, 0), time(14, 0), 30),
                ],
            },
            {
                'doctor_name': 'Dr. Rezwan Chowdhury',
                'portal_email': 'dr.rezwan@medisa.com',
                'license': 'BMDC-DOC-7805',
                'specialization': 'Endocrinologist',
                'department': 'Endocrinology & Metabolism',
                'hospital': 'Mount Adora Hospital Sylhet',
                'location': 'Sylhet',
                'education': 'MBBS, DEM, MD (Endocrinology)',
                'experience': '9 years',
                'experience_years': 9.0,
                'focus_areas': 'Type 2 Diabetes, Thyroid Disorders, Metabolic Syndrome, Hormonal Health',
                'contact': '+8801777777105',
                'bio': 'Endocrinologist providing evidence-based diabetes and thyroid management in Sylhet.',
                'fee': Decimal('1000.00'),
                'schedules': [
                    (6, time(17, 0), time(20, 0), 30),
                    (1, time(17, 0), time(20, 0), 30),
                    (2, time(17, 0), time(20, 0), 30),
                    (3, time(17, 0), time(20, 0), 30),
                ],
            },
            {
                'doctor_name': 'Dr. Taslima Akter',
                'portal_email': 'dr.taslima@medisa.com',
                'license': 'BMDC-DOC-7806',
                'specialization': 'Psychiatrist',
                'department': 'Psychiatry & Behavioral Health',
                'hospital': 'Popular Medical College Hospital',
                'location': 'Dhaka',
                'education': 'MBBS, MPhil (Psychiatry)',
                'experience': '10 years',
                'experience_years': 10.0,
                'focus_areas': 'Anxiety Disorders, Depression, Sleep Medicine, Stress Counseling',
                'contact': '+8801777777106',
                'bio': 'Consultant psychiatrist offering compassionate behavioral therapy and psychopharmacology.',
                'fee': Decimal('1000.00'),
                'schedules': [
                    (0, time(16, 0), time(19, 30), 30),
                    (1, time(16, 0), time(19, 30), 30),
                    (3, time(16, 0), time(19, 30), 30),
                    (5, time(15, 0), time(18, 0), 30),
                ],
            },
        ]

        doctors_by_name = {}
        for item in doctor_catalog:
            name_parts = [p for p in item['doctor_name'].replace('Dr.', '').split() if p]
            doc_u, _ = User.objects.get_or_create(
                email=item['portal_email'],
                defaults={
                    'first_name': name_parts[0] if name_parts else 'Doctor',
                    'last_name': ' '.join(name_parts[1:]) if len(name_parts) > 1 else 'Specialist',
                    'phone': item['contact'],
                    'role': 'doctor',
                    'password_hash': pw_hash,
                },
            )
            if doc_u.role != 'doctor':
                doc_u.role = 'doctor'
                doc_u.save(update_fields=['role'])
            HealthProfile.objects.get_or_create(user=doc_u)

            doc_obj = (
                Doctor.objects.filter(user=doc_u).first()
                or Doctor.objects.filter(license_number=item['license']).first()
                or Doctor.objects.filter(
                    doctor_name__iexact=item['doctor_name'],
                    specialization__iexact=item['specialization'],
                ).first()
            )
            if not doc_obj:
                doc_obj = Doctor.objects.create(
                    user=doc_u,
                    verification_tier='verified_partner',
                    doctor_name=item['doctor_name'],
                    specialization=item['specialization'],
                    department=item['department'],
                    hospital=item['hospital'],
                    location=item['location'],
                    city=item['location'] or 'Dhaka',
                    education=item['education'],
                    experience=item['experience'],
                    experience_years=item.get('experience_years', 10.0),
                    focus_areas=item.get('focus_areas', ''),
                    license_number=item.get('license', ''),
                    contact=item['contact'],
                    bio=item['bio'],
                    consultation_fee=item['fee'],
                    is_active=True,
                )
            else:
                if not doc_obj.user_id and not Doctor.objects.filter(user=doc_u).exclude(pk=doc_obj.pk).exists():
                    doc_obj.user = doc_u
                doc_obj.consultation_fee = item['fee']
                doc_obj.department = item['department']
                doc_obj.verification_tier = 'verified_partner'
                doc_obj.city = item['location'] or 'Dhaka'
                doc_obj.experience_years = item.get('experience_years', doc_obj.experience_years or 10.0)
                if item.get('focus_areas') and not doc_obj.focus_areas:
                    doc_obj.focus_areas = item['focus_areas']
                if item.get('license') and not doc_obj.license_number:
                    doc_obj.license_number = item['license']
                doc_obj.save()

            for day, start_t, end_t, dur in item['schedules']:
                DoctorAvailability.objects.update_or_create(
                    doctor=doc_obj,
                    day_of_week=day,
                    start_time=start_t,
                    defaults={
                        'end_time': end_t,
                        'slot_duration_mins': dur,
                        'chamber_name': doc_obj.hospital,
                        'is_active': True,
                    }
                )
            format_doctor_availability_summary(doc_obj)
            doctors_by_name[item['doctor_name']] = doc_obj
        self.stdout.write(f"  [OK] Doctor Schedules: Structured chamber hours, fees & portal logins seeded for {len(doctor_catalog)} specialists")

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

        # 14. Additional Realistic Patients, Triage Reports, Medical Documents & Lab Orders
        sarah_user, _ = User.objects.get_or_create(
            email='sarah.rahman@example.com',
            defaults={
                'first_name': 'Sarah',
                'last_name': 'Rahman',
                'phone': '+8801812345678',
                'dob': '1985-08-22',
                'password_hash': pw_hash,
                'role': 'patient',
            }
        )
        HealthProfile.objects.get_or_create(
            user=sarah_user,
            defaults={
                'blood_group': 'B+',
                'allergies': 'None',
                'chronic_conditions': 'Migraine with Aura',
                'emergency_contact': '+8801899887766'
            }
        )

        tanvir_user, _ = User.objects.get_or_create(
            email='tanvir.hasan@example.com',
            defaults={
                'first_name': 'Tanvir',
                'last_name': 'Hasan',
                'phone': '+8801911223344',
                'dob': '1993-03-11',
                'password_hash': pw_hash,
                'role': 'patient',
            }
        )
        HealthProfile.objects.get_or_create(
            user=tanvir_user,
            defaults={
                'blood_group': 'A+',
                'allergies': 'Aspirin, Shellfish',
                'chronic_conditions': 'Eczema, Borderline Hyperlipidemia',
                'emergency_contact': '+8801911000111 (Father)'
            }
        )

        nusrat_user, _ = User.objects.get_or_create(
            email='nusrat.jahan@example.com',
            defaults={
                'first_name': 'Nusrat',
                'last_name': 'Jahan',
                'phone': '+8801611223355',
                'dob': '1996-11-04',
                'password_hash': pw_hash,
                'role': 'patient',
            }
        )
        HealthProfile.objects.get_or_create(
            user=nusrat_user,
            defaults={
                'blood_group': 'AB+',
                'allergies': 'Penicillin',
                'chronic_conditions': 'Iron Deficiency Anemia',
                'emergency_contact': '+8801611998877 (Mother)'
            }
        )

        # Seed rich vitals for Tanvir & Nusrat
        PatientVital.objects.get_or_create(
            user=tanvir_user,
            systolic=126,
            diastolic=84,
            defaults={
                'blood_glucose': 5.6,
                'heart_rate': 76,
                'temperature': 98.4,
                'weight': 71.0,
                'height': 172.0,
                'bmi': 24.0,
                'recorded_at': now - timedelta(days=2),
                'notes': 'Pre-consultation checkup'
            }
        )
        PatientVital.objects.get_or_create(
            user=nusrat_user,
            systolic=108,
            diastolic=70,
            defaults={
                'blood_glucose': 5.1,
                'heart_rate': 88,
                'temperature': 98.7,
                'weight': 54.0,
                'height': 160.0,
                'bmi': 21.1,
                'recorded_at': now - timedelta(days=1),
                'notes': 'Palpitations check'
            }
        )

        # Seed rich Triage Reports for John Doe, Tanvir, Nusrat, Sarah
        TriageReport.objects.get_or_create(
            session_id='SESS-CARD-JOHN-01',
            defaults={
                'user': patient_user,
                'possible_condition': 'Exertional Dyspnea / Stage 1 Hypertension Evaluation',
                'urgency': 'high',
                'recommended_specialist': 'Cardiologist',
                'reasoning': 'Elevated home blood pressure (136/88 mmHg) accompanied by intermittent chest tightness on exertion warrants prompt cardiology assessment and ECG review.',
                'guidance': 'Avoid heavy physical exertion until evaluated. Record morning and evening blood pressure readings and seek immediate emergency care if chest pain radiates or persists >15 minutes.',
                'explanation': 'Differential indicates hypertension-related cardiac strain vs stable angina.',
                'symptoms_listed': ['Exertional shortness of breath', 'Mild chest tightness', 'Elevated BP'],
                'differential_diagnoses': [
                    {'rank': 1, 'condition': 'Stage 1 Hypertension with Exertional Strain', 'confidence': 0.78, 'likelihood_category': 'high', 'reasoning': 'Consistent elevated systolic/diastolic readings.'},
                    {'rank': 2, 'condition': 'Stable Angina Evaluation', 'confidence': 0.54, 'likelihood_category': 'moderate', 'reasoning': 'Triggered by stair climbing, relieved by rest.'},
                ],
                'urgency_assessment': {'urgency_level': 'URGENT', 'immediate_actions': 'Schedule cardiology consult within 24-48 hours and review ECG.'},
                'created_at': now - timedelta(days=2),
            }
        )
        TriageReport.objects.get_or_create(
            session_id='SESS-DERM-TANVIR-01',
            defaults={
                'user': tanvir_user,
                'possible_condition': 'Atopic Dermatitis Flare-up',
                'urgency': 'medium',
                'recommended_specialist': 'Dermatologist',
                'reasoning': 'Pruritic erythematous patches on flexural creases persisting for 10 days match atopic dermatitis flare.',
                'guidance': 'Apply fragrance-free emollient twice daily and avoid harsh soaps until dermatology follow-up.',
                'symptoms_listed': ['Itchy red skin patches', 'Dryness on forearm', 'Mild scaling'],
                'differential_diagnoses': [
                    {'rank': 1, 'condition': 'Atopic Dermatitis (Eczema)', 'confidence': 0.84, 'likelihood_category': 'high', 'reasoning': 'History of eczema + classic flexural distribution.'},
                    {'rank': 2, 'condition': 'Contact Dermatitis', 'confidence': 0.45, 'likelihood_category': 'low', 'reasoning': 'Possible detergent trigger.'},
                ],
                'urgency_assessment': {'urgency_level': 'SOON', 'immediate_actions': 'Consult Dermatologist within 3-5 days.'},
                'created_at': now - timedelta(days=7),
            }
        )
        TriageReport.objects.get_or_create(
            session_id='SESS-CARD-NUSRAT-01',
            defaults={
                'user': nusrat_user,
                'possible_condition': 'Tachycardia Secondary to Anemia',
                'urgency': 'medium',
                'recommended_specialist': 'Cardiologist',
                'reasoning': 'Resting heart rate 88-98 bpm with fatigue and documented iron deficiency anemia.',
                'guidance': 'Hydrate well, avoid excess caffeine, and bring latest CBC/Ferritin labs to cardiology appointment.',
                'symptoms_listed': ['Palpitations', 'Fatigue', 'Lightheadedness on standing'],
                'differential_diagnoses': [
                    {'rank': 1, 'condition': 'Anemia-Induced Sinus Tachycardia', 'confidence': 0.79, 'likelihood_category': 'high', 'reasoning': 'Correlates with chronic iron deficiency anemia.'},
                ],
                'urgency_assessment': {'urgency_level': 'SOON', 'immediate_actions': 'Follow up with Cardiologist and hematology labs.'},
                'created_at': now - timedelta(days=4),
            }
        )

        # Seed MedicalDocument records with AI extraction metadata for Doctor Report Viewer
        ecg_doc, _ = MedicalDocument.objects.get_or_create(
            stored_name='seed_ecg_john_2026.pdf',
            defaults={
                'user': patient_user,
                'original_name': '12_Lead_ECG_Report_John_Doe.pdf',
                'file_path': 'documents/seed_ecg_john_2026.pdf',
                'document_type': 'Diagnostic ECG Report',
                'file_size': 248320,
                'mime_type': 'application/pdf',
                'ai_analysis': {
                    'document_type': 'Diagnostic ECG Report',
                    'summary': 'Normal sinus rhythm at 78 bpm. Mild left ventricular hypertrophy voltage criteria; no acute ST-segment elevation.',
                    'medications': [],
                },
                'uploaded_at': now - timedelta(days=2),
            }
        )
        if storage.download_bytes(ecg_doc.file_path) is None:
            store_medical_document_softcopy(
                ecg_doc,
                extra_sections=[
                    (
                        "ECG Measurements",
                        "Ventricular Rate: 78 bpm\nPR Interval: 162 ms\nQRS Duration: 92 ms\nQT/QTc: 388/430 ms\nRhythm: Normal sinus rhythm",
                    ),
                    (
                        "Interpretation",
                        "Mild left ventricular hypertrophy by voltage criteria. No acute ST-segment elevation or pathologic Q waves.",
                    ),
                ],
            )

        lipid_doc, _ = MedicalDocument.objects.get_or_create(
            stored_name='seed_lipid_tanvir_2026.pdf',
            defaults={
                'user': tanvir_user,
                'original_name': 'Lipid_Profile_Lab_Tanvir.pdf',
                'file_path': 'documents/seed_lipid_tanvir_2026.pdf',
                'document_type': 'Pathology Lab Report',
                'file_size': 184120,
                'mime_type': 'application/pdf',
                'ai_analysis': {
                    'document_type': 'Pathology Lab Report',
                    'summary': 'Total Cholesterol: 218 mg/dL (Borderline High), LDL: 142 mg/dL, HDL: 44 mg/dL, Triglycerides: 160 mg/dL.',
                    'medications': [],
                },
                'uploaded_at': now - timedelta(days=5),
            }
        )
        if storage.download_bytes(lipid_doc.file_path) is None:
            store_medical_document_softcopy(
                lipid_doc,
                extra_sections=[
                    (
                        "Lipid Panel Results",
                        "Total Cholesterol: 218 mg/dL (Borderline High, ref <200)\nLDL Cholesterol: 142 mg/dL (Borderline High, ref <130)\nHDL Cholesterol: 44 mg/dL (ref >=40)\nTriglycerides: 160 mg/dL (Borderline High, ref <150)",
                    ),
                    (
                        "Clinical Note",
                        "Dietary modification and repeat fasting lipid profile recommended in 3 months.",
                    ),
                ],
            )

        # Seed Lab Orders for Tanvir & Nusrat
        LabOrder.objects.get_or_create(
            patient=nusrat_user,
            test_name='Serum Ferritin & Complete Blood Count (CBC)',
            defaults={
                'doctor': doc_record,
                'category': 'Hematology',
                'urgency': 'routine',
                'status': 'completed',
                'results_summary': 'Hemoglobin: 10.4 g/dL (LOW), Serum Ferritin: 9 ng/mL (LOW - Iron deficiency).',
                'abnormal_flag': True,
            }
        )

        # 15. Real-Life Appointment Lifecycle Seed Data (Schedule, Paid, Rescheduled, Completed+SOAP, Refunded)
        doc_nasrin = doctors_by_name['Dr. Nasrin Islam']
        doc_karim = doctors_by_name['Dr. Karim Hossain']
        doc_arif = doctors_by_name['Dr. Arif Siddiqui']

        if not Invoice.objects.filter(invoice_id='INV-SEED-APPT-01').exists():
            dt_1 = _find_chamber_dt({6, 0, 1, 2, 3}, 17, 30, min_days_ahead=2)
            a1 = Appointment.objects.create(
                user=patient_user,
                doctor=doc_record,
                appointment_date=dt_1,
                consultation_type='in_person',
                duration_mins=30,
                fee_amount=doc_record.consultation_fee,
                payment_status='paid',
                notes='Follow-up on elevated home BP (136/88) and ECG report review.',
                status='confirmed',
            )
            Invoice.objects.create(
                invoice_id='INV-SEED-APPT-01',
                patient=patient_user,
                doctor=doc_record,
                appointment=a1,
                service_type=f"{doc_record.specialization} Consultation ({doc_record.doctor_name})",
                amount=doc_record.consultation_fee,
                currency='BDT',
                status='paid',
                payment_method='bKash',
                transaction_ref='TXN-BKASH-SEED01',
                paid_at=now - timedelta(hours=6),
            )
            AppointmentEvent.objects.create(appointment=a1, event_type='booked', actor_role='patient', actor_name='John Doe', details='Booked 5:30 PM evening chamber slot.')
            AppointmentEvent.objects.create(appointment=a1, event_type='paid', actor_role='patient', actor_name='John Doe', details=f'Paid ৳{doc_record.consultation_fee} BDT via bKash (TXN-BKASH-SEED01).')
            AppointmentEvent.objects.create(appointment=a1, event_type='confirmed', actor_role='system', actor_name='MediSA Billing', details='Auto-confirmed upon payment.')

        if not Invoice.objects.filter(invoice_id='INV-SEED-APPT-02').exists():
            dt_2 = _find_chamber_dt({6, 0, 1, 2, 3}, 18, 0, min_days_ahead=3)
            a2 = Appointment.objects.create(
                user=patient_user,
                doctor=doc_nasrin,
                appointment_date=dt_2,
                consultation_type='telemedicine',
                duration_mins=30,
                fee_amount=doc_nasrin.consultation_fee,
                payment_status='unpaid',
                notes='Persistent evening fever and platelet count review.',
                status='pending',
            )
            Invoice.objects.create(
                invoice_id='INV-SEED-APPT-02',
                patient=patient_user,
                doctor=doc_nasrin,
                appointment=a2,
                service_type=f"{doc_nasrin.specialization} Consultation ({doc_nasrin.doctor_name})",
                amount=doc_nasrin.consultation_fee,
                currency='BDT',
                status='pending',
            )
            AppointmentEvent.objects.create(appointment=a2, event_type='booked', actor_role='patient', actor_name='John Doe', details='Booked 6:00 PM telemedicine slot; awaiting fee payment.')

        if not Invoice.objects.filter(invoice_id='INV-SEED-APPT-03').exists():
            dt_3 = _find_chamber_dt({6, 0, 1, 2, 3}, 18, 30, min_days_ahead=4)
            dt_3_old = _find_chamber_dt({6, 0, 1, 2, 3}, 17, 0, min_days_ahead=2)
            a3 = Appointment.objects.create(
                user=tanvir_user,
                doctor=doc_record,
                appointment_date=dt_3,
                consultation_type='telemedicine',
                duration_mins=30,
                fee_amount=doc_record.consultation_fee,
                payment_status='paid',
                reschedule_count=1,
                rescheduled_from=dt_3_old,
                notes='Lipid profile borderline LDL review and cardiovascular risk check.',
                status='rescheduled',
            )
            Invoice.objects.create(
                invoice_id='INV-SEED-APPT-03',
                patient=tanvir_user,
                doctor=doc_record,
                appointment=a3,
                service_type=f"{doc_record.specialization} Consultation ({doc_record.doctor_name})",
                amount=doc_record.consultation_fee,
                currency='BDT',
                status='paid',
                payment_method='Nagad',
                transaction_ref='TXN-NAGAD-SEED03',
                paid_at=now - timedelta(days=1),
            )
            AppointmentEvent.objects.create(appointment=a3, event_type='booked', actor_role='patient', actor_name='Tanvir Hasan', details='Initial slot booked for 5:00 PM.')
            AppointmentEvent.objects.create(appointment=a3, event_type='paid', actor_role='patient', actor_name='Tanvir Hasan', details=f'Paid ৳{doc_record.consultation_fee} BDT via Nagad (TXN-NAGAD-SEED03).')
            AppointmentEvent.objects.create(appointment=a3, event_type='rescheduled', actor_role='patient', actor_name='Tanvir Hasan', details='Rescheduled to 6:30 PM due to office schedule.')

        if not Invoice.objects.filter(invoice_id='INV-SEED-APPT-04').exists():
            dt_4 = _find_chamber_dt({6, 0, 1, 2, 3}, 17, 0, min_days_ahead=10, past=True)
            a4 = Appointment.objects.create(
                user=patient_user,
                doctor=doc_record,
                appointment_date=dt_4,
                consultation_type='in_person',
                duration_mins=30,
                fee_amount=doc_record.consultation_fee,
                payment_status='paid',
                notes='Initial consultation for exertion dyspnea and Stage 1 Hypertension.',
                clinical_notes='S: Intermittent dyspnea on stairs x2 weeks.\nO: BP 134/86 mmHg, HR 78 bpm, regular S1/S2.\nA: Stage 1 Hypertension, rule out stable angina.\nP: Started Amlodipine 5mg OD + Aspirin 75mg; ordered 12-Lead ECG & CBC.',
                status='completed',
            )
            rx.appointment = a4
            rx.save(update_fields=['appointment'])
            Invoice.objects.create(
                invoice_id='INV-SEED-APPT-04',
                patient=patient_user,
                doctor=doc_record,
                appointment=a4,
                service_type=f"{doc_record.specialization} Consultation ({doc_record.doctor_name})",
                amount=doc_record.consultation_fee,
                currency='BDT',
                status='paid',
                payment_method='Card',
                transaction_ref='TXN-CARD-SEED04',
                paid_at=dt_4 - timedelta(days=1),
            )
            AppointmentEvent.objects.create(appointment=a4, event_type='booked', actor_role='patient', actor_name='John Doe', details='Booked evening consultation.')
            AppointmentEvent.objects.create(appointment=a4, event_type='paid', actor_role='patient', actor_name='John Doe', details=f'Paid ৳{doc_record.consultation_fee} BDT via Card.')
            AppointmentEvent.objects.create(appointment=a4, event_type='completed', actor_role='doctor', actor_name=doc_record.doctor_name, details='Consultation completed; SOAP notes & E-Rx RX-20261120-A89F issued.')

        if not Invoice.objects.filter(invoice_id='INV-SEED-APPT-05').exists():
            dt_5 = _find_chamber_dt({6, 0, 1, 2, 3}, 19, 0, min_days_ahead=5)
            a5 = Appointment.objects.create(
                user=nusrat_user,
                doctor=doc_record,
                appointment_date=dt_5,
                consultation_type='in_person',
                duration_mins=30,
                fee_amount=doc_record.consultation_fee,
                payment_status='refunded',
                notes='Palpitations and fatigue review.',
                cancellation_reason='Traveling out of Dhaka; cancelled >24 hours before appointment.',
                cancelled_by='patient',
                cancelled_at=now - timedelta(hours=3),
                refund_amount=doc_record.consultation_fee,
                refund_status='processed',
                refunded_at=now - timedelta(hours=3),
                status='cancelled',
            )
            Invoice.objects.create(
                invoice_id='INV-SEED-APPT-05',
                patient=nusrat_user,
                doctor=doc_record,
                appointment=a5,
                service_type=f"{doc_record.specialization} Consultation ({doc_record.doctor_name})",
                amount=doc_record.consultation_fee,
                currency='BDT',
                status='refunded',
                payment_method='bKash',
                transaction_ref='TXN-BKASH-SEED05',
                paid_at=now - timedelta(days=1),
                refund_amount=doc_record.consultation_fee,
                refund_reason='Full 100% refund (cancelled 24+ hours before appointment).',
                refunded_at=now - timedelta(hours=3),
            )
            AppointmentEvent.objects.create(appointment=a5, event_type='booked', actor_role='patient', actor_name='Nusrat Jahan', details='Booked 7:00 PM chamber slot.')
            AppointmentEvent.objects.create(appointment=a5, event_type='paid', actor_role='patient', actor_name='Nusrat Jahan', details=f'Paid ৳{doc_record.consultation_fee} BDT via bKash.')
            AppointmentEvent.objects.create(appointment=a5, event_type='cancelled', actor_role='patient', actor_name='Nusrat Jahan', details='Cancelled 5 days prior due to travel.')
            AppointmentEvent.objects.create(appointment=a5, event_type='refunded', actor_role='system', actor_name='MediSA Billing', details=f'Refunded ৳{doc_record.consultation_fee} BDT (100%).')

        if not Invoice.objects.filter(invoice_id='INV-SEED-APPT-06').exists():
            dt_6 = _find_chamber_dt({0, 1, 2, 5}, 18, 0, min_days_ahead=3, past=True)
            partial_refund = (doc_karim.consultation_fee * Decimal('0.50')).quantize(Decimal('0.01'))
            a6 = Appointment.objects.create(
                user=sarah_user,
                doctor=doc_karim,
                appointment_date=dt_6,
                consultation_type='in_person',
                duration_mins=30,
                fee_amount=doc_karim.consultation_fee,
                payment_status='partial_refund',
                notes='Recurring migraine with aura consultation.',
                cancellation_reason='Family emergency 10 hours before scheduled consultation.',
                cancelled_by='patient',
                cancelled_at=dt_6 - timedelta(hours=10),
                refund_amount=partial_refund,
                refund_status='partial',
                refunded_at=dt_6 - timedelta(hours=10),
                status='cancelled',
            )
            Invoice.objects.create(
                invoice_id='INV-SEED-APPT-06',
                patient=sarah_user,
                doctor=doc_karim,
                appointment=a6,
                service_type=f"{doc_karim.specialization} Consultation ({doc_karim.doctor_name})",
                amount=doc_karim.consultation_fee,
                currency='BDT',
                status='partially_refunded',
                payment_method='Nagad',
                transaction_ref='TXN-NAGAD-SEED06',
                paid_at=dt_6 - timedelta(days=2),
                refund_amount=partial_refund,
                refund_reason='50% partial refund (cancelled between 2 and 24 hours before appointment).',
                refunded_at=dt_6 - timedelta(hours=10),
            )
            AppointmentEvent.objects.create(appointment=a6, event_type='booked', actor_role='patient', actor_name='Sarah Rahman', details='Booked 6:00 PM Neurology slot.')
            AppointmentEvent.objects.create(appointment=a6, event_type='paid', actor_role='patient', actor_name='Sarah Rahman', details=f'Paid ৳{doc_karim.consultation_fee} BDT via Nagad.')
            AppointmentEvent.objects.create(appointment=a6, event_type='cancelled', actor_role='patient', actor_name='Sarah Rahman', details='Cancelled 10h before slot.')
            AppointmentEvent.objects.create(appointment=a6, event_type='refunded', actor_role='system', actor_name='MediSA Billing', details=f'Refunded ৳{partial_refund} BDT (50% partial refund).')

        if not Invoice.objects.filter(invoice_id='INV-SEED-APPT-07').exists():
            dt_7 = _find_chamber_dt({5, 6, 0, 1, 2, 3}, 18, 0, min_days_ahead=6, past=True)
            a7 = Appointment.objects.create(
                user=tanvir_user,
                doctor=doc_arif,
                appointment_date=dt_7,
                consultation_type='in_person',
                duration_mins=30,
                fee_amount=doc_arif.consultation_fee,
                payment_status='paid',
                notes='Eczema flare on forearms and dry skin scaling.',
                clinical_notes='S: Pruritic flexural plaques x10 days.\nO: Mild erythema without secondary infection.\nA: Atopic dermatitis flare.\nP: Prescribed Cetaphil emollient + low-potency topical hydrocortisone x7 days.',
                status='completed',
            )
            Invoice.objects.create(
                invoice_id='INV-SEED-APPT-07',
                patient=tanvir_user,
                doctor=doc_arif,
                appointment=a7,
                service_type=f"{doc_arif.specialization} Consultation ({doc_arif.doctor_name})",
                amount=doc_arif.consultation_fee,
                currency='BDT',
                status='paid',
                payment_method='bKash',
                transaction_ref='TXN-BKASH-SEED07',
                paid_at=dt_7 - timedelta(days=1),
            )
            AppointmentEvent.objects.create(appointment=a7, event_type='booked', actor_role='patient', actor_name='Tanvir Hasan', details='Booked 6:00 PM Dermatology slot.')
            AppointmentEvent.objects.create(appointment=a7, event_type='paid', actor_role='patient', actor_name='Tanvir Hasan', details=f'Paid ৳{doc_arif.consultation_fee} BDT via bKash.')
            AppointmentEvent.objects.create(appointment=a7, event_type='completed', actor_role='doctor', actor_name=doc_arif.doctor_name, details='Dermatology follow-up completed with SOAP notes.')

        if not Invoice.objects.filter(invoice_id='INV-SEED-APPT-08').exists():
            unclaimed_doc = Doctor.objects.filter(verification_tier='directory_unclaimed', is_active=True).first()
            if unclaimed_doc:
                dt_8 = _find_chamber_dt({6, 0, 1, 2, 3}, 18, 0, min_days_ahead=3)
                a8 = Appointment.objects.create(
                    user=sarah_user,
                    doctor=unclaimed_doc,
                    appointment_date=dt_8,
                    consultation_type='in_person',
                    duration_mins=30,
                    fee_amount=unclaimed_doc.consultation_fee,
                    payment_status='unpaid',
                    notes='[Preferred: Evening (5 PM - 8 PM)] Seeking specialist evaluation via national directory.',
                    status='pending',
                )
                Invoice.objects.create(
                    invoice_id='INV-SEED-APPT-08',
                    patient=sarah_user,
                    doctor=unclaimed_doc,
                    appointment=a8,
                    service_type=f"{unclaimed_doc.specialization} Consultation ({unclaimed_doc.doctor_name})",
                    amount=unclaimed_doc.consultation_fee,
                    currency='BDT',
                    status='pending',
                )
                AppointmentEvent.objects.create(
                    appointment=a8,
                    event_type='booked',
                    actor_role='patient',
                    actor_name='Sarah Rahman',
                    details='Submitted directory slot request (Evening window); awaiting clinic confirmation.',
                )

        self.stdout.write("  [OK] Real-Life Appointments, Payments, Reschedules, Refunds & Patient Reports seeded")

        # ------------------------------------------------------------
        # MULTI-VISIT, MULTI-DOCTOR CLINICAL REPORTS + PDF SOFTCOPIES
        # ------------------------------------------------------------
        doc_rahim = doctors_by_name.get('Dr. Rahim Ahmed') or doc_record
        now_dt = timezone.now()

        # Additional Prescription for John Doe by Dr. Nasrin Islam (to demonstrate per-doctor E-Rx isolation)
        rx_nasrin, _ = Prescription.objects.get_or_create(
            prescription_code='RX-SEED-NASRIN-001',
            defaults={
                'doctor': doc_nasrin,
                'patient': patient_user,
                'diagnosis': 'Chronic Eczematous Dermatitis (Mild)',
                'clinical_notes': 'Dry erythematous patches on bilateral forearms; no secondary infection.',
                'medications_data': [
                    {'name': 'Cetirizine', 'dosage': '10mg', 'frequency': 'once_daily', 'timing': 'At bedtime', 'duration': '14 days'},
                    {'name': 'Hydrocortisone Cream 1%', 'dosage': 'Topical', 'frequency': 'twice_daily', 'timing': 'Thin layer', 'duration': '10 days'},
                ],
                'advice': 'Use fragrance-free moisturizer twice daily and avoid harsh soaps.',
                'follow_up_date': (now_dt + timedelta(days=14)).date(),
            }
        )

        seed_reports = [
            # John Doe + Dr. Rahim Ahmed (3 sequential visits)
            {
                'report_code': 'RPT-SEED-RAHIM-JOHN-01',
                'doctor': doc_rahim,
                'patient': patient_user,
                'prescription': rx if 'rx' in locals() else None,
                'visit_number': 1,
                'visit_date': now_dt - timedelta(days=45),
                'report_type': 'consultation',
                'title': 'Initial Cardiology Consultation - Hypertension & Chest Tightness',
                'chief_complaint': 'Intermittent chest tightness on exertion and elevated home BP readings (148/94 mmHg).',
                'examination_findings': 'S1/S2 audible, no murmurs. Lungs clear bilaterally. Mild pedal edema absent.',
                'diagnosis': 'Stage 2 Essential Hypertension',
                'vitals_snapshot': {'bp': '148/94 mmHg', 'heart_rate': 86, 'temperature': 98.4, 'weight': 78.5},
                'medications_summary': [
                    {'name': 'Amlodipine', 'dosage': '5mg', 'frequency': 'Once daily', 'duration': '30 days'},
                    {'name': 'Atorvastatin', 'dosage': '10mg', 'frequency': 'At bedtime', 'duration': '30 days'},
                ],
                'treatment_plan': 'Initiate Amlodipine 5mg OD and Atorvastatin 10mg HS. Order baseline Lipid Profile & ECG.',
                'recommendations': 'DASH low-sodium diet (<2g/day), 30 min brisk walk 5x/week, daily BP log.',
                'follow_up_date': (now_dt - timedelta(days=20)).date(),
            },
            {
                'report_code': 'RPT-SEED-RAHIM-JOHN-02',
                'doctor': doc_rahim,
                'patient': patient_user,
                'prescription': rx if 'rx' in locals() else None,
                'visit_number': 2,
                'visit_date': now_dt - timedelta(days=20),
                'report_type': 'follow_up',
                'title': 'Follow-Up Visit #2 - Blood Pressure & Lipid Response Review',
                'chief_complaint': 'Follow-up after 3 weeks of antihypertensive therapy; mild morning headache resolved.',
                'examination_findings': 'BP improved to 134/86 mmHg. Heart rate 76 bpm regular. ECG normal sinus rhythm.',
                'diagnosis': 'Essential Hypertension (Improving on Therapy)',
                'vitals_snapshot': {'bp': '134/86 mmHg', 'heart_rate': 76, 'temperature': 98.2, 'weight': 77.2},
                'medications_summary': [
                    {'name': 'Amlodipine', 'dosage': '5mg', 'frequency': 'Once daily', 'duration': '30 days'},
                    {'name': 'Atorvastatin', 'dosage': '10mg', 'frequency': 'At bedtime', 'duration': '30 days'},
                ],
                'treatment_plan': 'Continue current regimen; no dose escalation required. Repeat fasting blood glucose.',
                'recommendations': 'Maintain salt restriction and weight reduction trend; continue daily BP chart.',
                'follow_up_date': (now_dt - timedelta(days=3)).date(),
            },
            {
                'report_code': 'RPT-SEED-RAHIM-JOHN-03',
                'doctor': doc_rahim,
                'patient': patient_user,
                'prescription': rx if 'rx' in locals() else None,
                'visit_number': 3,
                'visit_date': now_dt - timedelta(days=3),
                'report_type': 'follow_up',
                'title': 'Follow-Up Visit #3 - Target BP Achieved & Maintenance Plan',
                'chief_complaint': 'Routine 3rd visit review; asymptomatic, no chest pain or dyspnea.',
                'examination_findings': 'BP well-controlled at 124/80 mmHg. Cardiovascular exam unremarkable.',
                'diagnosis': 'Controlled Essential Hypertension',
                'vitals_snapshot': {'bp': '124/80 mmHg', 'heart_rate': 72, 'temperature': 98.4, 'weight': 76.0},
                'medications_summary': [
                    {'name': 'Amlodipine', 'dosage': '5mg', 'frequency': 'Once daily', 'duration': '60 days'},
                    {'name': 'Atorvastatin', 'dosage': '10mg', 'frequency': 'At bedtime', 'duration': '60 days'},
                ],
                'treatment_plan': 'Maintain Amlodipine 5mg OD and Atorvastatin 10mg HS for 2 months.',
                'recommendations': 'Quarterly cardiology follow-up and annual renal/lipid panel.',
                'follow_up_date': (now_dt + timedelta(days=60)).date(),
            },
            # John Doe + Dr. Nasrin Islam (2 sequential visits — tests strict per-doctor isolation!)
            {
                'report_code': 'RPT-SEED-NASRIN-JOHN-01',
                'doctor': doc_nasrin,
                'patient': patient_user,
                'prescription': rx_nasrin,
                'visit_number': 1,
                'visit_date': now_dt - timedelta(days=30),
                'report_type': 'consultation',
                'title': 'Dermatology Consultation - Forearm Eczematous Rash',
                'chief_complaint': 'Pruritic dry plaques on bilateral forearms for 2 weeks.',
                'examination_findings': 'Well-demarcated erythematous scaling patches without oozing or crusting.',
                'diagnosis': 'Chronic Eczematous Dermatitis',
                'vitals_snapshot': {'bp': '130/84 mmHg', 'heart_rate': 78, 'temperature': 98.4},
                'medications_summary': rx_nasrin.medications_data,
                'treatment_plan': 'Topical Hydrocortisone 1% BID for 10 days + Cetirizine 10mg HS for pruritus.',
                'recommendations': 'Apply ceramide emollient immediately after bathing.',
                'follow_up_date': (now_dt - timedelta(days=10)).date(),
            },
            {
                'report_code': 'RPT-SEED-NASRIN-JOHN-02',
                'doctor': doc_nasrin,
                'patient': patient_user,
                'prescription': rx_nasrin,
                'visit_number': 2,
                'visit_date': now_dt - timedelta(days=10),
                'report_type': 'follow_up',
                'title': 'Dermatology Follow-Up #2 - Resolution of Pruritic Plaques',
                'chief_complaint': 'Follow-up evaluation; itching reduced by 85%.',
                'examination_findings': 'Significant clearing of erythema; mild residual xerosis only.',
                'diagnosis': 'Resolving Eczematous Dermatitis',
                'vitals_snapshot': {'bp': '126/82 mmHg', 'heart_rate': 74, 'temperature': 98.3},
                'medications_summary': [
                    {'name': 'Ceramide Barrier Moisturizer', 'dosage': 'Topical', 'frequency': 'Twice daily', 'duration': 'Ongoing'},
                ],
                'treatment_plan': 'Taper off topical steroid; continue daily emollient maintenance.',
                'recommendations': 'Avoid scented detergents; return if flare recurs.',
                'follow_up_date': (now_dt + timedelta(days=30)).date(),
            },
            # John Doe + Dr. Karim Hossain (1 visit)
            {
                'report_code': 'RPT-SEED-KARIM-JOHN-01',
                'doctor': doc_karim,
                'patient': patient_user,
                'prescription': None,
                'visit_number': 1,
                'visit_date': now_dt - timedelta(days=14),
                'report_type': 'diagnostic',
                'title': 'Neurology Assessment - Tension-Type Headache Evaluation',
                'chief_complaint': 'Occasional bilateral band-like headache after long screen hours.',
                'examination_findings': 'Cranial nerves II-XII intact. Motor power 5/5 all limbs. No papilledema.',
                'diagnosis': 'Episodic Tension-Type Headache',
                'vitals_snapshot': {'bp': '128/82 mmHg', 'heart_rate': 75, 'temperature': 98.4},
                'medications_summary': [
                    {'name': 'Paracetamol', 'dosage': '500mg', 'frequency': 'As needed for headache', 'duration': 'PRN'},
                ],
                'treatment_plan': 'Conservative ergonomics, hydration, and PRN analgesic only; no neuroimaging indicated.',
                'recommendations': '20-20-20 screen break rule and 7-8 hours sleep hygiene.',
                'follow_up_date': (now_dt + timedelta(days=45)).date(),
            },
            # Sarah Rahman + Dr. Rahim Ahmed (2 visits)
            {
                'report_code': 'RPT-SEED-RAHIM-SARAH-01',
                'doctor': doc_rahim,
                'patient': sarah_user,
                'prescription': None,
                'visit_number': 1,
                'visit_date': now_dt - timedelta(days=25),
                'report_type': 'consultation',
                'title': 'Cardiology Evaluation - Mild Sinus Tachycardia',
                'chief_complaint': 'Occasional palpitations after caffeine intake.',
                'examination_findings': 'Heart rate 98 bpm regular, no gallop or murmur. Thyroid non-palpable.',
                'diagnosis': 'Benign Sinus Tachycardia',
                'vitals_snapshot': {'bp': '118/76 mmHg', 'heart_rate': 98, 'temperature': 98.4},
                'medications_summary': [],
                'treatment_plan': 'Order TSH & CBC to rule out anemia/hyperthyroidism; reduce caffeine.',
                'recommendations': 'Increase oral hydration and track resting pulse.',
                'follow_up_date': (now_dt - timedelta(days=5)).date(),
            },
            {
                'report_code': 'RPT-SEED-RAHIM-SARAH-02',
                'doctor': doc_rahim,
                'patient': sarah_user,
                'prescription': None,
                'visit_number': 2,
                'visit_date': now_dt - timedelta(days=5),
                'report_type': 'follow_up',
                'title': 'Cardiology Follow-Up #2 - Lab Review & Clearance',
                'chief_complaint': 'Palpitations resolved after reducing coffee.',
                'examination_findings': 'Resting HR 76 bpm, BP 116/74 mmHg. TSH and CBC within normal limits.',
                'diagnosis': 'Resolved Caffeine-Induced Palpitations',
                'vitals_snapshot': {'bp': '116/74 mmHg', 'heart_rate': 76, 'temperature': 98.4},
                'medications_summary': [],
                'treatment_plan': 'No pharmacotherapy required. Discharged from active cardiology follow-up.',
                'recommendations': 'Limit caffeine to <=1 cup/day.',
                'follow_up_date': None,
            },
            # Tanvir Hasan + Dr. Nasrin Islam (1 visit)
            {
                'report_code': 'RPT-SEED-NASRIN-TANVIR-01',
                'doctor': doc_nasrin,
                'patient': tanvir_user,
                'prescription': None,
                'visit_number': 1,
                'visit_date': now_dt - timedelta(days=8),
                'report_type': 'consultation',
                'title': 'Dermatology Consultation - Seasonal Allergic Urticaria',
                'chief_complaint': 'Transient raised wheals on trunk over 4 days.',
                'examination_findings': 'Blanching edematous wheals without angioedema.',
                'diagnosis': 'Acute Allergic Urticaria',
                'vitals_snapshot': {'bp': '122/80 mmHg', 'heart_rate': 78, 'temperature': 98.5},
                'medications_summary': [
                    {'name': 'Fexofenadine', 'dosage': '120mg', 'frequency': 'Once daily', 'duration': '10 days'},
                ],
                'treatment_plan': 'Non-sedating antihistamine for 10 days; trigger diary.',
                'recommendations': 'Avoid known seafood/dust triggers and wear breathable cotton.',
                'follow_up_date': (now_dt + timedelta(days=10)).date(),
            },
        ]

        for item in seed_reports:
            crep, _ = ClinicalReport.objects.get_or_create(
                report_code=item['report_code'],
                defaults=item,
            )
            if not crep.softcopy_object_key:
                store_clinical_report_softcopy(crep)

        # Ensure all seeded prescriptions also have persisted PDF softcopies
        for seeded_rx in Prescription.objects.filter(softcopy_object_key__isnull=True) | Prescription.objects.filter(softcopy_object_key=''):
            store_prescription_softcopy(seeded_rx)

        self.stdout.write("  [OK] Multi-visit, multi-doctor Clinical Reports & PDF softcopies seeded")

        # Seed Hospital Bed Admissions aligned across Patient, Doctor & Admin
        cardio_dept = HospitalDepartment.objects.filter(name__icontains='Cardiology').first() or HospitalDepartment.objects.first()
        med_dept = HospitalDepartment.objects.filter(name__icontains='Internal Medicine').first() or cardio_dept
        if cardio_dept:
            BedAdmission.objects.get_or_create(
                admission_code='BED-SEED-JOHN-01',
                defaults={
                    'patient': patient_user,
                    'department': cardio_dept,
                    'attending_doctor': doc_record,
                    'requested_by_role': 'doctor',
                    'urgency': 'urgent',
                    'status': 'requested',
                    'reason': 'Inpatient telemetry observation recommended for intermittent exertional dyspnea and BP spikes.',
                },
            )
        if med_dept:
            BedAdmission.objects.get_or_create(
                admission_code='BED-SEED-TANVIR-01',
                defaults={
                    'patient': tanvir_user,
                    'department': med_dept,
                    'attending_doctor': doc_record,
                    'requested_by_role': 'admin',
                    'bed_number': 'INTE-B12',
                    'urgency': 'routine',
                    'status': 'admitted',
                    'admitted_at': now - timedelta(days=1),
                    'reason': 'Inpatient observation for persistent febrile illness and IV hydration.',
                    'clinical_notes': 'Afebrile for 18 hours, vitals stable; consider discharge review tomorrow.',
                },
            )
        self.stdout.write("  [OK] Hospital Bed Admissions seeded (requested & admitted)")

        self.stdout.write(self.style.SUCCESS("[SUCCESS] MediSA SaaS & ERP Database Seeding Complete!"))
