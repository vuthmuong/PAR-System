const { getPool, isLiveDB, getLocalDateString, mockDB } = require('../config/db');

// -------------------------------------------------------------
// Auto-Clear Process: Resets Remark & is_reported for the next day
// -------------------------------------------------------------
async function performAutoClear(branchName = null) {
  const today = getLocalDateString();
  const scopedBranch = branchName && String(branchName).trim() && branchName !== 'all' && branchName !== 'ទូទាំងស្ថាប័ន'
    ? String(branchName).trim()
    : null;

  try {
    if (isLiveDB()) {
      const pool = getPool();
      if (!pool) return { success: false, resetCount: 0 };

      // Update loans that were marked as reported on a PREVIOUS Cambodia calendar day
      // Exclude loans marked as 'បង់ដាច់' (paid off / settled)
      const params = [today, today];
      let branchSql = '';
      if (scopedBranch) {
        branchSql = ' AND TRIM(branch_name) = ?';
        params.push(scopedBranch);
      }

      const [result] = await pool.query(`
        UPDATE loans 
        SET is_reported = 0, remark = NULL 
        WHERE is_reported = 1 
          AND (remark IS NULL OR remark != 'បង់ដាច់')
          AND (
            (last_reported_date IS NOT NULL AND last_reported_date < ?)
            OR (last_reported_date IS NULL AND DATE(CONVERT_TZ(updated_at, '+00:00', '+07:00')) < ?)
          )
          ${branchSql};
      `, params);

      const count = result.affectedRows || 0;
      if (count > 0) {
        console.log(`⏰ [Background Auto-Clear] Successfully reset ${count} loans${scopedBranch ? ` for branch ${scopedBranch}` : ''} for today (${today}).`);
      }
      return { success: true, resetCount: count, date: today, branch: scopedBranch };
    }

    // Mock Mode
    let count = 0;
    mockDB.loans.forEach(loan => {
      const matchesBranch = !scopedBranch || String(loan.branch_name || '').trim() === scopedBranch;
      if (matchesBranch && loan.is_reported === 1 && loan.remark !== 'បង់ដាច់' && loan.last_reported_date && loan.last_reported_date < today) {
        loan.is_reported = 0;
        loan.remark = null;
        count++;
      }
    });

    if (count > 0) {
      console.log(`⏰ [Demo Background Auto-Clear] Reset ${count} loans${scopedBranch ? ` for branch ${scopedBranch}` : ''} for today (${today}).`);
    }
    return { success: true, resetCount: count, date: today, branch: scopedBranch };
  } catch (error) {
    console.error('❌ [Background Auto-Clear Error]:', error.message);
    return { success: false, error: error.message };
  }
}

// -------------------------------------------------------------
// Start Background Worker Timer (Runs every 15 minutes)
// -------------------------------------------------------------
function startAutoClearScheduler() {
  // Run once immediately on server startup
  setTimeout(() => {
    performAutoClear();
  }, 3000);

  // Check periodically (every 15 minutes)
  const INTERVAL_MS = 15 * 60 * 1000;
  setInterval(() => {
    performAutoClear();
  }, INTERVAL_MS);

  console.log('⏰ [Scheduler] Background Auto-Clear service started (Runs every 15 mins to refresh next-day collection queue).');
}

module.exports = {
  performAutoClear,
  startAutoClearScheduler
};
