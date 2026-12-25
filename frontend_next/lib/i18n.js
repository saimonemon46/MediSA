// MediSA Bilingual Localization (English & Bengali / বাংলা)

export const DICTIONARY = {
  en: {
    saas_title: 'MediSA Healthcare SaaS',
    view_as: 'View as:',
    emergency_id: 'Emergency ID',
    emergency_title: 'EMERGENCY MEDICAL ID',
    blood_group: 'BLOOD GROUP',
    critical_allergies: 'CRITICAL ALLERGIES',
    chronic_conditions: 'CHRONIC CONDITIONS',
    emergency_contact: 'EMERGENCY CONTACT',
    active_medications: 'ACTIVE MEDICATIONS',
    scan_for_ehr: 'Scan for Verified EHR / Intravenous Contraindications',
    print_card: 'Print Card',
    nav_dashboard: 'Dashboard',
    nav_symptom_chat: 'Symptom Check',
    nav_reports: 'My Reports',
    nav_documents: 'Documents & OCR',
    nav_medications: 'Medications & Rx',
    nav_pill_tracker: 'Pill Tracker & Adherence',
    nav_vitals: 'Vitals & BMI',
    nav_lab_orders: 'Lab Tests & Diagnostic',
    nav_family: 'Family Profiles',
    nav_doctors: 'Find Doctors',
    nav_appointments: 'Appointments',
    nav_hospital_beds: 'Hospital Beds',
    nav_opd_status: 'OPD Queue Status',
    nav_invoices: 'Billing & Invoices',
    nav_profile: 'Profile & Family',
    nav_research: 'Research Evaluation',
    nav_doctor_hub: 'Clinical Hub',
    nav_consultations: 'Consultations',
    nav_doctor_reports: 'Patient Reports',
    nav_erx: 'Digital E-Rx Studio',
    nav_doctor_labs: 'Lab Requisitions',
    nav_patient_emr: 'Patient EMR Directory',
    nav_doctor_beds: 'Ward Beds & Admissions',
    nav_opd_queue: 'OPD Queue Calling',
    nav_admin_overview: 'Platform Overview',
    nav_admin_appointments: 'Appointments Desk',
    nav_admin_patients: 'Patients & EMR',
    nav_admin_doctors: 'Doctor Management',
    nav_admin_erp: 'Hospital ERP & Beds',
    nav_admin_analytics: 'SaaS Analytics',
    nav_admin_queue: 'Hospital OPD Queue',
    sign_out: 'Sign out',
    switch_profile: 'Active Patient:',
    self: 'Self (Primary)'
  },
  bn: {
    saas_title: 'মেডিসা হেলথকেয়ার সাস ও হাসপাতাল ইআরপি',
    view_as: 'ভূমিকা পরিবর্তন:',
    emergency_id: 'জরুরি মেডিকেল আইডি',
    emergency_title: 'জরুরি চিকিৎসা পরিচয়পত্র',
    blood_group: 'রক্তের গ্রুপ',
    critical_allergies: 'মারাত্মক অ্যালার্জি সমূহ',
    chronic_conditions: 'দীর্ঘস্থায়ী অসুস্থতা',
    emergency_contact: 'জরুরি যোগাযোগের নম্বর',
    active_medications: 'চলমান ওষুধের তালিকা',
    scan_for_ehr: 'যাচাইকৃত ইএইচআর ও জরুরি চিকিৎসার জন্য স্ক্যান করুন',
    print_card: 'কার্ড প্রিন্ট করুন',
    nav_dashboard: 'ড্যাশবোর্ড',
    nav_symptom_chat: 'লক্ষণ পরীক্ষা (AI ট্রায়াজ)',
    nav_reports: 'আমার রিপোর্ট',
    nav_documents: 'প্রেসক্রিপশন ও ওসিআর',
    nav_medications: 'ওষুধ ও প্রেসক্রিপশন',
    nav_pill_tracker: 'দৈনিক ওষুধ ট্র্যাকার',
    nav_vitals: 'শারীরিক লক্ষণ ও বিএমআই',
    nav_lab_orders: 'ল্যাব টেস্ট ও ডায়াগনস্টিক',
    nav_family: 'পারিবারিক প্রোফাইল',
    nav_doctors: 'ডাক্তার খুঁজুন',
    nav_appointments: 'অ্যাপয়েন্টমেন্ট',
    nav_hospital_beds: 'হাসপাতাল বেড ও ভর্তি',
    nav_opd_status: 'ওপিডি লাইভ কিউ',
    nav_invoices: 'বিল ও ইনভয়েস',
    nav_profile: 'প্রোফাইল ও পরিবার',
    nav_research: 'গবেষণা মূল্যায়ন (FRAG)',
    nav_doctor_hub: 'ক্লিনিকাল কমান্ড সেন্টার',
    nav_consultations: 'রোগী পরামর্শ সভা',
    nav_doctor_reports: 'রোগীর রিপোর্ট',
    nav_erx: 'ডিজিটাল প্রেসক্রিপশন স্টুডিও',
    nav_doctor_labs: 'ল্যাব টেস্ট অর্ডার',
    nav_patient_emr: 'রোগীর মেডিকেল ফাইল',
    nav_doctor_beds: 'ওয়ার্ড বেড ও ভর্তি',
    nav_opd_queue: 'ওপিডি সিরিয়াল ডায়াল',
    nav_admin_overview: 'প্ল্যাটফর্ম সারসংক্ষেপ',
    nav_admin_appointments: 'অ্যাপয়েন্টমেন্ট ডেস্ক',
    nav_admin_patients: 'রোগী ও মেডিকেল ইতিহাস',
    nav_admin_doctors: 'ডাক্তার ব্যবস্থাপনা',
    nav_admin_erp: 'হাসপাতাল ইআরপি ও বেড',
    nav_admin_analytics: 'সাস ডেটা অ্যানালিটিক্স',
    nav_admin_queue: 'লাইভ ওপিডি কিউ বোর্ড',
    sign_out: 'লগআউট',
    switch_profile: 'বর্তমান রোগী:',
    self: 'নিজের প্রোফাইল'
  }
};

export function getLang() {
  if (typeof window === 'undefined') return 'en';
  return sessionStorage.getItem('medisa_lang') || 'en';
}

export function setLang(lang) {
  if (typeof window === 'undefined') return;
  sessionStorage.setItem('medisa_lang', lang);
}

export function t(key, lang = 'en') {
  const dict = DICTIONARY[lang] || DICTIONARY.en;
  return dict[key] || DICTIONARY.en[key] || key;
}
