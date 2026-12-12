// ========================================================
// CLIENT-SIDE APPLICATION LOGIC (app.js)
// Connects to TiDB / Express Backend API
// ========================================================

let collectionCache = [];
let currentUser = null; // { id, branch, role, name, position, token }
let staffDirectoryCache = [];
let loginStaffListCache = [];
let showStaffPasscodes = true;
let staffPasscodeManuallyEdited = false;

function getAuthHeaders(extra = {}) {
  const headers = { ...extra };
  if (currentUser && currentUser.token) {
    headers['Authorization'] = `Bearer ${currentUser.token}`;
  }
  return headers;
}

function isGlobalBranchClient(branch) {
  const b = String(branch || '').trim();
  return !b || b.toLowerCase() === 'all' || b === 'ទូទាំងស្ថាប័ន';
}

function getScopedBranchClient(user = currentUser) {
  if (!user) return null;
  return isGlobalBranchClient(user.branch) ? null : String(user.branch).trim();
}

function isBranchScopedAdminClient(user = currentUser) {
  return !!(user && user.role === 'Admin' && getScopedBranchClient(user) !== null);
}

function isGlobalAdminClient(user = currentUser) {
  return !!(user && user.role === 'Admin' && getScopedBranchClient(user) === null);
}

function resolveCanonicalRoleClient(position) {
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

function buildStaffPasscodePreview(branchName, staffCode, position = '') {
  const cleanCode = String(staffCode || '').trim().replace(/\s+/g, '');
  if (!cleanCode) return '';
  const role = resolveCanonicalRoleClient(position);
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

document.addEventListener('DOMContentLoaded', async () => {
  // Set default promised payment date to today (local date)
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const filterDateInput = document.getElementById('filterDate');
  if (filterDateInput) filterDateInput.value = today;

  // Restore saved signed session and re-validate against server so branch scope is always fresh
  currentUser = getSavedSessionUser();
  if (currentUser && currentUser.token) {
    try {
      const sessionRes = await fetch('/api/auth/session', { headers: getAuthHeaders() });
      const sessionData = await sessionRes.json();
      if (sessionRes.ok && sessionData.success && sessionData.user) {
        currentUser = {
          ...currentUser,
          ...sessionData.user,
          token: sessionData.token || currentUser.token
        };
        saveSessionUser(currentUser);
      } else if (sessionRes.status === 401) {
        currentUser = null;
        localStorage.removeItem('par_user_session');
      }
    } catch (e) {
      // Keep local session if temporarily offline
    }
  }

  // Always check DB connectivity immediately on load so user is warned if TiDB is offline
  await checkDbStatus();

  // 1. Preload login staff list (all branches, sanitized) & directory (scoped by auth token)
  await Promise.all([loadLoginStaffList(), loadStaffList()]);

  // 2. Initialize or restore user session UI & prompt verification modal
  initSessionUser();

  // 3. Initialize app data and dashboard only if authenticated
  loadVillages();
  loadCreditOfficers();
  loadImportBranchOptions();
  if (currentUser) {
    checkDbStatus();
    loadDashboardAnalytics();
    fetchCollectionData();
  }
});

// -------------------------------------------------------------
// Session & Role Management
// -------------------------------------------------------------
function getSavedSessionUser() {
  try {
    const raw = localStorage.getItem('par_user_session');
    if (raw) {
      const u = JSON.parse(raw);
      if (u && u.branch && u.role && u.name && u.token) return u;
    }
  } catch (e) {
    console.error('Failed to parse saved session:', e);
  }
  return null;
}

function saveSessionUser(user) {
  try {
    localStorage.setItem('par_user_session', JSON.stringify(user));
  } catch (e) {
    console.error('Failed to save session:', e);
  }
}

function closeBrowserTab() {
  try {
    window.close();
  } catch (e) {}
  try {
    self.close();
  } catch (e) {}
}

function initSessionUser() {
  const saved = getSavedSessionUser();
  if (saved) {
    currentUser = saved;
  } else {
    currentUser = null;
  }
  updateSessionBadgeUI();
  applyRoleUIPermissions();

  // If user is not yet logged in, activate the closed overlay behind the modal
  const overlay = document.getElementById('systemClosedOverlay');
  if (!currentUser && overlay) {
    overlay.style.display = 'flex';
  }

  // Security requirement: Always prompt verification modal on initial load so user can verify or decline
  setTimeout(() => {
    openLoginModal(false);
  }, 250);
}

function handleLogout() {
  currentUser = null;
  localStorage.removeItem('par_user_session');
  // Strip any cached passcodes from client memory immediately on logout
  staffDirectoryCache = staffDirectoryCache.map(({ staff_code, passcode, ...safe }) => safe);
  updateSessionBadgeUI();
  applyRoleUIPermissions();
  renderUnauthenticatedState();

  // Show full-screen System Closed Overlay
  const overlay = document.getElementById('systemClosedOverlay');
  if (overlay) {
    overlay.style.display = 'flex';
  }

  showToast('លោកអ្នកបានចាកចេញពីប្រព័ន្ធដោយជោគជ័យ!', 'success');
  openLoginModal(false);
}

function handleDeclineLogin() {
  const modal = document.getElementById('loginModal');
  if (modal) {
    modal.classList.remove('show');
    document.body.classList.remove('modal-open');
  }

  // Clear session
  currentUser = null;
  localStorage.removeItem('par_user_session');
  staffDirectoryCache = staffDirectoryCache.map(({ staff_code, passcode, ...safe }) => safe);
  updateSessionBadgeUI();
  applyRoleUIPermissions();
  renderUnauthenticatedState();

  // Show full-screen System Closed Overlay (ប្រព័ន្ធត្រូវបានបិទ)
  const overlay = document.getElementById('systemClosedOverlay');
  if (overlay) {
    overlay.style.display = 'flex';
  }

  // Attempt to close tab/window immediately
  closeBrowserTab();

  showToast('ប្រព័ន្ធត្រូវបានបិទ ដោយសារលោកអ្នកបានបដិសេធការផ្ទៀងផ្ទាត់។', 'error');
}

function renderUnauthenticatedState() {
  const colTbody = document.getElementById('collectionTableBody');
  if (colTbody) {
    colTbody.innerHTML = `
      <tr>
        <td colspan="15" class="text-center" style="padding: 40px 20px;">
          <div style="max-width: 440px; margin: 0 auto; color: #475569;">
            <div style="width: 56px; height: 56px; background: #fef3c7; color: #d97706; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 14px auto; font-size: 1.6rem;">
              <i class="fa-solid fa-user-lock"></i>
            </div>
            <h4 style="font-size: 1.15rem; font-weight: 700; color: #1e293b; margin-bottom: 6px;">ទាមទារការផ្ទៀងផ្ទាត់ចូលប្រើប្រាស់</h4>
            <p style="font-size: 0.88rem; color: #64748b; margin-bottom: 16px; line-height: 1.5;">
              សូមជ្រើសរើសសាខា និងផ្ទៀងផ្ទាត់តួនាទីរបស់អ្នក ដើម្បីមើលបញ្ជីអតិថិជនយឺតយ៉ាវស្របតាមសិទ្ធិ។
            </p>
            <button type="button" class="btn btn-primary btn-sm" onclick="openLoginModal(false)" style="padding: 8px 18px; font-weight: 600; display: inline-flex; align-items: center; gap: 8px;">
              <i class="fa-solid fa-id-badge"></i> ផ្ទៀងផ្ទាត់ និងចូលប្រើ (Verify)
            </button>
          </div>
        </td>
      </tr>
    `;
  }

  const repTbody = document.getElementById('reportTableBody');
  if (repTbody) {
    repTbody.innerHTML = `
      <tr>
        <td colspan="11" class="text-center" style="padding: 40px 20px;">
          <div style="max-width: 440px; margin: 0 auto; color: #475569;">
            <div style="width: 56px; height: 56px; background: #fef3c7; color: #d97706; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 14px auto; font-size: 1.6rem;">
              <i class="fa-solid fa-file-shield"></i>
            </div>
            <h4 style="font-size: 1.15rem; font-weight: 700; color: #1e293b; margin-bottom: 6px;">ទាមទារការផ្ទៀងផ្ទាត់ចូលប្រើប្រាស់</h4>
            <p style="font-size: 0.88rem; color: #64748b; margin-bottom: 16px; line-height: 1.5;">
              របាយការណ៍ PAR ត្រូវបានរក្សាទុកជាការសម្ងាត់តាមសាខានីមួយៗ។ សូមផ្ទៀងផ្ទាត់សាខាជាមុនសិន។
            </p>
            <button type="button" class="btn btn-primary btn-sm" onclick="openLoginModal(false)" style="padding: 8px 18px; font-weight: 600; display: inline-flex; align-items: center; gap: 8px;">
              <i class="fa-solid fa-id-badge"></i> ផ្ទៀងផ្ទាត់ និងចូលប្រើ (Verify)
            </button>
          </div>
        </td>
      </tr>
    `;
  }
}

function updateSessionBadgeUI() {
  const badgeText = document.getElementById('sessionDisplayInfo');
  const btnLogout = document.getElementById('btnLogout');
  const sidebarBtnLogout = document.getElementById('sidebarBtnLogout');

  if (currentUser) {
    const roleIcon = (currentUser.role === 'Admin') ? '👑' :
                     (currentUser.role === 'អ្នកគ្រប់គ្រងទូទៅ') ? '🏢' :
                     (currentUser.role === 'ប្រធានសាខា') ? '👔' :
                     (currentUser.role === 'ប្រធានមន្ត្រីឥណទាន') ? '🎖️' : '👤';
    const branchText = (currentUser.branch === 'all' || currentUser.branch === 'ទូទាំងស្ថាប័ន') ? 'ទូទាំងស្ថាប័ន' : currentUser.branch;
    if (badgeText) {
      badgeText.innerHTML = `${roleIcon} <strong>${escapeHtml(currentUser.name)}</strong> <span style="opacity: 0.9;">(${escapeHtml(currentUser.role)} &middot; ${escapeHtml(branchText)})</span>`;
    }
    if (btnLogout) btnLogout.style.display = 'inline-flex';
    if (sidebarBtnLogout) sidebarBtnLogout.style.display = 'flex';
  } else {
    if (badgeText) {
      badgeText.innerHTML = '<i class="fa-solid fa-user-lock" style="color: #fde047;"></i> <span style="text-decoration: underline;">មិនទាន់ផ្ទៀងផ្ទាត់ (ចុចចូលប្រើ)</span>';
    }
    if (btnLogout) btnLogout.style.display = 'none';
    if (sidebarBtnLogout) sidebarBtnLogout.style.display = 'none';
  }
}

function applyRoleUIPermissions() {
  const gmNotice = document.getElementById('gmImportNotice');
  const importStaffPanel = document.getElementById('importStaffPanel');
  const staffDirectoryPanel = document.getElementById('staffDirectoryPanel');
  const dangerZonePanel = document.getElementById('dangerZonePanel');
  const loanImportBranch = document.getElementById('loanImportBranch');

  // Desktop nav tabs
  const navTabDashboard = document.getElementById('navTabDashboard');
  const navTabCollection = document.getElementById('navTabCollection');
  const navTabReport = document.getElementById('navTabReport');
  const navTabAddLoan = document.getElementById('navTabAddLoan');
  const navTabImportManage = document.getElementById('navTabImportManage');

  // Mobile sidebar nav items
  const sidebarNavDashboard = document.getElementById('sidebarNavDashboard');
  const sidebarNavCollection = document.getElementById('sidebarNavCollection');
  const sidebarNavReport = document.getElementById('sidebarNavReport');
  const sidebarNavAddLoan = document.getElementById('sidebarNavAddLoan');
  const sidebarNavImportManage = document.getElementById('sidebarNavImportManage');

  if (!currentUser) {
    // Unauthenticated: Only show Dashboard, Collection, Report (with locked prompt inside)
    if (navTabDashboard) navTabDashboard.style.display = '';
    if (navTabCollection) navTabCollection.style.display = '';
    if (navTabReport) navTabReport.style.display = '';
    if (navTabAddLoan) navTabAddLoan.style.display = 'none';
    if (navTabImportManage) navTabImportManage.style.display = 'none';

    if (sidebarNavDashboard) sidebarNavDashboard.style.display = '';
    if (sidebarNavCollection) sidebarNavCollection.style.display = '';
    if (sidebarNavReport) sidebarNavReport.style.display = '';
    if (sidebarNavAddLoan) sidebarNavAddLoan.style.display = 'none';
    if (sidebarNavImportManage) sidebarNavImportManage.style.display = 'none';
    return;
  }

  if (currentUser.role === 'Admin') {
    // Admin: Full access to all 5 tabs and danger zone
    if (navTabDashboard) navTabDashboard.style.display = '';
    if (navTabCollection) navTabCollection.style.display = '';
    if (navTabReport) navTabReport.style.display = '';
    if (navTabAddLoan) navTabAddLoan.style.display = '';
    if (navTabImportManage) navTabImportManage.style.display = '';

    if (sidebarNavDashboard) sidebarNavDashboard.style.display = '';
    if (sidebarNavCollection) sidebarNavCollection.style.display = '';
    if (sidebarNavReport) sidebarNavReport.style.display = '';
    if (sidebarNavAddLoan) sidebarNavAddLoan.style.display = '';
    if (sidebarNavImportManage) sidebarNavImportManage.style.display = '';

    if (gmNotice) {
      const adminBranch = getScopedBranchClient();
      if (adminBranch) {
        gmNotice.innerHTML = `
          <i class="fa-solid fa-shield-halved" style="font-size: 1rem; color: #0284c7; margin-right: 6px;"></i>
          <strong>វិសាលភាព Admin សាខា "${escapeHtml(adminBranch)}"៖</strong> លោកអ្នកមានសិទ្ធិគ្រប់គ្រងកម្ចី បញ្ជីបុគ្គលិក និងសម្អាតទិន្នន័យសម្រាប់តែ<strong>សាខា ${escapeHtml(adminBranch)}</strong> ប៉ុណ្ណោះ មិនអាចប៉ះពាល់ ឬមើលទិន្នន័យសាខាផ្សេងឡើយ។
        `;
        gmNotice.style.background = '#eff6ff';
        gmNotice.style.borderColor = '#bfdbfe';
        gmNotice.style.color = '#1e40af';
        gmNotice.style.display = 'block';
      } else {
        gmNotice.style.display = 'none';
      }
    }
    if (importStaffPanel) importStaffPanel.style.display = 'block';
    if (staffDirectoryPanel) staffDirectoryPanel.style.display = 'block';
    if (dangerZonePanel) dangerZonePanel.style.display = 'block';
  } else if (currentUser.role === 'អ្នកគ្រប់គ្រងទូទៅ') {
    // General Manager: Can view Dashboard, Collection, Report, and Import (PAR upload only)
    if (navTabDashboard) navTabDashboard.style.display = '';
    if (navTabCollection) navTabCollection.style.display = '';
    if (navTabReport) navTabReport.style.display = '';
    if (navTabAddLoan) navTabAddLoan.style.display = 'none'; // No manual add loan
    if (navTabImportManage) navTabImportManage.style.display = '';

    if (sidebarNavDashboard) sidebarNavDashboard.style.display = '';
    if (sidebarNavCollection) sidebarNavCollection.style.display = '';
    if (sidebarNavReport) sidebarNavReport.style.display = '';
    if (sidebarNavAddLoan) sidebarNavAddLoan.style.display = 'none';
    if (sidebarNavImportManage) sidebarNavImportManage.style.display = '';

    if (gmNotice) {
      gmNotice.innerHTML = `
        <i class="fa-solid fa-circle-exclamation" style="font-size: 1rem; color: #ca8a04; margin-right: 6px;"></i>
        <strong>សេចក្តីជូនដំណឹងតួនាទីអ្នកគ្រប់គ្រងទូទៅ៖</strong> លោកអ្នកត្រូវបានអនុញ្ញាតឱ្យនាំចូលតែទិន្នន័យ <strong>PAR Data (Import Loans)</strong> សម្រាប់សាខារបស់លោកអ្នកប៉ុណ្ណោះ។ មុខងារនាំចូលមន្ត្រី និងសម្អាតទិន្នន័យប្រព័ន្ធត្រូវបានចាក់សោរដោយសុវត្ថិភាព។
      `;
      gmNotice.style.background = '#fefce8';
      gmNotice.style.borderColor = '#fef08a';
      gmNotice.style.color = '#854d0e';
      gmNotice.style.display = 'block';
    }
    if (importStaffPanel) importStaffPanel.style.display = 'none';
    if (staffDirectoryPanel) staffDirectoryPanel.style.display = 'none';
    if (dangerZonePanel) dangerZonePanel.style.display = 'none';
    if (loanImportBranch && currentUser.branch && currentUser.branch !== 'all') {
      loanImportBranch.value = currentUser.branch;
    }
  } else {
    // Other roles: មន្ត្រីឥណទាន, ប្រធានមន្ត្រីឥណទាន, ប្រធានសាខា
    // "សម្រាប់បុគ្គលិកដែលខុសពីAdmin និងអ្នកគ្រប់គ្រងទូទៅសូមបង្ហាញតែផ្ទាំងគ្រប់គ្រង, បញ្ជីយឺតយ៉ាវ និង PAR Reportតែប៉ុណ្ណោះ"
    if (navTabDashboard) navTabDashboard.style.display = '';
    if (navTabCollection) navTabCollection.style.display = '';
    if (navTabReport) navTabReport.style.display = '';
    if (navTabAddLoan) navTabAddLoan.style.display = 'none';
    if (navTabImportManage) navTabImportManage.style.display = 'none';

    if (sidebarNavDashboard) sidebarNavDashboard.style.display = '';
    if (sidebarNavCollection) sidebarNavCollection.style.display = '';
    if (sidebarNavReport) sidebarNavReport.style.display = '';
    if (sidebarNavAddLoan) sidebarNavAddLoan.style.display = 'none';
    if (sidebarNavImportManage) sidebarNavImportManage.style.display = 'none';

    // If currently viewing a hidden tab, redirect to Dashboard
    const activeTab = document.querySelector('.tab-content.active');
    if (activeTab && (activeTab.id === 'tabAddLoan' || activeTab.id === 'tabImportManage')) {
      switchTab(null, 'tabDashboard');
    }
  }

  updateRoleScopeBadges();
}

function updateRoleScopeBadges() {
  if (!currentUser) return;

  const colText = document.getElementById('collectionScopeText');
  const repText = document.getElementById('reportScopeText');
  const branchName = (currentUser.branch === 'all' || currentUser.branch === 'ទូទាំងស្ថាប័ន') ? 'ទូទាំងស្ថាប័ន' : currentUser.branch;

  if (colText) {
    if (currentUser.role === 'មន្ត្រីឥណទាន') {
      colText.innerHTML = `📍 សាខា: <strong>${escapeHtml(branchName)}</strong> &middot; 👤 មន្ត្រី: <strong>${escapeHtml(currentUser.name)}</strong> &middot; ⏳ បង្ហាញ: <strong>យឺត ១ ថ្ងៃ</strong> (គ្រប់គ្រងផ្ទាល់)`;
    } else if (currentUser.role === 'ប្រធានមន្ត្រីឥណទាន') {
      colText.innerHTML = `📍 សាខា: <strong>${escapeHtml(branchName)}</strong> &middot; 🎖️ តួនាទី: <strong>ប្រធានមន្ត្រីឥណទាន</strong> (${escapeHtml(currentUser.name)}) &middot; ⏳ បង្ហាញ: <strong>យឺត ២ ដល់ ៣ ថ្ងៃ</strong>`;
    } else if (currentUser.role === 'ប្រធានសាខា') {
      colText.innerHTML = `📍 សាខា: <strong>${escapeHtml(branchName)}</strong> &middot; 👔 ប្រធានសាខា: <strong>${escapeHtml(currentUser.name)}</strong> &middot; ⏳ បង្ហាញ: <strong>អតិថិជនយឺតទាំងអស់មិនទាន់រាយការណ៍ ឬបាន Close</strong>`;
    } else if (currentUser.role === 'អ្នកគ្រប់គ្រងទូទៅ') {
      colText.innerHTML = `📍 សាខា: <strong>${escapeHtml(branchName)}</strong> &middot; 🏢 អ្នកគ្រប់គ្រងទូទៅ: <strong>${escapeHtml(currentUser.name)}</strong> &middot; ⏳ បង្ហាញ: <strong>គ្រប់កម្រិតថ្ងៃយឺត (ក្នុងសាខា)</strong>`;
    } else if (currentUser.role === 'Admin') {
      const scopedBranch = getScopedBranchClient();
      if (scopedBranch) {
        colText.innerHTML = `🔒 សាខា: <strong>${escapeHtml(scopedBranch)}</strong> &middot; 👑 <strong>Admin សាខា</strong> (${escapeHtml(currentUser.name)}) &middot; ⏳ បង្ហាញ: <strong>គ្រប់កម្រិតថ្ងៃយឺតក្នុងសាខា ${escapeHtml(scopedBranch)} ប៉ុណ្ណោះ</strong>`;
      } else {
        colText.innerHTML = `📍 វិសាលភាព: <strong>${escapeHtml(branchName)}</strong> &middot; 👑 <strong>Admin</strong> &middot; ⏳ បង្ហាញ: <strong>គ្រប់កម្រិតថ្ងៃយឺតទូទាំងប្រព័ន្ធ</strong>`;
      }
    }
  }

  if (repText) {
    if (isGlobalAdminClient()) {
      repText.innerHTML = `🌐 <strong>របាយការណ៍ PAR ទូទាំងស្ថាប័ន</strong> (Admin មើលបានគ្រប់សាខា &middot; ទាញតែអតិថិជនដល់ថ្ងៃណាត់ និងស្ថានភាព Open)`;
    } else {
      repText.innerHTML = `🔒 <strong>របាយការណ៍ PAR សាខា ${escapeHtml(branchName)}</strong> (មិនអនុញ្ញាតឱ្យមើលសាខាផ្សេងឡើយ &middot; ទាញតែអតិថិជនដល់ថ្ងៃណាត់ និងស្ថានភាព Open)`;
    }
  }
}

function openLoginModal(force = false) {
  const modal = document.getElementById('loginModal');
  if (!modal) return;

  const btnCancel = document.getElementById('btnCancelLoginModal');
  const btnClose = document.getElementById('btnLoginModalClose');
  // Always permit cancel/decline as requested
  if (btnCancel) btnCancel.style.display = 'inline-block';
  if (btnClose) btnClose.style.display = 'inline-block';

  populateLoginBranches();

  const branchSelect = document.getElementById('loginBranchSelect');
  const staffSelect = document.getElementById('loginStaffSelect');
  const passcodeInput = document.getElementById('loginPasscodeInput');
  const toggleBtn = document.getElementById('btnToggleLoginPasscode');

  if (branchSelect) {
    if (currentUser && currentUser.branch) {
      const hasOpt = Array.from(branchSelect.options).some(o => o.value === currentUser.branch);
      branchSelect.value = hasOpt ? currentUser.branch : '';
    } else {
      branchSelect.value = '';
    }
  }

  populateLoginStaffOptions();

  if (currentUser && staffSelect) {
    const loginSource = loginStaffListCache.length > 0 ? loginStaffListCache : staffDirectoryCache;
    const matched = loginSource.find(
      s => (currentUser.id && String(s.id) === String(currentUser.id)) || s.name === currentUser.name
    );
    if (matched) {
      staffSelect.value = String(matched.id);
    }
  }

  if (passcodeInput) {
    passcodeInput.value = '';
    passcodeInput.type = 'password';
    passcodeInput.removeAttribute('aria-invalid');
  }
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-pressed', 'false');
    toggleBtn.setAttribute('aria-label', 'បង្ហាញលេខសំងាត់');
    toggleBtn.innerHTML = '<i class="fa-solid fa-eye"></i>';
  }
  clearLoginPasscodeError();
  updateLoginScopeNotice();

  modal.classList.add('show');
  document.body.classList.add('modal-open');

  setTimeout(() => {
    if (staffSelect && staffSelect.value && passcodeInput) {
      passcodeInput.focus();
    } else if (staffSelect) {
      staffSelect.focus();
    }
  }, 120);
}

function closeLoginModal() {
  if (!currentUser) {
    handleDeclineLogin();
    return;
  }
  const modal = document.getElementById('loginModal');
  if (modal) {
    modal.classList.remove('show');
    document.body.classList.remove('modal-open');
  }
}

function populateLoginBranches() {
  const branchSelect = document.getElementById('loginBranchSelect');
  if (!branchSelect) return;
  const currentVal = branchSelect.value;
  const loginSource = loginStaffListCache.length > 0 ? loginStaffListCache : staffDirectoryCache;

  const branches = [...new Set(
    loginSource
      .map(s => (s.branch_name || '').trim())
      .filter(b => !isGlobalBranchClient(b))
  )].sort();

  branchSelect.innerHTML = '<option value="">-- គ្រប់សាខាទាំងអស់ (All Branches) --</option>';
  branches.forEach(b => {
    const opt = document.createElement('option');
    opt.value = b;
    opt.innerText = `សាខា ${b}`;
    branchSelect.appendChild(opt);
  });

  const hasGlobalAdmin = loginSource.some(
    s => resolveCanonicalRoleClient(s.position) === 'Admin' && isGlobalBranchClient(s.branch_name)
  );
  if (hasGlobalAdmin) {
    const adminOpt = document.createElement('option');
    adminOpt.value = 'all';
    adminOpt.innerText = 'ទូទាំងស្ថាប័ន / អ្នកគ្រប់គ្រងប្រព័ន្ធ (Global Admin)';
    branchSelect.appendChild(adminOpt);
  }

  if (currentVal && Array.from(branchSelect.options).some(o => o.value === currentVal)) {
    branchSelect.value = currentVal;
  }
}

function populateLoginStaffOptions() {
  const branchSelect = document.getElementById('loginBranchSelect');
  const staffSelect = document.getElementById('loginStaffSelect');
  if (!staffSelect) return;

  const selectedBranch = branchSelect ? branchSelect.value.trim() : '';
  const prevStaffId = staffSelect.value;

  staffSelect.innerHTML = '<option value="">-- សូមជ្រើសរើសឈ្មោះបុគ្គលិក --</option>';

  const loginSource = loginStaffListCache.length > 0 ? loginStaffListCache : staffDirectoryCache;
  const activeStaff = loginSource.filter(st => !st.status || st.status === 'active');

  if (!selectedBranch) {
    // Group by branch (Global Admins in system group; Branch Admins under their branch)
    const groups = new Map();
    activeStaff.forEach(st => {
      const role = resolveCanonicalRoleClient(st.position);
      const stBranch = (st.branch_name || '').trim();
      const isGlobal = isGlobalBranchClient(stBranch);
      const groupLabel = (role === 'Admin' && isGlobal)
        ? '👑 អ្នកគ្រប់គ្រងប្រព័ន្ធ (Global Admin)'
        : (!isGlobal ? `🏛️ សាខា ${stBranch}` : '🏛️ ទូទៅ');
      if (!groups.has(groupLabel)) groups.set(groupLabel, []);
      groups.get(groupLabel).push(st);
    });

    groups.forEach((members, label) => {
      const optgroup = document.createElement('optgroup');
      optgroup.label = label;
      members.forEach(st => {
        const role = resolveCanonicalRoleClient(st.position);
        const stBranch = (st.branch_name || '').trim();
        const opt = document.createElement('option');
        opt.value = String(st.id);
        opt.innerText = role === 'Admin'
          ? (isGlobalBranchClient(stBranch) ? `👑 ${st.name} (Admin - ទូទាំងស្ថាប័ន)` : `👑 ${st.name} (Admin - សាខា ${stBranch})`)
          : `${st.name} — ${st.position || role}`;
        optgroup.appendChild(opt);
      });
      staffSelect.appendChild(optgroup);
    });
  } else if (selectedBranch === 'all') {
    const admins = activeStaff.filter(
      st => resolveCanonicalRoleClient(st.position) === 'Admin' && isGlobalBranchClient(st.branch_name)
    );
    if (admins.length === 0) {
      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.disabled = true;
      emptyOpt.innerText = '⚠️ មិនមានគណនី Global Admin ក្នុងប្រព័ន្ធទេ';
      staffSelect.appendChild(emptyOpt);
    } else {
      admins.forEach(st => {
        const opt = document.createElement('option');
        opt.value = String(st.id);
        opt.innerText = `👑 ${st.name} (Admin - ទូទាំងស្ថាប័ន)`;
        staffSelect.appendChild(opt);
      });
    }
  } else {
    const matchedStaff = activeStaff.filter(st => {
      const stBranch = (st.branch_name || '').trim();
      if (isGlobalBranchClient(stBranch)) return false;
      return stBranch === selectedBranch || stBranch.includes(selectedBranch) || selectedBranch.includes(stBranch);
    });

    if (matchedStaff.length === 0) {
      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.disabled = true;
      emptyOpt.innerText = `⚠️ មិនមានបុគ្គលិកនៅសាខា "${selectedBranch}" ទេ`;
      staffSelect.appendChild(emptyOpt);
    } else {
      matchedStaff.forEach(st => {
        const role = resolveCanonicalRoleClient(st.position);
        const opt = document.createElement('option');
        opt.value = String(st.id);
        opt.innerText = role === 'Admin'
          ? `👑 ${st.name} (Admin)`
          : `${st.name} (${st.position || role})`;
        staffSelect.appendChild(opt);
      });
    }
  }

  if (prevStaffId && Array.from(staffSelect.options).some(o => o.value === prevStaffId && !o.disabled)) {
    staffSelect.value = prevStaffId;
  }
}

function handleLoginBranchChange() {
  populateLoginStaffOptions();
  clearLoginPasscodeError();
  updateLoginScopeNotice();
}

function handleLoginStaffChange() {
  const branchSelect = document.getElementById('loginBranchSelect');
  const staffSelect = document.getElementById('loginStaffSelect');
  const selectedId = staffSelect ? staffSelect.value : '';
  const loginSource = loginStaffListCache.length > 0 ? loginStaffListCache : staffDirectoryCache;
  const st = loginSource.find(s => String(s.id) === String(selectedId));

  if (st && branchSelect) {
    const targetBranch = isGlobalBranchClient(st.branch_name) ? 'all' : st.branch_name.trim();
    if (Array.from(branchSelect.options).some(o => o.value === targetBranch)) {
      branchSelect.value = targetBranch;
    }
  }

  clearLoginPasscodeError();
  updateLoginScopeNotice();
}

function updateLoginScopeNotice() {
  const staffSelect = document.getElementById('loginStaffSelect');
  const noticeText = document.getElementById('loginScopeNoticeText');
  if (!noticeText) return;

  const selectedId = staffSelect ? staffSelect.value : '';
  const loginSource = loginStaffListCache.length > 0 ? loginStaffListCache : staffDirectoryCache;
  const st = loginSource.find(s => String(s.id) === String(selectedId));

  if (!st) {
    noticeText.innerHTML = 'សូមជ្រើសរើសឈ្មោះបុគ្គលិក ដើម្បីពិនិត្យតួនាទី និងសិទ្ធិប្រើប្រាស់។';
    return;
  }

  const role = resolveCanonicalRoleClient(st.position);
  const isGlobal = isGlobalBranchClient(st.branch_name);
  const branch = isGlobal ? 'ទូទាំងស្ថាប័ន' : st.branch_name.trim();

  if (role === 'មន្ត្រីឥណទាន') {
    noticeText.innerHTML = `
      <div style="color: #0369a1; font-weight: 600;">🔹 មន្ត្រីឥណទាន (Credit Officer) — សាខា "${escapeHtml(branch)}"</div>
      <div style="margin-top: 4px;">• បង្ហាញបញ្ជីអតិថិជនដែលគ្រប់គ្រងដោយ <strong>"${escapeHtml(st.name)}"</strong> ផ្ទាល់។</div>
      <div>• បង្ហាញតែអតិថិជនដែលមានចំនួនថ្ងៃយឺតយ៉ាវ <strong>= ១ ថ្ងៃ</strong> ប៉ុណ្ណោះ។</div>
      <div>• បង្ហាញតែផ្ទាំងព័ត៌មាន, បញ្ជីយឺតយ៉ាវ និងរបាយការណ៍ PAR។</div>
    `;
  } else if (role === 'ប្រធានមន្ត្រីឥណទាន') {
    noticeText.innerHTML = `
      <div style="color: #0369a1; font-weight: 600;">🔹 ប្រធានមន្ត្រីឥណទាន (Senior Credit Officer) — សាខា "${escapeHtml(branch)}"</div>
      <div style="margin-top: 4px;">• បង្ហាញបញ្ជីអតិថិជនក្នុងសាខា ${escapeHtml(branch)} ដែលស្ថិតក្រោមការគ្រប់គ្រង។</div>
      <div>• បង្ហាញតែអតិថិជនដែលមានចំនួនថ្ងៃយឺតយ៉ាវ <strong>ចាប់ពី ២ ដល់ ៣ ថ្ងៃ</strong>។</div>
      <div>• បង្ហាញតែផ្ទាំងព័ត៌មាន, បញ្ជីយឺតយ៉ាវ និងរបាយការណ៍ PAR។</div>
    `;
  } else if (role === 'ប្រធានសាខា') {
    noticeText.innerHTML = `
      <div style="color: #0369a1; font-weight: 600;">🔹 ប្រធានសាខា (Branch Manager) — សាខា "${escapeHtml(branch)}"</div>
      <div style="margin-top: 4px;">• បង្ហាញអតិថិជនយឺតទាំងអស់ក្នុងសាខា ${escapeHtml(branch)} ដែលមិនទាន់រាយការណ៍ ឬការរាយការណ៍ពីមុនត្រូវបាន Close។</div>
      <div>• បង្ហាញរបាយការណ៍ PAR ស្ថានភាព <strong>Open</strong> ក្នុងសាខា ${escapeHtml(branch)} ដែលដល់ថ្ងៃណាត់បង់។</div>
      <div>• បង្ហាញតែផ្ទាំងព័ត៌មាន, បញ្ជីយឺតយ៉ាវ និងរបាយការណ៍ PAR។</div>
    `;
  } else if (role === 'អ្នកគ្រប់គ្រងទូទៅ') {
    noticeText.innerHTML = `
      <div style="color: #0369a1; font-weight: 600;">🔹 អ្នកគ្រប់គ្រងទូទៅ (General Manager) — សាខា "${escapeHtml(branch)}"</div>
      <div style="margin-top: 4px;">• មើលបានទិន្នន័យអតិថិជន <strong>ទាំងអស់</strong> ក្នុងសាខា ${escapeHtml(branch)} (មិនកំណត់ថ្ងៃយឺត)។</div>
      <div>• សិទ្ធិនាំចូល (Import): អាចនាំចូលតែ <strong>PAR Data (Excel)</strong> ប៉ុណ្ណោះ (មិនអាចនាំចូល Staff)។</div>
    `;
  } else if (role === 'Admin') {
    if (!isGlobal) {
      noticeText.innerHTML = `
        <div style="color: #0369a1; font-weight: 600;">🔹 Admin (អ្នកគ្រប់គ្រងប្រព័ន្ធប្រចាំសាខា) — សាខា "${escapeHtml(branch)}"</div>
        <div style="margin-top: 4px;">• មានសិទ្ធិគ្រប់គ្រងទិន្នន័យ បញ្ជីបុគ្គលិក លេខសំងាត់ និងរបាយការណ៍ PAR សម្រាប់តែ <strong>សាខា ${escapeHtml(branch)}</strong> ប៉ុណ្ណោះ។</div>
        <div>• <strong>មិនមានសិទ្ធិ</strong> មើល កែប្រែ នាំចូល ឬលុបទិន្នន័យរបស់សាខាផ្សេងឡើយ។</div>
      `;
    } else {
      noticeText.innerHTML = `
        <div style="color: #0369a1; font-weight: 600;">🔹 Admin (អ្នកគ្រប់គ្រងប្រព័ន្ធ) — ទូទាំងស្ថាប័ន</div>
        <div style="margin-top: 4px;">• មើលបានគ្រប់ទិន្នន័យទាំងអស់ក្នុងប្រព័ន្ធ (គ្រប់សាខា និងគ្រប់កម្រិតថ្ងៃយឺត)។</div>
        <div>• មានសិទ្ធិពេញលេញក្នុងការគ្រប់គ្រងបញ្ជីបុគ្គលិក និងមើលលេខសំងាត់បុគ្គលិកទាំងអស់។</div>
      `;
    }
  }
}

function toggleLoginPasscodeVisibility() {
  const input = document.getElementById('loginPasscodeInput');
  const btn = document.getElementById('btnToggleLoginPasscode');
  if (!input || !btn) return;
  const isHidden = input.type === 'password';
  input.type = isHidden ? 'text' : 'password';
  btn.setAttribute('aria-pressed', isHidden ? 'true' : 'false');
  btn.setAttribute('aria-label', isHidden ? 'លាក់លេខសំងាត់' : 'បង្ហាញលេខសំងាត់');
  btn.innerHTML = isHidden ? '<i class="fa-solid fa-eye-slash"></i>' : '<i class="fa-solid fa-eye"></i>';
}

function showLoginPasscodeError(message) {
  const errEl = document.getElementById('loginErrorAlert');
  const passcodeInput = document.getElementById('loginPasscodeInput');
  if (errEl) {
    errEl.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(message)}`;
    errEl.style.display = 'block';
  }
  if (passcodeInput) {
    passcodeInput.setAttribute('aria-invalid', 'true');
  }
}

function clearLoginPasscodeError() {
  const errEl = document.getElementById('loginErrorAlert');
  const passcodeInput = document.getElementById('loginPasscodeInput');
  if (errEl) {
    errEl.style.display = 'none';
    errEl.textContent = '';
  }
  if (passcodeInput) {
    passcodeInput.removeAttribute('aria-invalid');
  }
}

async function handleLoginSubmit(event) {
  event.preventDefault();
  const staffSelect = document.getElementById('loginStaffSelect');
  const passcodeInput = document.getElementById('loginPasscodeInput');
  const submitBtn = document.getElementById('btnLoginSubmit');

  const staffId = staffSelect ? staffSelect.value.trim() : '';
  const passcode = passcodeInput ? passcodeInput.value.trim() : '';

  if (!staffId || (staffSelect && staffSelect.options[staffSelect.selectedIndex]?.disabled)) {
    showLoginPasscodeError('សូមជ្រើសរើសឈ្មោះបុគ្គលិកជាមុនសិន!');
    if (staffSelect) staffSelect.focus();
    return;
  }

  if (!passcode) {
    showLoginPasscodeError('សូមបញ្ចូលលេខសំងាត់ (ឈ្មោះសាខា + លេខកូដបុគ្គលិក)!') ;
    if (passcodeInput) passcodeInput.focus();
    return;
  }

  const loginSource = loginStaffListCache.length > 0 ? loginStaffListCache : staffDirectoryCache;
  const st = loginSource.find(s => String(s.id) === String(staffId));
  const originalBtnHtml = submitBtn ? submitBtn.innerHTML : '';
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> កំពុងផ្ទៀងផ្ទាត់...';
  }

  try {
    const res = await fetch('/api/auth/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        staffId,
        name: st ? st.name : '',
        passcode
      })
    });
    const result = await res.json();

    if (!res.ok || !result.success || !result.user || !result.token) {
      const errMsg = result.message || 'លេខសំងាត់មិនត្រឹមត្រូវទេ!';
      showLoginPasscodeError(errMsg);
      showToast(errMsg, 'error');
      if (passcodeInput) {
        passcodeInput.focus();
        passcodeInput.select();
      }
      return;
    }

    currentUser = {
      ...result.user,
      token: result.token
    };
    saveSessionUser(currentUser);
    updateSessionBadgeUI();
    applyRoleUIPermissions();

    // Hide full-screen System Closed Overlay
    const overlay = document.getElementById('systemClosedOverlay');
    if (overlay) {
      overlay.style.display = 'none';
    }

    const modal = document.getElementById('loginModal');
    if (modal) {
      modal.classList.remove('show');
      document.body.classList.remove('modal-open');
    }

    if (passcodeInput) passcodeInput.value = '';
    clearLoginPasscodeError();

    showToast(`សូមស្វាគមន៍ ${currentUser.name} (${currentUser.role}) ចូលមកកាន់ប្រព័ន្ធ!`, 'success');

    // Refresh staff list with Admin token if Admin logged in (scoped to Branch Admin's branch)
    await Promise.all([loadStaffList(), loadLoginStaffList()]);
    loadVillages();
    loadCreditOfficers();
    loadImportBranchOptions();
    loadDashboardAnalytics();
    checkDbStatus();
    fetchCollectionData();
    if (document.getElementById('tabReport') && document.getElementById('tabReport').classList.contains('active')) {
      fetchReportData();
    }
  } catch (err) {
    console.error('Login verification failed:', err);
    showLoginPasscodeError('កំហុសប្រព័ន្ធ៖ មិនអាចភ្ជាប់ទៅម៉ាស៊ីនមេដើម្បីផ្ទៀងផ្ទាត់បានទេ');
    showToast('កំហុសប្រព័ន្ធក្នុងការផ្ទៀងផ្ទាត់ចូលប្រើ', 'error');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = originalBtnHtml;
    }
  }
}

// -------------------------------------------------------------
// 1. Check TiDB Database Connection Status & Metrics
// -------------------------------------------------------------
async function checkDbStatus() {
  const badge = document.getElementById('dbStatusBadge');
  const text = document.getElementById('dbStatusText');

  try {
    const params = new URLSearchParams();
    if (currentUser) {
      if (currentUser.branch && currentUser.branch !== 'all' && currentUser.branch !== 'ទូទាំងស្ថាប័ន') {
        params.append('userBranch', currentUser.branch);
      }
      if (currentUser.role) {
        params.append('userRole', currentUser.role);
      }
    }
    const queryStr = params.toString() ? `?${params.toString()}` : '';
    const res = await fetch(`/api/status${queryStr}`, { headers: getAuthHeaders() });
    const data = await res.json();

    if (data.success) {
      const sidebarDb = document.getElementById('sidebarDbText');
      const banner = document.getElementById('dbDisconnectedBanner');
      const bannerMsg = document.getElementById('dbDisconnectedBannerMsg');

      if (data.isLiveDB) {
        badge.className = 'status-badge status-online';
        text.innerHTML = '<i class="fa-solid fa-database"></i> TiDB: ភ្ជាប់រួចរាល់ (Online)';
        if (sidebarDb) sidebarDb.innerText = 'TiDB Cloud: Online';
        if (banner) banner.style.display = 'none';
      } else if (data.dbConfigured) {
        badge.className = 'status-badge status-offline';
        text.innerHTML = '<i class="fa-solid fa-plug-circle-xmark"></i> TiDB: ដាច់ការភ្ជាប់ (Offline)';
        if (sidebarDb) sidebarDb.innerText = 'TiDB Cloud: Offline';
        if (banner) banner.style.display = 'block';
        if (bannerMsg) {
          const detail = data.lastError ? ` (${data.lastError})` : '';
          bannerMsg.innerText = `⚠️ មិនអាចភ្ជាប់ទៅ TiDB Cloud Database បានទេ${detail} — ការបញ្ចូលទិន្នន័យត្រូវបានផ្អាកបណ្ដោះអាសន្ន ដើម្បីការពារការបាត់បង់ទិន្នន័យ! សូមពិនិត្យអ៊ីនធឺណិត រួចចុច «ភ្ជាប់ TiDB ឡើងវិញ»។`;
        }
      } else {
        badge.className = 'status-badge status-demo';
        text.innerHTML = '<i class="fa-solid fa-flask"></i> របៀបសាកល្បង (Demo)';
        if (sidebarDb) sidebarDb.innerText = 'TiDB: Demo Mode';
        if (banner) banner.style.display = 'none';
      }

      // Update summary cards
      if (data.summary) {
        document.getElementById('statTotalLoans').innerText = Number(data.summary.totalLoans || 0).toLocaleString();
        document.getElementById('statPending').innerText = Number(data.summary.pendingCollection || 0).toLocaleString();
        document.getElementById('statOpenCases').innerText = Number(data.summary.openCases || 0).toLocaleString();
        document.getElementById('statPayoff').innerText = `៛ ${Number(data.summary.totalParAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 0 })}`;
      }
    }
  } catch (err) {
    badge.className = 'status-badge status-offline';
    text.innerText = 'មិនអាចភ្ជាប់ Server';
  }
}

async function reconnectDatabase() {
  const btn = document.getElementById('btnReconnectDb');
  const origHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> កំពុងភ្ជាប់...';
  }
  try {
    const res = await fetch('/api/db/reconnect', { method: 'POST' });
    const result = await res.json();
    if (result.success) {
      showToast(result.message || 'ភ្ជាប់ទៅ TiDB Cloud ឡើងវិញជោគជ័យ!', 'success');
      await checkDbStatus();
      await Promise.all([loadLoginStaffList(), loadStaffList()]);
      loadVillages();
      loadCreditOfficers();
      loadImportBranchOptions();
      if (currentUser) {
        loadDashboardAnalytics();
        fetchCollectionData();
        if (document.getElementById('tabReport')?.classList.contains('active')) {
          fetchReportData();
        }
      }
    } else {
      showToast(result.message || 'មិនអាចភ្ជាប់ទៅ TiDB បានទេ!', 'error');
      await checkDbStatus();
    }
  } catch (err) {
    showToast('កំហុសប្រព័ន្ធក្នុងការភ្ជាប់ទៅ TiDB ឡើងវិញ', 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
}

function getLocalTodayString() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function showAllReportDates() {
  const filterDateInput = document.getElementById('filterDate');
  if (filterDateInput) {
    filterDateInput.value = getLocalTodayString();
  }
  const filterCOSelect = document.getElementById('filterCO');
  if (filterCOSelect) {
    filterCOSelect.value = '';
  }
  fetchReportData();
}

// -------------------------------------------------------------
// 1.5 Load & Render Interactive Dashboard Analytics & Charts
// -------------------------------------------------------------
let chartProductInstance = null;
let chartAgingInstance = null;
let chartVillagesInstance = null;

async function loadDashboardAnalytics() {
  try {
    const params = new URLSearchParams();
    if (currentUser) {
      if (currentUser.branch && currentUser.branch !== 'all' && currentUser.branch !== 'ទូទាំងស្ថាប័ន') {
        params.append('userBranch', currentUser.branch);
      }
      if (currentUser.role) {
        params.append('userRole', currentUser.role);
      }
    }
    const queryStr = params.toString() ? `?${params.toString()}` : '';
    const res = await fetch(`/api/dashboard/analytics${queryStr}`, { headers: getAuthHeaders() });
    const result = await res.json();
    if (!result.success) return;

    const { kpi, productTypes, agingBuckets, topVillages, effectiveBranch } = result;

    const noticeEl = document.getElementById('dashboardBranchNotice');
    if (noticeEl) {
      if (effectiveBranch && effectiveBranch !== 'all' && effectiveBranch !== 'ទូទាំងស្ថាប័ន') {
        noticeEl.innerHTML = `📍 វិសាលភាពទិន្នន័យ៖ <strong>សាខា ${escapeHtml(effectiveBranch)}</strong> (ផ្ទៀងផ្ទាត់ដោយ៖ ${escapeHtml(currentUser?.name || '')} - ${escapeHtml(currentUser?.role || '')})`;
      } else if (currentUser && currentUser.role === 'Admin') {
        noticeEl.innerHTML = `🌐 វិសាលភាពទិន្នន័យ៖ <strong>ទូទាំងស្ថាប័ន (គ្រប់សាខា)</strong> (ចូលប្រើដោយ៖ Admin)`;
      } else {
        noticeEl.innerHTML = `🔒 មិនទាន់បានផ្ទៀងផ្ទាត់សាខា (បង្ហាញទិន្នន័យសរុបជាគំរូ &middot; សូមចុចផ្ទៀងផ្ទាត់ដើម្បីមើលតាមសាខា)`;
      }
    }

    // 1. Update Executive KPI Cards
    if (kpi) {
      const elPending = document.getElementById('statPending');
      if (elPending) elPending.innerText = Number(kpi.pendingLoans || 0).toLocaleString();

      const elPayoff = document.getElementById('statPayoff');
      if (elPayoff) elPayoff.innerText = `៛ ${Number(kpi.totalPayoff || 0).toLocaleString('en-US', { minimumFractionDigits: 0 })}`;

      const elOpenCases = document.getElementById('statOpenCases');
      if (elOpenCases) elOpenCases.innerText = Number(kpi.openCases || 0).toLocaleString();

      const elTotalLoans = document.getElementById('statTotalLoans');
      if (elTotalLoans) elTotalLoans.innerText = Number(kpi.totalLoans || 0).toLocaleString();

      const elResolvedToday = document.getElementById('statResolvedToday');
      if (elResolvedToday) elResolvedToday.innerText = Number(kpi.resolvedToday || 0).toLocaleString();
    }

    // 2. Chart 1: Product Types (Doughnut Chart)
    const ctxProd = document.getElementById('chartProductType');
    if (ctxProd && productTypes && typeof Chart !== 'undefined') {
      if (chartProductInstance) chartProductInstance.destroy();
      const labels = productTypes.map(p => p.category);
      const data = productTypes.map(p => p.count);
      chartProductInstance = new Chart(ctxProd, {
        type: 'doughnut',
        data: {
          labels,
          datasets: [{
            data,
            backgroundColor: ['#10b981', '#0284c7', '#f59e0b', '#8b5cf6', '#64748b'],
            borderWidth: 2,
            borderColor: '#ffffff'
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 12, font: { family: 'Kantumruy Pro', size: 12 } } },
            tooltip: {
              callbacks: {
                label: function(context) {
                  const idx = context.dataIndex;
                  const count = context.parsed;
                  const payoff = productTypes[idx] ? Number(productTypes[idx].payoffAmount).toLocaleString() : 0;
                  return ` ${context.label}: ${count} កម្ចី (៛ ${payoff})`;
                }
              }
            }
          }
        }
      });
    }

    // 3. Chart 2: Aging Buckets (Bar Chart)
    const ctxAging = document.getElementById('chartAgingBuckets');
    if (ctxAging && agingBuckets && typeof Chart !== 'undefined') {
      if (chartAgingInstance) chartAgingInstance.destroy();
      const labels = agingBuckets.map(b => b.bucket);
      const data = agingBuckets.map(b => b.count);
      chartAgingInstance = new Chart(ctxAging, {
        type: 'bar',
        data: {
          labels,
          datasets: [{
            label: 'ចំនួនកម្ចី',
            data,
            backgroundColor: ['#10b981', '#f59e0b', '#ea580c', '#ef4444'],
            borderRadius: 6
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false }
          },
          scales: {
            y: {
              beginAtZero: true,
              ticks: { precision: 0, font: { family: 'Kantumruy Pro' } }
            },
            x: {
              ticks: { font: { family: 'Kantumruy Pro' } }
            }
          }
        }
      });
    }

    // 4. Chart 3: Top Overdue Villages (Horizontal Bar Chart)
    const ctxVillages = document.getElementById('chartTopVillages');
    if (ctxVillages && topVillages && typeof Chart !== 'undefined') {
      if (chartVillagesInstance) chartVillagesInstance.destroy();
      const labels = topVillages.map(v => v.village || 'ផ្សេងៗ');
      const data = topVillages.map(v => Number((Number(v.payoffAmount || 0) / 1000000).toFixed(2)));
      chartVillagesInstance = new Chart(ctxVillages, {
        type: 'bar',
        data: {
          labels,
          datasets: [{
            label: 'បំណុល (លានរៀល)',
            data,
            backgroundColor: '#0284c7',
            borderRadius: 6
          }]
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: function(context) {
                  return ` សរុប: ៛ ${(context.parsed.x).toLocaleString('en-US', { minimumFractionDigits: 1 })} លានរៀល`;
                }
              }
            }
          },
          scales: {
            x: {
              beginAtZero: true,
              ticks: { font: { family: 'Kantumruy Pro' } }
            },
            y: {
              ticks: { font: { family: 'Kantumruy Pro' } }
            }
          }
        }
      });
    }
  } catch (err) {
    console.error('Failed to load dashboard analytics:', err);
  }
}

// -------------------------------------------------------------
// 2. Load Villages Dropdown (from Database)
// -------------------------------------------------------------

async function loadVillages() {
  const dropdown = document.getElementById('villageDropdown');
  if (!dropdown) return;
  const currentVal = dropdown.value;

  try {
    const params = new URLSearchParams();
    if (currentUser) {
      params.append('userRole', currentUser.role);
      params.append('userBranch', currentUser.branch);
    }
    const res = await fetch(`/api/villages?${params.toString()}`, { headers: getAuthHeaders() });
    const result = await res.json();

    if (result.success && Array.isArray(result.data)) {
      dropdown.innerHTML = '<option value="">-- បង្ហាញភូមិទាំងអស់ (Show All Villages) --</option>';
      result.data.forEach(v => {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = v;
        dropdown.appendChild(opt);
      });
      dropdown.value = currentVal;
    }
  } catch (err) {
    console.error('Error loading villages:', err);
  }
}

// -------------------------------------------------------------
// 3. Load Credit Officers (from Database)
// -------------------------------------------------------------
async function loadCreditOfficers() {
  const modalCO = document.getElementById('modalCO');
  const filterCO = document.getElementById('filterCO');

  try {
    const params = new URLSearchParams();
    if (currentUser) {
      if (currentUser.role) params.append('userRole', currentUser.role);
      if (currentUser.branch && !isGlobalBranchClient(currentUser.branch)) {
        params.append('userBranch', currentUser.branch);
      }
    }
    const queryStr = params.toString() ? `?${params.toString()}` : '';
    const res = await fetch(`/api/credit-officers${queryStr}`, { headers: getAuthHeaders() });
    const result = await res.json();

    if (result.success && Array.isArray(result.data)) {
      modalCO.innerHTML = '<option value="">-- ជ្រើសរើសមន្ត្រី (Select CO) --</option>';
      filterCO.innerHTML = '<option value="">-- មន្ត្រីទាំងអស់ (All COs) --</option>';

      result.data.forEach(name => {
        const opt1 = document.createElement('option');
        opt1.value = name;
        opt1.textContent = name;
        modalCO.appendChild(opt1);

        const opt2 = document.createElement('option');
        opt2.value = name;
        opt2.textContent = name;
        filterCO.appendChild(opt2);
      });
    }
  } catch (err) {
    console.error('Error loading COs:', err);
  }
}

// -------------------------------------------------------------
// 4. Fetch Collection Loans Data
// -------------------------------------------------------------
async function fetchCollectionData() {
  if (!currentUser) {
    renderUnauthenticatedState();
    return;
  }
  const village = document.getElementById('villageDropdown') ? document.getElementById('villageDropdown').value : '';
  const productType = document.getElementById('productTypeDropdown') ? document.getElementById('productTypeDropdown').value : '';
  const tbody = document.getElementById('collectionTableBody');

  tbody.innerHTML = `
    <tr>
      <td colspan="15" class="text-center loading-row">
        <i class="fa-solid fa-spinner fa-spin"></i> កំពុងទាញទិន្នន័យពី Database...
      </td>
    </tr>
  `;

  try {
    const params = new URLSearchParams();
    if (village) params.append('village', village);
    if (productType) params.append('productType', productType);

    if (currentUser) {
      params.append('userRole', currentUser.role);
      params.append('userName', currentUser.name);
      params.append('userBranch', currentUser.branch);
    }

    const url = `/api/loans?${params.toString()}`;
    const res = await fetch(url, { headers: getAuthHeaders() });
    const result = await res.json();

    if (result.success) {
      collectionCache = result.data || [];
      renderCollectionTable(collectionCache);
      updateRoleScopeBadges();
    } else {
      tbody.innerHTML = `<tr><td colspan="15" class="text-center text-danger">កំហុស៖ ${result.error}</td></tr>`;
    }
  } catch (err) {
    console.error('Fetch collection data error:', err);
    tbody.innerHTML = `<tr><td colspan="15" class="text-center text-danger">កំហុសក្នុងការទាញទិន្នន័យ៖ ${err.message || 'មិនអាចភ្ជាប់ទៅកាន់ប្រព័ន្ធបានទេ'}</td></tr>`;
  }
}

function renderCollectionTable(data) {
  const tbody = document.getElementById('collectionTableBody');
  tbody.innerHTML = '';

  if (!data || data.length === 0) {
    tbody.innerHTML = '<tr><td colspan="14" class="text-center" style="padding: 24px; color: var(--text-muted);">មិនមានទិន្នន័យកម្ចីយឺតយ៉ាវទេ (No overdue loans found)</td></tr>';
    return;
  }

  data.forEach(row => {
    const currencySymbol = row.currency === 'USD' ? '$' : (row.currency === 'KHR' ? '៛ ' : '$');
    const isKHR = row.currency === 'KHR';
    const principalFormatted = row.principal ? `${currencySymbol}${Number(row.principal).toLocaleString('en-US', { minimumFractionDigits: isKHR ? 0 : 2 })}` : `${currencySymbol}0`;
    const amountDueFormatted = row.amountDue ? `${currencySymbol}${Number(row.amountDue).toLocaleString('en-US', { minimumFractionDigits: isKHR ? 0 : 2 })}` : '-';

    const phoneDisplay = row.customerPhone 
      ? `<a href="tel:${escapeHtml(row.customerPhone)}" class="phone-link" title="Call customer"><i class="fa-solid fa-phone"></i> ${escapeHtml(row.customerPhone)}</a>` 
      : '<span style="color: #94a3b8;">-</span>';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${row.no}</td>
      <td>${escapeHtml(row.village || '')}</td>
      <td>
        <strong>${escapeHtml(row.loanCode || '')}</strong>
        ${row.customerCode ? `<div style="font-size: 0.75rem; color: #64748b;">${escapeHtml(row.customerCode)}</div>` : ''}
      </td>
      <td class="sticky-col">${escapeHtml(row.customerName || '')}</td>
      <td class="col-hide-mobile">${phoneDisplay}</td>
      <td class="col-hide-mobile">${escapeHtml(row.guarantor || '-')}</td>
      <td class="col-hide-mobile">${escapeHtml(row.productType || '')}</td>
      <td class="col-hide-mobile"><span class="badge badge-info">${escapeHtml(row.loanCycle || '1')}</span></td>
      <td>${principalFormatted}</td>
      <td><span class="badge badge-danger">${escapeHtml(String(row.timesLate || '-'))}</span></td>
      <td>${row.dueDate || '-'}</td>
      <td><span class="badge badge-warning">${row.daysLate ? (String(row.daysLate).includes('ថ្ងៃ') ? row.daysLate : row.daysLate + ' ថ្ងៃ') : (row.daysLate === 0 ? '0 ថ្ងៃ' : '-')}</span></td>
      <td><strong style="color: #b45309;">${amountDueFormatted}</strong></td>
      <td>
        <button class="btn btn-action-small" onclick="openModal('${escapeHtml(row.loanCode)}', '${escapeHtml(row.customerName)}', '${escapeHtml(row.customerPhone || '')}', '${escapeHtml(row.guarantor || '')}', '${escapeHtml(row.creditOfficer || '')}')">
          <i class="fa-solid fa-pen"></i> បញ្ចូល
        </button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

// Search filter in collection table
function filterLocalCollectionTable() {
  const keyword = document.getElementById('collectionSearch').value.toLowerCase().trim();
  if (!keyword) {
    renderCollectionTable(collectionCache);
    return;
  }
  const filtered = collectionCache.filter(row => 
    (row.loanCode && row.loanCode.toLowerCase().includes(keyword)) ||
    (row.customerName && row.customerName.toLowerCase().includes(keyword)) ||
    (row.customerPhone && row.customerPhone.toLowerCase().includes(keyword)) ||
    (row.guarantor && row.guarantor.toLowerCase().includes(keyword)) ||
    (row.village && row.village.toLowerCase().includes(keyword))
  );
  renderCollectionTable(filtered);
}

// -------------------------------------------------------------
// 5. Modal for Reason & Solution Submission & Updating
// -------------------------------------------------------------
function openModal(loanCode, customerName, customerPhone = '', guarantor = '', creditOfficer = '', promisedAmount = '', meetingDate = '', paymentDate = '', solution = '', isUpdate = false, customerClassification = '') {
  document.getElementById('modalLoanCode').value = loanCode || '';
  document.getElementById('modalCustomerName').value = customerName || '';
  document.getElementById('modalCustomerPhone').value = customerPhone || 'គ្មានលេខទូរស័ព្ទ';
  document.getElementById('modalGuarantor').value = guarantor || 'គ្មាន';
  document.getElementById('modalCO').value = creditOfficer || '';
  document.getElementById('modalMeetingDate').value = meetingDate || '';
  document.getElementById('modalPaymentDate').value = paymentDate || getLocalTodayString();
  document.getElementById('modalPromisedAmount').value = (promisedAmount !== '' && promisedAmount !== null && promisedAmount !== undefined && Number(promisedAmount) > 0) ? promisedAmount : '';
  const classEl = document.getElementById('modalCustomerClassification');
  if (classEl) classEl.value = customerClassification || '';
  document.getElementById('modalSolution').value = solution || '';

  const modalTitle = document.querySelector('#reasonModal .modal-title span');
  const btnSubmit = document.getElementById('btnSubmitReason');
  if (isUpdate) {
    if (modalTitle) modalTitle.innerText = 'កែប្រែដំណោះស្រាយ និងកំណត់ត្រា (Update Solution)';
    if (btnSubmit) btnSubmit.innerHTML = '<i class="fa-solid fa-check"></i> ធ្វើបច្ចុប្បន្នភាព (Update in TiDB)';
  } else {
    if (modalTitle) modalTitle.innerText = 'បន្ថែមដំណោះស្រាយ និងកំណត់ត្រា (Add Solution)';
    if (btnSubmit) btnSubmit.innerHTML = '<i class="fa-solid fa-check"></i> រក្សាទុកទិន្នន័យ (Save to TiDB)';
  }

  const modal = document.getElementById('reasonModal');
  modal.classList.add('show');
  document.body.classList.add('modal-open');
}

function openUpdateModal(loanCode, customerName, customerPhone, guarantor, creditOfficer, meetingDate, paymentDate, promisedAmount, solution, customerClassification = '') {
  openModal(loanCode, customerName, customerPhone, guarantor, creditOfficer, promisedAmount, meetingDate, paymentDate, solution, true, customerClassification);
}

function closeModal() {
  const modal = document.getElementById('reasonModal');
  modal.classList.remove('show');
  document.body.classList.remove('modal-open');
}

// Close modal when clicking outside content
window.addEventListener('click', (e) => {
  const modal = document.getElementById('reasonModal');
  if (e.target === modal) {
    closeModal();
  }
});

async function handleSubmitReason(event) {
  event.preventDefault();

  const btn = document.getElementById('btnSubmitReason');
  const payload = {
    loanCode: document.getElementById('modalLoanCode').value,
    customerName: document.getElementById('modalCustomerName').value,
    creditOfficer: document.getElementById('modalCO').value,
    paymentDate: document.getElementById('modalPaymentDate').value,
    promisedAmount: document.getElementById('modalPromisedAmount').value ? parseFloat(document.getElementById('modalPromisedAmount').value) : 0,
    customerClassification: document.getElementById('modalCustomerClassification') ? document.getElementById('modalCustomerClassification').value : '',
    meetingDate: document.getElementById('modalMeetingDate').value,
    solution: document.getElementById('modalSolution').value
  };

  if (!payload.creditOfficer || !payload.paymentDate || !payload.solution.trim()) {
    showToast('សូមបំពេញព័ត៌មានដែលចាំបាច់ទាំងអស់', 'error');
    return;
  }

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> កំពុងរក្សាទុក...';

  try {
    const res = await fetch('/api/resolutions', {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload)
    });

    const result = await res.json();
    if (result.success) {
      showToast(result.message || 'បានរក្សាទុកដោយជោគជ័យ!', 'success');
      closeModal();
      fetchCollectionData();
      if (document.getElementById('tabReport') && document.getElementById('tabReport').classList.contains('active')) {
        fetchReportData();
      }
      loadVillages();
      checkDbStatus();
      loadDashboardAnalytics();
    } else {
      showToast(`កំហុស៖ ${result.message}`, 'error');
    }
  } catch (err) {
    showToast('កំហុសប្រព័ន្ធ៖ មិនអាចរក្សាទុកទិន្នន័យបានទេ', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-check"></i> រក្សាទុកទិន្នន័យ (Save to TiDB)';
  }
}

// -------------------------------------------------------------
// 6. Fetch PAR Report Data (Tab 2)
// -------------------------------------------------------------
async function fetchReportData() {
  if (!currentUser) {
    renderUnauthenticatedState();
    return;
  }
  const filterDateInput = document.getElementById('filterDate');
  let filterDate = filterDateInput ? filterDateInput.value : '';
  if (!filterDate) {
    filterDate = getLocalTodayString();
    if (filterDateInput) filterDateInput.value = filterDate;
  }
  const filterCO = document.getElementById('filterCO').value;
  const tbody = document.getElementById('reportTableBody');

  tbody.innerHTML = `
    <tr>
      <td colspan="11" class="text-center loading-row">
        <i class="fa-solid fa-spinner fa-spin"></i> កំពុងទាញទិន្នន័យរបាយការណ៍...
      </td>
    </tr>
  `;

  try {
    const params = new URLSearchParams();
    params.append('filterDate', filterDate);
    params.append('status', 'Open');
    if (filterCO) params.append('filterCO', filterCO);

    if (currentUser) {
      params.append('userRole', currentUser.role);
      params.append('userName', currentUser.name);
      params.append('userBranch', currentUser.branch);
    }

    const res = await fetch(`/api/reports?${params.toString()}`, { headers: getAuthHeaders() });
    const result = await res.json();

    if (result.success) {
      tbody.innerHTML = '';
      updateRoleScopeBadges();
      if (!result.data || result.data.length === 0) {
        tbody.innerHTML = '<tr><td colspan="11" class="text-center">មិនមានអតិថិជនដល់ថ្ងៃណាត់ និងស្ថានភាព Open ស្របតាមលក្ខខណ្ឌស្វែងរកទេ</td></tr>';
        return;
      }

      result.data.forEach(row => {
        const loanCode = row.loanCode || row[0] || '';
        const custName = row.customerName || row[1] || '';
        const payoff = row.payoffAmountFormatted || row[2] || '-';
        const pDate = row.paymentDate || row[3] || '-';
        const promisedAmt = row.promisedAmountFormatted || row[4] || '-';
        const classification = row.customerClassification || '';
        const mDate = row.meetingDate && row.meetingDate !== '-' ? row.meetingDate : (row[5] || '-');
        const rDate = row.reportDate || row[6] || '-';
        const co = row.creditOfficer || row[7] || '';
        const sol = row.solution || row[8] || '';
        const rawPromised = row.rawPromisedAmount !== undefined ? row.rawPromisedAmount : (parseFloat(String(row[4]).replace(/[^0-9.]/g, '')) || 0);
        const phone = row.customerPhone || '';
        const guar = row.guarantor || '';

        let classBadgeHtml = '<span style="color: #94a3b8;">-</span>';
        if (classification) {
          const badgeClass = classification === 'គ្មានឆន្ទះ-គ្មានលុយ'
            ? 'badge-danger'
            : (classification === 'មានឆន្ទះ-គ្មានលុយ' ? 'badge-warning' : 'badge-info');
          classBadgeHtml = `<span class="badge ${badgeClass}">${escapeHtml(classification)}</span>`;
        }

        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><strong>${escapeHtml(loanCode)}</strong></td>
          <td class="sticky-col">${escapeHtml(custName)}</td>
          <td><strong style="color: #b91c1c;">${escapeHtml(payoff)}</strong></td>
          <td>${escapeHtml(pDate)}</td>
          <td><strong style="color: #0284c7;">${escapeHtml(promisedAmt)}</strong></td>
          <td>${classBadgeHtml}</td>
          <td>${escapeHtml(mDate)}</td>
          <td>${escapeHtml(rDate)}</td>
          <td><span class="badge badge-info">${escapeHtml(co)}</span></td>
          <td style="max-width: 300px;">${escapeHtml(sol)}</td>
          <td style="text-align: center; white-space: nowrap;">
            <button class="btn btn-action-small" onclick="openUpdateModal('${escapeHtml(loanCode)}', '${escapeHtml(custName)}', '${escapeHtml(phone)}', '${escapeHtml(guar)}', '${escapeHtml(co)}', '${escapeHtml(mDate === '-' ? '' : mDate)}', '${escapeHtml(pDate === '-' ? '' : pDate)}', '${rawPromised}', '${escapeHtml(sol)}', '${escapeHtml(classification)}')" title="កែប្រែដំណោះស្រាយ">
              <i class="fa-solid fa-pen-to-square"></i> កែប្រែ
            </button>
            <button class="btn btn-action-small" style="background-color: #16a34a; color: white; margin-left: 4px;" onclick="openPayoffModal('${escapeHtml(loanCode)}', '${escapeHtml(custName)}')" title="កំណត់ថាបានបង់ដាច់ (មិនបង្ហាញក្នុងរបាយការណ៍ទៀតឡើយ)">
              <i class="fa-solid fa-check-double"></i> បង់ដាច់
            </button>
          </td>
        `;
        tbody.appendChild(tr);
      });
    } else {
      tbody.innerHTML = `<tr><td colspan="11" class="text-center text-danger">កំហុស៖ ${result.error}</td></tr>`;
    }
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="11" class="text-center text-danger">មិនអាចភ្ជាប់ទៅកាន់ប្រព័ន្ធបានទេ</td></tr>`;
  }
}

// -------------------------------------------------------------
// 6.5 Modal: Confirm Payoff (បង់ដាច់)
// -------------------------------------------------------------
function openPayoffModal(loanCode, customerName) {
  document.getElementById('payoffModalLoanCode').value = loanCode || '';
  document.getElementById('payoffModalCustName').value = customerName || '';
  document.getElementById('payoffModalCustomerName').innerText = customerName || '-';
  document.getElementById('payoffModalLoanCodeDisplay').innerText = loanCode || '-';
  document.getElementById('payoffModalNote').value = 'បានបង់ផ្តាច់រួចរាល់ 100%';

  const modal = document.getElementById('payoffModal');
  if (modal) {
    modal.classList.add('show');
    document.body.classList.add('modal-open');
  }
}

function closePayoffModal() {
  const modal = document.getElementById('payoffModal');
  if (modal) {
    modal.classList.remove('show');
    document.body.classList.remove('modal-open');
  }
}

window.addEventListener('click', (e) => {
  const modal = document.getElementById('payoffModal');
  if (e.target === modal) {
    closePayoffModal();
  }
});

async function executePayoff() {
  const loanCode = document.getElementById('payoffModalLoanCode').value;
  const customerName = document.getElementById('payoffModalCustName').value;
  const note = document.getElementById('payoffModalNote').value.trim();

  if (!loanCode) return;

  const btn = document.getElementById('btnConfirmPayoff');
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> កំពុងដំណើរការ...';

  try {
    const res = await fetch('/api/resolutions/settle', {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ loanCode, customerName, note })
    });
    const result = await res.json();

    if (result.success) {
      showToast(result.message || 'បានកំណត់ថាបង់ដាច់ជោគជ័យ!', 'success');
      closePayoffModal();
      fetchReportData();
      fetchCollectionData();
      loadDashboardAnalytics();
      checkDbStatus();
    } else {
      showToast(result.message || 'មិនអាចកំណត់ថាបង់ដាច់បានទេ!', 'error');
    }
  } catch (err) {
    showToast('កំហុសប្រព័ន្ធក្នុងការកំណត់បង់ដាច់', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
}

function markAsPaidOff(loanCode, customerName) {
  openPayoffModal(loanCode, customerName);
}

// -------------------------------------------------------------
// 6.6 Telegram Report Dispatcher Modal Logic
// -------------------------------------------------------------
async function openTelegramModal() {
  const modal = document.getElementById('telegramModal');
  if (!modal) return;

  modal.classList.add('show');
  document.body.classList.add('modal-open');

  const branchSelect = document.getElementById('tgBranchSelect');
  const chatIdInput = document.getElementById('tgChatId');
  const botTokenInput = document.getElementById('tgBotToken');
  const scopedBranch = getScopedBranchClient();

  try {
    const [branchesRes, configRes] = await Promise.all([
      fetch('/api/telegram/branches', { headers: getAuthHeaders() }).then(r => r.json()).catch(() => ({ success: false })),
      fetch('/api/telegram/config', { headers: getAuthHeaders() }).then(r => r.json()).catch(() => ({ success: false }))
    ]);

    if (configRes && configRes.success) {
      if (configRes.botToken && botTokenInput) botTokenInput.value = configRes.botToken;
      if (configRes.chatId && chatIdInput && !chatIdInput.value) chatIdInput.value = configRes.chatId;
    }

    if (branchSelect) {
      let branches = (branchesRes && branchesRes.success && Array.isArray(branchesRes.branches)) ? branchesRes.branches : [];
      if (scopedBranch) {
        branches = branches.filter(b => String(b.branchName || '').trim() === scopedBranch);
        if (branches.length === 0) {
          branches = [{ branchName: scopedBranch, groupChatId: '' }];
        }
      }

      const previousValue = branchSelect.value;
      branchSelect.innerHTML = scopedBranch
        ? ''
        : '<option value="">-- ជ្រើសរើសសាខា (Select Branch) --</option>';

      branches.forEach(b => {
        const opt = document.createElement('option');
        opt.value = b.branchName;
        opt.dataset.chatId = b.groupChatId || '';
        const cidText = b.groupChatId ? ` (Chat ID: ${b.groupChatId})` : ' (គ្មាន Chat ID)';
        opt.innerText = `${b.branchName}${cidText}`;
        branchSelect.appendChild(opt);
      });

      if (scopedBranch) {
        branchSelect.value = scopedBranch;
        branchSelect.disabled = true;
      } else {
        branchSelect.disabled = false;
        if (currentUser && isGlobalAdminClient() && branches.some(b => b.branchName === 'ទូទាំងស្ថាប័ន')) {
          branchSelect.value = 'ទូទាំងស្ថាប័ន';
        } else if (previousValue && branches.some(b => b.branchName === previousValue)) {
          branchSelect.value = previousValue;
        } else if (branches.length === 1) {
          branchSelect.selectedIndex = 1;
        } else if (branches.length > 1) {
          const firstWithChatId = branches.find(b => b.groupChatId);
          branchSelect.value = firstWithChatId ? firstWithChatId.branchName : branches[0].branchName;
        }
      }

      // Sync chatId into tgChatId from selected option
      const selectedOpt = branchSelect.options[branchSelect.selectedIndex];
      if (selectedOpt && selectedOpt.dataset && selectedOpt.dataset.chatId) {
        if (chatIdInput) chatIdInput.value = selectedOpt.dataset.chatId;
      }
    }
  } catch (e) {
    console.error('Error fetching tg config/branches:', e);
  }

  generateTelegramPreview();
}

function handleTelegramBranchChange() {
  const branchSelect = document.getElementById('tgBranchSelect');
  const chatIdInput = document.getElementById('tgChatId');
  if (branchSelect && chatIdInput) {
    const selectedOpt = branchSelect.options[branchSelect.selectedIndex];
    if (selectedOpt && selectedOpt.dataset && selectedOpt.dataset.chatId) {
      chatIdInput.value = selectedOpt.dataset.chatId;
    }
  }
  generateTelegramPreview();
}

function closeTelegramModal() {
  const modal = document.getElementById('telegramModal');
  if (modal) {
    modal.classList.remove('show');
    document.body.classList.remove('modal-open');
  }
}

window.addEventListener('click', (e) => {
  const tgModal = document.getElementById('telegramModal');
  if (e.target === tgModal) {
    closeTelegramModal();
  }
});

function escapeHtmlText(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function previewTelegramPdf(officerName = '') {
  const filterDate = document.getElementById('filterDate') ? document.getElementById('filterDate').value : '';
  const selectedCO = officerName || (document.getElementById('filterCO') ? document.getElementById('filterCO').value : '');
  const scopedBranch = getScopedBranchClient();
  const filterBranch = scopedBranch || (document.getElementById('tgBranchSelect') ? document.getElementById('tgBranchSelect').value : '');

  const params = new URLSearchParams();
  if (filterDate) params.append('filterDate', filterDate);
  if (selectedCO) params.append('filterCO', selectedCO);
  if (filterBranch) params.append('filterBranch', filterBranch);
  if (currentUser && currentUser.token) params.append('token', currentUser.token);

  window.open(`/api/telegram/preview-pdf?${params.toString()}`, '_blank', 'noopener');
}

async function generateTelegramPreview() {
  const previewBox = document.getElementById('tgMessagePreview');
  const summaryBox = document.getElementById('telegramAlertSummary');
  const previewPdfBtn = document.getElementById('btnPreviewTelegramPdf');
  const filterDate = document.getElementById('filterDate') ? document.getElementById('filterDate').value : '';
  const filterCO = document.getElementById('filterCO') ? document.getElementById('filterCO').value : '';
  const filterBranch = document.getElementById('tgBranchSelect') ? document.getElementById('tgBranchSelect').value : '';

  if (previewPdfBtn) previewPdfBtn.disabled = true;
  if (previewBox) previewBox.innerHTML = '<div style="padding: 16px; text-align: center; color: #64748b;"><i class="fa-solid fa-spinner fa-spin"></i> កំពុងទាញទិន្នន័យ និងបំបែកឯកសារ PDF តាមមន្ត្រីឥណទាន...</div>';
  if (summaryBox) summaryBox.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="color: #0284c7;"></i> កំពុងត្រួតពិនិត្យ...';

  try {
    const params = new URLSearchParams();
    if (filterDate) params.append('filterDate', filterDate);
    if (filterCO) params.append('filterCO', filterCO);
    if (filterBranch) params.append('filterBranch', filterBranch);

    const res = await fetch(`/api/telegram/preview?${params.toString()}`, { headers: getAuthHeaders() });
    const result = await res.json();

    if (result.success) {
      const groups = Array.isArray(result.groups) ? result.groups : [];
      if (previewPdfBtn) previewPdfBtn.disabled = !(result.count > 0);

      if (previewBox) {
        if (result.count > 0 && groups.length > 0) {
          const sectionsHtml = groups.map((group, gIdx) => {
            const rowsHtml = group.records.map(r => `
              <tr>
                <td style="text-align:center; font-weight:600; padding:6px; border:1px solid #cbd5e1;">${escapeHtmlText(r.no)}</td>
                <td style="padding:6px; border:1px solid #cbd5e1; font-weight:600;">${escapeHtmlText(r.creditOfficer)}</td>
                <td style="padding:6px; border:1px solid #cbd5e1;">${escapeHtmlText(r.village)}</td>
                <td style="padding:6px; border:1px solid #cbd5e1; text-align:center; color:#0369a1; font-weight:600; white-space:nowrap;">${escapeHtmlText(r.loanCode)}</td>
                <td style="padding:6px; border:1px solid #cbd5e1; font-weight:600; color:#0f172a;">${escapeHtmlText(r.customerName || '-')}</td>
                <td style="padding:6px; border:1px solid #cbd5e1; text-align:right; color:#047857; font-weight:600; white-space:nowrap;">${escapeHtmlText(r.promisedAmountFormatted)}</td>
                <td style="padding:6px; border:1px solid #cbd5e1; text-align:center; white-space:nowrap;">${escapeHtmlText(r.paymentDate)}</td>
                <td style="padding:6px; border:1px solid #cbd5e1; text-align:center;">${escapeHtmlText(r.customerClassification)}</td>
                <td style="padding:6px; border:1px solid #cbd5e1;">${escapeHtmlText(r.solution)}</td>
              </tr>
            `).join('');

            const encodedCo = encodeURIComponent(group.creditOfficer);
            return `
              <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; ${gIdx > 0 ? 'margin-top: 12px;' : ''}">
                <div style="background: #f1f5f9; padding: 7px 10px; display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; border-bottom: 1px solid #cbd5e1;">
                  <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <span style="display: inline-flex; align-items: center; gap: 5px; background: #fee2e2; color: #b91c1c; font-weight: 700; padding: 2px 8px; border-radius: 4px; font-size: 0.78rem;">
                      <i class="fa-solid fa-file-pdf"></i> ${escapeHtmlText(group.filename)}
                    </span>
                    <span style="font-size: 0.78rem; color: #334155;">
                      (${group.count} នាក់ • ប្រាក់សន្យា៖ <strong style="color:#047857;">${escapeHtmlText(group.totalPromisedFormatted)}</strong>)
                    </span>
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm" style="padding: 2px 8px; font-size: 0.74rem; background: #dc2626; color: #fff; border-color: #dc2626;" onclick="previewTelegramPdf(decodeURIComponent('${encodedCo}'))">
                    <i class="fa-solid fa-eye"></i> មើល PDF
                  </button>
                </div>
                <table style="width:100%; border-collapse:collapse; font-size:0.79rem;">
                  <thead>
                    <tr style="background:#1e3a5f; color:#fff;">
                      <th style="padding:6px 5px; border:1px solid #334e68; text-align:center; white-space:nowrap;">លេខរៀង</th>
                      <th style="padding:6px 5px; border:1px solid #334e68;">មន្ត្រីឥណទាន</th>
                      <th style="padding:6px 5px; border:1px solid #334e68;">ភូមិ</th>
                      <th style="padding:6px 5px; border:1px solid #334e68; text-align:center;">លេខកូដកម្ចី</th>
                      <th style="padding:6px 5px; border:1px solid #334e68;">ឈ្មោះអតិថិជន</th>
                      <th style="padding:6px 5px; border:1px solid #334e68; text-align:right;">ប្រាក់សន្យាបង់</th>
                      <th style="padding:6px 5px; border:1px solid #334e68; text-align:center;">កាលបរិច្ឆេទសន្យា</th>
                      <th style="padding:6px 5px; border:1px solid #334e68; text-align:center;">ចំណាត់ថ្នាក់អតិថិជន</th>
                      <th style="padding:6px 5px; border:1px solid #334e68;">ដំណោះស្រាយ</th>
                    </tr>
                  </thead>
                  <tbody>${rowsHtml}</tbody>
                </table>
              </div>
            `;
          }).join('');

          previewBox.innerHTML = sectionsHtml;
        } else {
          previewBox.innerHTML = `<div style="padding: 16px; text-align: center; color: #64748b;">${escapeHtmlText(result.previewText || 'គ្មានទិន្នន័យ')}</div>`;
        }
      }
      if (summaryBox) {
        const branchTag = filterBranch ? ` (សាខា <strong>${escapeHtmlText(filterBranch)}</strong>)` : '';
        if (result.count > 0) {
          const fileCount = result.fileCount || groups.length;
          summaryBox.innerHTML = `
            <i class="fa-solid fa-file-pdf" style="color: #dc2626; font-size: 1.1rem; margin-right: 6px;"></i>
            ត្រៀមផ្ញើរបាយការណ៍ <strong>PDF ចំនួន ${fileCount} ឯកសារ</strong> (បំបែកតាមមន្ត្រីឥណទាននីមួយៗ) សរុបអតិថិជន <strong>${result.count}</strong> នាក់${branchTag} ត្រឹមថ្ងៃទី <strong>${escapeHtmlText(result.asOfDate || filterDate || 'ថ្ងៃនេះ')}</strong>។
          `;
          summaryBox.style.backgroundColor = '#fefce8';
          summaryBox.style.borderLeftColor = '#ca8a04';
        } else {
          summaryBox.innerHTML = `
            <i class="fa-solid fa-circle-check" style="color: #16a34a; font-size: 1.1rem; margin-right: 6px;"></i>
            មិនមានអតិថិជនណាដែលដល់ថ្ងៃណាត់ ឬហួសថ្ងៃណាត់បង់ប្រាក់ត្រឹមថ្ងៃទី <strong>${escapeHtmlText(result.asOfDate || filterDate || 'ថ្ងៃនេះ')}</strong>${branchTag} ឡើយ។
          `;
          summaryBox.style.backgroundColor = '#f0fdf4';
          summaryBox.style.borderLeftColor = '#16a34a';
        }
      }
    } else {
      if (previewBox) previewBox.innerText = `កំហុស៖ ${result.message}`;
    }
  } catch (err) {
    if (previewBox) previewBox.innerText = 'កំហុសក្នុងការបង្កើតទម្រង់របាយការណ៍ PDF';
  }
}

async function handleSendTelegramReport(e) {
  e.preventDefault();
  const branchSelect = document.getElementById('tgBranchSelect');
  const filterBranch = branchSelect ? branchSelect.value.trim() : '';
  const botToken = document.getElementById('tgBotToken').value.trim();
  const chatId = document.getElementById('tgChatId').value.trim();
  const saveConfig = document.getElementById('tgSaveSettings') ? document.getElementById('tgSaveSettings').checked : true;
  const filterDate = document.getElementById('filterDate') ? document.getElementById('filterDate').value : '';
  const filterCO = document.getElementById('filterCO') ? document.getElementById('filterCO').value : '';

  if (!filterBranch) {
    showToast('សូមជ្រើសរើសសាខា (Branch) ជាមុនសិន!', 'error');
    if (branchSelect) branchSelect.focus();
    return;
  }

  if (!chatId) {
    showToast('សាខានេះមិនទាន់មាន Telegram Group Chat ID ទេ! សូមបញ្ចូល Chat ID ឬកំណត់ក្នុងបញ្ជីបុគ្គលិក', 'error');
    document.getElementById('tgChatId').focus();
    return;
  }

  if (!botToken) {
    showToast('សូមបញ្ចូល Telegram Bot Token!', 'error');
    return;
  }

  const btn = document.getElementById('btnSendTelegram');
  const origHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> កំពុងបង្កើត និងផ្ញើ PDF...';

  try {
    const res = await fetch('/api/telegram/send-report', {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        botToken,
        chatId,
        saveConfig,
        filterDate,
        filterCO,
        filterBranch
      })
    });
    const result = await res.json();

    if (result.success) {
      showToast(result.message || 'បានផ្ញើរបាយការណ៍ PDF ទៅ Telegram ជោគជ័យ!', 'success');
      closeTelegramModal();
    } else {
      showToast(result.message || 'មិនអាចផ្ញើរបាយការណ៍ PDF បានទេ!', 'error');
    }
  } catch (err) {
    showToast('កំហុសប្រព័ន្ធក្នុងការផ្ញើរបាយការណ៍ PDF ទៅ Telegram', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = origHtml;
  }
}

// -------------------------------------------------------------
// 7. Add New Overdue Loan (Tab 3)
// -------------------------------------------------------------
async function handleAddNewLoan(event) {
  event.preventDefault();
  const btn = document.getElementById('btnSaveNewLoan');

  const payload = {
    loanCode: document.getElementById('newLoanCode').value.trim(),
    customerName: document.getElementById('newCustomerName').value.trim(),
    village: document.getElementById('newVillage').value.trim(),
    productType: document.getElementById('newProductType').value,
    principal: document.getElementById('newPrincipal').value,
    payoffAmount: document.getElementById('newPayoff').value,
    daysLate: document.getElementById('newDaysLate').value,
    dueDate: document.getElementById('newDueDate').value,
    timesLate: document.getElementById('newTimesLate').value,
    branchName: getScopedBranchClient() || ''
  };

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> កំពុងរក្សាទុក...';

  try {
    const res = await fetch('/api/loans', {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload)
    });

    const result = await res.json();
    if (result.success) {
      showToast(result.message || 'បានបញ្ចូលកម្ចីថ្មីជោគជ័យ!', 'success');
      document.getElementById('newLoanForm').reset();
      fetchCollectionData();
      loadVillages();
      checkDbStatus();
      // Switch back to collection tab
      switchTab(null, 'tabCollection');
    } else {
      showToast(`កំហុស៖ ${result.message}`, 'error');
    }
  } catch (err) {
    showToast('កំហុសប្រព័ន្ធ៖ មិនអាចបញ្ចូលទិន្នន័យបានទេ', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> រក្សាទុកកម្ចីថ្មី (Save to TiDB)';
  }
}

// -------------------------------------------------------------
// 8. Export Report Table to CSV (with UTF-8 BOM for Khmer support)
// -------------------------------------------------------------
function exportReportToCSV() {
  const table = document.getElementById('reportTable');
  const rows = Array.from(table.querySelectorAll('tr'));
  
  if (rows.length <= 1) {
    showToast('គ្មានទិន្នន័យសម្រាប់ទាញយកទេ', 'error');
    return;
  }

  const csvRows = [];
  rows.forEach(row => {
    let cells = Array.from(row.querySelectorAll('th, td'));
    // Omit the Action column (last column) if it contains button or header 'សកម្មភាព'
    if (cells.length >= 10 && (cells[cells.length - 1].innerText.includes('សកម្មភាព') || cells[cells.length - 1].querySelector('button'))) {
      cells = cells.slice(0, -1);
    }
    const line = cells.map(cell => {
      let text = cell.innerText.replace(/"/g, '""').trim();
      return `"${text}"`;
    }).join(',');
    csvRows.push(line);
  });

  // Prepend UTF-8 BOM (\uFEFF) so Excel displays Khmer unicode correctly
  const csvContent = '\uFEFF' + csvRows.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `PAR_Report_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  showToast('បានទាញយកឯកសារ CSV ជោគជ័យ!', 'success');
}

// -------------------------------------------------------------
// UI Utilities: Tab Navigation, Mobile Sidebar & Toasts
// -------------------------------------------------------------
const tabTitles = {
  'tabDashboard': '📊 ផ្ទាំងព័ត៌មាន (Dashboard)',
  'tabCollection': '📋 បញ្ចូលមូលហេតុ (Collection)',
  'tabReport': '📄 ទាញរបាយការណ៍ (PAR Report)',
  'tabAddLoan': '➕ បញ្ចូលកម្ចីថ្មី (Add Loan)',
  'tabImportManage': '📥 នាំចូល & សម្អាត (Import & Clean)'
};

function updateMobileHeaderTitle(tabId) {
  const el = document.getElementById('mobileActiveTabName');
  if (el && tabTitles[tabId]) {
    el.innerText = tabTitles[tabId];
  }
}

function toggleSidebar() {
  const sidebar = document.getElementById('mobileSidebar');
  if (sidebar && sidebar.classList.contains('open')) {
    closeSidebar();
  } else {
    openSidebar();
  }
}

function openSidebar() {
  const sidebar = document.getElementById('mobileSidebar');
  const overlay = document.getElementById('sidebarOverlay');
  if (sidebar) sidebar.classList.add('open');
  if (overlay) overlay.classList.add('open');
  document.body.classList.add('sidebar-open');
}

function closeSidebar() {
  const sidebar = document.getElementById('mobileSidebar');
  const overlay = document.getElementById('sidebarOverlay');
  if (sidebar) sidebar.classList.remove('open');
  if (overlay) overlay.classList.remove('open');
  document.body.classList.remove('sidebar-open');
}

function switchTab(event, tabId) {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.sidebar-nav-item').forEach(el => el.classList.remove('active'));

  const targetTab = document.getElementById(tabId);
  if (targetTab) targetTab.classList.add('active');

  // Highlight desktop buttons
  const activeBtns = Array.from(document.querySelectorAll('.tab-btn')).filter(b => (b.getAttribute('onclick') || '').includes(tabId));
  activeBtns.forEach(b => b.classList.add('active'));

  // Highlight mobile sidebar items
  const activeSidebarItems = Array.from(document.querySelectorAll('.sidebar-nav-item')).filter(b => (b.getAttribute('onclick') || '').includes(tabId));
  activeSidebarItems.forEach(b => b.classList.add('active'));

  // Update mobile active indicator & close sidebar
  updateMobileHeaderTitle(tabId);
  closeSidebar();

  // Scroll to top on mobile for easy reading
  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (tabId === 'tabDashboard') {
    loadDashboardAnalytics();
  } else if (tabId === 'tabCollection') {
    fetchCollectionData();
  } else if (tabId === 'tabReport') {
    fetchReportData();
  }
}

function showToast(message, type = 'info') {
  const toast = document.getElementById('toast');
  const msgEl = document.getElementById('toastMessage');
  const icon = document.getElementById('toastIcon');

  msgEl.innerText = message;
  toast.className = `toast toast-${type} show`;

  if (type === 'success') {
    icon.className = 'fa-solid fa-circle-check';
  } else if (type === 'error') {
    icon.className = 'fa-solid fa-circle-exclamation';
  } else {
    icon.className = 'fa-solid fa-circle-info';
  }

  setTimeout(() => {
    toast.classList.remove('show');
  }, 3500);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// -------------------------------------------------------------
// 9. Excel Import & File Input Helpers
// -------------------------------------------------------------
function updateFileName(input, targetId) {
  const display = document.getElementById(targetId);
  if (input.files && input.files.length > 0) {
    display.innerHTML = `<i class="fa-solid fa-file-excel" style="color: #107c41;"></i> ${escapeHtml(input.files[0].name)}`;
  } else {
    display.innerText = 'ជ្រើសរើសឯកសារ Excel...';
  }
}

// -------------------------------------------------------------
// Render Import Summary (Matched, Unmapped Extra, Missing Columns)
// -------------------------------------------------------------
function renderImportSummary(elementId, result, schemaType = 'loan') {
  const container = document.getElementById(elementId);
  if (!container) return;

  const matched = result.matchedHeaders || [];
  const unmapped = result.unmappedColumns || [];
  const missing = result.missingHeaders || [];
  const sheetName = result.sheetName || 'សន្លឹកទិន្នន័យ';
  const count = result.count || 0;

  let html = `
    <div class="import-summary-title">
      <span><i class="fa-solid fa-circle-check" style="color: #16a34a;"></i> នាំចូលជោគជ័យ: <strong>${count}</strong> ${schemaType === 'loan' ? 'កម្ចី' : 'នាក់'} (សន្លឹក: ${escapeHtml(sheetName)})</span>
      <span class="badge badge-success">${matched.length} ជួរឈរត្រូវគ្នា</span>
    </div>
  `;

  // Matched Columns
  if (matched.length > 0) {
    html += `
      <div class="import-summary-section">
        <div class="import-summary-label">
          <i class="fa-solid fa-check-double" style="color: #16a34a;"></i>
          <span>ជួរឈរដែលបានផ្គូផ្គង និងទាញទិន្នន័យចូល (${matched.length}):</span>
        </div>
        <div class="import-pill-list">
          ${matched.map(m => `<span class="import-pill import-pill-success" title="Header ក្នុង File: '${escapeHtml(m.rawHeader)}'"><i class="fa-solid fa-check"></i> ${escapeHtml(m.label || m.key)}</span>`).join('')}
        </div>
      </div>
    `;
  }

  // Unmapped Extra Columns (Ignored)
  if (unmapped.length > 0) {
    html += `
      <div class="import-summary-section">
        <div class="import-summary-label" style="color: #b45309;">
          <i class="fa-solid fa-filter-circle-xmark" style="color: #b45309;"></i>
          <span>ជួរឈរបន្ថែមក្រៅពីប្រព័ន្ធ (បានរំលងមិនទាញចូល ${unmapped.length}):</span>
        </div>
        <div class="import-pill-list">
          ${unmapped.map(u => `<span class="import-pill import-pill-warning" title="បានរំលងមិនទាញចូល"><i class="fa-solid fa-ban"></i> ${escapeHtml(u.rawHeader)}</span>`).join('')}
        </div>
      </div>
    `;
  }

  // Missing Columns Defaulted
  if (missing.length > 0) {
    html += `
      <div class="import-summary-section">
        <div class="import-summary-label" style="color: #0369a1;">
          <i class="fa-solid fa-circle-info" style="color: #0284c7;"></i>
          <span>ជួរឈរខ្វះខាតក្នុងឯកសារ (ប្រព័ន្ធបំពេញលំនាំដើមស្វ័យប្រវត្តិ ${missing.length}):</span>
        </div>
        <div class="import-pill-list">
          ${missing.map(m => `<span class="import-pill import-pill-info" title="បំពេញតម្លៃលំនាំដើម"><i class="fa-solid fa-plus"></i> ${escapeHtml(m.kh || m.key)}</span>`).join('')}
        </div>
      </div>
    `;
  }

  if (schemaType === 'loan') {
    html += `
      <div style="margin-top: 14px; text-align: right;">
        <button type="button" class="btn btn-secondary btn-sm" onclick="switchTab(null, 'tabCollection')">
          <i class="fa-solid fa-list-check"></i> ពិនិត្យមើលបញ្ជីកម្ចីប្រមូល (ទៅផ្ទាំង Collection) &rarr;
        </button>
      </div>
    `;
  }

  container.innerHTML = html;
  container.style.display = 'block';
}

// -------------------------------------------------------------
// 8.5 Branch Scope Options for Loan Import & Strict Branch Isolation
// -------------------------------------------------------------
async function loadImportBranchOptions() {
  const branchSelect = document.getElementById('loanImportBranch');
  if (!branchSelect) return;

  const scopedBranch = getScopedBranchClient();
  if (scopedBranch) {
    branchSelect.innerHTML = '';
    const opt = document.createElement('option');
    opt.value = scopedBranch;
    opt.innerText = `🔒 សាខា ${scopedBranch} (សិទ្ធិប្រចាំសាខាប៉ុណ្ណោះ)`;
    branchSelect.appendChild(opt);
    branchSelect.value = scopedBranch;
    branchSelect.disabled = true;
    return;
  }

  branchSelect.disabled = false;
  try {
    const res = await fetch('/api/branches', { headers: getAuthHeaders() });
    const result = await res.json();
    if (result.success && Array.isArray(result.branches)) {
      const prevVal = branchSelect.value;
      branchSelect.innerHTML = '<option value="">-- ចាប់យកសាខាស្វ័យប្រវត្តិ (Auto-Detect Branch from Excel) --</option>';

      result.branches.forEach(b => {
        const opt = document.createElement('option');
        opt.value = b.branchName;
        opt.innerText = `${b.branchName} (${b.staffCount} មន្ត្រី)`;
        branchSelect.appendChild(opt);
      });

      if (prevVal && Array.from(branchSelect.options).some(o => o.value === prevVal)) {
        branchSelect.value = prevVal;
      }
    }
  } catch (err) {
    console.error('Failed to load import branch options:', err);
  }
}

async function handleImportLoans(event) {
  event.preventDefault();
  const fileInput = document.getElementById('loanExcelFile');
  const branchSelect = document.getElementById('loanImportBranch');
  const selectedBranch = branchSelect ? branchSelect.value.trim() : '';
  const clearOldCheck = document.getElementById('clearOldLoansCheck');
  const clearOld = clearOldCheck ? clearOldCheck.checked : true;
  const btn = document.getElementById('btnImportLoans');

  if (!fileInput.files || fileInput.files.length === 0) {
    showToast('សូមជ្រើសរើសឯកសារ Excel កម្ចី (Please select an Excel file)', 'error');
    return;
  }

  const formData = new FormData();
  formData.append('file', fileInput.files[0]);
  formData.append('branchName', selectedBranch);
  formData.append('clearOld', clearOld);

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> កំពុងដំណើរការនាំចូល...';

  try {
    const res = await fetch('/api/import/loans', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: formData
    });
    const result = await res.json();

    if (result.success) {
      showToast(result.message || 'បាននាំចូលកម្ចីជោគជ័យ!', 'success');
      document.getElementById('importLoansForm').reset();
      document.getElementById('loanFileName').innerText = 'ជ្រើសរើសឯកសារ Excel កម្ចី...';
      const clearCheck = document.getElementById('clearOldLoansCheck');
      if (clearCheck) clearCheck.checked = true;
      renderImportSummary('loanImportSummary', result, 'loan');
      fetchCollectionData();
      loadVillages();
      loadImportBranchOptions();
      checkDbStatus();
    } else {
      showToast(`កំហុស៖ ${result.message}`, 'error');
    }
  } catch (err) {
    showToast('កំហុសប្រព័ន្ធ៖ មិនអាចនាំចូលឯកសារបានទេ', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-upload"></i> ចាប់ផ្តើមនាំចូលកម្ចី (Upload & Import)';
  }
}

async function handleImportStaff(event) {
  event.preventDefault();
  const fileInput = document.getElementById('staffExcelFile');
  const clearOld = document.getElementById('clearOldStaffCheck').checked;
  const btn = document.getElementById('btnImportStaff');

  if (!fileInput.files || fileInput.files.length === 0) {
    showToast('សូមជ្រើសរើសឯកសារ Excel បុគ្គលិក', 'error');
    return;
  }

  const formData = new FormData();
  formData.append('file', fileInput.files[0]);
  formData.append('clearOld', clearOld);

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> កំពុងដំណើរការនាំចូល...';

  try {
    const res = await fetch('/api/import/staff', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: formData
    });
    const result = await res.json();

    if (result.success) {
      showToast(result.message || 'បាននាំចូលបុគ្គលិកជោគជ័យ!', 'success');
      document.getElementById('importStaffForm').reset();
      document.getElementById('staffFileName').innerText = 'ជ្រើសរើសឯកសារ Excel បុគ្គលិក...';
      renderImportSummary('staffImportSummary', result, 'staff');
      loadCreditOfficers();
      loadStaffList();
      loadLoginStaffList();
    } else {
      showToast(`កំហុស៖ ${result.message}`, 'error');
    }
  } catch (err) {
    showToast('កំហុសប្រព័ន្ធ៖ មិនអាចនាំចូលឯកសារបានទេ', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-upload"></i> ចាប់ផ្តើមនាំចូលមន្ត្រី (Upload & Import)';
  }
}

// -------------------------------------------------------------
// 9.5 Load & Render Current Staff Directory, Add & Edit Staff
// -------------------------------------------------------------
async function syncStaffFromLoans() {
  showToast('កំពុងទាញបញ្ជីមន្ត្រីឥណទានពីកម្ចី...', 'info');
  try {
    const res = await fetch('/api/staff/sync-from-loans', {
      method: 'POST',
      headers: getAuthHeaders()
    });
    const result = await res.json();
    if (result.success) {
      showToast(result.message || 'បានទាញជោគជ័យ!', 'success');
      loadStaffList();
      loadLoginStaffList();
      loadCreditOfficers();
    } else {
      showToast(result.message || 'មិនអាចទាញទិន្នន័យបានទេ', 'error');
    }
  } catch (err) {
    showToast('កំហុសប្រព័ន្ធក្នុងការទាញឈ្មោះបុគ្គលិក', 'error');
  }
}

function markStaffPasscodeManual() {
  const passEl = document.getElementById('staffModalPasscode');
  staffPasscodeManuallyEdited = !!(passEl && passEl.value.trim() !== '');
}

function handleStaffPasscodePreview() {
  if (staffPasscodeManuallyEdited) return;
  const code = document.getElementById('staffModalCode')?.value || '';
  const branch = document.getElementById('staffModalBranch')?.value || '';
  const pos = document.getElementById('staffModalPosition')?.value || '';
  const passEl = document.getElementById('staffModalPasscode');
  if (passEl) {
    passEl.value = buildStaffPasscodePreview(branch, code, pos);
  }
}

function resetStaffPasscodeAuto() {
  staffPasscodeManuallyEdited = false;
  handleStaffPasscodePreview();
  const passEl = document.getElementById('staffModalPasscode');
  if (passEl && !passEl.value) {
    showToast('សូមបញ្ចូលឈ្មោះសាខា និងលេខកូដបុគ្គលិក (ឬទុកទំនេរដើម្បីឱ្យប្រព័ន្ធបង្កើតស្វ័យប្រវត្តិពេលរក្សាទុក)', 'info');
  }
}

function toggleStaffPasscodeVisibility() {
  showStaffPasscodes = !showStaffPasscodes;
  const btn = document.getElementById('btnToggleAllPasscodes');
  if (btn) {
    btn.setAttribute('aria-pressed', showStaffPasscodes ? 'true' : 'false');
    btn.innerHTML = showStaffPasscodes
      ? '<i class="fa-solid fa-eye-slash"></i> <span>លាក់លេខសំងាត់</span>'
      : '<i class="fa-solid fa-eye"></i> <span>បង្ហាញលេខសំងាត់</span>';
  }
  renderStaffDirectoryTable();
}

async function copyStaffPasscode(staffId) {
  const st = staffDirectoryCache.find(s => String(s.id) === String(staffId));
  if (!st || !st.passcode) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(st.passcode);
    } else {
      const ta = document.createElement('textarea');
      ta.value = st.passcode;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    showToast(`បានចម្លងលេខសំងាត់របស់ "${st.name}" (${st.passcode})!`, 'success');
  } catch (err) {
    showToast(`លេខសំងាត់៖ ${st.passcode}`, 'info');
  }
}

function openStaffModal(id = null) {
  const st = id ? staffDirectoryCache.find(s => String(s.id) === String(id)) : null;
  const scopedBranch = isBranchScopedAdminClient() ? getScopedBranchClient() : null;

  document.getElementById('staffModalId').value = st ? st.id : '';
  document.getElementById('staffModalCode').value = st ? (st.staff_code || '') : '';
  document.getElementById('staffModalName').value = st ? (st.name || '') : '';
  document.getElementById('staffModalPosition').value = st ? (st.position || '') : '';
  const branchInput = document.getElementById('staffModalBranch');
  if (branchInput) {
    if (scopedBranch) {
      branchInput.value = scopedBranch;
      branchInput.readOnly = true;
      branchInput.classList.add('input-readonly');
    } else {
      branchInput.value = st ? (st.branch_name || '') : '';
      branchInput.readOnly = false;
      branchInput.classList.remove('input-readonly');
    }
  }
  document.getElementById('staffModalPasscode').value = st ? (st.passcode || '') : '';
  document.getElementById('staffModalPhone').value = st ? (st.phone || '') : '';
  document.getElementById('staffModalChatId').value = st ? (st.group_chat_id || '') : '';

  // Auto-sync passcode with branch + code unless it differs from the default formula
  const effectiveBranchForPreview = scopedBranch || (st ? st.branch_name : '');
  const expectedAuto = st ? buildStaffPasscodePreview(effectiveBranchForPreview, st.staff_code, st.position) : '';
  staffPasscodeManuallyEdited = !!(st && st.passcode && expectedAuto && st.passcode !== expectedAuto);

  const titleEl = document.getElementById('staffModalTitle');
  const btnText = document.getElementById('staffModalSubmitBtnText');

  if (st) {
    if (titleEl) titleEl.innerText = 'កែប្រែព័ត៌មានមន្ត្រីឥណទាន (Edit Credit Officer)';
    if (btnText) btnText.innerText = 'កែប្រែទិន្នន័យ (Update)';
  } else {
    if (titleEl) titleEl.innerText = 'បន្ថែមមន្ត្រីឥណទានថ្មី (Add Credit Officer)';
    if (btnText) btnText.innerText = 'រក្សាទុកទិន្នន័យ (Save)';
  }

  const modal = document.getElementById('staffModal');
  if (modal) {
    modal.classList.add('show');
    document.body.classList.add('modal-open');
    setTimeout(() => {
      const nameInput = document.getElementById('staffModalName');
      if (nameInput) nameInput.focus();
    }, 100);
  }
}

function closeStaffModal() {
  const modal = document.getElementById('staffModal');
  if (modal) {
    modal.classList.remove('show');
    document.body.classList.remove('modal-open');
  }
  const form = document.getElementById('staffForm');
  if (form) form.reset();
  const idInput = document.getElementById('staffModalId');
  if (idInput) idInput.value = '';
  staffPasscodeManuallyEdited = false;
}

window.addEventListener('click', (e) => {
  const modal = document.getElementById('staffModal');
  if (e.target === modal) {
    closeStaffModal();
  }
});

async function handleSaveStaff(e) {
  e.preventDefault();
  const id = document.getElementById('staffModalId').value.trim();
  const staffCode = document.getElementById('staffModalCode').value.trim();
  const name = document.getElementById('staffModalName').value.trim();
  const position = document.getElementById('staffModalPosition').value.trim();
  const branchName = document.getElementById('staffModalBranch').value.trim();
  const passcode = document.getElementById('staffModalPasscode').value.trim();
  const phone = document.getElementById('staffModalPhone').value.trim();
  const groupChatId = document.getElementById('staffModalChatId').value.trim();

  if (!name) {
    showToast('សូមបញ្ចូលឈ្មោះមន្ត្រីឥណទាន!', 'error');
    return;
  }

  const btn = document.getElementById('btnSubmitStaff');
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> កំពុងរក្សាទុក...';

  try {
    const res = await fetch('/api/staff', {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: id || undefined,
        staffCode: staffCode || undefined,
        name,
        position,
        branchName,
        passcode: passcode || undefined,
        phone,
        groupChatId
      })
    });
    const result = await res.json();

    if (result.success) {
      showToast(result.message || 'បានរក្សាទុកមន្ត្រីឥណទានជោគជ័យ!', 'success');
      closeStaffModal();
      loadStaffList();
      loadLoginStaffList();
      loadCreditOfficers();
    } else {
      showToast(result.message || 'មិនអាចរក្សាទុកបានទេ!', 'error');
    }
  } catch (err) {
    showToast('កំហុសប្រព័ន្ធក្នុងការរក្សាទុកមន្ត្រីឥណទាន', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
}

function renderStaffDirectoryTable() {
  const container = document.getElementById('staffTableBody');
  const badge = document.getElementById('staffCountBadge');
  const staffList = staffDirectoryCache || [];
  if (badge) badge.innerText = `${staffList.length} នាក់`;

  if (!container) return;

  if (staffList.length === 0) {
    container.innerHTML = `
      <tr>
        <td colspan="8" style="text-align: center; color: var(--text-muted); padding: 32px 16px;">
          <i class="fa-solid fa-users-slash" style="font-size: 2rem; margin-bottom: 10px; opacity: 0.4;"></i>
          <div style="font-size: 0.95rem; margin-bottom: 12px;">មិនទាន់មានទិន្នន័យបុគ្គលិកនៅឡើយទេ</div>
          <button type="button" class="btn btn-primary btn-sm" onclick="openStaffModal()">
            <i class="fa-solid fa-user-plus"></i> ចុចទីនេះដើម្បីបន្ថែមមន្ត្រីឥណទាន
          </button>
        </td>
      </tr>
    `;
    return;
  }

  const isAdmin = !!(currentUser && currentUser.role === 'Admin');

  container.innerHTML = staffList.map((st, idx) => {
    const isRowAdmin = resolveCanonicalRoleClient(st.position) === 'Admin';
    const posBadgeClass = isRowAdmin ? 'badge badge-danger' : 'badge badge-info';
    const codeHtml = (isAdmin && st.staff_code)
      ? `<span class="staff-code-pill">${escapeHtml(st.staff_code)}</span>`
      : '<span style="color: var(--text-muted);">-</span>';
    const passHtml = (isAdmin && st.passcode)
      ? `
        <div class="passcode-cell">
          <code class="staff-passcode-pill">${showStaffPasscodes ? escapeHtml(st.passcode) : '••••••••'}</code>
          <button type="button" class="btn-copy-passcode" onclick="copyStaffPasscode(${st.id})" title="ចម្លងលេខសំងាត់">
            <i class="fa-regular fa-copy"></i>
          </button>
        </div>
      `
      : '<span style="color: var(--text-muted); font-size: 0.82rem;">🔒 Admin Only</span>';

    return `
      <tr>
        <td style="text-align: center; font-weight: bold;">${idx + 1}</td>
        <td>${codeHtml}</td>
        <td style="font-weight: 600; color: var(--primary-dark);">
          ${isRowAdmin ? '👑 ' : ''}${escapeHtml(st.name)}
          ${st.phone ? `<span style="display: block; font-size: 0.8rem; font-weight: normal; color: var(--text-muted);"><i class="fa-solid fa-phone" style="font-size: 0.75rem;"></i> ${escapeHtml(st.phone)}</span>` : ''}
        </td>
        <td><span class="${posBadgeClass}">${escapeHtml(st.position || 'Credit Officer')}</span></td>
        <td>${escapeHtml(st.branch_name || '-')}</td>
        <td>${passHtml}</td>
        <td><code>${escapeHtml(st.group_chat_id || '-')}</code></td>
        <td style="text-align: center; white-space: nowrap;">
          <button type="button" class="btn btn-secondary btn-sm" style="padding: 4px 8px; margin-right: 4px;" onclick="openStaffModal(${st.id})" title="កែប្រែព័ត៌មាន">
            <i class="fa-solid fa-pen-to-square"></i>
          </button>
          <button type="button" class="btn btn-danger btn-sm" style="padding: 4px 8px;" onclick="deleteStaffMember(${st.id})" title="លុបបុគ្គលិក">
            <i class="fa-solid fa-trash-can"></i>
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

async function loadLoginStaffList() {
  try {
    const res = await fetch('/api/staff?forLogin=1');
    const result = await res.json();
    if (!result.success || !Array.isArray(result.data)) return;
    loginStaffListCache = result.data;
  } catch (err) {
    console.error('Failed to load login staff list:', err);
  }
}

async function loadStaffList() {
  try {
    const res = await fetch('/api/staff', {
      headers: getAuthHeaders()
    });
    const result = await res.json();
    if (!result.success || !result.data) return;

    staffDirectoryCache = result.data || [];
    renderStaffDirectoryTable();
    loadImportBranchOptions();
  } catch (err) {
    console.error('Failed to load staff list:', err);
  }
}

async function deleteStaffMember(id) {
  const st = staffDirectoryCache.find(s => String(s.id) === String(id));
  const name = st ? st.name : `#${id}`;
  if (!confirm(`តើអ្នកពិតជាចង់លុបបុគ្គលិក "${name}" មែនទេ?`)) return;
  try {
    const res = await fetch(`/api/staff/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    const result = await res.json();
    if (result.success) {
      showToast(`បានលុប "${name}" ជោគជ័យ!`, 'success');
      loadStaffList();
      loadLoginStaffList();
      loadCreditOfficers();
    } else {
      showToast(result.message || 'មិនអាចលុបបានទេ', 'error');
    }
  } catch (err) {
    showToast('កំហុសប្រព័ន្ធក្នុងការលុបបុគ្គលិក', 'error');
  }
}

// -------------------------------------------------------------
// 10. Clear Old Data Logic & Modal
// -------------------------------------------------------------
let currentClearScope = null;

function openClearConfirmModal(scope, description) {
  currentClearScope = scope;
  const scopedBranch = getScopedBranchClient();
  const fullDesc = scopedBranch
    ? `${description} (សម្រាប់តែសាខា "${scopedBranch}" ប៉ុណ្ណោះ — សាខាផ្សេងមិនត្រូវបានលុបឡើយ)`
    : description;
  document.getElementById('clearModalDescription').innerText = fullDesc;
  document.getElementById('clearConfirmInput').value = '';
  const modal = document.getElementById('clearConfirmModal');
  modal.classList.add('show');
  document.body.classList.add('modal-open');
}

function closeClearConfirmModal() {
  const modal = document.getElementById('clearConfirmModal');
  modal.classList.remove('show');
  document.body.classList.remove('modal-open');
  currentClearScope = null;
}

// Close clear modal on background click
window.addEventListener('click', (e) => {
  const modal = document.getElementById('clearConfirmModal');
  if (e.target === modal) {
    closeClearConfirmModal();
  }
});

async function executeClearData() {
  const confirmText = document.getElementById('clearConfirmInput').value.trim();
  const btn = document.getElementById('btnExecuteClear');

  if (confirmText !== 'CONFIRM') {
    showToast('សូមវាយពាក្យ CONFIRM ជាអក្សរធំ ដើម្បីបញ្ជាក់ការលុប', 'error');
    return;
  }

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> កំពុងសម្អាត...';

  try {
    const res = await fetch('/api/clear-data', {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        scope: currentClearScope,
        confirmText: 'CONFIRM'
      })
    });
    const result = await res.json();

    if (result.success) {
      showToast(result.message || 'បានសម្អាតទិន្នន័យជោគជ័យ!', 'success');
      closeClearConfirmModal();
      fetchCollectionData();
      loadVillages();
      loadCreditOfficers();
      loadStaffList();
      loadLoginStaffList();
      loadDashboardAnalytics();
      checkDbStatus();
      if (document.getElementById('tabReport').classList.contains('active')) {
        fetchReportData();
      }
    } else {
      showToast(`កំហុស៖ ${result.message}`, 'error');
    }
  } catch (err) {
    showToast('កំហុសប្រព័ន្ធ៖ មិនអាចសម្អាតទិន្នន័យបានទេ', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-trash"></i> បញ្ជាក់ការលុប (Confirm & Delete)';
  }
}

// -------------------------------------------------------------
// 11. Trigger Manual Auto-Clear Now
// -------------------------------------------------------------
async function triggerManualAutoClear() {
  showToast('កំពុងដំណើរការ Auto-Clear...', 'info');
  try {
    const res = await fetch('/api/auto-clear', {
      method: 'POST',
      headers: getAuthHeaders()
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message || 'បានដំណើរការ Auto-Clear ជោគជ័យ!', 'success');
      fetchCollectionData();
      checkDbStatus();
    } else {
      showToast(`កំហុស៖ ${data.error}`, 'error');
    }
  } catch (err) {
    showToast('កំហុសប្រព័ន្ធ៖ មិនអាចដំណើរការ Auto-Clear បានទេ', 'error');
  }
}

// -------------------------------------------------------------
// 12. Mobile Phone Access QR Code Modal
// -------------------------------------------------------------
let qrNetworkCache = null;
let qrSelectedMode = 'public';
let qrPollTimer = null;

function stopQrPolling() {
  if (qrPollTimer) {
    clearTimeout(qrPollTimer);
    qrPollTimer = null;
  }
}

function buildQrImageUrl(url) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(url)}`;
}

function renderQrModalState() {
  const urlInput = document.getElementById('mobileUrlInput');
  const qrImg = document.getElementById('qrCodeImg');
  const banner = document.getElementById('qrStatusBanner');
  const modeBox = document.getElementById('qrModeButtons');
  const btnPublic = document.getElementById('btnQrModePublic');
  const btnWifi = document.getElementById('btnQrModeWifi');

  if (!qrNetworkCache) return;

  const hasPublic = Boolean(qrNetworkCache.publicTunnelUrl || qrNetworkCache.tunnelStatus === 'cloud');
  const publicUrl = qrNetworkCache.tunnelStatus === 'cloud' ? qrNetworkCache.mobileUrl : qrNetworkCache.publicTunnelUrl;
  const wifiUrl = qrNetworkCache.localWifiUrl || qrNetworkCache.mobileUrl;

  if (modeBox) {
    modeBox.style.display = (hasPublic && wifiUrl && publicUrl !== wifiUrl) ? 'flex' : 'none';
  }

  let activeUrl = qrNetworkCache.mobileUrl;
  if (qrSelectedMode === 'wifi' && wifiUrl) {
    activeUrl = wifiUrl;
  } else if (hasPublic && publicUrl) {
    qrSelectedMode = 'public';
    activeUrl = publicUrl;
  } else {
    qrSelectedMode = 'wifi';
    activeUrl = wifiUrl;
  }

  if (btnPublic && btnWifi) {
    btnPublic.className = qrSelectedMode === 'public' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
    btnWifi.className = qrSelectedMode === 'wifi' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
  }

  if (urlInput) urlInput.value = activeUrl;
  if (qrImg) qrImg.src = buildQrImageUrl(activeUrl);

  if (banner) {
    if (qrNetworkCache.tunnelStatus === 'starting') {
      banner.style.background = '#fefce8';
      banner.style.borderColor = '#fde047';
      banner.style.color = '#854d0e';
      banner.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> <strong>កំពុងបង្កើត Public Link (Cloudflare Tunnel)...</strong> សូមរង់ចាំ ២-៥ វិនាទី ឬប្រើ Link Wi-Fi ខាងក្រោមបណ្ដោះអាសន្ន។`;
    } else if (qrSelectedMode === 'public' && hasPublic) {
      banner.style.background = '#f0fdf4';
      banner.style.borderColor = '#bbf7d0';
      banner.style.color = '#166534';
      banner.innerHTML = `<i class="fa-solid fa-circle-check"></i> <strong>Public Link ដំណើរការធម្មតា!</strong> អាចបើកលើទូរស័ព្ទបានគ្រប់ទីកន្លែង (4G / 5G / Wi-Fi) ដោយ Scan QR ឬ Copy Link ខាងក្រោម។`;
    } else {
      banner.style.background = '#eff6ff';
      banner.style.borderColor = '#bfdbfe';
      banner.style.color = '#1e40af';
      banner.innerHTML = `<i class="fa-solid fa-wifi"></i> <strong>Link Wi-Fi ក្នុងបណ្តាញតែមួយ៖</strong> ទូរស័ព្ទត្រូវភ្ជាប់ <strong>Wi-Fi តែមួយជាមួយកុំព្យូទ័រ</strong> (ហើយត្រូវបើក Firewall Port ${qrNetworkCache.port || 3001})។`;
    }
  }
}

function selectQrUrlMode(mode) {
  qrSelectedMode = mode;
  renderQrModalState();
}

async function refreshQrModal(silent = false) {
  stopQrPolling();
  const urlInput = document.getElementById('mobileUrlInput');
  const qrImg = document.getElementById('qrCodeImg');
  const banner = document.getElementById('qrStatusBanner');

  const isCloudHost =
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1' &&
    !window.location.hostname.startsWith('192.168.') &&
    !window.location.hostname.startsWith('10.') &&
    !window.location.hostname.startsWith('100.');

  if (isCloudHost) {
    const liveUrl = window.location.origin;
    qrNetworkCache = {
      success: true,
      tunnelStatus: 'cloud',
      mobileUrl: liveUrl,
      publicTunnelUrl: liveUrl,
      localWifiUrl: null
    };
    qrSelectedMode = 'public';
    renderQrModalState();
    return;
  }

  if (!silent && banner) {
    banner.style.background = '#f8fafc';
    banner.style.borderColor = '#cbd5e1';
    banner.style.color = '#334155';
    banner.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> កំពុងទាញយកតំណភ្ជាប់ទូរស័ព្ទចុងក្រោយ...';
  }

  try {
    const res = await fetch(`/api/system/network-info?_t=${Date.now()}`, { cache: 'no-store' });
    const data = await res.json();
    if (data.success) {
      qrNetworkCache = data;
      if (!silent) {
        qrSelectedMode = data.publicTunnelUrl ? 'public' : 'wifi';
      } else if (data.publicTunnelUrl && qrSelectedMode !== 'wifi') {
        qrSelectedMode = 'public';
      }
      renderQrModalState();

      if (data.tunnelStatus === 'starting') {
        const modal = document.getElementById('qrModal');
        if (modal && modal.classList.contains('show')) {
          qrPollTimer = setTimeout(() => refreshQrModal(true), 2500);
        }
      }
      return;
    }
    throw new Error('Fallback to window location');
  } catch (e) {
    const fallbackUrl = `${window.location.protocol}//${window.location.hostname}:${window.location.port}`;
    if (urlInput) urlInput.value = fallbackUrl;
    if (qrImg) qrImg.src = buildQrImageUrl(fallbackUrl);
  }
}

async function openQrModal() {
  const modal = document.getElementById('qrModal');
  modal.classList.add('show');
  document.body.classList.add('modal-open');
  await refreshQrModal(false);
}

function closeQrModal() {
  stopQrPolling();
  const modal = document.getElementById('qrModal');
  modal.classList.remove('show');
  document.body.classList.remove('modal-open');
}

function copyMobileUrl() {
  const input = document.getElementById('mobileUrlInput');
  input.select();
  navigator.clipboard.writeText(input.value).then(() => {
    showToast('បានចម្លងតំណភ្ជាប់ជោគជ័យ!', 'success');
  }).catch(() => {
    document.execCommand('copy');
    showToast('បានចម្លងតំណភ្ជាប់ជោគជ័យ!', 'success');
  });
}

// Close QR modal on backdrop click
window.addEventListener('click', (e) => {
  const modal = document.getElementById('qrModal');
  if (e.target === modal) {
    closeQrModal();
  }
});


