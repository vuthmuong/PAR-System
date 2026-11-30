-- =====================================================================
-- SAMPLE SEED DATA FOR LOAN PAR MANAGEMENT SYSTEM
-- =====================================================================

USE loan_par_db;

-- 1. Insert Credit Officers (មន្ត្រីឥណទាន)
INSERT INTO credit_officers (name, phone, status) VALUES
('សុខ សុវណ្ណ', '012 345 678', 'active'),
('ចាន់ ដារ៉ា', '098 765 432', 'active'),
('ហេង សុភ័ក្រ', '077 112 233', 'active'),
('គឹម ស្រីនាង', '089 998 877', 'active'),
('ម៉ៅ វិបុល', '010 445 566', 'active')
ON DUPLICATE KEY UPDATE status = VALUES(status);

-- 2. Insert Villages (ភូមិ)
INSERT INTO villages (name, commune, district, province) VALUES
('ភូមិព្រៃវែង', 'ឃុំព្រៃវែង', 'ស្រុកព្រៃវែង', 'ខេត្តព្រៃវែង'),
('ភូមិកោះធំ', 'ឃុំកោះធំ', 'ស្រុកកោះធំ', 'ខេត្តកណ្តាល'),
('ភូមិត្រពាំងថ្លឹង', 'សង្កាត់ចោមចៅ', 'ខណ្ឌពោធិ៍សែនជ័យ', 'រាជធានីភ្នំពេញ'),
('ភូមិស្វាយប៉ាក', 'សង្កាត់ស្វាយប៉ាក', 'ខណ្ឌឫស្សីកែវ', 'រាជធានីភ្នំពេញ'),
('ភូមិព្រែកឯង', 'សង្កាត់ព្រែកឯង', 'ខណ្ឌច្បារអំពៅ', 'រាជធានីភ្នំពេញ')
ON DUPLICATE KEY UPDATE name = VALUES(name);

-- 3. Insert Overdue Loans (បញ្ជីកម្ចីយឺតយ៉ាវ / Collection Data)
INSERT INTO loans (loan_code, village, customer_name, product_type, principal_amount, days_late, due_date, times_late, payoff_amount, is_reported) VALUES
('LN-2024-001', 'ភូមិព្រៃវែង', 'ស៊ឹម វណ្ណា & កែវ សុភី', 'កម្ចីខ្នាតតូច (Micro)', 2500.00, 15, '2024-09-15', '2 ដង', 2650.00, 0),
('LN-2024-002', 'ភូមិព្រៃវែង', 'អ៊ុក សម្បត្តិ', 'កម្ចីកសិកម្ម (Agri)', 5000.00, 8, '2024-09-22', '1 ដង', 5120.00, 0),
('LN-2024-003', 'ភូមិកោះធំ', 'ហុក សារឿន & លី គឹមសាន', 'កម្ចីអាជីវកម្ម (Business)', 12000.00, 32, '2024-08-30', '4 ដង', 12800.00, 0),
('LN-2024-004', 'ភូមិត្រពាំងថ្លឹង', 'ម៉ែន រដ្ឋា', 'កម្ចីផ្ទាល់ខ្លួន (Personal)', 1500.00, 5, '2024-09-25', '1 ដង', 1580.00, 0),
('LN-2024-005', 'ភូមិស្វាយប៉ាក', 'ឡុង ផល្លា & ប៊ុន ថន', 'កម្ចីខ្នាតតូច (Micro)', 3200.00, 20, '2024-09-10', '3 ដង', 3400.00, 0),
('LN-2024-006', 'ភូមិព្រែកឯង', 'ទូច វិច្ឆិកា', 'កម្ចីគេហដ្ឋាន (Home)', 25000.00, 45, '2024-08-15', '5 ដង', 26200.00, 1),
('LN-2024-007', 'ភូមិព្រែកឯង', 'កុយ សុជាតិ', 'កម្ចីកសិកម្ម (Agri)', 4000.00, 12, '2024-09-18', '2 ដង', 4150.00, 0)
ON DUPLICATE KEY UPDATE 
    customer_name = VALUES(customer_name),
    principal_amount = VALUES(principal_amount),
    payoff_amount = VALUES(payoff_amount);

-- 4. Insert Sample Action/Resolution Records (PAR Records)
INSERT INTO par_records (loan_code, customer_name, credit_officer, meeting_date, payment_date, solution, report_date, status) VALUES
('LN-2024-006', 'ទូច វិច្ឆិកា', 'សុខ សុវណ្ណ', '2024-09-20', '2024-10-05', 'អតិថិជនសន្យាលក់ផលដំណាំប្រមូលប្រាក់មកទូទាត់បង្គ្រប់ត្រឹមថ្ងៃ ០៥ ខែតុលា', '2024-09-21', 'Open')
ON DUPLICATE KEY UPDATE status = VALUES(status);
