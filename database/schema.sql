-- =====================================================================
-- DATABASE SCHEMA FOR LOAN PAR MANAGEMENT SYSTEM
-- Compatible with: TiDB (Serverless, Dedicated, Local) & MySQL 5.7/8.0+
-- Encoding: utf8mb4_unicode_ci (Supports Khmer Unicode Characters)
-- =====================================================================

CREATE DATABASE IF NOT EXISTS loan_par_db 
DEFAULT CHARACTER SET utf8mb4 
DEFAULT COLLATE utf8mb4_unicode_ci;

USE loan_par_db;

-- ---------------------------------------------------------------------
-- 1. Table: credit_officers (មន្ត្រីឥណទាន)
-- Ref sheet data: Used for assignment and dropdown lists
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS credit_officers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    staff_code VARCHAR(50) DEFAULT NULL COMMENT 'លេខកូដបុគ្គលិក / Staff Code',
    name VARCHAR(150) NOT NULL UNIQUE COMMENT 'ឈ្មោះបុគ្គលិក / Staff Name',
    position VARCHAR(100) DEFAULT NULL COMMENT 'តួនាទី / Position',
    branch_name VARCHAR(150) DEFAULT NULL COMMENT 'ឈ្មោះសាខា / Branch Name',
    passcode VARCHAR(255) DEFAULT NULL COMMENT 'លេខកូដសំងាត់ចូលប្រើ / Login Passcode (Branch + Staff Code)',
    group_chat_id VARCHAR(100) DEFAULT NULL COMMENT 'Group chat ID (Telegram Chat ID)',
    phone VARCHAR(50) DEFAULT NULL COMMENT 'លេខទូរស័ព្ទ',
    status ENUM('active', 'inactive') DEFAULT 'active' COMMENT 'ស្ថានភាពការងារ',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_co_status (status),
    KEY idx_branch (branch_name),
    KEY idx_staff_code (staff_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 2. Table: villages (បញ្ជីភូមិ)
-- Optional master list or generated from loans
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS villages (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(150) NOT NULL UNIQUE COMMENT 'ឈ្មោះភូមិ',
    commune VARCHAR(150) DEFAULT NULL COMMENT 'ឃុំ/សង្កាត់',
    district VARCHAR(150) DEFAULT NULL COMMENT 'ស្រុក/ខណ្ឌ',
    province VARCHAR(150) DEFAULT NULL COMMENT 'ខេត្ត/រាជធានី',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 3. Table: loans (បញ្ជីកម្ចីយឺតយ៉ាវ / Collection Sheet)
-- Represents the loans requiring collection and monitoring (Supports 17-col and 23-col formats)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS loans (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    no INT DEFAULT NULL COMMENT 'ល.រ (Serial Number)',
    village VARCHAR(150) NOT NULL COMMENT 'ភូមិ (Village)',
    customer_code VARCHAR(50) DEFAULT NULL COMMENT 'លេខកូដអតិថិជន (Customer Code)',
    loan_code VARCHAR(50) NOT NULL UNIQUE COMMENT 'លេខកូដកម្ចី (Loan Code)',
    customer_name VARCHAR(255) NOT NULL COMMENT 'ឈ្មោះអតិថិជន និងអ្នករួមខ្ចី (Customer Name)',
    guarantor VARCHAR(255) DEFAULT NULL COMMENT 'ឈ្មោះអ្នកធានា (Guarantor)',
    customer_phone VARCHAR(100) DEFAULT NULL COMMENT 'លេខទូរស័ព្ទ (Phone)',
    product_type VARCHAR(100) DEFAULT NULL COMMENT 'ប្រភេទផលិតផល (Product Type)',
    loan_cycle VARCHAR(50) DEFAULT NULL COMMENT 'វគ្គកម្ចី (Loan Cycle)',
    currency VARCHAR(10) DEFAULT 'KHR' COMMENT 'រូបបិយប័ណ្ណ (Currency)',
    disbursement_date DATE DEFAULT NULL COMMENT 'កាលបរិច្ចេទទំលាក់ទុន (Disbursement Date)',
    maturity_date DATE DEFAULT NULL COMMENT 'ថ្ងៃផុតកំណត់ (Maturity Date)',
    due_date DATE DEFAULT NULL COMMENT 'ថ្ងៃត្រូវបង់ប្រាក់ / ថ្ងៃផុតកំណត់ (Due Date)',
    principal_due DECIMAL(15, 2) DEFAULT 0.00 COMMENT 'ប្រាក់ដើមត្រូវបង់ (Principal Due)',
    interest_due DECIMAL(15, 2) DEFAULT 0.00 COMMENT 'ការប្រាក់ត្រូវបង់ (Interest Due)',
    operation_fee_due DECIMAL(15, 2) DEFAULT 0.00 COMMENT 'សេវាប្រតិបត្តិការត្រូវបង់ (Operation Fee Due)',
    amount_due DECIMAL(15, 2) DEFAULT 0.00 COMMENT 'ប្រាក់នៅត្រូវបង់សរុប (Total Amount Due)',
    penalty_amount DECIMAL(15, 2) DEFAULT 0.00 COMMENT 'ប្រាក់ពិន័យ (Penalty Amount)',
    overdue_period VARCHAR(100) DEFAULT NULL COMMENT 'រយះពេលនៅជំពាក់ (Overdue Period)',
    times_late VARCHAR(50) DEFAULT NULL COMMENT 'ដង/ថ្ងៃយឺត (Times Late)',
    days_late INT DEFAULT 0 COMMENT 'ចំនួនថ្ងៃយឺត / ថ្ងៃជំពាក់ (Days Late / DPD)',
    credit_officer VARCHAR(150) DEFAULT NULL COMMENT 'មន្ត្រីឥណទាន (Credit Officer)',
    last_payment_date DATE DEFAULT NULL COMMENT 'ថ្ងៃបង់ចុងក្រោយ (Last Payment Date)',
    outstanding_principal DECIMAL(15, 2) DEFAULT 0.00 COMMENT 'ប្រាក់ដើមនៅជំពាក់ (Outstanding Principal)',
    principal_amount DECIMAL(15, 2) DEFAULT 0.00 COMMENT 'ប្រាក់ដើមអនុម័ត / ប្រាក់ដើម (Principal Amount)',
    payoff_amount DECIMAL(15, 2) DEFAULT 0.00 COMMENT 'ប្រាក់ត្រូវផ្តាច់ / ប្រាក់ត្រូវសងផ្តាច់ (Payoff Amount)',
    remark VARCHAR(255) DEFAULT NULL COMMENT 'សម្គាល់ (Remark)',
    is_reported TINYINT(1) DEFAULT 0 COMMENT 'សម្គាល់ថាបានរាយការណ៍ (0 = មិនទាន់, 1 = រួចរាល់)',
    last_reported_date DATE DEFAULT NULL COMMENT 'ថ្ងៃចុងក្រោយដែលបានរាយការណ៍ (សម្រាប់ Auto Clear ថ្ងៃបន្ទាប់)',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_village (village),
    KEY idx_is_reported (is_reported),
    KEY idx_due_date (due_date),
    KEY idx_co (credit_officer)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 4. Table: par_records (កំណត់ត្រាដោះស្រាយបញ្ហា PAR / PAR Sheet)
-- Stores the actions taken by Credit Officers for overdue loans
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS par_records (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    loan_code VARCHAR(50) NOT NULL COMMENT 'លេខកូដកម្ចី (Reference to loans)',
    customer_name VARCHAR(255) NOT NULL COMMENT 'ឈ្មោះអតិថិជន',
    branch_name VARCHAR(100) DEFAULT NULL COMMENT 'ឈ្មោះសាខា (Branch Name)',
    credit_officer VARCHAR(150) NOT NULL COMMENT 'ឈ្មោះមន្ត្រីឥណទានទទួលបន្ទុក',
    meeting_date DATE DEFAULT NULL COMMENT 'កាលបរិច្ឆេទចុះជួប (Visit Date)',
    payment_date DATE NOT NULL COMMENT 'កាលបរិច្ឆេទណាត់បង់ (Promised Payment Date)',
    promised_amount DECIMAL(15,2) DEFAULT 0.00 COMMENT 'ចំនួនទឹកប្រាក់សន្យា (Promised Amount)',
    customer_classification VARCHAR(100) DEFAULT NULL COMMENT 'ចំណាត់ថ្នាក់អតិថិជន (Customer Classification)',
    solution TEXT NOT NULL COMMENT 'ដំណោះស្រាយ (Proposed Solution)',
    report_date DATE NOT NULL COMMENT 'កាលបរិច្ឆេទរាយការណ៍ (Report Date)',
    status ENUM('Open', 'Closed') DEFAULT 'Open' COMMENT 'ស្ថានភាព (Status: Open / Closed)',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_par_loan_code (loan_code),
    KEY idx_par_status (status),
    KEY idx_par_report_date (report_date),
    KEY idx_par_co (credit_officer)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 5. View: v_par_reports (ទិដ្ឋភាពទិន្នន័យរបាយការណ៍ PAR)
-- Combines PAR records with loans to show Payoff Amount seamlessly
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW v_par_reports AS
SELECT 
    p.id AS par_id,
    p.loan_code,
    p.customer_name,
    COALESCE(l.payoff_amount, 0.00) AS payoff_amount,
    p.payment_date,
    p.promised_amount,
    p.customer_classification,
    p.meeting_date,
    p.solution,
    p.report_date,
    p.credit_officer,
    p.status,
    l.village,
    l.days_late
FROM par_records p
LEFT JOIN loans l ON p.loan_code = l.loan_code;

-- ---------------------------------------------------------------------
-- 6. Table: system_settings (ការកំណត់ប្រព័ន្ធ / System Configurations)
-- Stores key-value configurations such as Telegram Bot Token & Chat ID
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS system_settings (
    setting_key VARCHAR(100) PRIMARY KEY,
    setting_value TEXT,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
