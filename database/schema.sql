-- ============================================================
-- MediSA — Reference Database Schema (Aligned with Django Models)
-- Note: In Docker & local dev, Django migrations manage table creation.
-- ============================================================

CREATE DATABASE IF NOT EXISTS `mediai_db` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `mediai_db`;

CREATE TABLE IF NOT EXISTS `users` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `first_name` VARCHAR(100) NOT NULL,
  `last_name` VARCHAR(100) NOT NULL,
  `email` VARCHAR(191) NOT NULL UNIQUE,
  `phone` VARCHAR(50) DEFAULT NULL,
  `dob` DATE DEFAULT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `role` VARCHAR(20) NOT NULL DEFAULT 'patient',
  `last_login` DATETIME(6) DEFAULT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `health_profiles` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `user_id` BIGINT NOT NULL UNIQUE,
  `blood_group` VARCHAR(10) DEFAULT NULL,
  `allergies` LONGTEXT DEFAULT NULL,
  `chronic_conditions` LONGTEXT DEFAULT NULL,
  `emergency_contact` VARCHAR(100) DEFAULT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_health_profiles_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `family_members` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `primary_user_id` BIGINT NOT NULL,
  `full_name` VARCHAR(150) NOT NULL,
  `relationship` VARCHAR(50) NOT NULL DEFAULT 'Dependent',
  `dob` DATE DEFAULT NULL,
  `gender` VARCHAR(20) NOT NULL DEFAULT 'Other',
  `blood_group` VARCHAR(10) DEFAULT NULL,
  `allergies` LONGTEXT DEFAULT NULL,
  `chronic_conditions` LONGTEXT DEFAULT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_family_primary_user` FOREIGN KEY (`primary_user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `doctors` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `user_id` BIGINT DEFAULT NULL UNIQUE,
  `doctor_name` VARCHAR(150) NOT NULL,
  `specialization` VARCHAR(100) NOT NULL,
  `department` VARCHAR(100) DEFAULT NULL,
  `hospital` VARCHAR(150) DEFAULT NULL,
  `location` VARCHAR(100) DEFAULT NULL,
  `availability` VARCHAR(100) DEFAULT NULL,
  `education` VARCHAR(255) DEFAULT NULL,
  `experience` VARCHAR(50) DEFAULT NULL,
  `contact` VARCHAR(100) DEFAULT NULL,
  `bio` LONGTEXT DEFAULT NULL,
  `license_number` VARCHAR(100) DEFAULT NULL,
  `consultation_fee` DECIMAL(10, 2) NOT NULL DEFAULT 500.00,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_doctors_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `symptom_sessions` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `user_id` BIGINT NOT NULL,
  `family_member_id` BIGINT DEFAULT NULL,
  `session_id` VARCHAR(64) NOT NULL,
  `primary_symptom` LONGTEXT DEFAULT NULL,
  `status` VARCHAR(50) NOT NULL DEFAULT 'completed',
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  INDEX `idx_sessions_session_id` (`session_id`),
  CONSTRAINT `fk_symptom_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_symptom_sessions_family` FOREIGN KEY (`family_member_id`) REFERENCES `family_members` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `triage_reports` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `user_id` BIGINT NOT NULL,
  `family_member_id` BIGINT DEFAULT NULL,
  `session_id` VARCHAR(64) DEFAULT NULL,
  `possible_condition` VARCHAR(255) NOT NULL,
  `urgency` VARCHAR(50) NOT NULL DEFAULT 'medium',
  `recommended_specialist` VARCHAR(100) DEFAULT NULL,
  `reasoning` LONGTEXT DEFAULT NULL,
  `guidance` LONGTEXT DEFAULT NULL,
  `explanation` LONGTEXT DEFAULT NULL,
  `image_analysis` JSON DEFAULT NULL,
  `image_path` VARCHAR(255) DEFAULT NULL,
  `symptoms_listed` JSON DEFAULT NULL,
  `differential_diagnoses` JSON DEFAULT NULL,
  `urgency_assessment` JSON DEFAULT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_triage_reports_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_triage_reports_family` FOREIGN KEY (`family_member_id`) REFERENCES `family_members` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `appointments` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `user_id` BIGINT NOT NULL,
  `family_member_id` BIGINT DEFAULT NULL,
  `doctor_id` BIGINT NOT NULL,
  `appointment_date` DATETIME(6) NOT NULL,
  `notes` LONGTEXT DEFAULT NULL,
  `clinical_notes` LONGTEXT DEFAULT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_appointments_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_appointments_family` FOREIGN KEY (`family_member_id`) REFERENCES `family_members` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_appointments_doctor` FOREIGN KEY (`doctor_id`) REFERENCES `doctors` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `medical_documents` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `user_id` BIGINT NOT NULL,
  `original_name` VARCHAR(255) NOT NULL,
  `stored_name` VARCHAR(255) NOT NULL,
  `file_path` VARCHAR(255) NOT NULL,
  `document_type` VARCHAR(100) NOT NULL DEFAULT 'Medical Document',
  `file_size` INT NOT NULL DEFAULT 0,
  `mime_type` VARCHAR(100) NOT NULL DEFAULT 'application/pdf',
  `ai_analysis` JSON DEFAULT NULL,
  `uploaded_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_medical_documents_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `medication_schedule` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `user_id` BIGINT NOT NULL,
  `family_member_id` BIGINT DEFAULT NULL,
  `document_id` BIGINT DEFAULT NULL,
  `medicine_name` VARCHAR(150) NOT NULL,
  `dosage` VARCHAR(100) DEFAULT NULL,
  `frequency` VARCHAR(50) NOT NULL DEFAULT 'once_daily',
  `start_date` DATE NOT NULL,
  `end_date` DATE DEFAULT NULL,
  `instructions` LONGTEXT DEFAULT NULL,
  `active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_medications_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_medications_family` FOREIGN KEY (`family_member_id`) REFERENCES `family_members` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_medications_document` FOREIGN KEY (`document_id`) REFERENCES `medical_documents` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notifications` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `user_id` BIGINT NOT NULL,
  `title` VARCHAR(200) NOT NULL,
  `message` LONGTEXT NOT NULL,
  `type` VARCHAR(30) NOT NULL DEFAULT 'system',
  `link` VARCHAR(255) DEFAULT NULL,
  `is_read` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_notifications_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `patient_vitals` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `user_id` BIGINT NOT NULL,
  `family_member_id` BIGINT DEFAULT NULL,
  `systolic` INT DEFAULT NULL,
  `diastolic` INT DEFAULT NULL,
  `blood_glucose` DOUBLE DEFAULT NULL,
  `heart_rate` INT DEFAULT NULL,
  `temperature` DOUBLE DEFAULT NULL,
  `weight` DOUBLE DEFAULT NULL,
  `height` DOUBLE DEFAULT NULL,
  `bmi` DOUBLE DEFAULT NULL,
  `recorded_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `notes` LONGTEXT DEFAULT NULL,
  CONSTRAINT `fk_vitals_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_vitals_family` FOREIGN KEY (`family_member_id`) REFERENCES `family_members` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `prescriptions` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `prescription_code` VARCHAR(32) NOT NULL UNIQUE,
  `doctor_id` BIGINT NOT NULL,
  `patient_id` BIGINT NOT NULL,
  `appointment_id` BIGINT DEFAULT NULL,
  `diagnosis` VARCHAR(255) NOT NULL,
  `clinical_notes` LONGTEXT DEFAULT NULL,
  `medications_data` JSON NOT NULL,
  `advice` LONGTEXT DEFAULT NULL,
  `follow_up_date` DATE DEFAULT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_rx_doctor` FOREIGN KEY (`doctor_id`) REFERENCES `doctors` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_rx_patient` FOREIGN KEY (`patient_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_rx_appointment` FOREIGN KEY (`appointment_id`) REFERENCES `appointments` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hospital_departments` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `name` VARCHAR(120) NOT NULL,
  `hospital_name` VARCHAR(150) NOT NULL DEFAULT 'Dhaka Medical College Hospital',
  `head_doctor_id` BIGINT DEFAULT NULL,
  `total_beds` INT NOT NULL DEFAULT 20,
  `occupied_beds` INT NOT NULL DEFAULT 0,
  `emergency_intake_count` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_dept_head` FOREIGN KEY (`head_doctor_id`) REFERENCES `doctors` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `invoices` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `invoice_id` VARCHAR(64) NOT NULL UNIQUE,
  `patient_id` BIGINT NOT NULL,
  `doctor_id` BIGINT DEFAULT NULL,
  `service_type` VARCHAR(100) NOT NULL DEFAULT 'Consultation & AI Triage',
  `amount` DECIMAL(10, 2) NOT NULL DEFAULT 500.00,
  `currency` VARCHAR(10) NOT NULL DEFAULT 'BDT',
  `status` VARCHAR(20) NOT NULL DEFAULT 'paid',
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_invoices_patient` FOREIGN KEY (`patient_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_invoices_doctor` FOREIGN KEY (`doctor_id`) REFERENCES `doctors` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `audit_logs` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `action` VARCHAR(100) NOT NULL,
  `actor` VARCHAR(150) NOT NULL,
  `details` LONGTEXT DEFAULT NULL,
  `timestamp` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `lab_orders` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `patient_id` BIGINT NOT NULL,
  `family_member_id` BIGINT DEFAULT NULL,
  `doctor_id` BIGINT DEFAULT NULL,
  `test_name` VARCHAR(200) NOT NULL,
  `category` VARCHAR(100) NOT NULL DEFAULT 'Pathology',
  `urgency` VARCHAR(20) NOT NULL DEFAULT 'routine',
  `status` VARCHAR(30) NOT NULL DEFAULT 'ordered',
  `results_summary` LONGTEXT DEFAULT NULL,
  `abnormal_flag` TINYINT(1) NOT NULL DEFAULT 0,
  `document_id` BIGINT DEFAULT NULL,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_lab_patient` FOREIGN KEY (`patient_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_lab_family` FOREIGN KEY (`family_member_id`) REFERENCES `family_members` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_lab_doctor` FOREIGN KEY (`doctor_id`) REFERENCES `doctors` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_lab_doc` FOREIGN KEY (`document_id`) REFERENCES `medical_documents` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `medication_logs` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `user_id` BIGINT NOT NULL,
  `medication_id` BIGINT NOT NULL,
  `date` DATE NOT NULL,
  `slot` VARCHAR(20) NOT NULL DEFAULT 'morning',
  `taken` TINYINT(1) NOT NULL DEFAULT 1,
  `taken_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_medlog_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_medlog_med` FOREIGN KEY (`medication_id`) REFERENCES `medication_schedule` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `queue_tokens` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `department` VARCHAR(100) NOT NULL DEFAULT 'Cardiology OPD',
  `doctor_id` BIGINT NOT NULL,
  `patient_id` BIGINT NOT NULL,
  `token_number` VARCHAR(30) NOT NULL,
  `status` VARCHAR(30) NOT NULL DEFAULT 'waiting',
  `estimated_wait_mins` INT NOT NULL DEFAULT 15,
  `created_at` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT `fk_queue_doctor` FOREIGN KEY (`doctor_id`) REFERENCES `doctors` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_queue_patient` FOREIGN KEY (`patient_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
