const mysql = require('mysql2/promise');
require('dotenv').config();

async function updateSchema() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true }
  });

  console.log('Connected to TiDB.');

  try {
    await conn.query(`
      ALTER TABLE loans 
      ADD COLUMN last_reported_date DATE DEFAULT NULL COMMENT "ថ្ងៃចុងក្រោយដែលបានរាយការណ៍ (Last Reported Date)" 
      AFTER is_reported;
    `);
    console.log('✅ Added last_reported_date column to loans table.');
  } catch (e) {
    if (e.message.includes('Duplicate column') || e.message.includes('already exists')) {
      console.log('ℹ️ Column last_reported_date already exists.');
    } else {
      console.error('⚠️ Error adding last_reported_date: ' + e.message);
    }
  }

  await conn.end();
}

updateSchema().catch(console.error);
