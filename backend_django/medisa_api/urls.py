from django.urls import path
from .views import (
    login_view, register_view, dashboard_view,
    appointments_view, reports_view, medications_view,
    upload_view, serve_storage_view, doctors_view, health_view,
    profile_view, sessions_view,
    doctor_dashboard_view, doctor_appointments_view,
    doctor_prescriptions_view, doctor_patients_view,
    admin_overview_view, admin_doctors_view,
    admin_hospital_erp_view, admin_analytics_view,
    vitals_view, notifications_view, emergency_card_view,
    invoices_view, family_members_view, lab_orders_view,
    medication_adherence_view, queue_token_view
)

urlpatterns = [
    # REST modern endpoints
    path('auth/login', login_view, name='api_login'),
    path('auth/login/', login_view, name='api_login_slash'),
    path('auth/register', register_view, name='api_register'),
    path('auth/register/', register_view, name='api_register_slash'),
    path('dashboard', dashboard_view, name='api_dashboard'),
    path('dashboard/', dashboard_view, name='api_dashboard_slash'),
    path('appointments', appointments_view, name='api_appointments'),
    path('appointments/', appointments_view, name='api_appointments_slash'),
    path('reports', reports_view, name='api_reports'),
    path('reports/', reports_view, name='api_reports_slash'),
    path('medications', medications_view, name='api_medications'),
    path('medications/', medications_view, name='api_medications_slash'),
    path('upload', upload_view, name='api_upload'),
    path('upload/', upload_view, name='api_upload_slash'),
    path('documents', upload_view, name='api_documents'),
    path('documents/', upload_view, name='api_documents_slash'),
    path('storage/<path:object_key>', serve_storage_view, name='api_storage_object'),
    path('profile', profile_view, name='api_profile'),
    path('profile/', profile_view, name='api_profile_slash'),
    path('sessions', sessions_view, name='api_sessions'),
    path('sessions/', sessions_view, name='api_sessions_slash'),
    path('doctors', doctors_view, name='api_doctors'),
    path('doctors/', doctors_view, name='api_doctors_slash'),
    path('health', health_view, name='api_health'),

    # Doctor Panel Endpoints
    path('doctor/dashboard', doctor_dashboard_view, name='api_doctor_dashboard'),
    path('doctor/dashboard/', doctor_dashboard_view, name='api_doctor_dashboard_slash'),
    path('doctor/appointments', doctor_appointments_view, name='api_doctor_appointments'),
    path('doctor/appointments/', doctor_appointments_view, name='api_doctor_appointments_slash'),
    path('doctor/prescriptions', doctor_prescriptions_view, name='api_doctor_prescriptions'),
    path('doctor/prescriptions/', doctor_prescriptions_view, name='api_doctor_prescriptions_slash'),
    path('doctor/patients', doctor_patients_view, name='api_doctor_patients'),
    path('doctor/patients/', doctor_patients_view, name='api_doctor_patients_slash'),

    # Admin Panel & Hospital ERP Endpoints
    path('admin/overview', admin_overview_view, name='api_admin_overview'),
    path('admin/overview/', admin_overview_view, name='api_admin_overview_slash'),
    path('admin/doctors', admin_doctors_view, name='api_admin_doctors'),
    path('admin/doctors/', admin_doctors_view, name='api_admin_doctors_slash'),
    path('admin/hospital-erp', admin_hospital_erp_view, name='api_admin_hospital_erp'),
    path('admin/hospital-erp/', admin_hospital_erp_view, name='api_admin_hospital_erp_slash'),
    path('admin/analytics', admin_analytics_view, name='api_admin_analytics'),
    path('admin/analytics/', admin_analytics_view, name='api_admin_analytics_slash'),

    # Personalization, Vitals & Notifications
    path('vitals', vitals_view, name='api_vitals'),
    path('vitals/', vitals_view, name='api_vitals_slash'),
    path('notifications', notifications_view, name='api_notifications'),
    path('notifications/', notifications_view, name='api_notifications_slash'),
    path('emergency-card', emergency_card_view, name='api_emergency_card'),
    path('emergency-card/', emergency_card_view, name='api_emergency_card_slash'),
    path('invoices', invoices_view, name='api_invoices'),
    path('invoices/', invoices_view, name='api_invoices_slash'),

    # Benchmark Expansion Endpoints: Family, Labs, Pill Tracker, OPD Queue
    path('family', family_members_view, name='api_family'),
    path('family/', family_members_view, name='api_family_slash'),
    path('lab-orders', lab_orders_view, name='api_lab_orders'),
    path('lab-orders/', lab_orders_view, name='api_lab_orders_slash'),
    path('medications/adherence', medication_adherence_view, name='api_medication_adherence'),
    path('medications/adherence/', medication_adherence_view, name='api_medication_adherence_slash'),
    path('erp/queue-tokens', queue_token_view, name='api_queue_tokens'),
    path('erp/queue-tokens/', queue_token_view, name='api_queue_tokens_slash'),

    # PHP backward compatibility aliases
    path('auth/login.php', login_view, name='php_login'),
    path('auth/register.php', register_view, name='php_register'),
    path('api/dashboard.php', dashboard_view, name='php_dashboard'),
    path('api/appointments.php', appointments_view, name='php_appointments'),
    path('api/reports.php', reports_view, name='php_reports'),
    path('api/medications.php', medications_view, name='php_medications'),
    path('api/upload.php', upload_view, name='php_upload'),
]
