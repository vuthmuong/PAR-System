const mysql = require('mysql2/promise');
require('dotenv').config();
const {
  resolveCanonicalRole,
  buildStaffPasscode,
  generateNextStaffCode
} = require('../services/staffAuthService');

// TiDB Connection Configuration
const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT, 10) || 4000, // TiDB default port is 4000 (or 3306 for MySQL)
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'loan_par_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  connectTimeout: parseInt(process.env.DB_CONNECT_TIMEOUT, 10) || 25000,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  // TiDB Cloud Serverless requires SSL
  ssl: process.env.DB_SSL === 'true' || process.env.DB_HOST?.includes('tidbcloud.com') 
    ? { minVersion: 'TLSv1.2', rejectUnauthorized: true } 
    : undefined
};

const isRemoteDBConfigured = Boolean(
  process.env.DB_HOST &&
  process.env.DB_HOST.trim() !== '' &&
  process.env.DB_HOST.trim() !== 'localhost' &&
  process.env.DB_HOST.trim() !== '127.0.0.1'
);

let pool = null;
let isConnected = false;
let lastConnectionError = null;
let schemaEnsured = false;
let reconnectInFlight = null;
let reconnectTimer = null;

// Format local Cambodia date (Asia/Phnom_Penh, UTC+7) as YYYY-MM-DD
function getLocalDateString(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: process.env.APP_TIMEZONE || 'Asia/Phnom_Penh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(date);
  } catch (e) {
    const utcPlus7 = new Date(date.getTime() + 7 * 60 * 60 * 1000);
    return utcPlus7.toISOString().split('T')[0];
  }
}

// Mock in-memory database fallback when TiDB is not yet connected
const mockDB = {
  creditOfficers: [
    { id: 1, staff_code: '001', name: 'Admin', position: 'Admin', branch_name: 'ទូទាំងស្ថាប័ន', passcode: 'Admin001', group_chat_id: '', phone: '', status: 'active' },
    { id: 2, staff_code: '002', name: 'សុខ សុវណ្ណ', position: 'Credit Officer', branch_name: 'កំពង់ត្រាច', passcode: 'កំពង់ត្រាច002', group_chat_id: '', phone: '012 345 678', status: 'active' },
    { id: 3, staff_code: '003', name: 'ចាន់ ដារ៉ា', position: 'Senior Credit Officer', branch_name: 'កំពង់ត្រាច', passcode: 'កំពង់ត្រាច003', group_chat_id: '', phone: '098 765 432', status: 'active' },
    { id: 4, staff_code: '004', name: 'ហេង សុភ័ក្រ', position: 'Branch Manager', branch_name: 'កំពង់ត្រាច', passcode: 'កំពង់ត្រាច004', group_chat_id: '', phone: '077 112 233', status: 'active' },
    { id: 5, staff_code: '005', name: 'គឹម ស្រីនាង', position: 'Credit Officer', branch_name: 'អង្គរជ័យ', passcode: 'អង្គរជ័យ005', group_chat_id: '', phone: '089 998 877', status: 'active' },
    { id: 6, staff_code: '006', name: 'ម៉ៅ វិបុល', position: 'Branch Manager', branch_name: 'អង្គរជ័យ', passcode: 'អង្គរជ័យ006', group_chat_id: '', phone: '010 445 566', status: 'active' }
  ],
  loans: [
    { id: 1, loan_code: 'LN-2024-001', village: 'ភូមិព្រៃវែង', customer_name: 'ស៊ឹម វណ្ណា & កែវ សុភី', product_type: 'កម្ចីខ្នាតតូច (Micro)', principal_amount: 2500.00, days_late: 15, due_date: '2024-09-15', times_late: '2 ដង', payoff_amount: 2650.00, is_reported: 0 },
    { id: 2, loan_code: 'LN-2024-002', village: 'ភូមិព្រៃវែង', customer_name: 'អ៊ុក សម្បត្តិ', product_type: 'កម្ចីកសិកម្ម (Agri)', principal_amount: 5000.00, days_late: 8, due_date: '2024-09-22', times_late: '1 ដង', payoff_amount: 5120.00, is_reported: 0 },
    { id: 3, loan_code: 'LN-2024-003', village: 'ភូមិកោះធំ', customer_name: 'ហុក សារឿន & លី គឹមសាន', product_type: 'កម្ចីអាជីវកម្ម (Business)', principal_amount: 12000.00, days_late: 32, due_date: '2024-08-30', times_late: '4 ដង', payoff_amount: 12800.00, is_reported: 0 },
    { id: 4, loan_code: 'LN-2024-004', village: 'ភូមិត្រពាំងថ្លឹង', customer_name: 'ម៉ែន រដ្ឋា', product_type: 'កម្ចីផ្ទាល់ខ្លួន (Personal)', principal_amount: 1500.00, days_late: 5, due_date: '2024-09-25', times_late: '1 ដង', payoff_amount: 1580.00, is_reported: 0 },
    { id: 5, loan_code: 'LN-2024-005', village: 'ភូមិស្វាយប៉ាក', customer_name: 'ឡុង ផល្លា & ប៊ុន ថន', product_type: 'កម្ចីខ្នាតតូច (Micro)', principal_amount: 3200.00, days_late: 20, due_date: '2024-09-10', times_late: '3 ដង', payoff_amount: 3400.00, is_reported: 0 },
    { id: 6, loan_code: 'LN-2024-006', village: 'ភូមិព្រែកឯង', customer_name: 'ទូច វិច្ឆិកា', product_type: 'កម្ចីគេហដ្ឋាន (Home)', principal_amount: 25000.00, days_late: 45, due_date: '2024-08-15', times_late: '5 ដង', payoff_amount: 26200.00, is_reported: 1 },
    { id: 7, loan_code: 'LN-2024-007', village: 'ភូមិព្រែកឯង', customer_name: 'កុយ សុជាតិ', product_type: 'កម្ចីកសិកម្ម (Agri)', principal_amount: 4000.00, days_late: 12, due_date: '2024-09-18', times_late: '2 ដង', payoff_amount: 4150.00, is_reported: 0 }
  ],
  parRecords: [
    {
      id: 1,
      loan_code: 'LN-2024-006',
      customer_name: 'ទូច វិច្ឆិកា',
      credit_officer: 'សុខ សុវណ្ណ',
      meeting_date: '2024-09-20',
      payment_date: '2024-10-05',
      promised_amount: 500,
      customer_classification: 'មានឆន្ទះ-គ្មានលុយ',
      solution: 'អតិថិជនសន្យាលក់ផលដំណាំប្រមូលប្រាក់មកទូទាត់បង្គ្រប់ត្រឹមថ្ងៃ ០៥ ខែតុលា',
      report_date: '2024-09-21',
      status: 'Open'
    }
  ]
};

async function ensureStaffAuthSchema(activePool) {
  if (!activePool) return;
  try {
    const [cols] = await activePool.query('DESCRIBE credit_officers');
    const colNames = new Set(cols.map(c => c.Field));

    if (!colNames.has('staff_code')) {
      await activePool.query(`
        ALTER TABLE credit_officers
        ADD COLUMN staff_code VARCHAR(50) DEFAULT NULL COMMENT 'លេខកូដបុគ្គលិក / Staff Code' AFTER id
      `);
      console.log('✅ [Migration] Added staff_code column to credit_officers.');
    }

    if (!colNames.has('passcode')) {
      await activePool.query(`
        ALTER TABLE credit_officers
        ADD COLUMN passcode VARCHAR(255) DEFAULT NULL COMMENT 'លេខកូដសំងាត់ចូលប្រើ / Login Passcode' AFTER branch_name
      `);
      console.log('✅ [Migration] Added passcode column to credit_officers.');
    }

    const [rows] = await activePool.query(`
      SELECT id, staff_code, name, position, branch_name, passcode, status
      FROM credit_officers
      ORDER BY id ASC
    `);

    const existingCodes = rows
      .map(r => (r.staff_code ? String(r.staff_code).trim() : ''))
      .filter(Boolean);

    // Ensure at least one Admin account exists so Admin can log in and manage staff passcodes
    const hasAdmin = rows.some(r => resolveCanonicalRole(r.position) === 'Admin');
    if (!hasAdmin) {
      const adminCode = existingCodes.includes('001') ? generateNextStaffCode(existingCodes) : '001';
      existingCodes.push(adminCode);
      const adminPasscode = buildStaffPasscode('ទូទាំងស្ថាប័ន', adminCode, 'Admin');
      await activePool.query(`
        INSERT INTO credit_officers (staff_code, name, position, branch_name, passcode, group_chat_id, phone, status)
        VALUES (?, 'Admin', 'Admin', 'ទូទាំងស្ថាប័ន', ?, '', '', 'active')
        ON DUPLICATE KEY UPDATE
          position = 'Admin',
          staff_code = COALESCE(NULLIF(staff_code, ''), VALUES(staff_code)),
          passcode = COALESCE(NULLIF(passcode, ''), VALUES(passcode))
      `, [adminCode, adminPasscode]);
      console.log(`✅ [Migration] Created default Admin account (staff_code: ${adminCode}, passcode: ${adminPasscode}).`);
    }

    // Backfill missing staff_code and passcode for existing staff members
    let backfilled = 0;
    for (const row of rows) {
      let code = row.staff_code ? String(row.staff_code).trim() : '';
      let pass = row.passcode ? String(row.passcode).trim() : '';
      let needsUpdate = false;

      if (!code) {
        code = generateNextStaffCode(existingCodes);
        existingCodes.push(code);
        needsUpdate = true;
      }

      if (!pass) {
        pass = buildStaffPasscode(row.branch_name, code, row.position);
        needsUpdate = true;
      }

      if (needsUpdate) {
        await activePool.query(
          'UPDATE credit_officers SET staff_code = ?, passcode = ? WHERE id = ?',
          [code, pass, row.id]
        );
        backfilled++;
      }
    }

    if (backfilled > 0) {
      console.log(`✅ [Migration] Backfilled staff_code & passcode for ${backfilled} staff member(s).`);
    }
  } catch (err) {
    console.warn(`⚠️ [Migration] ensureStaffAuthSchema warning: ${err.message}`);
  }
}

async function ensureParRecordsSchema(activePool) {
  if (!activePool) return;
  try {
    const [cols] = await activePool.query('DESCRIBE par_records');
    const colNames = new Set(cols.map(c => c.Field));

    if (!colNames.has('customer_classification')) {
      await activePool.query(`
        ALTER TABLE par_records
        ADD COLUMN customer_classification VARCHAR(100) DEFAULT NULL COMMENT 'ចំណាត់ថ្នាក់អតិថិជន (Customer Classification)' AFTER promised_amount
      `);
      console.log('✅ [Migration] Added customer_classification column to par_records.');
    }
  } catch (err) {
    console.warn(`⚠️ [Migration] ensureParRecordsSchema warning: ${err.message}`);
  }
}

async function connectOnce() {
  if (pool) {
    try {
      await pool.end();
    } catch (e) {}
    pool = null;
  }
  const candidatePool = mysql.createPool(dbConfig);
  const conn = await candidatePool.getConnection();
  await conn.ping();
  conn.release();
  pool = candidatePool;
  isConnected = true;
  lastConnectionError = null;
  if (reconnectTimer) {
    clearInterval(reconnectTimer);
    reconnectTimer = null;
  }
  console.log(`✅ [TiDB/MySQL] Connected successfully to host: ${dbConfig.host}:${dbConfig.port}, database: ${dbConfig.database}`);
  if (!schemaEnsured) {
    schemaEnsured = true;
    await ensureStaffAuthSchema(pool);
    await ensureParRecordsSchema(pool);
  }
  return true;
}

function startBackgroundReconnect() {
  if (!isRemoteDBConfigured || reconnectTimer) return;
  reconnectTimer = setInterval(async () => {
    if (isConnected) {
      clearInterval(reconnectTimer);
      reconnectTimer = null;
      return;
    }
    await ensureDBConnection();
  }, 15000);
}

async function ensureDBConnection() {
  if (isConnected && pool) {
    return true;
  }
  if (reconnectInFlight) {
    return reconnectInFlight;
  }
  reconnectInFlight = (async () => {
    try {
      return await connectOnce();
    } catch (err) {
      isConnected = false;
      lastConnectionError = err.message;
      console.warn(`⚠️ [TiDB/MySQL] Reconnect attempt failed (${err.message}).`);
      startBackgroundReconnect();
      return false;
    } finally {
      reconnectInFlight = null;
    }
  })();
  return reconnectInFlight;
}

async function initDB(options = {}) {
  const maxRetries = options.retries ?? (isRemoteDBConfigured ? 4 : 1);
  const baseDelayMs = options.delayMs ?? 2500;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      await connectOnce();
      return true;
    } catch (err) {
      isConnected = false;
      lastConnectionError = err.message;
      console.warn(`⚠️ [TiDB/MySQL] Connection attempt ${attempt}/${maxRetries} failed (${err.message}).`);
      if (attempt < maxRetries) {
        const waitMs = baseDelayMs * attempt;
        console.log(`🔄 [TiDB/MySQL] Retrying connection in ${Math.round(waitMs / 1000)}s (TiDB Cloud Serverless may be waking up)...`);
        await new Promise(resolve => setTimeout(resolve, waitMs));
      }
    }
  }

  if (isRemoteDBConfigured) {
    console.error(`❌ [TiDB/MySQL] Could not connect to configured TiDB host after ${maxRetries} attempts (${lastConnectionError}).`);
    console.error(`🛡️ [Data Safety] Write operations are BLOCKED until TiDB reconnects so no data can be lost in memory. Auto-reconnecting every 15s...`);
    startBackgroundReconnect();
  } else {
    console.warn(`ℹ️ Running in Local Mock/Demo mode with sample data (no remote DB_HOST configured).`);
  }
  return false;
}

// Helper wrapper to execute queries or fallback to mock data
async function query(sql, params = []) {
  if (!isConnected && isRemoteDBConfigured) {
    await ensureDBConnection();
  }
  if (isConnected && pool) {
    const [rows] = await pool.query(sql, params);
    return rows;
  }
  return null;
}

module.exports = {
  dbConfig,
  initDB,
  ensureDBConnection,
  ensureStaffAuthSchema,
  ensureParRecordsSchema,
  getPool: () => pool,
  isLiveDB: () => isConnected,
  isProductionDBConfigured: () => isRemoteDBConfigured,
  getLastDBError: () => lastConnectionError,
  getLocalDateString,
  mockDB,
  query
};
