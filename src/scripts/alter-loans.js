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

  const columnsToAdd = [
    { name: 'customer_code', def: 'VARCHAR(50) DEFAULT NULL COMMENT "លេខកូដអតិថិជន" AFTER village' },
    { name: 'guarantor', def: 'VARCHAR(255) DEFAULT NULL COMMENT "អ្នកធានា" AFTER customer_name' },
    { name: 'loan_cycle', def: 'VARCHAR(50) DEFAULT NULL COMMENT "វគ្គកម្ចី" AFTER product_type' },
    { name: 'currency', def: 'VARCHAR(10) DEFAULT "KHR" COMMENT "រូបិយប័ណ្ណ" AFTER loan_cycle' },
    { name: 'amount_due', def: 'DECIMAL(15, 2) DEFAULT 0.00 COMMENT "ប្រាក់ត្រូវបង់" AFTER payoff_amount' },
    { name: 'customer_phone', def: 'VARCHAR(100) DEFAULT NULL COMMENT "លេខទូរស័ព្ទ អតិថិជន" AFTER amount_due' },
    { name: 'remark', def: 'VARCHAR(255) DEFAULT NULL COMMENT "សម្គាល់" AFTER customer_phone' }
  ];

  for (const col of columnsToAdd) {
    try {
      await conn.query(`ALTER TABLE loans ADD COLUMN ${col.name} ${col.def};`);
      console.log('✅ Added column: ' + col.name);
    } catch (e) {
      if (e.message.includes('Duplicate column') || e.message.includes('already exists')) {
        console.log('ℹ️ Column already exists: ' + col.name);
      } else {
        console.error('⚠️ Error adding ' + col.name + ': ' + e.message);
      }
    }
  }

  const [cols] = await conn.query('DESCRIBE loans;');
  console.log('\n📋 Current loans table columns in TiDB:');
  cols.forEach(c => console.log(`   - ${c.Field} (${c.Type})`));

  await conn.end();
}

updateSchema().catch(console.error);
