const fs = require('fs');
const path = require('path');

console.log('====================================================');
console.log('📦 Building Loan PAR Management System');
console.log('====================================================');

let hasErrors = false;

// 1. Check required project files
const requiredFiles = [
  'database/schema.sql',
  'database/seed.sql',
  'public/index.html',
  'public/css/style.css',
  'public/js/app.js',
  'src/server.js',
  'src/config/db.js',
  'src/routes/api.js',
  'package.json'
];

console.log('\n[1/4] Verifying Project File Structure...');
requiredFiles.forEach(file => {
  const fullPath = path.join(__dirname, '../../', file);
  if (fs.existsSync(fullPath)) {
    console.log(`  ✅ ${file}`);
  } else {
    console.error(`  ❌ Missing required file: ${file}`);
    hasErrors = true;
  }
});

// 2. Ensure .env exists
console.log('\n[2/4] Checking Environment Configuration...');
const envPath = path.join(__dirname, '../../.env');
const envExamplePath = path.join(__dirname, '../../.env.example');

if (!fs.existsSync(envPath)) {
  if (fs.existsSync(envExamplePath)) {
    console.log('  ⚠️ .env not found. Creating .env from .env.example...');
    fs.copyFileSync(envExamplePath, envPath);
    console.log('  ✅ Created .env with default values.');
  } else {
    console.error('  ❌ Neither .env nor .env.example found.');
    hasErrors = true;
  }
} else {
  console.log('  ✅ .env file detected.');
}

// 3. Check public web assets
console.log('\n[3/4] Validating Static Web Assets...');
const indexPath = path.join(__dirname, '../../public/index.html');
const indexContent = fs.readFileSync(indexPath, 'utf8');
if (indexContent.includes('tabCollection') && indexContent.includes('tabReport')) {
  console.log('  ✅ HTML UI templates verified.');
} else {
  console.error('  ❌ HTML UI templates are incomplete.');
  hasErrors = true;
}

// 4. Check dependencies
console.log('\n[4/4] Checking Dependencies in node_modules...');
const pkgPath = path.join(__dirname, '../../package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const requiredDeps = ['express', 'mysql2', 'dotenv', 'cors'];

requiredDeps.forEach(dep => {
  try {
    require.resolve(dep, { paths: [path.join(__dirname, '../../')] });
    console.log(`  ✅ Module installed: ${dep}`);
  } catch (e) {
    console.error(`  ❌ Missing module: ${dep}. Run 'npm install' to fix.`);
    hasErrors = true;
  }
});

console.log('\n====================================================');
if (hasErrors) {
  console.error('❌ Build checks failed! Please review errors above.');
  process.exit(1);
} else {
  console.log('🎉 Build verified successfully! System is ready to run.');
  console.log('====================================================');
  console.log('Commands:');
  console.log('  - Start Production Server: npm start');
  console.log('  - Start Dev (with watch):   npm run dev');
  console.log('  - Initialize TiDB Database: npm run db:init');
  console.log('  - Populate Seed Data:       npm run db:seed');
  console.log('====================================================');
}
