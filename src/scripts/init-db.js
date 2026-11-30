const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config();

async function runDatabaseInit() {
  const isSeed = process.argv.includes('--seed');
  console.log('====================================================');
  console.log('🛠️  TiDB Database Build & Migration Script');
  console.log('====================================================');

  const host = process.env.DB_HOST || 'localhost';
  const port = parseInt(process.env.DB_PORT, 10) || 4000;
  const user = process.env.DB_USER || 'root';
  const password = process.env.DB_PASSWORD || '';
  const database = process.env.DB_NAME || 'loan_par_db';
  const useSsl = process.env.DB_SSL === 'true' || host.includes('tidbcloud.com');

  console.log(`Connecting to TiDB/MySQL host: ${host}:${port} as ${user}...`);

  let connection;
  try {
    // 1. Connect without database first (in case database does not exist yet)
    connection = await mysql.createConnection({
      host,
      port,
      user,
      password,
      ssl: useSsl ? { minVersion: 'TLSv1.2', rejectUnauthorized: true } : undefined,
      multipleStatements: true
    });

    console.log('✅ Connection established.');

    // 2. Read and execute schema.sql
    const schemaPath = path.join(__dirname, '../../database/schema.sql');
    if (!fs.existsSync(schemaPath)) {
      throw new Error(`Schema file not found at: ${schemaPath}`);
    }

    console.log(`📖 Reading schema file: ${schemaPath}`);
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');

    console.log('🚀 Executing schema DDL (Creating Database, Tables, Views, Indexes)...');
    await connection.query(schemaSql);
    console.log('✅ Database schema created successfully in TiDB!');

    // 3. Read and execute seed.sql if requested or if database was just created
    if (isSeed) {
      const seedPath = path.join(__dirname, '../../database/seed.sql');
      if (fs.existsSync(seedPath)) {
        console.log(`🌱 Inserting sample seed data from: ${seedPath}`);
        const seedSql = fs.readFileSync(seedPath, 'utf8');
        await connection.query(seedSql);
        console.log('✅ Sample seed data inserted successfully!');
      }
    }

    // 4. Verify tables
    await connection.changeUser({ database });
    const [tables] = await connection.query('SHOW TABLES;');
    console.log('\n📋 Existing Tables & Views in TiDB:');
    tables.forEach(t => {
      const tableName = Object.values(t)[0];
      console.log(`   - ${tableName}`);
    });

    console.log('\n🎉 Build and database migration completed successfully!');
  } catch (error) {
    console.error('\n❌ Database initialization failed:');
    console.error(error.message);
    if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
      console.log('\n💡 Tip: Please check your DB_HOST and DB_PORT in your .env file.');
      console.log('If using TiDB Cloud, ensure your IP access rule allows connection or set DB_SSL=true.');
    }
    process.exit(1);
  } finally {
    if (connection) {
      await connection.end();
    }
  }
}

runDatabaseInit();
