const { initDB, getPool, isLiveDB } = require('../config/db');

async function run() {
  await initDB();
  if (!isLiveDB()) {
    console.error('❌ Could not connect to TiDB/MySQL.');
    process.exit(1);
  }
  const pool = getPool();
  const [rows] = await pool.query(`
    SELECT id, staff_code, name, position, branch_name, passcode, status
    FROM credit_officers
    ORDER BY staff_code ASC, id ASC
  `);
  console.log('\n📋 Staff Directory with Staff Code & Passcode:');
  rows.forEach(r => {
    console.log(`  - [${r.staff_code}] ${r.name} (${r.position}) | Branch: ${r.branch_name || '-'} | Passcode: ${r.passcode}`);
  });
  await pool.end();
}

run().catch(err => {
  console.error('❌ Migration failed:', err);
  process.exit(1);
});
