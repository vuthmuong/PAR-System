const mysql = require('mysql2/promise');
require('dotenv').config();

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
  // TiDB Cloud Serverless requires SSL
  ssl: process.env.DB_SSL === 'true' || process.env.DB_HOST?.includes('tidbcloud.com') 
    ? { minVersion: 'TLSv1.2', rejectUnauthorized: true } 
    : undefined
};

let pool = null;
let isConnected = false;

// Mock in-memory database fallback when TiDB is not yet connected
const mockDB = {
  creditOfficers: [
    { id: 1, name: 'សុខ សុវណ្ណ', phone: '012 345 678', status: 'active' },
    { id: 2, name: 'ចាន់ ដារ៉ា', phone: '098 765 432', status: 'active' },
    { id: 3, name: 'ហេង សុភ័ក្រ', phone: '077 112 233', status: 'active' },
    { id: 4, name: 'គឹម ស្រីនាង', phone: '089 998 877', status: 'active' },
    { id: 5, name: 'ម៉ៅ វិបុល', phone: '010 445 566', status: 'active' }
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
      solution: 'អតិថិជនសន្យាលក់ផលដំណាំប្រមូលប្រាក់មកទូទាត់បង្គ្រប់ត្រឹមថ្ងៃ ០៥ ខែតុលា',
      report_date: '2024-09-21',
      status: 'Open'
    }
  ]
};

async function initDB() {
  // If user hasn't configured a remote host or password and is on default local, attempt connection
  try {
    pool = mysql.createPool(dbConfig);
    const conn = await pool.getConnection();
    await conn.ping();
    conn.release();
    isConnected = true;
    console.log(`✅ [TiDB/MySQL] Connected successfully to host: ${dbConfig.host}:${dbConfig.port}, database: ${dbConfig.database}`);
  } catch (err) {
    isConnected = false;
    console.warn(`⚠️ [TiDB/MySQL] Could not connect to database (${err.message}).`);
    console.warn(`ℹ️ Running in Local Mock/Demo mode with sample data so you can test the UI immediately!`);
    console.warn(`ℹ️ To connect to TiDB Cloud, update your credentials in .env file.`);
  }
}

// Helper wrapper to execute queries or fallback to mock data
async function query(sql, params = []) {
  if (isConnected && pool) {
    const [rows] = await pool.query(sql, params);
    return rows;
  }
  return null;
}

module.exports = {
  dbConfig,
  initDB,
  getPool: () => pool,
  isLiveDB: () => isConnected,
  mockDB,
  query
};
