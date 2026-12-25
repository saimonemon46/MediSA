import json
from django.db import models
from django.utils import timezone


class User(models.Model):
    ROLE_CHOICES = (
        ('patient', 'Patient'),
        ('doctor', 'Doctor'),
        ('admin', 'Admin'),
    )
    first_name = models.CharField(max_length=100)
    last_name = models.CharField(max_length=100)
    email = models.EmailField(unique=True, max_length=191)
    phone = models.CharField(max_length=50, blank=True, null=True)
    dob = models.DateField(blank=True, null=True)
    password_hash = models.CharField(max_length=255)
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default='patient')
    last_login = models.DateTimeField(blank=True, null=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'users'
        ordering = ['-created_at']

    def __str__(self):
        return f"{self.first_name} {self.last_name} ({self.email}) [{self.role}]"


class HealthProfile(models.Model):
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name='health_profile')
    blood_group = models.CharField(max_length=10, blank=True, null=True)
    allergies = models.TextField(blank=True, null=True)
    chronic_conditions = models.TextField(blank=True, null=True)
    emergency_contact = models.CharField(max_length=100, blank=True, null=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'health_profiles'

    def __str__(self):
        return f"Health Profile for {self.user.email}"


class Doctor(models.Model):
    VERIFICATION_TIER_CHOICES = (
        ('verified_partner', 'Verified Partner'),
        ('claimed', 'Claimed'),
        ('directory_unclaimed', 'Directory (Unclaimed)'),
    )
    user = models.OneToOneField(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='doctor_profile')
    external_key = models.CharField(max_length=64, unique=True, null=True, blank=True, db_index=True)
    verification_tier = models.CharField(
        max_length=30,
        choices=VERIFICATION_TIER_CHOICES,
        default='directory_unclaimed',
        db_index=True,
    )
    doctor_name = models.CharField(max_length=150)
    specialization = models.CharField(max_length=100)
    department = models.CharField(max_length=100, blank=True, null=True)
    hospital = models.CharField(max_length=150, blank=True, null=True)
    location = models.CharField(max_length=100, blank=True, null=True)
    city = models.CharField(max_length=100, blank=True, null=True, db_index=True)
    area = models.CharField(max_length=150, blank=True, null=True)
    focus_areas = models.TextField(blank=True, null=True)
    availability = models.CharField(max_length=100, blank=True, null=True)
    education = models.CharField(max_length=255, blank=True, null=True)
    experience = models.CharField(max_length=50, blank=True, null=True)
    experience_years = models.FloatField(default=0.0)
    contact = models.CharField(max_length=100, blank=True, null=True)
    bio = models.TextField(blank=True, null=True)
    license_number = models.CharField(max_length=100, blank=True, null=True)
    consultation_fee = models.DecimalField(max_digits=10, decimal_places=2, default=500.00)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'doctors'
        ordering = ['doctor_name']
        indexes = [
            models.Index(
                fields=['is_active', 'verification_tier', 'specialization', 'city'],
                name='idx_doc_tier_spec_city',
            ),
        ]

    def __str__(self):
        return f"{self.doctor_name} ({self.specialization})"


class DoctorAvailability(models.Model):
    DAY_CHOICES = (
        (0, 'Monday'),
        (1, 'Tuesday'),
        (2, 'Wednesday'),
        (3, 'Thursday'),
        (4, 'Friday'),
        (5, 'Saturday'),
        (6, 'Sunday'),
    )
    doctor = models.ForeignKey(Doctor, on_delete=models.CASCADE, related_name='schedules')
    day_of_week = models.IntegerField(choices=DAY_CHOICES)
    start_time = models.TimeField()
    end_time = models.TimeField()
    slot_duration_mins = models.IntegerField(default=30)
    chamber_name = models.CharField(max_length=150, blank=True, null=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = 'doctor_availabilities'
        ordering = ['day_of_week', 'start_time']
        unique_together = ('doctor', 'day_of_week', 'start_time')

    def __str__(self):
        return (
            f"{self.doctor.doctor_name} - {self.get_day_of_week_display()} "
            f"{self.start_time.strftime('%H:%M')}-{self.end_time.strftime('%H:%M')}"
        )


class SymptomSession(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='symptom_sessions')
    family_member = models.ForeignKey('FamilyMember', on_delete=models.SET_NULL, null=True, blank=True, related_name='symptom_sessions')
    session_id = models.CharField(max_length=64, db_index=True)
    primary_symptom = models.TextField(blank=True, null=True)
    status = models.CharField(max_length=50, default='completed')
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'symptom_sessions'
        ordering = ['-created_at']

    def __str__(self):
        return f"Session {self.session_id} - User {self.user_id}"


class TriageReport(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='triage_reports')
    family_member = models.ForeignKey('FamilyMember', on_delete=models.SET_NULL, null=True, blank=True, related_name='triage_reports')
    session_id = models.CharField(max_length=64, blank=True, null=True, db_index=True)
    possible_condition = models.CharField(max_length=255)
    urgency = models.CharField(max_length=50, default='medium')
    recommended_specialist = models.CharField(max_length=100, blank=True, null=True)
    reasoning = models.TextField(blank=True, null=True)
    guidance = models.TextField(blank=True, null=True)
    explanation = models.TextField(blank=True, null=True)
    image_analysis = models.JSONField(blank=True, null=True)
    image_path = models.CharField(max_length=255, blank=True, null=True)
    symptoms_listed = models.JSONField(default=list, blank=True)
    differential_diagnoses = models.JSONField(default=list, blank=True)
    urgency_assessment = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'triage_reports'
        ordering = ['-created_at']

    def __str__(self):
        return f"Report #{self.id} - {self.possible_condition} ({self.urgency})"


class Appointment(models.Model):
    STATUS_CHOICES = (
        ('pending', 'Pending'),
        ('confirmed', 'Confirmed'),
        ('rescheduled', 'Rescheduled'),
        ('completed', 'Completed'),
        ('cancelled', 'Cancelled'),
        ('no_show', 'No Show'),
    )
    PAYMENT_STATUS_CHOICES = (
        ('unpaid', 'Unpaid'),
        ('paid', 'Paid'),
        ('refund_pending', 'Refund Pending'),
        ('refunded', 'Refunded'),
        ('partial_refund', 'Partially Refunded'),
    )
    CONSULTATION_TYPE_CHOICES = (
        ('in_person', 'In-Person Chamber'),
        ('telemedicine', 'Telemedicine'),
    )
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='appointments')
    family_member = models.ForeignKey('FamilyMember', on_delete=models.SET_NULL, null=True, blank=True, related_name='appointments')
    doctor = models.ForeignKey(Doctor, on_delete=models.CASCADE, related_name='appointments')
    triage_report = models.ForeignKey(
        'TriageReport',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='appointments',
    )
    appointment_date = models.DateTimeField()
    consultation_type = models.CharField(max_length=20, choices=CONSULTATION_TYPE_CHOICES, default='in_person')
    duration_mins = models.IntegerField(default=30)
    fee_amount = models.DecimalField(max_digits=10, decimal_places=2, default=500.00)
    payment_status = models.CharField(max_length=20, choices=PAYMENT_STATUS_CHOICES, default='unpaid')
    reschedule_count = models.IntegerField(default=0)
    rescheduled_from = models.DateTimeField(blank=True, null=True)
    cancellation_reason = models.TextField(blank=True, null=True)
    cancelled_by = models.CharField(max_length=20, blank=True, null=True)
    cancelled_at = models.DateTimeField(blank=True, null=True)
    refund_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    refund_status = models.CharField(max_length=20, default='none')
    refunded_at = models.DateTimeField(blank=True, null=True)
    notes = models.TextField(blank=True, null=True)
    clinical_notes = models.TextField(blank=True, null=True)  # SOAP notes entered by doctor
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='pending')
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'appointments'
        ordering = ['-appointment_date']

    def __str__(self):
        return f"Appointment #{self.id} with {self.doctor.doctor_name} ({self.status})"


class MedicalDocument(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='medical_documents')
    original_name = models.CharField(max_length=255)
    stored_name = models.CharField(max_length=255)
    file_path = models.CharField(max_length=255)
    document_type = models.CharField(max_length=100, default='Medical Document')
    file_size = models.IntegerField(default=0)
    mime_type = models.CharField(max_length=100, default='application/pdf')
    ai_analysis = models.JSONField(blank=True, null=True)
    uploaded_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'medical_documents'
        ordering = ['-uploaded_at']

    def __str__(self):
        return f"Document #{self.id}: {self.original_name}"


class MedicationSchedule(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='medications')
    family_member = models.ForeignKey('FamilyMember', on_delete=models.SET_NULL, null=True, blank=True, related_name='medications')
    document = models.ForeignKey(MedicalDocument, on_delete=models.SET_NULL, null=True, blank=True, related_name='prescribed_medications')
    medicine_name = models.CharField(max_length=150)
    dosage = models.CharField(max_length=100, blank=True, null=True)
    frequency = models.CharField(max_length=50, default='once_daily')
    start_date = models.DateField(default=timezone.now)
    end_date = models.DateField(blank=True, null=True)
    instructions = models.TextField(blank=True, null=True)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'medication_schedule'
        ordering = ['-created_at']

    def __str__(self):
        return f"{self.medicine_name} ({self.dosage}) for User #{self.user_id}"


# ============================================================
# NEW SAAS & ERP MODELS
# ============================================================

class Notification(models.Model):
    TYPE_CHOICES = (
        ('appointment', 'Appointment Update'),
        ('medication', 'Medication Reminder'),
        ('triage_alert', 'Urgent Triage Alert'),
        ('prescription', 'New Prescription Issued'),
        ('clinical_report', 'Clinical Visit Report'),
        ('system', 'System Notice'),
    )
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='notifications')
    title = models.CharField(max_length=200)
    message = models.TextField()
    type = models.CharField(max_length=30, choices=TYPE_CHOICES, default='system')
    link = models.CharField(max_length=255, blank=True, null=True)
    is_read = models.BooleanField(default=False)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'notifications'
        ordering = ['-created_at']

    def __str__(self):
        return f"[{self.type}] {self.title} -> {self.user.email}"


class PatientVital(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='vitals')
    family_member = models.ForeignKey('FamilyMember', on_delete=models.SET_NULL, null=True, blank=True, related_name='vitals')
    systolic = models.IntegerField(blank=True, null=True)    # Blood Pressure Systolic (mmHg)
    diastolic = models.IntegerField(blank=True, null=True)   # Blood Pressure Diastolic (mmHg)
    blood_glucose = models.FloatField(blank=True, null=True) # mmol/L or mg/dL
    heart_rate = models.IntegerField(blank=True, null=True)  # bpm
    temperature = models.FloatField(blank=True, null=True)   # °F
    weight = models.FloatField(blank=True, null=True)        # kg
    height = models.FloatField(blank=True, null=True)        # cm
    bmi = models.FloatField(blank=True, null=True)
    recorded_at = models.DateTimeField(default=timezone.now)
    notes = models.TextField(blank=True, null=True)

    class Meta:
        db_table = 'patient_vitals'
        ordering = ['-recorded_at']

    def __str__(self):
        return f"Vitals for User #{self.user_id} at {self.recorded_at.strftime('%Y-%m-%d')}"


class Prescription(models.Model):
    prescription_code = models.CharField(max_length=32, unique=True, db_index=True)
    doctor = models.ForeignKey(Doctor, on_delete=models.CASCADE, related_name='prescriptions')
    patient = models.ForeignKey(User, on_delete=models.CASCADE, related_name='prescriptions_received')
    appointment = models.ForeignKey(Appointment, on_delete=models.SET_NULL, null=True, blank=True, related_name='prescriptions')
    diagnosis = models.CharField(max_length=255)
    clinical_notes = models.TextField(blank=True, null=True)
    medications_data = models.JSONField(default=list)  # list of {name, dosage, frequency, duration, instructions}
    advice = models.TextField(blank=True, null=True)
    follow_up_date = models.DateField(blank=True, null=True)
    softcopy_object_key = models.CharField(max_length=255, blank=True, null=True)
    softcopy_filename = models.CharField(max_length=255, blank=True, null=True)
    softcopy_size = models.IntegerField(default=0)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'prescriptions'
        ordering = ['-created_at']

    def __str__(self):
        return f"Rx #{self.prescription_code} for {self.patient.email} by {self.doctor.doctor_name}"


class HospitalDepartment(models.Model):
    name = models.CharField(max_length=120)
    hospital_name = models.CharField(max_length=150, default='Dhaka Medical College Hospital')
    head_doctor = models.ForeignKey(Doctor, on_delete=models.SET_NULL, null=True, blank=True)
    total_beds = models.IntegerField(default=20)
    occupied_beds = models.IntegerField(default=0)
    emergency_intake_count = models.IntegerField(default=0)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'hospital_departments'
        ordering = ['name']

    def __str__(self):
        return f"{self.name} ({self.hospital_name}) - {self.occupied_beds}/{self.total_beds} beds"


class BedAdmission(models.Model):
    URGENCY_CHOICES = (
        ('routine', 'Routine'),
        ('urgent', 'Urgent'),
        ('emergency', 'Emergency'),
    )
    STATUS_CHOICES = (
        ('requested', 'Requested'),
        ('admitted', 'Admitted'),
        ('discharge_requested', 'Discharge Requested'),
        ('discharged', 'Discharged'),
        ('cancelled', 'Cancelled'),
    )
    admission_code = models.CharField(max_length=40, unique=True, db_index=True)
    patient = models.ForeignKey(User, on_delete=models.CASCADE, related_name='bed_admissions')
    department = models.ForeignKey(HospitalDepartment, on_delete=models.CASCADE, related_name='bed_admissions')
    attending_doctor = models.ForeignKey(Doctor, on_delete=models.SET_NULL, null=True, blank=True, related_name='bed_admissions')
    requested_by_role = models.CharField(max_length=20, default='patient')
    bed_number = models.CharField(max_length=40, blank=True, null=True)
    urgency = models.CharField(max_length=20, choices=URGENCY_CHOICES, default='routine')
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default='requested')
    reason = models.TextField(blank=True, null=True)
    clinical_notes = models.TextField(blank=True, null=True)
    admin_notes = models.TextField(blank=True, null=True)
    admitted_at = models.DateTimeField(blank=True, null=True)
    discharged_at = models.DateTimeField(blank=True, null=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'bed_admissions'
        ordering = ['-created_at']

    def __str__(self):
        return f"BedAdmission {self.admission_code} - {self.patient.email} ({self.status})"


class Invoice(models.Model):
    STATUS_CHOICES = (
        ('paid', 'Paid'),
        ('pending', 'Pending'),
        ('cancelled', 'Cancelled'),
        ('refunded', 'Refunded'),
        ('partially_refunded', 'Partially Refunded'),
    )
    invoice_id = models.CharField(max_length=64, unique=True)
    patient = models.ForeignKey(User, on_delete=models.CASCADE, related_name='invoices')
    doctor = models.ForeignKey(Doctor, on_delete=models.SET_NULL, null=True, blank=True)
    appointment = models.ForeignKey(Appointment, on_delete=models.SET_NULL, null=True, blank=True, related_name='invoices')
    service_type = models.CharField(max_length=100, default='Consultation & AI Triage')
    amount = models.DecimalField(max_digits=10, decimal_places=2, default=500.00)
    currency = models.CharField(max_length=10, default='BDT')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='paid')
    payment_method = models.CharField(max_length=40, blank=True, null=True)
    transaction_ref = models.CharField(max_length=100, blank=True, null=True)
    paid_at = models.DateTimeField(blank=True, null=True)
    refund_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    refund_reason = models.TextField(blank=True, null=True)
    refunded_at = models.DateTimeField(blank=True, null=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'invoices'
        ordering = ['-created_at']

    def __str__(self):
        return f"Invoice {self.invoice_id} ({self.status}) - {self.amount} {self.currency}"


class PaymentTransaction(models.Model):
    STATUS_CHOICES = (
        ('initiated', 'Initiated'),
        ('validated', 'Validated'),
        ('failed', 'Failed'),
        ('cancelled', 'Cancelled'),
        ('validation_failed', 'Validation Failed'),
    )
    tran_id = models.CharField(max_length=64, unique=True)
    invoice = models.ForeignKey(Invoice, on_delete=models.CASCADE, related_name='payment_transactions')
    appointment = models.ForeignKey(Appointment, on_delete=models.SET_NULL, null=True, blank=True, related_name='payment_transactions')
    patient = models.ForeignKey(User, on_delete=models.CASCADE, related_name='payment_transactions')
    gateway = models.CharField(max_length=32, default='sslcommerz_sandbox')
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    currency = models.CharField(max_length=10, default='BDT')
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default='initiated')
    session_key = models.CharField(max_length=128, blank=True, null=True)
    gateway_url = models.TextField(blank=True, null=True)
    val_id = models.CharField(max_length=128, blank=True, null=True)
    bank_tran_id = models.CharField(max_length=128, blank=True, null=True)
    card_type = models.CharField(max_length=80, blank=True, null=True)
    card_brand = models.CharField(max_length=40, blank=True, null=True)
    card_issuer = models.CharField(max_length=80, blank=True, null=True)
    return_to = models.CharField(max_length=40, default='invoices')
    error_message = models.TextField(blank=True, null=True)
    raw_init_response = models.JSONField(default=dict, blank=True)
    raw_validation_response = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    validated_at = models.DateTimeField(blank=True, null=True)

    class Meta:
        db_table = 'payment_transactions'
        ordering = ['-created_at']

    def __str__(self):
        return f"PaymentTransaction {self.tran_id} ({self.status}) - {self.amount} {self.currency}"


class AuditLog(models.Model):
    action = models.CharField(max_length=100)
    actor = models.CharField(max_length=150)
    details = models.TextField(blank=True, null=True)
    timestamp = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'audit_logs'
        ordering = ['-timestamp']

    def __str__(self):
        return f"[{self.timestamp.strftime('%Y-%m-%d %H:%M')}] {self.actor}: {self.action}"


class FamilyMember(models.Model):
    primary_user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='family_members')
    full_name = models.CharField(max_length=150)
    relationship = models.CharField(max_length=50, default='Dependent') # Child, Spouse, Parent, Dependent
    dob = models.DateField(blank=True, null=True)
    gender = models.CharField(max_length=20, default='Other')
    blood_group = models.CharField(max_length=10, blank=True, null=True)
    allergies = models.TextField(blank=True, null=True)
    chronic_conditions = models.TextField(blank=True, null=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'family_members'
        ordering = ['full_name']

    def __str__(self):
        return f"{self.full_name} ({self.relationship} of {self.primary_user.email})"


class LabOrder(models.Model):
    STATUS_CHOICES = (
        ('ordered', 'Ordered'),
        ('sample_collected', 'Sample Collected'),
        ('completed', 'Completed'),
        ('cancelled', 'Cancelled')
    )
    patient = models.ForeignKey(User, on_delete=models.CASCADE, related_name='lab_orders')
    family_member = models.ForeignKey('FamilyMember', on_delete=models.SET_NULL, null=True, blank=True, related_name='lab_orders')
    doctor = models.ForeignKey(Doctor, on_delete=models.SET_NULL, null=True, blank=True, related_name='lab_orders_prescribed')
    test_name = models.CharField(max_length=200)
    category = models.CharField(max_length=100, default='Pathology')
    urgency = models.CharField(max_length=20, default='routine') # routine, urgent, stat
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default='ordered')
    results_summary = models.TextField(blank=True, null=True)
    abnormal_flag = models.BooleanField(default=False)
    document = models.ForeignKey(MedicalDocument, on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'lab_orders'
        ordering = ['-created_at']

    def __str__(self):
        return f"LabOrder #{self.id}: {self.test_name} for {self.patient.email} ({self.status})"


class MedicationLog(models.Model):
    SLOT_CHOICES = (
        ('morning', 'Morning'),
        ('afternoon', 'Afternoon'),
        ('evening', 'Evening'),
        ('bedtime', 'Bedtime')
    )
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='medication_logs')
    medication = models.ForeignKey(MedicationSchedule, on_delete=models.CASCADE, related_name='adherence_logs')
    date = models.DateField(default=timezone.now)
    slot = models.CharField(max_length=20, choices=SLOT_CHOICES, default='morning')
    taken = models.BooleanField(default=True)
    taken_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'medication_logs'
        ordering = ['-date', 'slot']

    def __str__(self):
        return f"Dose {self.medication.medicine_name} [{self.slot}] on {self.date} -> {'Taken' if self.taken else 'Skipped'}"


class QueueToken(models.Model):
    STATUS_CHOICES = (
        ('waiting', 'Waiting in OPD'),
        ('calling', 'Currently Calling'),
        ('in_consultation', 'In Consultation'),
        ('completed', 'Completed')
    )
    department = models.CharField(max_length=100, default='Cardiology OPD')
    doctor = models.ForeignKey(Doctor, on_delete=models.CASCADE, related_name='queue_tokens')
    patient = models.ForeignKey(User, on_delete=models.CASCADE, related_name='queue_tokens')
    token_number = models.CharField(max_length=30)
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default='waiting')
    estimated_wait_mins = models.IntegerField(default=15)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'queue_tokens'
        ordering = ['created_at']

    def __str__(self):
        return f"Token {self.token_number} - {self.doctor.doctor_name} ({self.status})"


class AppointmentEvent(models.Model):
    appointment = models.ForeignKey(Appointment, on_delete=models.CASCADE, related_name='events')
    event_type = models.CharField(max_length=40)
    actor_role = models.CharField(max_length=20, default='system')
    actor_name = models.CharField(max_length=150, blank=True, null=True)
    details = models.TextField(blank=True, null=True)
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'appointment_events'
        ordering = ['-created_at']

    def __str__(self):
        return f"Appointment #{self.appointment_id} [{self.event_type}] by {self.actor_role}"


class ClinicalReport(models.Model):
    REPORT_TYPE_CHOICES = (
        ('consultation', 'Consultation Report'),
        ('follow_up', 'Follow-Up Visit Report'),
        ('diagnostic', 'Diagnostic Assessment'),
        ('discharge', 'Discharge / Summary Report'),
    )
    report_code = models.CharField(max_length=40, unique=True, db_index=True)
    doctor = models.ForeignKey(Doctor, on_delete=models.CASCADE, related_name='clinical_reports')
    patient = models.ForeignKey(User, on_delete=models.CASCADE, related_name='clinical_reports')
    appointment = models.ForeignKey(Appointment, on_delete=models.SET_NULL, null=True, blank=True, related_name='clinical_reports')
    prescription = models.ForeignKey(Prescription, on_delete=models.SET_NULL, null=True, blank=True, related_name='clinical_reports')
    visit_number = models.PositiveIntegerField(default=1)
    visit_date = models.DateTimeField(default=timezone.now)
    report_type = models.CharField(max_length=40, choices=REPORT_TYPE_CHOICES, default='consultation')
    title = models.CharField(max_length=255)
    chief_complaint = models.TextField(blank=True, null=True)
    examination_findings = models.TextField(blank=True, null=True)
    diagnosis = models.CharField(max_length=255)
    vitals_snapshot = models.JSONField(default=dict, blank=True)
    medications_summary = models.JSONField(default=list, blank=True)
    treatment_plan = models.TextField(blank=True, null=True)
    recommendations = models.TextField(blank=True, null=True)
    follow_up_date = models.DateField(blank=True, null=True)
    softcopy_object_key = models.CharField(max_length=255, blank=True, null=True)
    softcopy_filename = models.CharField(max_length=255, blank=True, null=True)
    softcopy_mime_type = models.CharField(max_length=100, default='application/pdf')
    softcopy_size = models.IntegerField(default=0)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'clinical_reports'
        ordering = ['-visit_date', '-created_at']
        indexes = [
            models.Index(fields=['doctor', 'patient', '-visit_date'], name='idx_crep_doc_pat_visit'),
            models.Index(fields=['patient', '-visit_date'], name='idx_crep_pat_visit'),
        ]

    def __str__(self):
        return f"Report #{self.report_code} (Visit {self.visit_number}) - {self.patient.email} by {self.doctor.doctor_name}"
