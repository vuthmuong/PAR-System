const mysql = require('mysql2/promise');
const xlsx = require('xlsx');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '.env') });

function cleanNumber(val) {
  if (val === null || val === undefined || val === '') return 0.00;
  if (typeof val === 'number') return isNaN(val) ? 0.00 : val;
  const cleaned = String(val).replace(/,/g, '').replace(/[^0-9.-]/g, '').trim();
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0.00 : num;
}

function cleanDays(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Math.round(val);
  const match = String(val).match(/\d+/);
  return match ? parseInt(match[0], 10) : 0;
}

function cleanDate(val) {
  if (!val) return null;
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString().split('T')[0];
  }
  if (typeof val === 'number') {
    const utc_days = Math.floor(val - 25569);
    const utc_value = utc_days * 86400;
    const date_info = new Date(utc_value * 1000);
    return isNaN(date_info.getTime()) ? null : date_info.toISOString().split('T')[0];
  }
  const str = String(val).trim();
  const m1 = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m1) return `${m1[1]}-${m1[2].padStart(2, '0')}-${m1[3].padStart(2, '0')}`;
  const m2 = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m2) return `${m2[3]}-${m2[2].padStart(2, '0')}-${m2[1].padStart(2, '0')}`;
  const d = new Date(str);
  if (!isNaN(d.getTime())) return d.toISOString().split('T')[0];
  return null;
}

async function migrate() {
  console.log('🚀 Starting Data Migration to TiDB Cloud (loan_par_db)...');
  
  const excelPath = 'D:\\Research\\PAR Followup\\AKC-Follow Up PAR Report.xlsx';
  const wb = xlsx.readFile(excelPath);
  
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: { rejectUnauthorized: true }
  });

  console.log('✅ Connected to TiDB successfully!');

  // 1. Read Collection Sheet
  const collSheet = wb.Sheets['Collection'];
  const collRows = xlsx.utils.sheet_to_json(collSheet, { header: 1 });
  
  // Clear old loan data if any
  await connection.query('DELETE FROM loans');
  console.log('🧹 Cleaned existing records in `loans` table.');

  let loanInsertCount = 0;
  for (let i = 3; i < collRows.length; i++) {
    const r = collRows[i];
    if (!r || !r[3] || !String(r[3]).trim()) continue;

    const village = r[1] ? String(r[1]).trim() : 'មិនស្គាល់ (Unknown)';
    const customerCode = r[2] ? String(r[2]).trim() : null;
    const loanCode = String(r[3]).trim();
    const customerName = r[4] ? String(r[4]).trim() : 'អតិថិជន';
    const guarantor = r[5] ? String(r[5]).trim() : null;
    const productType = r[6] ? String(r[6]).trim() : 'កម្ចីទូទៅ';
    const loanCycle = r[7] ? String(r[7]).trim() : '1';
    const currency = r[8] ? String(r[8]).trim().toUpperCase() : 'KHR';
    const principal = cleanNumber(r[9]);
    const daysLate = cleanDays(r[10]);
    const dueDate = cleanDate(r[11]);
    const timesLate = r[12] ? String(r[12]).trim() : '';
    const payoffAmount = cleanNumber(r[13]);
    const amountDue = cleanNumber(r[14]);
    const customerPhone = r[15] ? String(r[15]).trim() : null;
    const remark = r[16] ? String(r[16]).trim() : null;

    await connection.query(`
      INSERT INTO loans 
      (loan_code, village, customer_code, customer_name, guarantor, product_type, loan_cycle, currency, principal_amount, days_late, due_date, times_late, payoff_amount, amount_due, customer_phone, remark, is_reported)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `, [
      loanCode, village, customerCode, customerName, guarantor, productType, loanCycle, currency,
      principal, daysLate, dueDate, timesLate, payoffAmount, amountDue, customerPhone, remark
    ]);

    loanInsertCount++;
  }

  console.log(`✅ Successfully imported ${loanInsertCount} loans into TiDB 'loans' table!`);

  // 2. Read PAR Sheet
  const parSheet = wb.Sheets['PAR'];
  const parRows = xlsx.utils.sheet_to_json(parSheet);
  
  await connection.query('DELETE FROM par_records');
  console.log('🧹 Cleaned existing records in `par_records` table.');

  let parInsertCount = 0;
  for (const r of parRows) {
    const loanCode = r['លេខកូដកម្ចី'] ? String(r['លេខកូដកម្ចី']).trim() : null;
    if (!loanCode) continue;

    const customerName = r['ឈ្មោះអតិថិជន និងរួមខ្ចី'] ? String(r['ឈ្មោះអតិថិជន និងរួមខ្ចី']).trim() : 'អតិថិជន';
    const paymentDate = cleanDate(r['កាលបរិច្ឆេទបង់']);
    const solution = r['ដំណោះស្រាយ'] ? String(r['ដំណោះស្រាយ']).trim() : '';
    const meetingDate = cleanDate(r['កាលបរិច្ឆេទចុះជួប']);
    const reportDate = cleanDate(r['កាលបរិច្ឆេទរបាយការណ៍']);
    const creditOfficer = r['មន្ត្រីឥណទាន'] ? String(r['មន្ត្រីឥណទាន']).trim() : 'មួង វុទ្ធ';
    const status = (r['Ticket Status'] && String(r['Ticket Status']).trim() === 'Closed') ? 'Closed' : 'Open';

    await connection.query(`
      INSERT INTO par_records 
      (loan_code, customer_name, credit_officer, meeting_date, payment_date, solution, report_date, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      loanCode, customerName, creditOfficer, meetingDate, paymentDate, solution, reportDate, status
    ]);

    // Mark as reported in loans table so it matches Google Apps Script cross-check logic
    await connection.query(`
      UPDATE loans 
      SET is_reported = 1, last_reported_date = ? 
      WHERE loan_code = ?
    `, [reportDate, loanCode]);

    parInsertCount++;
  }

  console.log(`✅ Successfully imported ${parInsertCount} records into TiDB 'par_records' table!`);

  // 3. Verify View
  const [reports] = await connection.query('SELECT * FROM v_par_reports');
  console.log(`📊 Total rows in 'v_par_reports' view: ${reports.length}`);
  if (reports.length > 0) {
    console.log('Sample view record:', reports[0]);
  }

  await connection.end();
  console.log('🎉 MIGRATION COMPLETED SUCCESSFULLY!');
}

migrate().catch(console.error);
