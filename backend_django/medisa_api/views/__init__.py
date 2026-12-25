# Modular views package for medisa_api

from .helpers import (
    issue_auth_token,
    verify_auth_token,
    require_auth_if_enabled,
    parse_family_member_id,
    apply_family_filter,
    get_request_data,
    verify_password,
    hash_password,
    normalize_frequency,
)

from .auth import (
    login_view,
    register_view,
    profile_view,
    health_view,
    demo_doctors_view,
)

from .patient import (
    dashboard_view,
    appointments_view,
    appointment_pay_view,
    appointment_reschedule_view,
    appointment_cancel_view,
    appointment_history_view,
    doctor_slots_view,
    doctor_detail_view,
    doctors_resolve_view,
    patient_prescriptions_view,
    patient_clinical_reports_view,
    reports_view,
    medications_view,
    upload_view,
    serve_storage_view,
    sessions_view,
    doctors_view,
)

from .doctor import (
    doctor_dashboard_view,
    doctor_appointments_view,
    doctor_schedule_view,
    doctor_patient_history_view,
    doctor_prescriptions_view,
    doctor_patients_view,
    doctor_reports_view,
    clinical_report_softcopy_view,
    prescription_softcopy_view,
)

from .admin_erp import (
    admin_overview_view,
    admin_doctors_view,
    admin_appointments_view,
    admin_patients_view,
    admin_patient_history_view,
    admin_hospital_erp_view,
    admin_analytics_view,
)

from .clinical import (
    vitals_view,
    notifications_view,
    emergency_card_view,
    invoices_view,
    family_members_view,
    lab_orders_view,
    medication_adherence_view,
    queue_token_view,
    hospital_beds_view,
    bed_admissions_view,
)

from .payments import (
    sslcommerz_config_view,
    sslcommerz_init_view,
    sslcommerz_success_view,
    sslcommerz_fail_view,
    sslcommerz_cancel_view,
    sslcommerz_ipn_view,
    sslcommerz_status_view,
    payment_status_view,
    stripe_config_view,
    stripe_init_view,
    stripe_success_view,
    stripe_cancel_view,
    stripe_webhook_view,
)
