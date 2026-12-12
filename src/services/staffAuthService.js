const crypto = require('crypto');

const AUTH_SECRET = process.env.AUTH_SECRET || process.env.DB_PASSWORD || 'par-loan-system-auth-secret-2026';

const KHMER_DIGITS = {
  '០': '0',
  '១': '1',
  '២': '2',
  '៣': '3',
  '៤': '4',
  '៥': '5',
  '៦': '6',
  '៧': '7',
  '៨': '8',
  '៩': '9'
};

/**
 * Resolve canonical system role from staff position string
 */
function resolveCanonicalRole(position) {
  const p = String(position || '').toLowerCase().trim();
  if (p === 'admin' || p.includes('admin') || p.includes('អ្នកគ្រប់គ្រងប្រព័ន្ធ')) {
    return 'Admin';
  }
  if (p.includes('general manager') || p.includes('អ្នកគ្រប់គ្រងទូទៅ') || p === 'gm') {
    return 'អ្នកគ្រប់គ្រងទូទៅ';
  }
  if (
    p.includes('branch manager') ||
    p.includes('ប្រធានសាខា') ||
    p === 'bm' ||
    (p.includes('manager') && !p.includes('general') && !p.includes('ទូទៅ'))
  ) {
    return 'ប្រធានសាខា';
  }
  if (p.includes('senior') || p.includes('chief') || p.includes('ប្រធានមន្ត្រី') || p === 'sco') {
    return 'ប្រធានមន្ត្រីឥណទាន';
  }
  return 'មន្ត្រីឥណទាន';
}

/**
 * Determine whether a branch string represents system-wide (all branches) scope
 */
function isGlobalBranchValue(branch) {
  const b = String(branch || '').trim();
  return !b || b.toLowerCase() === 'all' || b === 'ទូទាំងស្ថាប័ន';
}

/**
 * Resolve canonical branch value stored in session ('all' for global, or trimmed branch name)
 */
function resolveUserBranch(branchName) {
  const raw = String(branchName || '').trim();
  return isGlobalBranchValue(raw) ? 'all' : raw;
}

/**
 * Return the concrete branch a user is restricted to, or null if system-wide ('all')
 */
function getScopedBranch(user) {
  if (!user) return null;
  const raw = String(user.branch || '').trim();
  return isGlobalBranchValue(raw) ? null : raw;
}

function isBranchScopedAdmin(user) {
  return !!(user && user.role === 'Admin' && getScopedBranch(user) !== null);
}

function isGlobalAdmin(user) {
  return !!(user && user.role === 'Admin' && getScopedBranch(user) === null);
}

/**
 * Normalize passcode string for reliable comparison (handles Khmer digits, zero-width chars, subscript order)
 */
function normalizePasscodeForCompare(str) {
  if (str === null || str === undefined) return '';
  let out = String(str)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u17D2\u179A\u17D2\u178F/g, '\u17D2\u178F\u17D2\u179A')
    .replace(/[០-៩]/g, ch => KHMER_DIGITS[ch] || ch)
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();
  return out;
}

/**
 * Build passcode composed of Branch Name + Staff Code in the system
 * Example: branch "កំពង់ត្រាច" + code "007" => "កំពង់ត្រាច007"
 * Example: Admin + code "001" => "Admin001"
 */
function buildStaffPasscode(branchName, staffCode, position = '') {
  const cleanCode = String(staffCode || '').trim().replace(/\s+/g, '');
  const role = resolveCanonicalRole(position);
  const rawBranch = String(branchName || '').trim().replace(/\s+/g, '');

  let prefix = rawBranch;
  if (
    role === 'Admin' &&
    (!rawBranch || rawBranch.toLowerCase() === 'all' || rawBranch === 'ទូទាំងស្ថាប័ន' || rawBranch.toLowerCase() === 'admin')
  ) {
    prefix = 'Admin';
  } else if (!rawBranch || rawBranch.toLowerCase() === 'all' || rawBranch === 'ទូទាំងស្ថាប័ន') {
    prefix = 'PAR';
  }

  return `${prefix}${cleanCode}`;
}

/**
 * Generate the next unique 3-digit sequential staff code (e.g., "001", "002", ..., "012")
 */
function generateNextStaffCode(existingCodes = []) {
  const used = new Set(
    existingCodes
      .map(c => String(c || '').trim().toUpperCase())
      .filter(Boolean)
  );

  let maxNum = 0;
  for (const code of used) {
    const match = code.match(/(\d+)$/);
    if (match) {
      const n = parseInt(match[1], 10);
      if (!Number.isNaN(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }

  let candidateNum = maxNum + 1;
  while (true) {
    const candidate = String(candidateNum).padStart(3, '0');
    if (!used.has(candidate)) {
      return candidate;
    }
    candidateNum++;
  }
}

/**
 * Constant-time string comparison for passcodes after normalization
 */
function verifyPasscodeMatch(inputPasscode, storedPasscode) {
  const normInput = normalizePasscodeForCompare(inputPasscode);
  const normStored = normalizePasscodeForCompare(storedPasscode);
  if (!normInput || !normStored) return false;

  const bufA = Buffer.from(normInput, 'utf8');
  const bufB = Buffer.from(normStored, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Create HMAC-SHA256 signed session token
 */
function signSessionToken(payload) {
  const data = {
    id: payload.id,
    name: payload.name,
    branch: payload.branch,
    role: payload.role,
    iat: Date.now()
  };
  const body = Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

/**
 * Verify HMAC-SHA256 signed session token
 */
function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', AUTH_SECRET).update(body).digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (decoded && decoded.role && decoded.name) {
      return decoded;
    }
  } catch (e) {
    return null;
  }
  return null;
}

/**
 * Extract authenticated user payload from Express request headers
 */
function extractAuthUser(req) {
  const authHeader = req.headers?.authorization || '';
  let token = '';
  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (req.headers?.['x-auth-token']) {
    token = String(req.headers['x-auth-token']).trim();
  } else if (req.query?.token) {
    token = String(req.query.token).trim();
  }
  if (!token) return null;
  return verifySessionToken(token);
}

/**
 * Strip sensitive auth fields (staff_code, passcode) for non-Admin callers
 */
function sanitizeStaffRow(row, isAdmin = false) {
  if (isAdmin) return row;
  const { staff_code, passcode, ...safeRow } = row;
  return safeRow;
}

module.exports = {
  resolveCanonicalRole,
  isGlobalBranchValue,
  resolveUserBranch,
  getScopedBranch,
  isBranchScopedAdmin,
  isGlobalAdmin,
  normalizePasscodeForCompare,
  buildStaffPasscode,
  generateNextStaffCode,
  verifyPasscodeMatch,
  signSessionToken,
  verifySessionToken,
  extractAuthUser,
  sanitizeStaffRow
};
