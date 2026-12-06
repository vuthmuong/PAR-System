const express = require('express');
const router = express.Router();
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
const {
  getPool,
  isLiveDB,
  isProductionDBConfigured,
  ensureDBConnection,
  getLastDBError,
  getLocalDateString,
  mockDB
} = require('../config/db');
const { parseExcelBuffer, generateLoanTemplate, generateStaffTemplate, normalizeKhmer } = require('../services/excelService');
const {
  resolveCanonicalRole,
  buildStaffPasscode,
  generateNextStaffCode,
  verifyPasscodeMatch,
  signSessionToken,
  extractAuthUser,
  sanitizeStaffRow
} = require('../services/staffAuthService');

function requireAdminAuth(req, res) {
  const authUser = extractAuthUser(req);
  if (!authUser || authUser.role !== 'Admin') {
    res.status(403).json({
      success: false,
      message: 'សិទ្ធិមិនគ្រប់គ្រាន់៖ មានតែ Admin ប៉ុណ្ណោះដែលអាចគ្រប់គ្រងបញ្ជីបុគ្គលិក និងលេខសំងាត់បាន!'
    });
    return null;
  }
  return authUser;
}

// -------------------------------------------------------------
// Data Safety Guard Middleware:
// 1. Auto-reconnect to TiDB Cloud if previously timed out on cold start
// 2. NEVER silently save/serve RAM mockDB when TiDB Cloud is configured
// -------------------------------------------------------------
router.use(async (req, res, next) => {
  const exemptPaths = ['/system/network-info', '/template/loans', '/template/staff', '/auth/session', '/db/reconnect'];
  if (exemptPaths.includes(req.path)) {
    return next();
  }

  if (isProductionDBConfigured() && !isLiveDB()) {
    await ensureDBConnection();
  }

  if (isProductionDBConfigured() && !isLiveDB() && req.path !== '/status') {
    const isWrite = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
    const errDetail = getLastDBError() ? ` (${getLastDBError()})` : '';
    const msg = isWrite
      ? `⚠️ មិនអាចភ្ជាប់ទៅ TiDB Cloud Database បានទេ${errDetail}! ទិន្នន័យមិនត្រូវបានរក្សាទុកទេ ដើម្បីការពារការបាត់បង់ទិន្នន័យ។ សូមពិនិត្យអ៊ីនធឺណិត រួចចុច «ភ្ជាប់ TiDB ឡើងវិញ» ហើយព្យាយាមម្តងទៀត!`
      : `⚠️ មិនអាចភ្ជាប់ទៅ TiDB Cloud Database បានទេ${errDetail}! សូមពិនិត្យអ៊ីនធឺណិត រួចចុច «ភ្ជាប់ TiDB ឡើងវិញ»។`;
    return res.status(503).json({
      success: false,
      dbDisconnected: true,
      error: msg,
      message: msg
    });
  }

  return next();
});

// -------------------------------------------------------------
// POST /api/db/reconnect - Manually trigger TiDB reconnect from UI
// -------------------------------------------------------------
router.post('/db/reconnect', async (req, res) => {
  try {
    const connected = await ensureDBConnection();
    if (connected) {
      return res.json({
        success: true,
        isLiveDB: true,
        message: '✅ ភ្ជាប់ទៅ TiDB Cloud Database ឡើងវិញដោយជោគជ័យ!'
      });
    }
    return res.status(503).json({
      success: false,
      isLiveDB: false,
      dbDisconnected: true,
      message: `មិនអាចភ្ជាប់ទៅ TiDB Cloud Database បានទេ (${getLastDBError() || 'Connection error'})។ សូមពិនិត្យអ៊ីនធឺណិតហើយព្យាយាមម្តងទៀត!`
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// POST /api/auth/verify - Verify Staff Login by Name & Passcode
// -------------------------------------------------------------
router.post('/auth/verify', async (req, res) => {
  try {
    const { staffId, name, passcode } = req.body || {};

    if (!passcode || String(passcode).trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'សូមបញ្ចូលលេខសំងាត់ (Passcode) ដើម្បីផ្ទៀងផ្ទាត់!'
      });
    }

    if (!staffId && (!name || String(name).trim() === '')) {
      return res.status(400).json({
        success: false,
        message: 'សូមជ្រើសរើសឈ្មោះបុគ្គលិកជាមុនសិន!'
      });
    }

    let staff = null;

    if (isLiveDB()) {
      const pool = getPool();
      if (staffId) {
        const [rows] = await pool.query(
          'SELECT id, staff_code, name, position, branch_name, passcode, status FROM credit_officers WHERE id = ? LIMIT 1',
          [staffId]
        );
        staff = rows[0] || null;
      }
      if (!staff && name) {
        const [rows] = await pool.query(
          'SELECT id, staff_code, name, position, branch_name, passcode, status FROM credit_officers WHERE name = ? LIMIT 1',
          [String(name).trim()]
        );
        staff = rows[0] || null;
      }
    } else {
      if (staffId) {
        staff = mockDB.creditOfficers.find(c => String(c.id) === String(staffId)) || null;
      }
      if (!staff && name) {
        staff = mockDB.creditOfficers.find(c => c.name === String(name).trim()) || null;
      }
    }

    if (!staff) {
      return res.status(404).json({
        success: false,
        message: 'រកមិនឃើញឈ្មោះបុគ្គលិកនេះក្នុងប្រព័ន្ធទេ!'
      });
    }

    if (staff.status && String(staff.status).toLowerCase() === 'inactive') {
      return res.status(403).json({
        success: false,
        message: 'គណនីបុគ្គលិកនេះត្រូវបានផ្អាកការប្រើប្រាស់ (Inactive)!'
      });
    }

    const expectedPasscode = staff.passcode || buildStaffPasscode(staff.branch_name, staff.staff_code || staff.id, staff.position);
    if (!verifyPasscodeMatch(passcode, expectedPasscode)) {
      return res.status(401).json({
        success: false,
        message: 'លេខសំងាត់មិនត្រឹមត្រូវទេ! សូមពិនិត្យឈ្មោះសាខា និងលេខកូដបុគ្គលិកឡើងវិញ ឬសាកសួរ Admin។'
      });
    }

    const role = resolveCanonicalRole(staff.position);
    const rawBranch = String(staff.branch_name || '').trim();
    const resolvedBranch = (role === 'Admin' || !rawBranch || rawBranch === 'ទូទាំងស្ថាប័ន' || rawBranch.toLowerCase() === 'all')
      ? 'all'
      : rawBranch;

    const userPayload = {
      id: staff.id,
      name: staff.name,
      position: staff.position || role,
      branch: resolvedBranch,
      role
    };

    const token = signSessionToken(userPayload);

    return res.json({
      success: true,
      user: userPayload,
      token,
      message: `ផ្ទៀងផ្ទាត់ជោគជ័យ! សូមស្វាគមន៍ ${staff.name} (${role})`
    });
  } catch (err) {
    console.error('Auth verify error:', err);
    return res.status(500).json({
      success: false,
      message: 'កំហុសប្រព័ន្ធក្នុងការផ្ទៀងផ្ទាត់៖ ' + err.message
    });
  }
});

// -------------------------------------------------------------
// GET /api/auth/session - Validate Current Signed Session Token
// -------------------------------------------------------------
router.get('/auth/session', (req, res) => {
  const user = extractAuthUser(req);
  if (!user) {
    return res.status(401).json({ success: false, message: 'Session មិនត្រឹមត្រូវ ឬផុតកំណត់' });
  }
  return res.json({ success: true, user });
});

// -------------------------------------------------------------
// GET /api/status - Check Database Connection Status & Summary
// -------------------------------------------------------------
router.get('/status', async (req, res) => {
  const live = isLiveDB();
  try {
    const { userBranch, userRole, branch } = req.query;
    const role = (userRole || '').trim();
    const effectiveBranch = (role === 'Admin')
      ? (branch && branch !== 'all' && branch !== 'ទូទាំងស្ថាប័ន' ? branch.trim() : null)
      : (userBranch && userBranch !== 'all' && userBranch !== 'ទូទាំងស្ថាប័ន' ? userBranch.trim() : (branch && branch !== 'all' && branch !== 'ទូទាំងស្ថាប័ន' ? branch.trim() : null));

    let summary = {
      totalLoans: 0,
      pendingCollection: 0,
      totalParAmount: 0,
      totalOutstandingPrincipal: 0,
      openCases: 0
    };

    if (live) {
      const pool = getPool();
      const whereClause = effectiveBranch ? 'WHERE branch_name = ?' : '';
      const params = effectiveBranch ? [effectiveBranch] : [];

      const [[counts]] = await pool.query(`
        SELECT 
          COUNT(*) AS totalLoans,
          SUM(CASE WHEN is_reported = 0 THEN 1 ELSE 0 END) AS pendingCollection,
          COALESCE(SUM(amount_due), 0) AS totalAmountDue,
          COALESCE(SUM(COALESCE(outstanding_principal, principal_amount)), 0) AS totalOutstandingPrincipal
        FROM loans
        ${whereClause}
      `, params);

      const parWhere = effectiveBranch ? "WHERE status = 'Open' AND branch_name = ?" : "WHERE status = 'Open'";
      const [[parCounts]] = await pool.query(`
        SELECT COUNT(*) AS openCases FROM par_records ${parWhere}
      `, params);

      summary = {
        totalLoans: counts.totalLoans || 0,
        pendingCollection: counts.pendingCollection || 0,
        totalParAmount: parseFloat(counts.totalOutstandingPrincipal || 0), // Payoff from Column នៅជំពាក់
        totalAmountDue: parseFloat(counts.totalAmountDue || 0),
        totalOutstandingPrincipal: parseFloat(counts.totalOutstandingPrincipal || 0),
        openCases: parCounts.openCases || 0
      };
    } else if (!isProductionDBConfigured()) {
      let loansList = mockDB.loans;
      let parList = mockDB.parRecords;
      if (effectiveBranch) {
        loansList = loansList.filter(l => l.branch_name === effectiveBranch);
        parList = parList.filter(r => r.branch_name === effectiveBranch);
      }
      summary = {
        totalLoans: loansList.length,
        pendingCollection: loansList.filter(l => l.is_reported === 0).length,
        totalParAmount: loansList.reduce((acc, cur) => acc + (cur.outstanding_principal || cur.principal_amount || 0), 0),
        totalAmountDue: loansList.reduce((acc, cur) => acc + (cur.amount_due || 0), 0),
        totalOutstandingPrincipal: loansList.reduce((acc, cur) => acc + (cur.outstanding_principal || cur.principal_amount || 0), 0),
        openCases: parList.filter(r => r.status === 'Open').length
      };
    }

    res.json({
      success: true,
      isLiveDB: live,
      dbConfigured: isProductionDBConfigured(),
      lastError: live ? null : getLastDBError(),
      dbEngine: live
        ? 'TiDB / MySQL'
        : (isProductionDBConfigured()
            ? 'TiDB Cloud Disconnected (Writes Protected)'
            : 'In-Memory Mock (Ready to connect TiDB)'),
      summary
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// GET /api/system/network-info - Mobile Phone URL & QR Code
// -------------------------------------------------------------
router.get('/system/network-info', (req, res) => {
  const os = require('os');
  const interfaces = os.networkInterfaces();
  let wifiOrLanIp = null;
  let otherIp = null;

  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal && !iface.address.startsWith('169.254')) {
        if (iface.address.startsWith('192.168.') || iface.address.startsWith('10.')) {
          wifiOrLanIp = iface.address;
        } else {
          otherIp = iface.address;
        }
      }
    }
  }
  const localIp = wifiOrLanIp || otherIp || '127.0.0.1';
  const port = process.env.PORT || 3001;
  const fs = require('fs');
  const path = require('path');
  const urlFile = path.resolve(__dirname, '../../public_url.txt');
  let publicTunnelUrl = null;
  try {
    if (fs.existsSync(urlFile)) {
      publicTunnelUrl = fs.readFileSync(urlFile, 'utf8').trim();
    }
  } catch (e) {}

  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const protocol = req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http');
  const isCloudHost = host && !host.includes('localhost') && !host.includes('127.0.0.1') && !host.startsWith('192.168.') && !host.startsWith('10.');
  const cloudUrl = process.env.RENDER_EXTERNAL_URL || (isCloudHost ? `${protocol}://${host}` : null);

  const mobileUrl = cloudUrl || publicTunnelUrl || `http://${localIp}:${port}`;
  res.json({
    success: true,
    localIp,
    port,
    publicTunnelUrl,
    mobileUrl,
    qrCodeUrl: `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(mobileUrl)}`
  });
});

// -------------------------------------------------------------
// GET /api/dashboard/analytics - Comprehensive Portfolio Analytics (Scoped by Branch)
// -------------------------------------------------------------
router.get('/dashboard/analytics', async (req, res) => {
  try {
    const { userBranch, userRole, branch } = req.query;
    const role = (userRole || '').trim();
    const effectiveBranch = (role === 'Admin')
      ? (branch && branch !== 'all' && branch !== 'ទូទាំងស្ថាប័ន' ? branch.trim() : null)
      : (userBranch && userBranch !== 'all' && userBranch !== 'ទូទាំងស្ថាប័ន' ? userBranch.trim() : (branch && branch !== 'all' && branch !== 'ទូទាំងស្ថាប័ន' ? branch.trim() : null));

    if (isLiveDB()) {
      const pool = getPool();
      const branchWhere = effectiveBranch ? 'WHERE branch_name = ?' : '';
      const branchAnd = effectiveBranch ? 'AND branch_name = ?' : '';
      const bParams = effectiveBranch ? [effectiveBranch] : [];
      
      // 1. Executive KPIs (Filtered to verified branch if specified)
      const [[kpi]] = await pool.query(`
        SELECT 
          COUNT(*) AS totalLoans,
          SUM(CASE WHEN is_reported = 0 THEN 1 ELSE 0 END) AS pendingLoans,
          SUM(CASE WHEN is_reported = 1 THEN 1 ELSE 0 END) AS resolvedToday,
          COALESCE(SUM(principal_amount), 0) AS totalPrincipal,
          COALESCE(SUM(COALESCE(outstanding_principal, principal_amount)), 0) AS totalOutstandingPrincipal,
          COALESCE(SUM(payoff_amount), 0) AS rawPayoff,
          COALESCE(SUM(amount_due), 0) AS totalAmountDue
        FROM loans
        ${branchWhere}
      `, bParams);

      const [[parKpi]] = await pool.query(`
        SELECT 
          SUM(CASE WHEN status = 'Open' THEN 1 ELSE 0 END) AS openCases,
          SUM(CASE WHEN status = 'Closed' THEN 1 ELSE 0 END) AS closedCases,
          COUNT(*) AS totalParRecords
        FROM par_records
        ${branchWhere}
      `, bParams);

      // 2. Product Type Breakdown (calculated from Column នៅជំពាក់ / outstanding_principal)
      const [productRows] = await pool.query(`
        SELECT 
          CASE 
            WHEN product_type LIKE '%ថ្ងៃ%' THEN 'ថ្ងៃ (Daily)'
            WHEN product_type LIKE '%សប%' THEN 'សប្តាហ៍ (Weekly)'
            WHEN product_type LIKE '%កន្លះខែ%' THEN 'កន្លះខែ (Bi-weekly)'
            WHEN product_type LIKE '%ខែ%' THEN 'ខែ (Monthly)'
            ELSE 'ផ្សេងៗ (Other)'
          END AS category,
          COUNT(*) AS count,
          COALESCE(SUM(COALESCE(outstanding_principal, principal_amount)), 0) AS payoffAmount
        FROM loans
        ${branchWhere}
        GROUP BY category
        ORDER BY count DESC
      `, bParams);

      // 3. Aging Buckets (1-30, 31-60, 61-90, 90+)
      const [agingRows] = await pool.query(`
        SELECT 
          CASE 
            WHEN days_late <= 30 THEN '1-30 ថ្ងៃ'
            WHEN days_late <= 60 THEN '31-60 ថ្ងៃ'
            WHEN days_late <= 90 THEN '61-90 ថ្ងៃ'
            ELSE 'លើស 90 ថ្ងៃ'
          END AS bucket,
          COUNT(*) AS count,
          COALESCE(SUM(COALESCE(outstanding_principal, principal_amount)), 0) AS payoffAmount
        FROM loans
        WHERE is_reported = 0 ${branchAnd}
        GROUP BY bucket
        ORDER BY FIELD(bucket, '1-30 ថ្ងៃ', '31-60 ថ្ងៃ', '61-90 ថ្ងៃ', 'លើស 90 ថ្ងៃ')
      `, bParams);

      // 4. Top 6 Villages with highest payoff (from Column នៅជំពាក់)
      const [villageRows] = await pool.query(`
        SELECT 
          village,
          COUNT(*) AS count,
          COALESCE(SUM(COALESCE(outstanding_principal, principal_amount)), 0) AS payoffAmount
        FROM loans
        WHERE is_reported = 0 AND village IS NOT NULL AND TRIM(village) != '' ${branchAnd}
        GROUP BY village
        ORDER BY payoffAmount DESC
        LIMIT 6
      `, bParams);

      // 5. Top 6 High-Risk Loans (Longest days late)
      const [topOverdueRows] = await pool.query(`
        SELECT 
          loan_code AS loanCode,
          customer_name AS customerName,
          village,
          product_type AS productType,
          days_late AS daysLate,
          COALESCE(outstanding_principal, principal_amount) AS payoffAmount,
          customer_phone AS customerPhone
        FROM loans
        WHERE is_reported = 0 ${branchAnd}
        ORDER BY days_late DESC
        LIMIT 6
      `, bParams);

      return res.json({
        success: true,
        effectiveBranch,
        kpi: {
          totalLoans: Number(kpi.totalLoans || 0),
          pendingLoans: Number(kpi.pendingLoans || 0),
          resolvedToday: Number(kpi.resolvedToday || 0),
          openCases: Number(parKpi.openCases || 0),
          closedCases: Number(parKpi.closedCases || 0),
          totalPrincipal: parseFloat(kpi.totalPrincipal || 0),
          totalOutstandingPrincipal: parseFloat(kpi.totalOutstandingPrincipal || 0),
          totalPayoff: parseFloat(kpi.totalOutstandingPrincipal || 0), // "ប្រាក់បង់ផ្តាច់ បានមកពី Column នៅជំពាក់ ដែលរក្សារទុកក្នុង database"
          totalAmountDue: parseFloat(kpi.totalAmountDue || 0) // Column ជំពាក់សរុបក្នុង table
        },
        productTypes: productRows,
        agingBuckets: agingRows,
        topVillages: villageRows,
        topOverdueLoans: topOverdueRows
      });
    }

    // Mock Fallback
    let loansList = mockDB.loans;
    let parList = mockDB.parRecords;
    if (effectiveBranch) {
      loansList = loansList.filter(l => l.branch_name === effectiveBranch);
      parList = parList.filter(r => r.branch_name === effectiveBranch);
    }
    const totalLoans = loansList.length;
    const pendingLoans = loansList.filter(l => l.is_reported === 0).length;
    const resolvedToday = loansList.filter(l => l.is_reported === 1).length;
    const totalAmountDue = loansList.reduce((acc, l) => acc + (l.amount_due || 0), 0);
    const totalPrincipal = loansList.reduce((acc, l) => acc + (l.principal_amount || 0), 0);
    const totalOutstandingPrincipal = loansList.reduce((acc, l) => acc + (l.outstanding_principal || l.principal_amount || 0), 0);
    const totalPayoff = totalOutstandingPrincipal; // Calculated from Column នៅជំពាក់
    const openCases = parList.filter(r => r.status === 'Open').length;
    const closedCases = parList.filter(r => r.status === 'Closed').length;

    return res.json({
      success: true,
      effectiveBranch,
      kpi: {
        totalLoans,
        pendingLoans,
        resolvedToday,
        openCases,
        closedCases,
        totalPrincipal,
        totalOutstandingPrincipal,
        totalPayoff,
        totalAmountDue
      },
      productTypes: [],
      agingBuckets: [],
      topVillages: [],
      topOverdueLoans: []
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});


// -------------------------------------------------------------
// GET /api/villages - Fetch Unique Villages for Dropdown
// (Equivalent to getUniqueVillages() in Google Apps Script)
// -------------------------------------------------------------
router.get('/villages', async (req, res) => {
  try {
    const { branch, userBranch, userRole } = req.query;
    const role = (userRole || '').trim();
    const effectiveBranch = (role === 'Admin')
      ? (branch && branch !== 'all' && branch !== 'ទូទាំងស្ថាប័ន' ? branch.trim() : null)
      : (userBranch && userBranch !== 'all' && userBranch !== 'ទូទាំងស្ថាប័ន' ? userBranch.trim() : (branch && branch !== 'all' && branch !== 'ទូទាំងស្ថាប័ន' ? branch.trim() : null));

    if (isLiveDB()) {
      const pool = getPool();
      let sql = `
        SELECT DISTINCT village 
        FROM loans 
        WHERE is_reported = 0 AND village IS NOT NULL AND TRIM(village) != ''
      `;
      const params = [];
      if (effectiveBranch) {
        sql += ` AND branch_name = ?`;
        params.push(effectiveBranch);
      }
      sql += ` ORDER BY village ASC`;

      const [rows] = await pool.query(sql, params);
      return res.json({ success: true, data: rows.map(r => r.village) });
    }

    // Mock Fallback
    let filteredLoans = mockDB.loans.filter(l => l.is_reported === 0 && l.village);
    if (effectiveBranch) {
      filteredLoans = filteredLoans.filter(l => l.branch_name === effectiveBranch);
    }
    const villages = [...new Set(filteredLoans.map(l => l.village.trim()))].sort();
    return res.json({ success: true, data: villages });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// GET /api/credit-officers - Fetch List of Credit Officers
// (Equivalent to getCreditOfficers() in Google Apps Script)
// -------------------------------------------------------------
router.get('/credit-officers', async (req, res) => {
  try {
    if (isLiveDB()) {
      const pool = getPool();
      const [rows] = await pool.query(`
        SELECT name, phone 
        FROM credit_officers 
        WHERE status = 'active' 
        ORDER BY name ASC
      `);
      return res.json({ success: true, data: rows.map(r => r.name) });
    }

    // Mock Fallback
    const officers = mockDB.creditOfficers
      .filter(co => co.status === 'active')
      .map(co => co.name)
      .sort();
    return res.json({ success: true, data: officers });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const { performAutoClear } = require('../services/autoClearService');

// -------------------------------------------------------------
// GET /api/loans - Fetch Collection Overdue Loans with Role-Based Filtering
// -------------------------------------------------------------
router.get('/loans', async (req, res) => {
  try {
    const { village, productType, userRole, userName, userBranch, branch, creditOfficer } = req.query;

    // Run auto-clear check in background to ensure previous days' reported loans are refreshed
    await performAutoClear();

    // Determine Role & Branch Scope
    const role = (userRole || '').trim();
    const effectiveBranch = (userBranch && userBranch.trim() !== '' && userBranch !== 'all' && userBranch !== 'ទូទាំងស្ថាប័ន')
      ? userBranch.trim()
      : (branch && branch.trim() !== '' && branch !== 'all' && branch !== 'ទូទាំងស្ថាប័ន' ? branch.trim() : null);

    if (isLiveDB()) {
      const pool = getPool();
      let sql = `
        SELECT 
          id,
          COALESCE(no, id) AS fileNo,
          loan_code AS loanCode,
          village,
          branch_name AS branchName,
          customer_code AS customerCode,
          customer_name AS customerName,
          guarantor,
          product_type AS productType,
          loan_cycle AS loanCycle,
          COALESCE(currency, 'KHR') AS currency,
          COALESCE(outstanding_principal, principal_amount, 0.00) AS principal,
          days_late AS daysLate,
          COALESCE(DATE_FORMAT(due_date, '%Y-%m-%d'), DATE_FORMAT(maturity_date, '%Y-%m-%d')) AS dueDate,
          COALESCE(times_late, overdue_period, '') AS timesLate,
          COALESCE(payoff_amount, 0.00) AS payoffAmount,
          COALESCE(amount_due, 0.00) AS amountDue,
          customer_phone AS customerPhone,
          remark,
          credit_officer AS creditOfficer,
          DATE_FORMAT(disbursement_date, '%Y-%m-%d') AS disbursementDate,
          DATE_FORMAT(maturity_date, '%Y-%m-%d') AS maturityDate,
          principal_due AS principalDue,
          interest_due AS interestDue,
          operation_fee_due AS operationFeeDue,
          penalty_amount AS penaltyAmount,
          overdue_period AS overduePeriod,
          DATE_FORMAT(last_payment_date, '%Y-%m-%d') AS lastPaymentDate,
          outstanding_principal AS outstandingPrincipal
        FROM loans 
        WHERE is_reported = 0
      `;
      const params = [];

      // Role-Based Filtering
      if (role === 'មន្ត្រីឥណទាន' || role === 'Credit Officer') {
        if (effectiveBranch) {
          sql += ` AND branch_name = ?`;
          params.push(effectiveBranch);
        }
        if (userName && userName.trim() !== '') {
          sql += ` AND credit_officer = ?`;
          params.push(userName.trim());
        }
        sql += ` AND days_late = 1`;
      } else if (role === 'ប្រធានមន្ត្រីឥណទាន' || role === 'Senior Credit Officer' || role === 'Chief Credit Officer') {
        if (effectiveBranch) {
          sql += ` AND branch_name = ?`;
          params.push(effectiveBranch);
        }
        sql += ` AND days_late >= 2 AND days_late <= 3`;
      } else if (role === 'ប្រធានសាខា' || role === 'Branch Manager') {
        if (effectiveBranch) {
          sql += ` AND branch_name = ?`;
          params.push(effectiveBranch);
        }
        sql += ` AND days_late >= 4`;
      } else if (role === 'អ្នកគ្រប់គ្រងទូទៅ' || role === 'General Manager') {
        if (effectiveBranch) {
          sql += ` AND branch_name = ?`;
          params.push(effectiveBranch);
        }
      } else if (role === 'Admin') {
        if (branch && branch.trim() !== '' && branch !== 'all' && branch !== 'ទូទាំងស្ថាប័ន') {
          sql += ` AND branch_name = ?`;
          params.push(branch.trim());
        }
      } else {
        if (effectiveBranch) {
          sql += ` AND branch_name = ?`;
          params.push(effectiveBranch);
        }
        if (creditOfficer && creditOfficer.trim() !== '') {
          sql += ` AND credit_officer = ?`;
          params.push(creditOfficer.trim());
        }
      }

      if (village && village.trim() !== '') {
        sql += ` AND village = ?`;
        params.push(village.trim());
      }

      if (productType && productType.trim() !== '') {
        const pTrim = productType.trim();
        if (pTrim.includes('សប')) {
          sql += ` AND (product_type LIKE '%សប្តាហ៍%' OR product_type LIKE '%សប្ដាហ៍%')`;
        } else {
          sql += ` AND product_type LIKE ?`;
          params.push(`%${pTrim}%`);
        }
      }

      sql += ` ORDER BY days_late ASC, no ASC, id ASC`;

      const [rows] = await pool.query(sql, params);
      const mapped = rows.map((r, index) => ({
        no: index + 1,
        ...r
      }));
      return res.json({ success: true, data: mapped });
    }

    // Mock Fallback
    let filtered = mockDB.loans.filter(l => l.is_reported === 0);

    if (role === 'មន្ត្រីឥណទាន' || role === 'Credit Officer') {
      if (effectiveBranch) filtered = filtered.filter(l => l.branch_name === effectiveBranch);
      if (userName && userName.trim() !== '') filtered = filtered.filter(l => l.credit_officer === userName.trim());
      filtered = filtered.filter(l => Number(l.days_late) === 1);
    } else if (role === 'ប្រធានមន្ត្រីឥណទាន' || role === 'Senior Credit Officer' || role === 'Chief Credit Officer') {
      if (effectiveBranch) filtered = filtered.filter(l => l.branch_name === effectiveBranch);
      filtered = filtered.filter(l => Number(l.days_late) >= 2 && Number(l.days_late) <= 3);
    } else if (role === 'ប្រធានសាខា' || role === 'Branch Manager') {
      if (effectiveBranch) filtered = filtered.filter(l => l.branch_name === effectiveBranch);
      filtered = filtered.filter(l => Number(l.days_late) >= 4);
    } else if (role === 'អ្នកគ្រប់គ្រងទូទៅ' || role === 'General Manager') {
      if (effectiveBranch) filtered = filtered.filter(l => l.branch_name === effectiveBranch);
    } else if (role === 'Admin') {
      if (branch && branch.trim() !== '' && branch !== 'all') {
        filtered = filtered.filter(l => l.branch_name === branch.trim());
      }
    } else {
      if (effectiveBranch) filtered = filtered.filter(l => l.branch_name === effectiveBranch);
      if (creditOfficer && creditOfficer.trim() !== '') {
        filtered = filtered.filter(l => l.credit_officer === creditOfficer.trim());
      }
    }

    if (village && village.trim() !== '') {
      filtered = filtered.filter(l => l.village === village.trim());
    }
    if (productType && productType.trim() !== '') {
      const pTrim = productType.trim();
      if (pTrim.includes('សប')) {
        filtered = filtered.filter(l => l.product_type && (l.product_type.includes('សប្តាហ៍') || l.product_type.includes('សប្ដាហ៍')));
      } else {
        filtered = filtered.filter(l => l.product_type && l.product_type.includes(pTrim));
      }
    }

    filtered.sort((a, b) => (Number(a.days_late) || 0) - (Number(b.days_late) || 0) || (Number(a.no) || 0) - (Number(b.no) || 0) || (Number(a.id) || 0) - (Number(b.id) || 0));

    const mapped = filtered.map((l, index) => ({
      no: index + 1,
      loanCode: l.loan_code,
      village: l.village,
      branchName: l.branch_name || '',
      customerCode: l.customer_code || '',
      customerName: l.customer_name,
      guarantor: l.guarantor || '',
      productType: l.product_type,
      loanCycle: l.loan_cycle || '',
      currency: l.currency || 'KHR',
      principal: l.principal_amount,
      daysLate: l.days_late,
      dueDate: l.due_date,
      timesLate: l.times_late,
      payoffAmount: l.payoff_amount,
      amountDue: l.amount_due || 0,
      customerPhone: l.customer_phone || '',
      remark: l.remark || ''
    }));

    return res.json({ success: true, data: mapped });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// POST /api/resolutions - Submit PAR Reason & Solution
// (Equivalent to submitReasonData(data) in Code.gs)
// -------------------------------------------------------------
router.post('/resolutions', async (req, res) => {
  try {
    const { loanCode, customerName, creditOfficer, paymentDate, promisedAmount, solution, meetingDate } = req.body;

    if (!loanCode || !customerName || !creditOfficer || !paymentDate || !solution) {
      return res.status(400).json({
        success: false,
        message: 'សូមបំពេញព័ត៌មានចាំបាច់ទាំងអស់ (Please fill all required fields)'
      });
    }

    const today = getLocalDateString();
    const visitDate = meetingDate || null;
    const pAmount = parseFloat(promisedAmount || 0);

    if (isLiveDB()) {
      const pool = getPool();
      const connection = await pool.getConnection();

      try {
        await connection.beginTransaction();

        const [[loanRow]] = await connection.query('SELECT branch_name FROM loans WHERE loan_code = ?', [loanCode]);
        const branchName = (loanRow && loanRow.branch_name) ? loanRow.branch_name : (req.body.branchName || null);

        // 1. Mark previous active PAR record for this loan as 'Closed'
        await connection.query(
          `UPDATE par_records SET status = 'Closed' WHERE loan_code = ? AND status = 'Open'`,
          [loanCode]
        );

        // 2. Insert new record as 'Open'
        await connection.query(`
          INSERT INTO par_records 
          (loan_code, customer_name, branch_name, credit_officer, meeting_date, payment_date, promised_amount, solution, report_date, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open')
        `, [loanCode, customerName, branchName, creditOfficer, visitDate, paymentDate, pAmount, solution, today]);

        // 3. Mark is_reported = 1, remark = '1', and last_reported_date = local Cambodia date in loans table
        await connection.query(
          `UPDATE loans SET is_reported = 1, remark = '1', promised_amount = ?, last_reported_date = ? WHERE loan_code = ?`,
          [pAmount, today, loanCode]
        );

        await connection.commit();
        connection.release();

        return res.json({
          success: true,
          message: 'ទិន្នន័យត្រូវបានរក្សាទុកដោយជោគជ័យ (Saved successfully in TiDB!)'
        });
      } catch (dbErr) {
        await connection.rollback();
        connection.release();
        throw dbErr;
      }
    }

    // Mock Fallback
    // 1. Update previous active record to Closed
    mockDB.parRecords.forEach(r => {
      if (r.loan_code === loanCode && r.status === 'Open') {
        r.status = 'Closed';
      }
    });

    // 2. Append new record
    mockDB.parRecords.push({
      id: mockDB.parRecords.length + 1,
      loan_code: loanCode,
      customer_name: customerName,
      credit_officer: creditOfficer,
      meeting_date: visitDate,
      payment_date: paymentDate,
      promised_amount: pAmount,
      solution: solution,
      report_date: today,
      status: 'Open'
    });

    // 3. Mark loan as reported
    const loan = mockDB.loans.find(l => l.loan_code === loanCode);
    if (loan) {
      loan.is_reported = 1;
      loan.remark = '1';
      loan.promised_amount = pAmount;
      loan.last_reported_date = today;
    }

    return res.json({
      success: true,
      message: 'ទិន្នន័យត្រូវបានរក្សាទុកដោយជោគជ័យ (Saved successfully in Demo DB!)'
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// POST /api/resolutions/settle - Mark Loan as Paid Off (បង់ដាច់)
// When marked as paid off, it will NO LONGER be retrieved in PAR reports or Collection
// -------------------------------------------------------------
router.post('/resolutions/settle', async (req, res) => {
  try {
    const { loanCode, note } = req.body;

    if (!loanCode) {
      return res.status(400).json({
        success: false,
        message: 'សូមបញ្ជាក់លេខកូដកម្ចី (Loan Code is required)'
      });
    }

    const today = getLocalDateString();
    const payoffText = note && String(note).trim() ? ` [${String(note).trim()}]` : ' [បានបង់ដាច់ / Paid Off]';

    if (isLiveDB()) {
      const pool = getPool();
      const connection = await pool.getConnection();

      try {
        await connection.beginTransaction();

        // 1. Mark all Open PAR records for this loan as 'Closed' with payoff note
        await connection.query(`
          UPDATE par_records 
          SET status = 'Closed', 
              solution = CONCAT(COALESCE(solution, ''), ?)
          WHERE loan_code = ? AND status = 'Open'
        `, [payoffText, loanCode]);

        // 2. Mark loan as reported with remark 'បង់ដាច់'
        await connection.query(`
          UPDATE loans 
          SET is_reported = 1, 
              remark = 'បង់ដាច់',
              last_reported_date = ?
          WHERE loan_code = ?
        `, [today, loanCode]);

        await connection.commit();
        connection.release();

        return res.json({
          success: true,
          message: `កម្ចី ${loanCode} ត្រូវបានកំណត់ថា "បង់ដាច់" ដោយជោគជ័យ!`
        });
      } catch (dbErr) {
        await connection.rollback();
        connection.release();
        throw dbErr;
      }
    }

    // Mock Fallback
    mockDB.parRecords.forEach(r => {
      if (r.loan_code === loanCode && r.status === 'Open') {
        r.status = 'Closed';
        r.solution = (r.solution || '') + payoffText;
      }
    });

    const loan = mockDB.loans.find(l => l.loan_code === loanCode);
    if (loan) {
      loan.is_reported = 1;
      loan.remark = 'បង់ដាច់';
      loan.last_reported_date = today;
    }

    return res.json({
      success: true,
      message: `កម្ចី ${loanCode} ត្រូវបានកំណត់ថា "បង់ដាច់" ដោយជោគជ័យ!`
    });
  } catch (err) {
    console.error('Error settling loan:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// GET /api/reports - Fetch PAR Report Data (Strict Branch Scoping & Continuous History)
// -------------------------------------------------------------
router.get('/reports', async (req, res) => {
  try {
    const { filterDate, filterCO, status, userRole, userBranch, branch, filterBranch } = req.query;
    const filterStatus = status; // 'Open', 'Closed', or undefined/null/'all' (continuous history)
    const role = (userRole || '').trim();

    // Branch Scoping: non-Admin users are strictly locked to their own branch
    const effectiveBranch = (role === 'Admin')
      ? (filterBranch || branch || null)
      : (userBranch || branch || null);

    const headers = [
      'លេខកូដកម្ចី',
      'ឈ្មោះអតិថិជន',
      'ប្រាក់ដើមនៅជំពាក់',
      'កាលបរិច្ឆេទណាត់បង់',
      'ចំនួនទឹកប្រាក់សន្យា',
      'កាលបរិច្ឆេទចុះជួប',
      'កាលបរិច្ឆេទរាយការណ៍',
      'មន្ត្រីឥណទាន',
      'ដំណោះស្រាយ',
      'សកម្មភាព'
    ];

    if (isLiveDB()) {
      const pool = getPool();
      let sql = `
        SELECT 
          p.id,
          p.loan_code,
          p.customer_name,
          COALESCE(p.branch_name, l.branch_name, co.branch_name, '') AS branch_name,
          COALESCE(l.outstanding_principal, l.principal_amount, 0.00) AS payoff_amount,
          COALESCE(l.currency, 'KHR') AS currency,
          DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS payment_date,
          COALESCE(p.promised_amount, 0.00) AS promised_amount,
          COALESCE(DATE_FORMAT(p.meeting_date, '%Y-%m-%d'), '') AS meeting_date,
          DATE_FORMAT(p.report_date, '%Y-%m-%d') AS report_date,
          p.credit_officer,
          p.solution,
          p.status,
          COALESCE(l.customer_phone, '') AS customer_phone,
          COALESCE(l.guarantor, '') AS guarantor
        FROM par_records p
        LEFT JOIN loans l ON p.loan_code = l.loan_code
        LEFT JOIN credit_officers co ON p.credit_officer = co.name
        WHERE 1=1
      `;
      const params = [];

      // Enforce Branch Isolation: All non-Admin roles CANNOT see other branches' PAR reports
      if (effectiveBranch && effectiveBranch.trim() !== '' && effectiveBranch !== 'all' && effectiveBranch !== 'ទូទាំងស្ថាប័ន') {
        sql += ` AND (p.branch_name = ? OR l.branch_name = ? OR co.branch_name = ?)`;
        params.push(effectiveBranch.trim(), effectiveBranch.trim(), effectiveBranch.trim());
      }

      if (filterStatus && filterStatus !== 'all') {
        sql += ` AND p.status = ?`;
        params.push(filterStatus);
      }

      if (filterDate) {
        sql += ` AND p.payment_date <= ?`;
        params.push(filterDate);
      }

      if (filterCO && filterCO.trim() !== '') {
        sql += ` AND p.credit_officer = ?`;
        params.push(filterCO.trim());
      }

      sql += ` ORDER BY p.report_date DESC, p.payment_date DESC, p.id DESC`;

      const [rows] = await pool.query(sql, params);
      const data = rows.map(r => {
        const isKHR = (r.currency || 'KHR') === 'KHR';
        const currSym = isKHR ? '៛ ' : '$';
        const payoffFormatted = r.payoff_amount 
          ? `${currSym}${Number(r.payoff_amount).toLocaleString('en-US', { minimumFractionDigits: isKHR ? 0 : 2 })}` 
          : `${currSym}0`;
        const promisedFormatted = (r.promised_amount && Number(r.promised_amount) > 0)
          ? `${currSym}${Number(r.promised_amount).toLocaleString('en-US', { minimumFractionDigits: isKHR ? 0 : 2 })}` 
          : '-';

        return {
          id: r.id,
          loanCode: r.loan_code,
          customerName: r.customer_name,
          branchName: r.branch_name || '',
          payoffAmountFormatted: payoffFormatted,
          paymentDate: r.payment_date,
          promisedAmountFormatted: promisedFormatted,
          rawPromisedAmount: Number(r.promised_amount || 0),
          meetingDate: r.meeting_date || '-',
          reportDate: r.report_date,
          creditOfficer: r.credit_officer,
          solution: r.solution,
          status: r.status,
          customerPhone: r.customer_phone || '',
          guarantor: r.guarantor || '',
          0: r.loan_code,
          1: r.customer_name,
          2: payoffFormatted,
          3: r.payment_date,
          4: promisedFormatted,
          5: r.meeting_date || '-',
          6: r.report_date,
          7: r.credit_officer,
          8: r.solution
        };
      });

      return res.json({ success: true, headers, data });
    }

    // Mock Fallback
    const payoffMap = {};
    mockDB.loans.forEach(l => {
      payoffMap[l.loan_code] = l.outstanding_principal || l.principal_amount || 0;
    });

    let records = [...mockDB.parRecords];

    if (effectiveBranch && effectiveBranch.trim() !== '' && effectiveBranch !== 'all') {
      records = records.filter(r => r.branch_name === effectiveBranch.trim());
    }

    if (filterStatus && filterStatus !== 'all') {
      records = records.filter(r => r.status === filterStatus);
    }

    if (filterDate) {
      records = records.filter(r => r.payment_date <= filterDate);
    }

    if (filterCO && filterCO.trim() !== '') {
      records = records.filter(r => r.credit_officer === filterCO.trim());
    }

    records.sort((a, b) => (b.report_date || '').localeCompare(a.report_date || '') || (b.payment_date || '').localeCompare(a.payment_date || '') || b.id - a.id);

    const data = records.map(r => {
      const payoff = payoffMap[r.loan_code] !== undefined ? payoffMap[r.loan_code] : 0;
      const isKHR = true;
      const currSym = '៛ ';
      const payoffFormatted = `${currSym}${Number(payoff).toLocaleString('en-US', { minimumFractionDigits: 0 })}`;
      const promisedFormatted = (r.promised_amount && Number(r.promised_amount) > 0)
        ? `${currSym}${Number(r.promised_amount).toLocaleString('en-US', { minimumFractionDigits: 0 })}`
        : '-';

      return {
        id: r.id,
        loanCode: r.loan_code,
        customerName: r.customer_name,
        branchName: r.branch_name || '',
        payoffAmountFormatted: payoffFormatted,
        paymentDate: r.payment_date,
        promisedAmountFormatted: promisedFormatted,
        rawPromisedAmount: Number(r.promised_amount || 0),
        meetingDate: r.meeting_date || '-',
        reportDate: r.report_date,
        creditOfficer: r.credit_officer,
        solution: r.solution,
        status: r.status,
        customerPhone: '',
        guarantor: '',
        0: r.loan_code,
        1: r.customer_name,
        2: payoffFormatted,
        3: r.payment_date,
        4: promisedFormatted,
        5: r.meeting_date || '-',
        6: r.report_date,
        7: r.credit_officer,
        8: r.solution
      };
    });

    return res.json({ success: true, headers, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// Telegram Notification Helpers & Routes
// -------------------------------------------------------------
function escapeTgHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function getTelegramConfig() {
  let botToken = process.env.TELEGRAM_BOT_TOKEN || '';
  let chatId = process.env.TELEGRAM_CHAT_ID || '';

  if (isLiveDB()) {
    try {
      const pool = getPool();
      await pool.query(`
        CREATE TABLE IF NOT EXISTS system_settings (
          setting_key VARCHAR(100) PRIMARY KEY,
          setting_value TEXT,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      const [rows] = await pool.query(`
        SELECT setting_key, setting_value FROM system_settings 
        WHERE setting_key IN ('telegram_bot_token', 'telegram_chat_id')
      `);

      rows.forEach(r => {
        if (r.setting_key === 'telegram_bot_token' && r.setting_value) botToken = r.setting_value;
        if (r.setting_key === 'telegram_chat_id' && r.setting_value) chatId = r.setting_value;
      });
    } catch (e) {
      console.error('Error reading system_settings:', e.message);
    }
  }

  return { botToken, chatId };
}

// GET /api/telegram/config
router.get('/telegram/config', async (req, res) => {
  try {
    const config = await getTelegramConfig();
    return res.json({
      success: true,
      botToken: config.botToken,
      chatId: config.chatId,
      hasToken: !!config.botToken
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/telegram/config
router.post('/telegram/config', async (req, res) => {
  try {
    const { botToken, chatId } = req.body;
    process.env.TELEGRAM_BOT_TOKEN = (botToken || '').trim();
    process.env.TELEGRAM_CHAT_ID = (chatId || '').trim();

    if (isLiveDB()) {
      const pool = getPool();
      await pool.query(`
        CREATE TABLE IF NOT EXISTS system_settings (
          setting_key VARCHAR(100) PRIMARY KEY,
          setting_value TEXT,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await pool.query(`
        INSERT INTO system_settings (setting_key, setting_value)
        VALUES ('telegram_bot_token', ?), ('telegram_chat_id', ?)
        ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)
      `, [process.env.TELEGRAM_BOT_TOKEN, process.env.TELEGRAM_CHAT_ID]);
    }

    return res.json({
      success: true,
      message: 'បានរក្សាទុកការកំណត់ Telegram ដោយជោគជ័យ!'
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/branches - Fetch list of unique branches from Staff list
router.get('/branches', async (req, res) => {
  try {
    if (isLiveDB()) {
      const pool = getPool();
      const [rows] = await pool.query(`
        SELECT 
          branch_name AS branchName, 
          COALESCE(MAX(group_chat_id), '') AS groupChatId, 
          COUNT(*) AS staffCount 
        FROM credit_officers 
        WHERE branch_name IS NOT NULL AND TRIM(branch_name) != '' 
          AND status = 'active'
        GROUP BY branch_name
        ORDER BY branch_name ASC
      `);
      return res.json({ success: true, branches: rows });
    }

    // Mock Mode
    const map = {};
    mockDB.creditOfficers.filter(c => c.branch_name && c.status === 'active').forEach(c => {
      if (!map[c.branch_name]) {
        map[c.branch_name] = { branchName: c.branch_name, groupChatId: c.group_chat_id || '', staffCount: 0 };
      }
      map[c.branch_name].staffCount++;
    });
    return res.json({ success: true, branches: Object.values(map) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/telegram/branches - Fetch list of branches with their Group Chat IDs
router.get('/telegram/branches', async (req, res) => {
  try {
    if (isLiveDB()) {
      const pool = getPool();
      const [rows] = await pool.query(`
        SELECT 
          branch_name AS branchName, 
          COALESCE(group_chat_id, '') AS groupChatId, 
          COUNT(*) AS staffCount 
        FROM credit_officers 
        WHERE branch_name IS NOT NULL AND TRIM(branch_name) != '' 
          AND status = 'active'
        GROUP BY branch_name, group_chat_id
        ORDER BY branch_name ASC
      `);
      return res.json({ success: true, branches: rows });
    }

    // Mock Mode
    const map = {};
    mockDB.creditOfficers.filter(c => c.branch_name && c.status === 'active').forEach(c => {
      if (!map[c.branch_name]) {
        map[c.branch_name] = { branchName: c.branch_name, groupChatId: c.group_chat_id || '', staffCount: 0 };
      }
      map[c.branch_name].staffCount++;
    });
    return res.json({ success: true, branches: Object.values(map) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/telegram/preview - Preview report message before sending
router.get('/telegram/preview', async (req, res) => {
  try {
    const { filterDate, filterCO, filterBranch } = req.query;
    const today = getLocalDateString();
    const checkDate = filterDate || today;

    let records = [];
    if (isLiveDB()) {
      const pool = getPool();
      let sql = `
        SELECT 
          p.id,
          p.loan_code,
          p.customer_name,
          COALESCE(l.outstanding_principal, l.principal_amount, 0.00) AS payoff_amount,
          COALESCE(l.currency, 'KHR') AS currency,
          DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS payment_date,
          COALESCE(p.promised_amount, 0.00) AS promised_amount,
          COALESCE(DATE_FORMAT(p.meeting_date, '%Y-%m-%d'), '') AS meeting_date,
          DATE_FORMAT(p.report_date, '%Y-%m-%d') AS report_date,
          p.credit_officer,
          p.solution,
          COALESCE(l.customer_phone, '') AS customer_phone,
          COALESCE(l.village, '') AS village,
          COALESCE(co.branch_name, l.branch_name, '') AS branch_name
        FROM par_records p
        LEFT JOIN loans l ON p.loan_code = l.loan_code
        LEFT JOIN credit_officers co ON p.credit_officer = co.name
        WHERE p.status = 'Open'
          AND p.payment_date <= ?
      `;
      const params = [checkDate];
      if (filterBranch && filterBranch.trim() !== '') {
        sql += ` AND (co.branch_name = ? OR l.branch_name = ?)`;
        params.push(filterBranch.trim(), filterBranch.trim());
      }
      if (filterCO && filterCO.trim() !== '') {
        sql += ` AND p.credit_officer = ?`;
        params.push(filterCO.trim());
      }
      sql += ` ORDER BY p.payment_date ASC, p.id DESC`;

      const [rows] = await pool.query(sql, params);
      records = rows;
    } else {
      records = mockDB.parRecords.filter(r => r.status === 'Open' && r.payment_date <= checkDate);
      if (filterBranch && filterBranch.trim() !== '') {
        const branchCos = mockDB.creditOfficers.filter(c => c.branch_name === filterBranch.trim()).map(c => c.name);
        records = records.filter(r => branchCos.includes(r.credit_officer));
      }
      if (filterCO && filterCO.trim() !== '') {
        records = records.filter(r => r.credit_officer === filterCO.trim());
      }
      records.sort((a, b) => (a.payment_date || '').localeCompare(b.payment_date || '') || b.id - a.id);
    }

    if (!records || records.length === 0) {
      return res.json({
        success: true,
        count: 0,
        records: [],
        previewText: `មិនមានអតិថិជនណាដល់ថ្ងៃណាត់ ឬហួសថ្ងៃណាត់បង់ប្រាក់ត្រឹមថ្ងៃទី ${checkDate} ឡើយ${filterBranch ? ` សម្រាប់សាខា ${filterBranch}` : ''}។`
      });
    }

    const totalPromised = records.reduce((sum, r) => sum + Number(r.promised_amount || 0), 0);
    let preview = `📢 របាយការណ៍អតិថិជនដល់ថ្ងៃណាត់ ឬហួសថ្ងៃណាត់បង់ប្រាក់ (PAR)\n` +
      (filterBranch ? `🏢 សាខា៖ ${filterBranch}\n` : '') +
      `📅 គិតត្រឹមថ្ងៃ៖ ${checkDate}\n` +
      (filterCO ? `👤 មន្ត្រីឥណទាន៖ ${filterCO}\n` : '') +
      `👥 ចំនួនអតិថិជនមិនទាន់បង់៖ ${records.length} នាក់\n` +
      `💰 ទឹកប្រាក់សន្យាសរុប៖ ៛ ${totalPromised.toLocaleString('en-US')}\n` +
      `━━━━━━━━━━━━━━━━━━━━\n\n`;

    records.forEach((r, idx) => {
      const pDate = r.payment_date;
      let lateTag = '';
      if (pDate < today) {
        const diffDays = Math.round((new Date(today) - new Date(pDate)) / (1000 * 60 * 60 * 24));
        lateTag = `⚠️ (ហួស ${diffDays} ថ្ងៃ)`;
      } else if (pDate === today) {
        lateTag = `🔔 (ដល់ថ្ងៃណាត់ថ្ងៃនេះ)`;
      } else {
        lateTag = `📌 (ជិតដល់ថ្ងៃណាត់)`;
      }

      const isKHR = (r.currency || 'KHR') === 'KHR';
      const sym = isKHR ? '៛ ' : '$';
      const pAmtFormatted = r.promised_amount > 0 ? `${sym}${Number(r.promised_amount).toLocaleString('en-US')}` : '-';
      const payoffFormatted = `${sym}${Number(r.payoff_amount).toLocaleString('en-US')}`;

      preview += `${idx + 1}️⃣ ${r.customer_name} (កូដ: ${r.loan_code})\n` +
        `   • ភូមិ៖ ${r.village || '-'}\n` +
        `   • មន្ត្រីទទួលបន្ទុក៖ ${r.credit_officer}\n` +
        (r.customer_phone ? `   • ទូរស័ព្ទ៖ ${r.customer_phone}\n` : '') +
        `   • ថ្ងៃណាត់បង់៖ ${pDate} ${lateTag}\n` +
        `   • ចំនួនទឹកប្រាក់សន្យា៖ ${pAmtFormatted}\n` +
        `   • ប្រាក់ដើមនៅជំពាក់៖ ${payoffFormatted}\n` +
        `   • ដំណោះស្រាយ៖ ${r.solution || '-'}\n\n`;
    });

    preview += `━━━━━━━━━━━━━━━━━━━━\n` +
      `⚠️ សូមមន្ត្រីឥណទានទទួលបន្ទុក មេត្តាជួយចុះជួប និងតាមដានការប្រមូលបំណុលឱ្យបានទាន់ពេលវេលា។ សូមអរគុណ!`;

    return res.json({
      success: true,
      count: records.length,
      records,
      previewText: preview
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/telegram/send-report - Dispatch report to Telegram
router.post('/telegram/send-report', async (req, res) => {
  try {
    const { botToken, chatId, filterDate, filterCO, filterBranch, saveConfig } = req.body;

    const savedConfig = await getTelegramConfig();
    const token = (botToken || '').trim() || savedConfig.botToken;
    let targetChatId = (chatId || '').trim();

    if (!targetChatId && filterBranch && isLiveDB()) {
      const pool = getPool();
      const [bRows] = await pool.query(
        'SELECT group_chat_id FROM credit_officers WHERE branch_name = ? AND group_chat_id IS NOT NULL AND group_chat_id != "" LIMIT 1',
        [filterBranch.trim()]
      );
      if (bRows.length > 0 && bRows[0].group_chat_id) {
        targetChatId = bRows[0].group_chat_id.trim();
      }
    }

    if (!targetChatId) {
      targetChatId = savedConfig.chatId;
    }

    if (!token || !targetChatId) {
      return res.status(400).json({
        success: false,
        message: 'សូមជ្រើសរើសសាខា ឬបញ្ចូល Telegram Group Chat ID ឱ្យបានត្រឹមត្រូវ!'
      });
    }

    if (saveConfig) {
      process.env.TELEGRAM_BOT_TOKEN = token;
      process.env.TELEGRAM_CHAT_ID = targetChatId;
      if (isLiveDB()) {
        const pool = getPool();
        await pool.query(`
          CREATE TABLE IF NOT EXISTS system_settings (
            setting_key VARCHAR(100) PRIMARY KEY,
            setting_value TEXT,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        await pool.query(`
          INSERT INTO system_settings (setting_key, setting_value)
          VALUES ('telegram_bot_token', ?), ('telegram_chat_id', ?)
          ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)
        `, [token, targetChatId]);
      }
    }

    const today = getLocalDateString();
    const checkDate = filterDate || today;

    let records = [];
    if (isLiveDB()) {
      const pool = getPool();
      let sql = `
        SELECT 
          p.id,
          p.loan_code,
          p.customer_name,
          COALESCE(l.outstanding_principal, l.principal_amount, 0.00) AS payoff_amount,
          COALESCE(l.currency, 'KHR') AS currency,
          DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS payment_date,
          COALESCE(p.promised_amount, 0.00) AS promised_amount,
          COALESCE(DATE_FORMAT(p.meeting_date, '%Y-%m-%d'), '') AS meeting_date,
          DATE_FORMAT(p.report_date, '%Y-%m-%d') AS report_date,
          p.credit_officer,
          p.solution,
          COALESCE(l.customer_phone, '') AS customer_phone,
          COALESCE(l.village, '') AS village,
          COALESCE(co.branch_name, l.branch_name, '') AS branch_name
        FROM par_records p
        LEFT JOIN loans l ON p.loan_code = l.loan_code
        LEFT JOIN credit_officers co ON p.credit_officer = co.name
        WHERE p.status = 'Open'
          AND p.payment_date <= ?
      `;
      const params = [checkDate];
      if (filterBranch && filterBranch.trim() !== '') {
        sql += ` AND (co.branch_name = ? OR l.branch_name = ?)`;
        params.push(filterBranch.trim(), filterBranch.trim());
      }
      if (filterCO && filterCO.trim() !== '') {
        sql += ` AND p.credit_officer = ?`;
        params.push(filterCO.trim());
      }
      sql += ` ORDER BY p.payment_date ASC, p.id DESC`;

      const [rows] = await pool.query(sql, params);
      records = rows;
    } else {
      records = mockDB.parRecords.filter(r => r.status === 'Open' && r.payment_date <= checkDate);
      if (filterBranch && filterBranch.trim() !== '') {
        const branchCos = mockDB.creditOfficers.filter(c => c.branch_name === filterBranch.trim()).map(c => c.name);
        records = records.filter(r => branchCos.includes(r.credit_officer));
      }
      if (filterCO && filterCO.trim() !== '') {
        records = records.filter(r => r.credit_officer === filterCO.trim());
      }
      records.sort((a, b) => (a.payment_date || '').localeCompare(b.payment_date || '') || b.id - a.id);
    }

    if (!records || records.length === 0) {
      return res.status(400).json({
        success: false,
        message: `មិនមានអតិថិជនណាដែលដល់ថ្ងៃណាត់ ឬហួសថ្ងៃណាត់បង់ប្រាក់ត្រឹមថ្ងៃទី ${checkDate} ឡើយ${filterBranch ? ` សម្រាប់សាខា ${filterBranch}` : ''}!`
      });
    }

    const totalPromised = records.reduce((sum, r) => sum + Number(r.promised_amount || 0), 0);

    const header = `📢 <b>របាយការណ៍អតិថិជនដល់ថ្ងៃណាត់ ឬហួសថ្ងៃណាត់បង់ប្រាក់ (PAR)</b>\n` +
      (filterBranch ? `🏢 សាខា៖ <b>${escapeTgHtml(filterBranch)}</b>\n` : '') +
      `📅 គិតត្រឹមថ្ងៃ៖ <b>${checkDate}</b>\n` +
      (filterCO ? `👤 មន្ត្រីឥណទាន៖ <b>${escapeTgHtml(filterCO)}</b>\n` : '') +
      `👥 ចំនួនអតិថិជនមិនទាន់បង់៖ <b>${records.length} នាក់</b>\n` +
      `💰 ទឹកប្រាក់សន្យាសរុប៖ <b>៛ ${totalPromised.toLocaleString('en-US')}</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━\n\n`;

    const items = records.map((r, idx) => {
      const pDate = r.payment_date;
      let lateTag = '';
      if (pDate < today) {
        const diffDays = Math.round((new Date(today) - new Date(pDate)) / (1000 * 60 * 60 * 24));
        lateTag = `⚠️ <b>(ហួស ${diffDays} ថ្ងៃ)</b>`;
      } else if (pDate === today) {
        lateTag = `🔔 <b>(ដល់ថ្ងៃណាត់ថ្ងៃនេះ)</b>`;
      } else {
        lateTag = `📌 (ជិតដល់ថ្ងៃណាត់)`;
      }

      const isKHR = (r.currency || 'KHR') === 'KHR';
      const sym = isKHR ? '៛ ' : '$';
      const pAmtFormatted = r.promised_amount > 0 ? `${sym}${Number(r.promised_amount).toLocaleString('en-US')}` : '-';
      const payoffFormatted = `${sym}${Number(r.payoff_amount).toLocaleString('en-US')}`;

      return `${idx + 1}️⃣ <b>${escapeTgHtml(r.customer_name)}</b> (កូដ: <code>${escapeTgHtml(r.loan_code)}</code>)\n` +
        `   • ភូមិ៖ ${escapeTgHtml(r.village || '-')}\n` +
        `   • មន្ត្រីទទួលបន្ទុក៖ <b>${escapeTgHtml(r.credit_officer)}</b>\n` +
        (r.customer_phone ? `   • ទូរស័ព្ទ៖ <code>${escapeTgHtml(r.customer_phone)}</code>\n` : '') +
        `   • ថ្ងៃណាត់បង់៖ <b>${pDate}</b> ${lateTag}\n` +
        `   • ចំនួនទឹកប្រាក់សន្យា៖ <b>${pAmtFormatted}</b>\n` +
        `   • ប្រាក់ដើមនៅជំពាក់៖ ${payoffFormatted}\n` +
        `   • ដំណោះស្រាយ៖ <i>${escapeTgHtml(r.solution || '-')}</i>\n`;
    });

    const footer = `\n━━━━━━━━━━━━━━━━━━━━\n` +
      `⚠️ <i>សូមមន្ត្រីឥណទានទទួលបន្ទុក មេត្តាជួយចុះជួប និងតាមដានការប្រមូលបំណុលឱ្យបានទាន់ពេលវេលា។ សូមអរគុណ!</i>`;

    const messages = [];
    let currentMsg = header;
    for (const item of items) {
      if ((currentMsg + item + footer).length > 3800) {
        messages.push(currentMsg);
        currentMsg = `(ត)... \n━━━━━━━━━━━━━━━━━━━━\n\n` + item;
      } else {
        currentMsg += item + `\n`;
      }
    }
    currentMsg += footer;
    messages.push(currentMsg);

    for (const msg of messages) {
      const tgRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: targetChatId,
          text: msg,
          parse_mode: 'HTML'
        })
      });

      const tgData = await tgRes.json();
      if (!tgData.ok) {
        throw new Error(tgData.description || 'Failed to send Telegram message');
      }
    }

    return res.json({
      success: true,
      count: records.length,
      message: `បានផ្ញើរបាយការណ៍អតិថិជន ${records.length} នាក់ ទៅកាន់ Telegram Group ដោយជោគជ័យ!`
    });
  } catch (err) {
    console.error('Error sending Telegram report:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// POST /api/loans - Add a new Overdue Loan (Collection)
// -------------------------------------------------------------
router.post('/loans', async (req, res) => {
  try {
    const { loanCode, village, customerName, productType, principal, daysLate, dueDate, timesLate, payoffAmount } = req.body;

    if (!loanCode || !village || !customerName) {
      return res.status(400).json({ success: false, message: 'សូមបំពេញព័ត៌មានចាំបាច់ (Missing required fields)' });
    }

    if (isLiveDB()) {
      const pool = getPool();
      await pool.query(`
        INSERT INTO loans 
        (loan_code, village, customer_name, product_type, principal_amount, days_late, due_date, times_late, payoff_amount, is_reported)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        ON DUPLICATE KEY UPDATE 
          customer_name = VALUES(customer_name),
          village = VALUES(village),
          product_type = VALUES(product_type),
          principal_amount = VALUES(principal_amount),
          days_late = VALUES(days_late),
          due_date = VALUES(due_date),
          times_late = VALUES(times_late),
          payoff_amount = VALUES(payoff_amount),
          is_reported = 0
      `, [loanCode, village, customerName, productType || '', principal || 0, daysLate || 0, dueDate || null, timesLate || '', payoffAmount || 0]);

      return res.json({ success: true, message: 'បានបញ្ចូលទិន្នន័យកម្ចីជោគជ័យ (Loan added successfully)' });
    }

    // Mock
    const existingIndex = mockDB.loans.findIndex(l => l.loan_code === loanCode);
    const newRecord = {
      id: existingIndex >= 0 ? mockDB.loans[existingIndex].id : mockDB.loans.length + 1,
      loan_code: loanCode,
      village,
      customer_name: customerName,
      product_type: productType || '',
      principal_amount: parseFloat(principal) || 0,
      days_late: parseInt(daysLate, 10) || 0,
      due_date: dueDate || '',
      times_late: timesLate || '',
      payoff_amount: parseFloat(payoffAmount) || 0,
      is_reported: 0
    };

    if (existingIndex >= 0) {
      mockDB.loans[existingIndex] = newRecord;
    } else {
      mockDB.loans.push(newRecord);
    }

    return res.json({ success: true, message: 'បានបញ្ចូលទិន្នន័យកម្ចីជោគជ័យ (Loan added successfully)' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});
// -------------------------------------------------------------
// GET /api/template/loans - Download Excel Template for Loans
// -------------------------------------------------------------
router.get('/template/loans', (req, res) => {
  try {
    const buffer = generateLoanTemplate();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Loan_PAR_Template.xlsx"');
    return res.send(buffer);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// GET /api/template/staff - Download Excel Template for Staff/CO
// -------------------------------------------------------------
router.get('/template/staff', (req, res) => {
  try {
    const buffer = generateStaffTemplate();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Staff_CO_Template.xlsx"');
    return res.send(buffer);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// Data Sanitization Helpers for Banking Imports
// -------------------------------------------------------------
function cleanNumber(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const cleaned = String(val).replace(/,/g, '').replace(/[^\d.-]/g, '');
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

function cleanDays(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : Math.round(val);
  const khMap = { '០': '0', '១': '1', '២': '2', '៣': '3', '៤': '4', '៥': '5', '៦': '6', '៧': '7', '៨': '8', '៩': '9' };
  const normalized = String(val).replace(/[០-៩]/g, ch => khMap[ch] || ch);
  const match = normalized.match(/\d+/);
  return match ? parseInt(match[0], 10) : 0;
}

function cleanDate(val) {
  if (!val) return null;
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString().split('T')[0];
  }
  const str = String(val).trim();
  // Handle Excel serial date numbers (e.g. 46238 or 46238.14)
  if (typeof val === 'number' || (/^\d+(\.\d+)?$/.test(str) && Number(str) > 20000 && Number(str) < 70000)) {
    const serial = typeof val === 'number' ? val : Number(str);
    const excelEpoch = new Date(Date.UTC(1899, 11, 30));
    const ms = Math.round(serial * 86400 * 1000);
    const d = new Date(excelEpoch.getTime() + ms);
    if (!isNaN(d.getTime())) return d.toISOString().split('T')[0];
  }
  // YYYY-MM-DD
  const m1 = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m1) return `${m1[1]}-${m1[2].padStart(2, '0')}-${m1[3].padStart(2, '0')}`;
  // DD-MM-YYYY or DD/MM/YYYY
  const m2 = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m2) return `${m2[3]}-${m2[2].padStart(2, '0')}-${m2[1].padStart(2, '0')}`;
  // MM/DD/YYYY
  const m3 = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m3) return `${m3[3]}-${m3[1].padStart(2, '0')}-${m3[2].padStart(2, '0')}`;
  // Native Date fallback
  const d = new Date(str);
  if (!isNaN(d.getTime())) return d.toISOString().split('T')[0];
  return null;
}

function normalizeProductType(val) {
  if (!val) return '';
  const s = String(val).trim();
  if (s.includes('ថ្ងៃ')) return 'ថ្ងៃ';
  if (s.includes('សប')) return 'សប្តាហ៍';
  if (s.includes('កន្លះខែ')) return 'កន្លះខែ';
  if (s.includes('ខែ')) return 'ខែ';
  return s;
}

// -------------------------------------------------------------
// POST /api/import/loans - Import Loans from Excel (.xlsx / .xls / .csv)
// -------------------------------------------------------------
router.post('/import/loans', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'សូមជ្រើសរើសឯកសារ Excel (Please select an Excel file)' });
    }

    const clearOld = req.body.clearOld === 'true' || req.body.clearOld === true;
    const rawRows = parseExcelBuffer(req.file.buffer, 'loan');

    if (!rawRows || rawRows.length === 0) {
      return res.status(400).json({ success: false, message: 'ឯកសារ Excel គ្មានទិន្នន័យទេ (Excel file is empty)' });
    }

    // Filter valid rows having at least a loan code and customer name
    const validRows = rawRows.filter(r => (r.loan_code || r.code) && (r.customer_name || r.name));
    if (validRows.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'រកមិនឃើញទិន្នន័យត្រឹមត្រូវទេ។ សូមប្រាកដថាមានជួរឈរ "លេខកូដកម្ចី" និង "ឈ្មោះអតិថិជន"'
      });
    }

    // Sort imported PAR rows by days_late ascending (fewest days late at the top)
    validRows.sort((a, b) => cleanDays(a.days_late) - cleanDays(b.days_late));

    // -----------------------------------------------------------
    // Auto-detect branch from staff list, loan codes, Excel rows, or villages
    // -----------------------------------------------------------
    const BRANCH_PREFIX_MAP = {
      'KTR': 'កំពង់ត្រាច',
      'KPT': 'កំពង់ត្រាច',
      'AKC': 'អង្គរជ័យ',
      'ACY': 'អង្គរជ័យ',
      'AC': 'អង្គរជ័យ',
      'AJ': 'អង្គរជ័យ',
      'ANG': 'អង្គរជ័យ'
    };

    const officerToBranch = {};
    const allStaffBranches = new Set();
    const branchNamesInDb = new Set();

    if (isLiveDB()) {
      const pool = getPool();
      const [coRows] = await pool.query(
        'SELECT name, branch_name FROM credit_officers WHERE branch_name IS NOT NULL AND TRIM(branch_name) != ""'
      );
      coRows.forEach(co => {
        if (co.name && co.branch_name) {
          const rawName = co.name.trim();
          const normName = normalizeKhmer(co.name);
          const bName = co.branch_name.trim();
          officerToBranch[rawName] = bName;
          officerToBranch[normName] = bName;
          allStaffBranches.add(bName);
          branchNamesInDb.add(bName);
        }
      });

      const [loanBranchRows] = await pool.query(
        'SELECT DISTINCT branch_name FROM loans WHERE branch_name IS NOT NULL AND TRIM(branch_name) != ""'
      );
      loanBranchRows.forEach(r => {
        if (r.branch_name) branchNamesInDb.add(r.branch_name.trim());
      });
    } else {
      mockDB.creditOfficers.forEach(co => {
        if (co.name && co.branch_name) {
          const rawName = co.name.trim();
          const normName = normalizeKhmer(co.name);
          const bName = co.branch_name.trim();
          officerToBranch[rawName] = bName;
          officerToBranch[normName] = bName;
          allStaffBranches.add(bName);
          branchNamesInDb.add(bName);
        }
      });
    }

    const autoDetectedBranchesSet = new Set();

    // 1. If explicit branch passed in body (e.g. from dropdown), use it
    const explicitBranch = req.body.branchName && String(req.body.branchName).trim() && req.body.branchName !== 'auto'
      ? String(req.body.branchName).trim()
      : null;

    if (explicitBranch) {
      autoDetectedBranchesSet.add(explicitBranch);
    } else {
      // 2. Check if row itself contains branch_name
      validRows.forEach(row => {
        if (row.branch_name && String(row.branch_name).trim()) {
          autoDetectedBranchesSet.add(String(row.branch_name).trim());
        }
      });

      // 3. Check if row's credit_officer matches a branch in staff list (with normalized Khmer)
      if (autoDetectedBranchesSet.size === 0) {
        validRows.forEach(row => {
          if (row.credit_officer) {
            const rawCo = String(row.credit_officer).trim();
            const normCo = normalizeKhmer(rawCo);
            if (officerToBranch[normCo]) {
              autoDetectedBranchesSet.add(officerToBranch[normCo]);
            } else if (officerToBranch[rawCo]) {
              autoDetectedBranchesSet.add(officerToBranch[rawCo]);
            }
          }
        });
      }

      // 4. Check loan_code prefixes (e.g. KTR-00229 -> KTR -> កំពង់ត្រាច)
      if (autoDetectedBranchesSet.size === 0) {
        validRows.forEach(row => {
          const code = String(row.loan_code || row.code || '').trim().toUpperCase();
          const prefixMatch = code.match(/^([A-Z0-9]+)[-_]/);
          if (prefixMatch && prefixMatch[1]) {
            const pfx = prefixMatch[1];
            if (BRANCH_PREFIX_MAP[pfx]) {
              autoDetectedBranchesSet.add(BRANCH_PREFIX_MAP[pfx]);
            }
          }
        });
      }

      // 5. Check original filename or sheet name for branch keywords
      if (autoDetectedBranchesSet.size === 0) {
        const fileOrSheet = ((req.file.originalname || '') + ' ' + (rawRows.sheetName || '')).toLowerCase();
        for (const b of branchNamesInDb) {
          if (fileOrSheet.includes(b.toLowerCase())) {
            autoDetectedBranchesSet.add(b);
            break;
          }
        }
        if (autoDetectedBranchesSet.size === 0) {
          if (fileOrSheet.includes('kampong') || fileOrSheet.includes('ktr') || fileOrSheet.includes('trach')) {
            autoDetectedBranchesSet.add('កំពង់ត្រាច');
          } else if (fileOrSheet.includes('angkor') || fileOrSheet.includes('akc') || fileOrSheet.includes('chey')) {
            autoDetectedBranchesSet.add('អង្គរជ័យ');
          }
        }
      }

      // 6. Check villages from the file matching existing loans in DB
      if (autoDetectedBranchesSet.size === 0 && isLiveDB()) {
        const pool = getPool();
        const sampleVillages = validRows
          .map(r => r.village ? String(r.village).trim() : '')
          .filter(v => v && v !== 'មិនស្គាល់ (Unknown)')
          .slice(0, 20);

        if (sampleVillages.length > 0) {
          const [vRows] = await pool.query(
            'SELECT branch_name, COUNT(*) as cnt FROM loans WHERE village IN (?) AND branch_name IS NOT NULL AND branch_name != "" GROUP BY branch_name ORDER BY cnt DESC LIMIT 1',
            [sampleVillages]
          );
          if (vRows.length > 0 && vRows[0].branch_name) {
            autoDetectedBranchesSet.add(vRows[0].branch_name);
          }
        }
      }

      // 7. Fallback: if only 1 branch exists in staff list, default to it
      if (autoDetectedBranchesSet.size === 0 && allStaffBranches.size === 1) {
        autoDetectedBranchesSet.add([...allStaffBranches][0]);
      }
    }

    const detectedBranches = [...autoDetectedBranchesSet];
    const targetBranch = explicitBranch || (detectedBranches.length > 0 ? detectedBranches[0] : null);

    if (isLiveDB()) {
      const pool = getPool();
      const connection = await pool.getConnection();

      try {
        await connection.beginTransaction();

        // If clearOld requested: delete existing loans and par records for target branch(es) ONLY
        if (clearOld) {
          if (detectedBranches.length === 0) {
            // Safety guard: cannot determine branch to clear! Refuse blind delete to protect other branches!
            await connection.rollback();
            connection.release();
            return res.status(400).json({
              success: false,
              message: 'ប្រព័ន្ធមិនអាចស្គាល់ឈ្មោះសាខាសម្រាប់ទិន្នន័យនេះបានទេ។ ដើម្បីកុំឱ្យច្រឡំលុបទិន្នន័យរបស់សាខាផ្សេង សូមជ្រើសរើសសាខាផ្ទាល់ ឬពិនិត្យឯកសារ Excel!'
            });
          }

          for (const b of detectedBranches) {
            if (!b) continue;
            // Delete loans for this branch ONLY (PAR reports history is strictly preserved!)
            await connection.query(`
              DELETE FROM loans 
              WHERE branch_name = ? 
                 OR credit_officer IN (SELECT name FROM credit_officers WHERE branch_name = ?);
            `, [b, b]);
          }
        }

        // Bulk Upsert (23-Column Standard Schema + Auto Branch Attribution, sorted by days_late ASC)
        let insertedCount = 0;
        for (const row of validRows) {
          const no = insertedCount + 1;
          const loanCode = String(row.loan_code || row.code).trim();
          const customerName = String(row.customer_name || row.name).trim();
          const village = row.village ? String(row.village).trim() : 'មិនស្គាល់ (Unknown)';
          const coName = row.credit_officer ? String(row.credit_officer).trim() : '';

          const pfxMatch = loanCode.toUpperCase().match(/^([A-Z0-9]+)[-_]/);
          const branchByPfx = pfxMatch && pfxMatch[1] ? BRANCH_PREFIX_MAP[pfxMatch[1]] : null;

          const assignedBranch = (row.branch_name ? String(row.branch_name).trim() : '')
            || (coName ? (officerToBranch[normalizeKhmer(coName)] || officerToBranch[coName]) : '')
            || branchByPfx
            || targetBranch
            || (detectedBranches.length > 0 ? detectedBranches[0] : null);

          const customerCode = row.customer_code ? String(row.customer_code).trim() : null;
          const guarantor = row.guarantor ? String(row.guarantor).trim() : null;
          const customerPhone = row.customer_phone ? String(row.customer_phone).trim() : null;
          const productType = normalizeProductType(row.product_type);
          const loanCycle = row.loan_cycle ? String(row.loan_cycle).trim() : null;
          const currency = row.currency ? String(row.currency).trim().toUpperCase() : 'KHR';
          
          const disbursementDate = cleanDate(row.disbursement_date);
          const maturityDate = cleanDate(row.maturity_date || row.due_date);
          const dueDate = cleanDate(row.due_date || row.maturity_date);
          
          const principalDue = cleanNumber(row.principal_due);
          const interestDue = cleanNumber(row.interest_due);
          const operationFeeDue = cleanNumber(row.operation_fee_due);
          const amountDue = cleanNumber(row.amount_due);
          const penaltyAmount = cleanNumber(row.penalty_amount);
          
          const overduePeriod = row.overdue_period ? String(row.overdue_period).trim() : (row.times_late ? String(row.times_late).trim() : null);
          const timesLate = row.times_late ? String(row.times_late).trim() : (row.overdue_period ? String(row.overdue_period).trim() : '');
          const daysLate = cleanDays(row.days_late);
          
          const creditOfficer = row.credit_officer ? String(row.credit_officer).trim() : null;
          const lastPaymentDate = cleanDate(row.last_payment_date);
          const outstandingPrincipal = cleanNumber(row.outstanding_principal || row.principal_amount);
          const principal = cleanNumber(row.principal_amount || row.outstanding_principal);
          const payoffAmount = cleanNumber(row.payoff_amount);
          const remark = row.remark ? String(row.remark).trim() : null;
          const isReported = (remark === '1' || remark === 1) ? 1 : 0;

          await connection.query(`
            INSERT INTO loans 
            (
              no, loan_code, village, branch_name, customer_code, customer_name, guarantor, customer_phone,
              product_type, loan_cycle, currency, disbursement_date, maturity_date, due_date,
              principal_due, interest_due, operation_fee_due, amount_due, penalty_amount,
              overdue_period, times_late, days_late, credit_officer, last_payment_date,
              outstanding_principal, principal_amount, payoff_amount, remark, is_reported
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE 
              no = COALESCE(VALUES(no), no),
              village = VALUES(village),
              branch_name = COALESCE(VALUES(branch_name), branch_name),
              customer_code = VALUES(customer_code),
              customer_name = VALUES(customer_name),
              guarantor = VALUES(guarantor),
              customer_phone = VALUES(customer_phone),
              product_type = VALUES(product_type),
              loan_cycle = VALUES(loan_cycle),
              currency = VALUES(currency),
              disbursement_date = VALUES(disbursement_date),
              maturity_date = VALUES(maturity_date),
              due_date = VALUES(due_date),
              principal_due = VALUES(principal_due),
              interest_due = VALUES(interest_due),
              operation_fee_due = VALUES(operation_fee_due),
              amount_due = VALUES(amount_due),
              penalty_amount = VALUES(penalty_amount),
              overdue_period = VALUES(overdue_period),
              times_late = VALUES(times_late),
              days_late = VALUES(days_late),
              credit_officer = VALUES(credit_officer),
              last_payment_date = VALUES(last_payment_date),
              outstanding_principal = VALUES(outstanding_principal),
              principal_amount = VALUES(principal_amount),
              payoff_amount = VALUES(payoff_amount),
              remark = VALUES(remark),
              is_reported = VALUES(is_reported)
          `, [
            no, loanCode, village, assignedBranch, customerCode, customerName, guarantor, customerPhone,
            productType, loanCycle, currency, disbursementDate, maturityDate, dueDate,
            principalDue, interestDue, operationFeeDue, amountDue, penaltyAmount,
            overduePeriod, timesLate, daysLate, creditOfficer, lastPaymentDate,
            outstandingPrincipal, principal, payoffAmount, remark, isReported
          ]);

          insertedCount++;
        }

        // Insert unique villages once
        const uniqueVillages = new Set();
        validRows.forEach(r => {
          if (r.village && r.village !== 'មិនស្គាល់ (Unknown)') {
            uniqueVillages.add(String(r.village).trim());
          }
        });
        for (const v of uniqueVillages) {
          await connection.query(`
            INSERT INTO villages (name) VALUES (?) ON DUPLICATE KEY UPDATE name = VALUES(name)
          `, [v]);
        }

        // Cross-check sync with par_records so resolved loans don't reset to pending
        await connection.query(`
          UPDATE loans l 
          INNER JOIN par_records p ON l.loan_code = p.loan_code 
          SET l.is_reported = 1, l.last_reported_date = p.report_date
        `);

        await connection.commit();
        connection.release();

        const branchNotice = detectedBranches.length > 0 ? detectedBranches.join(', ') : (targetBranch || '');
        const clearMsg = clearOld && branchNotice 
          ? ` (បានសម្អាតទិន្នន័យចាស់ក្នុងសាខា ${branchNotice} ដោយរក្សាទុកសាខាផ្សេងៗដដែល)` 
          : '';

        return res.json({
          success: true,
          count: insertedCount,
          detectedBranches: detectedBranches,
          targetBranch: targetBranch,
          sheetName: rawRows.sheetName || 'Collection',
          matchedHeaders: rawRows.matchedHeaders || [],
          unmappedColumns: rawRows.unmappedColumns || [],
          missingHeaders: rawRows.missingHeaders || [],
          message: `បាននាំចូលកម្ចីចំនួន ${insertedCount} ជោគជ័យ${branchNotice ? ` សម្រាប់សាខា ${branchNotice}` : ''}${clearMsg}!`
        });
      } catch (dbErr) {
        await connection.rollback();
        connection.release();
        throw dbErr;
      }
    }

    // Mock Mode
    if (clearOld) {
      if (detectedBranches.length > 0) {
        mockDB.loans = mockDB.loans.filter(l => !detectedBranches.includes(l.branch_name));
      } else {
        return res.status(400).json({
          success: false,
          message: 'ប្រព័ន្ធមិនអាចស្គាល់ឈ្មោះសាខាសម្រាប់ទិន្នន័យនេះបានទេ។ ដើម្បីកុំឱ្យច្រឡំលុបទិន្នន័យរបស់សាខាផ្សេង សូមជ្រើសរើសសាខាផ្ទាល់ ឬពិនិត្យឯកសារ Excel!'
        });
      }
    }

    let mockCount = 0;
    validRows.forEach(row => {
      const loanCode = String(row.loan_code || row.code).trim();
      const existingIdx = mockDB.loans.findIndex(l => l.loan_code === loanCode);
      const coName = row.credit_officer ? String(row.credit_officer).trim() : '';
      const pfxMatch = loanCode.toUpperCase().match(/^([A-Z0-9]+)[-_]/);
      const branchByPfx = pfxMatch && pfxMatch[1] ? BRANCH_PREFIX_MAP[pfxMatch[1]] : null;
      const assignedBranch = (row.branch_name ? String(row.branch_name).trim() : '')
        || (coName ? (officerToBranch[normalizeKhmer(coName)] || officerToBranch[coName]) : '')
        || branchByPfx
        || targetBranch
        || (detectedBranches.length > 0 ? detectedBranches[0] : '');

      const loanObj = {
        id: existingIdx >= 0 ? mockDB.loans[existingIdx].id : mockDB.loans.length + 1,
        no: mockCount + 1,
        loan_code: loanCode,
        village: row.village ? String(row.village).trim() : 'មិនស្គាល់',
        branch_name: assignedBranch,
        customer_code: row.customer_code ? String(row.customer_code).trim() : '',
        customer_name: String(row.customer_name || row.name).trim(),
        guarantor: row.guarantor ? String(row.guarantor).trim() : '',
        product_type: normalizeProductType(row.product_type),
        loan_cycle: row.loan_cycle ? String(row.loan_cycle).trim() : '',
        currency: row.currency ? String(row.currency).trim().toUpperCase() : 'KHR',
        disbursement_date: cleanDate(row.disbursement_date),
        maturity_date: cleanDate(row.maturity_date || row.due_date),
        due_date: cleanDate(row.due_date || row.maturity_date) || '',
        principal_due: cleanNumber(row.principal_due),
        interest_due: cleanNumber(row.interest_due),
        operation_fee_due: cleanNumber(row.operation_fee_due),
        amount_due: cleanNumber(row.amount_due),
        penalty_amount: cleanNumber(row.penalty_amount),
        overdue_period: row.overdue_period ? String(row.overdue_period).trim() : '',
        times_late: row.times_late ? String(row.times_late).trim() : (row.overdue_period ? String(row.overdue_period).trim() : ''),
        days_late: cleanDays(row.days_late),
        credit_officer: row.credit_officer ? String(row.credit_officer).trim() : '',
        last_payment_date: cleanDate(row.last_payment_date),
        outstanding_principal: cleanNumber(row.outstanding_principal || row.principal_amount),
        principal_amount: cleanNumber(row.principal_amount || row.outstanding_principal),
        payoff_amount: cleanNumber(row.payoff_amount),
        customer_phone: row.customer_phone ? String(row.customer_phone).trim() : '',
        remark: row.remark ? String(row.remark).trim() : '',
        is_reported: (row.remark === '1' || row.remark === 1) ? 1 : 0
      };

      if (existingIdx >= 0) {
        mockDB.loans[existingIdx] = loanObj;
      } else {
        mockDB.loans.push(loanObj);
      }
      mockCount++;
    });

    return res.json({
      success: true,
      count: mockCount,
      sheetName: rawRows.sheetName || 'Collection',
      matchedHeaders: rawRows.matchedHeaders || [],
      unmappedColumns: rawRows.unmappedColumns || [],
      missingHeaders: rawRows.missingHeaders || [],
      message: `បាននាំចូលកម្ចីចំនួន ${mockCount} ជោគជ័យ (Demo Mode)!`
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// POST /api/import/staff - Import Staff / Credit Officers from Excel
// -------------------------------------------------------------
router.post('/import/staff', upload.single('file'), async (req, res) => {
  try {
    if (!requireAdminAuth(req, res)) return;

    if (!req.file) {
      return res.status(400).json({ success: false, message: 'សូមជ្រើសរើសឯកសារ Excel បុគ្គលិក' });
    }

    const clearOld = req.body.clearOld === 'true' || req.body.clearOld === true;
    const rawRows = parseExcelBuffer(req.file.buffer, 'staff');

    if (!rawRows || rawRows.length === 0) {
      return res.status(400).json({ success: false, message: 'ឯកសារ Excel គ្មានទិន្នន័យទេ' });
    }

    const validRows = rawRows.filter(r => r.name && String(r.name).trim() !== '');
    if (validRows.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'រកមិនឃើញទិន្នន័យត្រឹមត្រូវទេ។ សូមប្រាកដថាមានជួរឈរ "ឈ្មោះមន្ត្រីឥណទាន" ឬ "name"'
      });
    }

    if (isLiveDB()) {
      const pool = getPool();
      const connection = await pool.getConnection();

      try {
        await connection.beginTransaction();

        if (clearOld) {
          // Preserve Admin accounts so Admin cannot accidentally lock themselves out
          await connection.query("DELETE FROM credit_officers WHERE LOWER(COALESCE(position, '')) NOT LIKE '%admin%';");
        }

        const [existingStaffRows] = await connection.query('SELECT id, name, staff_code, passcode FROM credit_officers');
        const existingByName = new Map(existingStaffRows.map(r => [String(r.name).trim().toLowerCase(), r]));
        const usedCodes = existingStaffRows.map(r => r.staff_code).filter(Boolean);

        let insertedCount = 0;
        for (const row of validRows) {
          const name = String(row.name).trim();
          const position = row.position ? String(row.position).trim() : 'Credit Officer';
          const branchName = row.branch_name ? String(row.branch_name).trim() : '';
          const groupChatId = row.group_chat_id ? String(row.group_chat_id).trim() : '';
          const phone = row.phone ? String(row.phone).trim() : '';
          const status = (row.status && row.status.toLowerCase() === 'inactive') ? 'inactive' : 'active';

          const existing = existingByName.get(name.toLowerCase());
          let staffCode = row.staff_code ? String(row.staff_code).trim() : (existing?.staff_code || '');
          if (!staffCode) {
            staffCode = generateNextStaffCode(usedCodes);
          }
          usedCodes.push(staffCode);

          const passcode = (row.passcode && String(row.passcode).trim() !== '')
            ? String(row.passcode).trim()
            : buildStaffPasscode(branchName, staffCode, position);

          await connection.query(`
            INSERT INTO credit_officers (staff_code, name, position, branch_name, passcode, group_chat_id, phone, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE 
              staff_code = VALUES(staff_code),
              position = VALUES(position),
              branch_name = VALUES(branch_name),
              passcode = VALUES(passcode),
              group_chat_id = VALUES(group_chat_id),
              phone = VALUES(phone),
              status = VALUES(status)
          `, [staffCode, name, position, branchName, passcode, groupChatId, phone, status]);

          insertedCount++;
        }

        await connection.commit();
        connection.release();

        return res.json({
          success: true,
          count: insertedCount,
          sheetName: rawRows.sheetName || 'Staff_List',
          matchedHeaders: rawRows.matchedHeaders || [],
          unmappedColumns: rawRows.unmappedColumns || [],
          missingHeaders: rawRows.missingHeaders || [],
          message: `បាននាំចូលបុគ្គលិកចំនួន ${insertedCount} នាក់ជោគជ័យទៅក្នុង TiDB (បង្កើតលេខកូដ និងលេខសំងាត់ស្វ័យប្រវត្តិ)!`
        });
      } catch (dbErr) {
        await connection.rollback();
        connection.release();
        throw dbErr;
      }
    }

    // Mock Mode
    if (clearOld) {
      mockDB.creditOfficers = mockDB.creditOfficers.filter(c => resolveCanonicalRole(c.position) === 'Admin');
    }

    const usedMockCodes = mockDB.creditOfficers.map(c => c.staff_code).filter(Boolean);
    let mockCount = 0;
    validRows.forEach(row => {
      const name = String(row.name).trim();
      const position = row.position ? String(row.position).trim() : 'Credit Officer';
      const branchName = row.branch_name ? String(row.branch_name).trim() : '';
      const existingIdx = mockDB.creditOfficers.findIndex(c => c.name === name);
      let staffCode = row.staff_code
        ? String(row.staff_code).trim()
        : (existingIdx >= 0 ? mockDB.creditOfficers[existingIdx].staff_code : '');
      if (!staffCode) {
        staffCode = generateNextStaffCode(usedMockCodes);
      }
      usedMockCodes.push(staffCode);
      const passcode = (row.passcode && String(row.passcode).trim() !== '')
        ? String(row.passcode).trim()
        : buildStaffPasscode(branchName, staffCode, position);

      const coObj = {
        id: existingIdx >= 0 ? mockDB.creditOfficers[existingIdx].id : mockDB.creditOfficers.length + 1,
        staff_code: staffCode,
        name,
        position,
        branch_name: branchName,
        passcode,
        group_chat_id: row.group_chat_id ? String(row.group_chat_id).trim() : '',
        phone: row.phone ? String(row.phone).trim() : '',
        status: (row.status && row.status.toLowerCase() === 'inactive') ? 'inactive' : 'active'
      };

      if (existingIdx >= 0) {
        mockDB.creditOfficers[existingIdx] = coObj;
      } else {
        mockDB.creditOfficers.push(coObj);
      }
      mockCount++;
    });

    return res.json({
      success: true,
      count: mockCount,
      sheetName: rawRows.sheetName || 'Staff_List',
      matchedHeaders: rawRows.matchedHeaders || [],
      unmappedColumns: rawRows.unmappedColumns || [],
      missingHeaders: rawRows.missingHeaders || [],
      message: `បាននាំចូលបុគ្គលិកចំនួន ${mockCount} នាក់ជោគជ័យ!`
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// GET /api/staff - Fetch All Staff Members
// Note: staff_code & passcode are ONLY returned to authenticated Admin
// -------------------------------------------------------------
router.get('/staff', async (req, res) => {
  try {
    const authUser = extractAuthUser(req);
    const isAdmin = !!(authUser && authUser.role === 'Admin');

    if (isLiveDB()) {
      const pool = getPool();
      const selectCols = isAdmin
        ? 'id, staff_code, name, position, branch_name, passcode, group_chat_id, phone, status, created_at'
        : 'id, name, position, branch_name, group_chat_id, phone, status, created_at';
      const orderBy = isAdmin ? 'ORDER BY staff_code ASC, id ASC' : 'ORDER BY id ASC';
      const [rows] = await pool.query(`
        SELECT ${selectCols}
        FROM credit_officers 
        ${orderBy}
      `);
      return res.json({ success: true, isAdminView: isAdmin, data: rows });
    }

    const safeData = mockDB.creditOfficers.map(row => sanitizeStaffRow(row, isAdmin));
    return res.json({ success: true, isAdminView: isAdmin, data: safeData });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// POST /api/staff/sync-from-loans - Sync Officers from Loans to Staff Directory
// -------------------------------------------------------------
router.post('/staff/sync-from-loans', async (req, res) => {
  try {
    if (!requireAdminAuth(req, res)) return;
    const defaultChatId = process.env.TELEGRAM_CHAT_ID || '-1004430749451';

    if (isLiveDB()) {
      const pool = getPool();
      const [officers] = await pool.query(`
        SELECT DISTINCT credit_officer, MAX(branch_name) AS branch_name
        FROM loans 
        WHERE credit_officer IS NOT NULL AND TRIM(credit_officer) != ''
        GROUP BY credit_officer
      `);
      const [existingCodesRows] = await pool.query('SELECT staff_code FROM credit_officers WHERE staff_code IS NOT NULL');
      const usedCodes = existingCodesRows.map(r => r.staff_code).filter(Boolean);

      let addedCount = 0;
      for (const row of officers) {
        const name = String(row.credit_officer).trim();
        const branchName = (row.branch_name && String(row.branch_name).trim()) || 'អង្គរជ័យ';
        const [existing] = await pool.query('SELECT id FROM credit_officers WHERE name = ?', [name]);
        if (existing.length === 0) {
          const staffCode = generateNextStaffCode(usedCodes);
          usedCodes.push(staffCode);
          const passcode = buildStaffPasscode(branchName, staffCode, 'Credit Officer');
          await pool.query(`
            INSERT INTO credit_officers (staff_code, name, position, branch_name, passcode, group_chat_id, status)
            VALUES (?, ?, 'Credit Officer', ?, ?, ?, 'active')
          `, [staffCode, name, branchName, passcode, defaultChatId]);
          addedCount++;
        }
      }

      return res.json({
        success: true,
        addedCount,
        message: addedCount > 0 
          ? `បានទាញ និងបញ្ចូលមន្ត្រីឥណទានថ្មីចំនួន ${addedCount} នាក់ ពីទិន្នន័យកម្ចី!`
          : 'មន្ត្រីឥណទានទាំងអស់មានស្រាប់ក្នុងបញ្ជីរួចរាល់ហើយ!'
      });
    }

    // Mock Mode
    const officerNames = [...new Set(mockDB.loans.map(l => l.credit_officer).filter(Boolean))];
    const usedMockCodes = mockDB.creditOfficers.map(c => c.staff_code).filter(Boolean);
    let addedCount = 0;
    officerNames.forEach(name => {
      if (!mockDB.creditOfficers.some(c => c.name === name)) {
        const staffCode = generateNextStaffCode(usedMockCodes);
        usedMockCodes.push(staffCode);
        const branchName = 'អង្គរជ័យ';
        mockDB.creditOfficers.push({
          id: Date.now() + Math.random(),
          staff_code: staffCode,
          name,
          position: 'Credit Officer',
          branch_name: branchName,
          passcode: buildStaffPasscode(branchName, staffCode, 'Credit Officer'),
          group_chat_id: defaultChatId,
          phone: '',
          status: 'active'
        });
        addedCount++;
      }
    });

    return res.json({
      success: true,
      addedCount,
      message: addedCount > 0 
        ? `បានទាញ និងបញ្ចូលមន្ត្រីឥណទានថ្មីចំនួន ${addedCount} នាក់ ពីទិន្នន័យកម្ចី!`
        : 'មន្ត្រីឥណទានទាំងអស់មានស្រាប់ក្នុងបញ្ជីរួចរាល់ហើយ!'
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// POST /api/staff - Add or Update a Single Staff Member / Credit Officer
// -------------------------------------------------------------
router.post('/staff', async (req, res) => {
  try {
    if (!requireAdminAuth(req, res)) return;
    const { id, staffCode, name, position, branchName, passcode, groupChatId, phone } = req.body;

    if (!name || String(name).trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'សូមបញ្ចូលឈ្មោះមន្ត្រីឥណទាន (Staff Name is required)'
      });
    }

    const trimmedName = String(name).trim();
    const pos = position && String(position).trim() !== '' ? String(position).trim() : 'Credit Officer';
    const branch = branchName ? String(branchName).trim() : '';
    const chatId = groupChatId ? String(groupChatId).trim() : '';
    const ph = phone ? String(phone).trim() : '';
    let finalCode = staffCode ? String(staffCode).trim() : '';

    if (isLiveDB()) {
      const pool = getPool();

      if (id) {
        if (!finalCode) {
          const [curRows] = await pool.query('SELECT staff_code FROM credit_officers WHERE id = ? LIMIT 1', [id]);
          finalCode = curRows[0]?.staff_code || '';
        }
        if (!finalCode) {
          const [allCodes] = await pool.query('SELECT staff_code FROM credit_officers WHERE staff_code IS NOT NULL');
          finalCode = generateNextStaffCode(allCodes.map(r => r.staff_code));
        }

        const finalPasscode = (passcode && String(passcode).trim() !== '')
          ? String(passcode).trim()
          : buildStaffPasscode(branch, finalCode, pos);

        await pool.query(`
          UPDATE credit_officers 
          SET staff_code = ?, name = ?, position = ?, branch_name = ?, passcode = ?, group_chat_id = ?, phone = ?, status = 'active'
          WHERE id = ?
        `, [finalCode, trimmedName, pos, branch, finalPasscode, chatId, ph, id]);

        return res.json({
          success: true,
          staff_code: finalCode,
          passcode: finalPasscode,
          message: `បានកែប្រែព័ត៌មាន "${trimmedName}" ដោយជោគជ័យ! (លេខសំងាត់៖ ${finalPasscode})`
        });
      }

      if (!finalCode) {
        const [existingByName] = await pool.query('SELECT staff_code FROM credit_officers WHERE name = ? LIMIT 1', [trimmedName]);
        finalCode = existingByName[0]?.staff_code || '';
      }
      if (!finalCode) {
        const [allCodes] = await pool.query('SELECT staff_code FROM credit_officers WHERE staff_code IS NOT NULL');
        finalCode = generateNextStaffCode(allCodes.map(r => r.staff_code));
      }

      const finalPasscode = (passcode && String(passcode).trim() !== '')
        ? String(passcode).trim()
        : buildStaffPasscode(branch, finalCode, pos);

      const [result] = await pool.query(`
        INSERT INTO credit_officers (staff_code, name, position, branch_name, passcode, group_chat_id, phone, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'active')
        ON DUPLICATE KEY UPDATE 
          staff_code = VALUES(staff_code),
          position = VALUES(position),
          branch_name = VALUES(branch_name),
          passcode = VALUES(passcode),
          group_chat_id = VALUES(group_chat_id),
          phone = VALUES(phone),
          status = 'active'
      `, [finalCode, trimmedName, pos, branch, finalPasscode, chatId, ph]);

      return res.json({
        success: true,
        id: result.insertId,
        staff_code: finalCode,
        passcode: finalPasscode,
        message: `បានបញ្ចូលមន្ត្រីឥណទាន "${trimmedName}" ដោយជោគជ័យ! (លេខសំងាត់៖ ${finalPasscode})`
      });
    }

    // Mock Mode
    const existingMockCodes = mockDB.creditOfficers.map(c => c.staff_code).filter(Boolean);
    if (id) {
      const idx = mockDB.creditOfficers.findIndex(c => String(c.id) === String(id));
      if (!finalCode && idx >= 0) finalCode = mockDB.creditOfficers[idx].staff_code || '';
      if (!finalCode) finalCode = generateNextStaffCode(existingMockCodes);
      const finalPasscode = (passcode && String(passcode).trim() !== '')
        ? String(passcode).trim()
        : buildStaffPasscode(branch, finalCode, pos);
      if (idx >= 0) {
        mockDB.creditOfficers[idx] = {
          ...mockDB.creditOfficers[idx],
          staff_code: finalCode,
          name: trimmedName,
          position: pos,
          branch_name: branch,
          passcode: finalPasscode,
          group_chat_id: chatId,
          phone: ph,
          status: 'active'
        };
      }
      return res.json({
        success: true,
        staff_code: finalCode,
        passcode: finalPasscode,
        message: `បានកែប្រែព័ត៌មាន "${trimmedName}" ដោយជោគជ័យ! (លេខសំងាត់៖ ${finalPasscode})`
      });
    }

    const existingIdx = mockDB.creditOfficers.findIndex(c => c.name.toLowerCase() === trimmedName.toLowerCase());
    if (!finalCode && existingIdx >= 0) finalCode = mockDB.creditOfficers[existingIdx].staff_code || '';
    if (!finalCode) finalCode = generateNextStaffCode(existingMockCodes);
    const finalPasscode = (passcode && String(passcode).trim() !== '')
      ? String(passcode).trim()
      : buildStaffPasscode(branch, finalCode, pos);

    const newId = existingIdx >= 0 ? mockDB.creditOfficers[existingIdx].id : Date.now();
    const coObj = {
      id: newId,
      staff_code: finalCode,
      name: trimmedName,
      position: pos,
      branch_name: branch,
      passcode: finalPasscode,
      group_chat_id: chatId,
      phone: ph,
      status: 'active'
    };

    if (existingIdx >= 0) {
      mockDB.creditOfficers[existingIdx] = coObj;
    } else {
      mockDB.creditOfficers.push(coObj);
    }

    return res.json({
      success: true,
      id: newId,
      staff_code: finalCode,
      passcode: finalPasscode,
      message: `បានបញ្ចូលមន្ត្រីឥណទាន "${trimmedName}" ដោយជោគជ័យ! (លេខសំងាត់៖ ${finalPasscode})`
    });
  } catch (err) {
    console.error('Error saving staff:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// PUT /api/staff/:id - Update Staff Member
// -------------------------------------------------------------
router.put('/staff/:id', async (req, res) => {
  if (!requireAdminAuth(req, res)) return;
  req.body.id = req.params.id;
  try {
    const { id, staffCode, name, position, branchName, passcode, groupChatId, phone } = req.body;

    if (!name || String(name).trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'សូមបញ្ចូលឈ្មោះមន្ត្រីឥណទាន (Staff Name is required)'
      });
    }

    const trimmedName = String(name).trim();
    const pos = position && String(position).trim() !== '' ? String(position).trim() : 'Credit Officer';
    const branch = branchName ? String(branchName).trim() : '';
    const chatId = groupChatId ? String(groupChatId).trim() : '';
    const ph = phone ? String(phone).trim() : '';
    let finalCode = staffCode ? String(staffCode).trim() : '';

    if (isLiveDB()) {
      const pool = getPool();
      if (!finalCode) {
        const [curRows] = await pool.query('SELECT staff_code FROM credit_officers WHERE id = ? LIMIT 1', [id]);
        finalCode = curRows[0]?.staff_code || '';
      }
      if (!finalCode) {
        const [allCodes] = await pool.query('SELECT staff_code FROM credit_officers WHERE staff_code IS NOT NULL');
        finalCode = generateNextStaffCode(allCodes.map(r => r.staff_code));
      }
      const finalPasscode = (passcode && String(passcode).trim() !== '')
        ? String(passcode).trim()
        : buildStaffPasscode(branch, finalCode, pos);

      await pool.query(`
        UPDATE credit_officers 
        SET staff_code = ?, name = ?, position = ?, branch_name = ?, passcode = ?, group_chat_id = ?, phone = ?, status = 'active'
        WHERE id = ?
      `, [finalCode, trimmedName, pos, branch, finalPasscode, chatId, ph, id]);

      return res.json({
        success: true,
        staff_code: finalCode,
        passcode: finalPasscode,
        message: `បានកែប្រែព័ត៌មាន "${trimmedName}" ដោយជោគជ័យ!`
      });
    }

    // Mock Mode
    const idx = mockDB.creditOfficers.findIndex(c => String(c.id) === String(id));
    if (!finalCode && idx >= 0) finalCode = mockDB.creditOfficers[idx].staff_code || '';
    if (!finalCode) finalCode = generateNextStaffCode(mockDB.creditOfficers.map(c => c.staff_code).filter(Boolean));
    const finalPasscode = (passcode && String(passcode).trim() !== '')
      ? String(passcode).trim()
      : buildStaffPasscode(branch, finalCode, pos);

    if (idx >= 0) {
      mockDB.creditOfficers[idx] = {
        ...mockDB.creditOfficers[idx],
        staff_code: finalCode,
        name: trimmedName,
        position: pos,
        branch_name: branch,
        passcode: finalPasscode,
        group_chat_id: chatId,
        phone: ph,
        status: 'active'
      };
    }
    return res.json({
      success: true,
      staff_code: finalCode,
      passcode: finalPasscode,
      message: `បានកែប្រែព័ត៌មាន "${trimmedName}" ដោយជោគជ័យ!`
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// DELETE /api/staff/:id - Delete a Staff Member
// -------------------------------------------------------------
router.delete('/staff/:id', async (req, res) => {
  try {
    if (!requireAdminAuth(req, res)) return;
    const staffId = req.params.id;
    if (isLiveDB()) {
      const pool = getPool();
      const [targetRows] = await pool.query('SELECT id, position FROM credit_officers WHERE id = ? LIMIT 1', [staffId]);
      if (targetRows[0] && resolveCanonicalRole(targetRows[0].position) === 'Admin') {
        const [allRows] = await pool.query('SELECT id, position FROM credit_officers');
        const adminCount = allRows.filter(r => resolveCanonicalRole(r.position) === 'Admin').length;
        if (adminCount <= 1) {
          return res.status(400).json({
            success: false,
            message: 'មិនអាចលុបគណនី Admin ចុងក្រោយបានទេ!'
          });
        }
      }
      await pool.query('DELETE FROM credit_officers WHERE id = ?', [staffId]);
      return res.json({ success: true, message: 'បានលុបបុគ្គលិកជោគជ័យ' });
    }

    const target = mockDB.creditOfficers.find(c => String(c.id) === String(staffId));
    if (target && resolveCanonicalRole(target.position) === 'Admin') {
      const adminCount = mockDB.creditOfficers.filter(c => resolveCanonicalRole(c.position) === 'Admin').length;
      if (adminCount <= 1) {
        return res.status(400).json({
          success: false,
          message: 'មិនអាចលុបគណនី Admin ចុងក្រោយបានទេ!'
        });
      }
    }
    mockDB.creditOfficers = mockDB.creditOfficers.filter(c => String(c.id) !== String(staffId));
    return res.json({ success: true, message: 'បានលុបបុគ្គលិកជោគជ័យ' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});


// -------------------------------------------------------------
// POST /api/clear-data - Clear Old Data / Reset System
// -------------------------------------------------------------
router.post('/clear-data', async (req, res) => {
  try {
    const { scope, confirmText } = req.body;

    if (confirmText !== 'CLEAR' && confirmText !== 'CONFIRM') {
      return res.status(400).json({
        success: false,
        message: 'ការបញ្ជាក់មិនត្រឹមត្រូវទេ (Confirmation keyword required)'
      });
    }

    if (isLiveDB()) {
      const pool = getPool();

      if (scope === 'par_records') {
        // Clear follow-up actions and reset loan status
        await pool.query('DELETE FROM par_records;');
        await pool.query('UPDATE loans SET is_reported = 0;');
        return res.json({
          success: true,
          message: 'បានសម្អាតប្រវត្តិដំណោះស្រាយ PAR ទាំងអស់ និងកំណត់ស្ថានភាពកម្ចីឡើងវិញជោគជ័យ!'
        });
      }

      if (scope === 'loans') {
        // Clear loans and par records
        await pool.query('DELETE FROM par_records;');
        await pool.query('DELETE FROM loans;');
        return res.json({
          success: true,
          message: 'បានសម្អាតទិន្នន័យកម្ចីយឺតយ៉ាវ (Loans) ទាំងអស់ជោគជ័យ!'
        });
      }

      if (scope === 'reset_queue') {
        // Just reset is_reported back to 0
        await pool.query('UPDATE loans SET is_reported = 0;');
        return res.json({
          success: true,
          message: 'បានកំណត់កម្ចីទាំងអស់អោយត្រឡប់មកកាន់បញ្ជីតាមដានវិញជោគជ័យ (Reset Queue)!'
        });
      }

      if (scope === 'all') {
        // Clear all loans, par records, and non-Admin staff (preserve Admin so system stays accessible)
        await pool.query('DELETE FROM par_records;');
        await pool.query('DELETE FROM loans;');
        await pool.query("DELETE FROM credit_officers WHERE LOWER(COALESCE(position, '')) NOT LIKE '%admin%';");
        return res.json({
          success: true,
          message: 'បានសម្អាតទិន្នន័យប្រព័ន្ធទាំងស្រុង (System Reset) ជោគជ័យ!'
        });
      }

      return res.status(400).json({ success: false, message: 'Invalid scope specified' });
    }

    // Mock Mode
    if (scope === 'par_records') {
      mockDB.parRecords = [];
      mockDB.loans.forEach(l => { l.is_reported = 0; });
      return res.json({ success: true, message: 'បានសម្អាតប្រវត្តិ PAR ទាំងអស់ជោគជ័យ (Demo)!' });
    }

    if (scope === 'loans') {
      mockDB.parRecords = [];
      mockDB.loans = [];
      return res.json({ success: true, message: 'បានសម្អាតកម្ចីទាំងអស់ជោគជ័យ (Demo)!' });
    }

    if (scope === 'reset_queue') {
      mockDB.loans.forEach(l => { l.is_reported = 0; });
      return res.json({ success: true, message: 'បានកំណត់កម្ចីឡើងវិញជោគជ័យ (Demo)!' });
    }

    if (scope === 'all') {
      mockDB.parRecords = [];
      mockDB.loans = [];
      mockDB.creditOfficers = mockDB.creditOfficers.filter(c => resolveCanonicalRole(c.position) === 'Admin');
      return res.json({ success: true, message: 'បានសម្អាតប្រព័ន្ធទាំងមូលជោគជ័យ (Demo)!' });
    }

    return res.status(400).json({ success: false, message: 'Invalid scope' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------
// POST /api/auto-clear - Manually trigger background auto-clear
// -------------------------------------------------------------
router.post('/auto-clear', async (req, res) => {
  try {
    const result = await performAutoClear();
    res.json({
      success: true,
      ...result,
      message: `បានដំណើរការ Auto-Clear ជោគជ័យ! កម្ចីចំនួន ${result.resetCount || 0} ត្រូវបានកំណត់ឡើងវិញសម្រាប់ថ្ងៃនេះ។`
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;

