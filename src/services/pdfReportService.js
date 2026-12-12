const fs = require('fs');
const path = require('path');

let cachedFontCss = null;
let cachedChromiumPathPromise = null;

function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getEmbeddedFontCss() {
  if (cachedFontCss !== null) return cachedFontCss;

  const fontsDir = path.resolve(__dirname, '../assets/fonts');
  const battambangPath = path.join(fontsDir, 'KhmerOSbattambang.ttf');
  const muolLightPath = path.join(fontsDir, 'KhmerOSmuollight.ttf');

  let css = '';
  if (fs.existsSync(battambangPath)) {
    const b64 = fs.readFileSync(battambangPath).toString('base64');
    css += `
      @font-face {
        font-family: 'Khmer OS Battambang';
        src: url('data:font/ttf;base64,${b64}') format('truetype');
        font-style: normal;
        font-display: block;
      }
    `;
  }
  if (fs.existsSync(muolLightPath)) {
    const b64 = fs.readFileSync(muolLightPath).toString('base64');
    css += `
      @font-face {
        font-family: 'Khmer OS Muol Light';
        src: url('data:font/ttf;base64,${b64}') format('truetype');
        font-style: normal;
        font-display: block;
      }
    `;
  }

  cachedFontCss = css;
  return cachedFontCss;
}

function findLocalBrowserExecutable() {
  const envCandidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    process.env.CHROME_PATH,
    process.env.CHROMIUM_PATH
  ].filter(Boolean);

  for (const p of envCandidates) {
    if (fs.existsSync(p)) return p;
  }

  const platform = process.platform;
  const candidates = [];

  if (platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    candidates.push(
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    );
  } else if (platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium'
    );
  } else {
    candidates.push(
      '/usr/bin/chromium-browser',
      '/usr/bin/chromium',
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable'
    );
  }

  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }

  return null;
}

async function launchBrowser() {
  const puppeteer = require('puppeteer-core');
  const localExe = findLocalBrowserExecutable();

  if (localExe) {
    return puppeteer.launch({
      executablePath: localExe,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--font-render-hinting=none'
      ]
    });
  }

  // Fallback for Linux serverless/cloud environments (e.g. Render)
  if (process.platform === 'linux') {
    const chromiumMod = await import('@sparticuz/chromium');
    const chromium = chromiumMod.default || chromiumMod;
    if ('setGraphicsMode' in chromium) {
      chromium.setGraphicsMode = false;
    }

    if (!cachedChromiumPathPromise) {
      cachedChromiumPathPromise = chromium.executablePath().catch((err) => {
        cachedChromiumPathPromise = null;
        throw err;
      });
    }
    const executablePath = await cachedChromiumPathPromise;

    const launchArgs =
      typeof puppeteer.defaultArgs === 'function'
        ? await puppeteer.defaultArgs({ args: chromium.args, headless: 'shell' })
        : [...chromium.args, '--disable-dev-shm-usage', '--font-render-hinting=none'];

    return puppeteer.launch({
      executablePath,
      headless: 'shell',
      args: launchArgs
    });
  }

  throw new Error(
    'រកមិនឃើញកម្មវិធី Chrome/Edge ឬ Chromium សម្រាប់បង្កើតឯកសារ PDF ទេ! សូមដំឡើង Google Chrome ឬកំណត់ CHROME_PATH។'
  );
}

function formatCurrencyAmount(amount, currency = 'KHR') {
  const num = Number(amount || 0);
  if (!Number.isFinite(num) || num <= 0) return '-';
  const isKHR = String(currency || 'KHR').toUpperCase() === 'KHR';
  if (isKHR) {
    return `៛ ${num.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  }
  return `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatTotalSummary(records) {
  let totalKHR = 0;
  let totalUSD = 0;
  for (const r of records) {
    const amt = Number(r.promised_amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    if (String(r.currency || 'KHR').toUpperCase() === 'USD') {
      totalUSD += amt;
    } else {
      totalKHR += amt;
    }
  }
  const parts = [];
  if (totalKHR > 0 || (totalKHR === 0 && totalUSD === 0)) {
    parts.push(`៛ ${totalKHR.toLocaleString('en-US', { maximumFractionDigits: 0 })}`);
  }
  if (totalUSD > 0) {
    parts.push(`$${totalUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  }
  return parts.join(' / ');
}

function getDateStatus(paymentDate, today) {
  if (!paymentDate) {
    return { label: '-', cssClass: 'status-neutral' };
  }
  if (paymentDate < today) {
    const diffDays = Math.round((new Date(today) - new Date(paymentDate)) / (1000 * 60 * 60 * 24));
    return { label: `ហួស ${diffDays} ថ្ងៃ`, cssClass: 'status-overdue' };
  }
  if (paymentDate === today) {
    return { label: 'ដល់ថ្ងៃសន្យា', cssClass: 'status-today' };
  }
  return { label: 'ជិតដល់ថ្ងៃ', cssClass: 'status-upcoming' };
}

function getGeneratedTimestamp() {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: process.env.APP_TIMEZONE || 'Asia/Phnom_Penh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date());
  } catch (e) {
    return new Date().toISOString().slice(0, 16).replace('T', ' ');
  }
}

function buildParReportHtml({ records, checkDate, today, filterBranch, filterCO }) {
  const fontCss = getEmbeddedFontCss();
  const branchLabel = filterBranch && filterBranch.trim() !== '' ? filterBranch.trim() : 'ទូទាំងស្ថាប័ន';
  const generatedAt = getGeneratedTimestamp();

  let overdueCount = 0;
  let dueTodayCount = 0;
  records.forEach(r => {
    if (r.payment_date && r.payment_date < today) overdueCount++;
    else if (r.payment_date && r.payment_date === today) dueTodayCount++;
  });

  const totalPromisedText = formatTotalSummary(records);

  const rowsHtml = records
    .map((r, idx) => {
      const promisedText = formatCurrencyAmount(r.promised_amount, r.currency);
      const status = getDateStatus(r.payment_date, today);
      const classification = (r.customer_classification || '').trim();
      const solution = (r.solution || '').trim() || '-';
      const village = (r.village || '').trim() || '-';
      const co = (r.credit_officer || '').trim() || '-';
      const loanCode = (r.loan_code || '').trim() || '-';
      const customerName = (r.customer_name || '').trim() || '-';

      return `
        <tr>
          <td class="col-no">${idx + 1}</td>
          <td class="col-co">${escapeHtml(co)}</td>
          <td class="col-village">${escapeHtml(village)}</td>
          <td class="col-code"><span class="code-chip">${escapeHtml(loanCode)}</span></td>
          <td class="col-customer">${escapeHtml(customerName)}</td>
          <td class="col-amount">${escapeHtml(promisedText)}</td>
          <td class="col-date">
            <div class="date-val">${escapeHtml(r.payment_date || '-')}</div>
            <span class="status-pill ${status.cssClass}">${escapeHtml(status.label)}</span>
          </td>
          <td class="col-class">
            ${classification ? `<span class="class-badge">${escapeHtml(classification)}</span>` : '<span class="muted">-</span>'}
          </td>
          <td class="col-solution">${escapeHtml(solution)}</td>
        </tr>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="km">
<head>
  <meta charset="UTF-8" />
  <title>របាយការណ៍ PAR</title>
  <style>
    ${fontCss}

    @page {
      size: A4 landscape;
      margin: 10mm 10mm 12mm 10mm;
    }

    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    body {
      margin: 0;
      padding: 0;
      font-family: 'Khmer OS Battambang', 'Battambang', 'Noto Sans Khmer', sans-serif;
      font-size: 9.5pt;
      line-height: 1.55;
      color: #0f172a;
      background: #ffffff;
    }

    .report-header {
      background: linear-gradient(135deg, #0f172a 0%, #0369a1 100%);
      color: #ffffff;
      padding: 14px 18px;
      border-radius: 8px;
      margin-bottom: 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
    }

    .header-left {
      flex: 1;
    }

    .report-title {
      font-family: 'Khmer OS Muol Light', 'Khmer OS Battambang', sans-serif;
      font-size: 13pt;
      font-weight: normal;
      margin: 0 0 6px 0;
      letter-spacing: 0.2px;
      line-height: 1.6;
    }

    .meta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      font-size: 8.8pt;
      color: #e0f2fe;
    }

    .meta-item strong {
      color: #ffffff;
    }

    .header-right {
      text-align: right;
      font-size: 8.2pt;
      color: #bae6fd;
      white-space: nowrap;
    }

    .header-badge {
      display: inline-block;
      background: rgba(255, 255, 255, 0.16);
      border: 1px solid rgba(255, 255, 255, 0.3);
      border-radius: 6px;
      padding: 4px 10px;
      color: #ffffff;
      font-weight: 700;
      font-size: 8.8pt;
      margin-bottom: 4px;
    }

    .kpi-strip {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 10px;
    }

    .kpi-card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-left: 3.5px solid #0284c7;
      border-radius: 6px;
      padding: 7px 10px;
    }

    .kpi-card.kpi-danger { border-left-color: #dc2626; background: #fef2f2; }
    .kpi-card.kpi-warn { border-left-color: #d97706; background: #fffbeb; }
    .kpi-card.kpi-money { border-left-color: #059669; background: #ecfdf5; }

    .kpi-label {
      font-size: 8pt;
      color: #475569;
      margin-bottom: 2px;
    }

    .kpi-value {
      font-size: 11pt;
      font-weight: 700;
      color: #0f172a;
    }

    .kpi-card.kpi-danger .kpi-value { color: #b91c1c; }
    .kpi-card.kpi-warn .kpi-value { color: #b45309; }
    .kpi-card.kpi-money .kpi-value { color: #047857; }

    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      border: 1px solid #cbd5e1;
      font-size: 8.8pt;
    }

    thead {
      display: table-header-group;
    }

    tfoot {
      display: table-row-group;
    }

    tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }

    thead th {
      background-color: #1e3a5f;
      color: #ffffff;
      font-weight: 700;
      text-align: center;
      padding: 8px 6px;
      border: 1px solid #334e68;
      vertical-align: middle;
      line-height: 1.45;
      font-size: 8.6pt;
    }

    tbody td {
      padding: 6.5px 6px;
      border: 1px solid #cbd5e1;
      vertical-align: top;
      word-wrap: break-word;
      overflow-wrap: break-word;
      line-height: 1.5;
    }

    tbody tr:nth-child(even) {
      background-color: #f8fafc;
    }

    .col-no {
      width: 5%;
      text-align: center;
      font-weight: 700;
      color: #334155;
    }

    .col-co {
      width: 10%;
      font-weight: 700;
      color: #0f172a;
    }

    .col-village {
      width: 10%;
      color: #1e293b;
    }

    .col-code {
      width: 9%;
      text-align: center;
    }

    .col-customer {
      width: 12%;
      font-weight: 700;
      color: #0f172a;
    }

    .code-chip {
      display: inline-block;
      background: #e0f2fe;
      color: #0369a1;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 8.4pt;
      white-space: nowrap;
    }

    .col-amount {
      width: 10%;
      text-align: right;
      font-weight: 700;
      color: #047857;
      white-space: nowrap;
    }

    .col-date {
      width: 11%;
      text-align: center;
    }

    .date-val {
      font-weight: 700;
      color: #0f172a;
      font-size: 8.5pt;
      margin-bottom: 2px;
      white-space: nowrap;
    }

    .status-pill {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 10px;
      font-size: 7.4pt;
      font-weight: 700;
      white-space: nowrap;
    }

    .status-overdue {
      background: #fee2e2;
      color: #b91c1c;
    }

    .status-today {
      background: #fef3c7;
      color: #b45309;
    }

    .status-upcoming {
      background: #dbeafe;
      color: #1d4ed8;
    }

    .status-neutral {
      background: #f1f5f9;
      color: #475569;
    }

    .col-class {
      width: 12%;
      text-align: center;
    }

    .class-badge {
      display: inline-block;
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      color: #1e293b;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 8pt;
      line-height: 1.4;
    }

    .col-solution {
      width: 21%;
      color: #1e293b;
      white-space: pre-wrap;
    }

    .muted {
      color: #94a3b8;
    }

    tfoot td {
      background-color: #f1f5f9;
      border: 1px solid #cbd5e1;
      padding: 7px 6px;
      font-weight: 700;
      color: #0f172a;
    }

    .total-label {
      text-align: right;
      padding-right: 10px !important;
    }

    .total-amount {
      text-align: right;
      color: #047857;
      white-space: nowrap;
    }

    .report-note {
      margin-top: 10px;
      padding: 8px 12px;
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-left: 4px solid #d97706;
      border-radius: 6px;
      font-size: 8.4pt;
      color: #78350f;
    }
  </style>
</head>
<body>
  <div class="report-header">
    <div class="header-left">
      <h1 class="report-title">របាយការណ៍អតិថិជនដល់ថ្ងៃណាត់ ឬហួសថ្ងៃណាត់បង់ប្រាក់ (PAR)</h1>
      <div class="meta-row">
        <span class="meta-item">សាខា៖ <strong>${escapeHtml(branchLabel)}</strong></span>
        <span class="meta-item">គិតត្រឹមថ្ងៃទី៖ <strong>${escapeHtml(checkDate)}</strong></span>
        ${filterCO ? `<span class="meta-item">មន្ត្រីឥណទាន៖ <strong>${escapeHtml(filterCO)}</strong></span>` : ''}
      </div>
    </div>
    <div class="header-right">
      <div class="header-badge">PAR REPORT (PDF)</div>
      <div>បង្កើតនៅ៖ ${escapeHtml(generatedAt)}</div>
    </div>
  </div>

  <div class="kpi-strip">
    <div class="kpi-card">
      <div class="kpi-label">ចំនួនអតិថិជនសរុប</div>
      <div class="kpi-value">${records.length} នាក់</div>
    </div>
    <div class="kpi-card kpi-danger">
      <div class="kpi-label">ហួសកាលបរិច្ឆេទសន្យា</div>
      <div class="kpi-value">${overdueCount} នាក់</div>
    </div>
    <div class="kpi-card kpi-warn">
      <div class="kpi-label">ដល់ថ្ងៃសន្យាថ្ងៃនេះ</div>
      <div class="kpi-value">${dueTodayCount} នាក់</div>
    </div>
    <div class="kpi-card kpi-money">
      <div class="kpi-label">ប្រាក់សន្យាបង់សរុប</div>
      <div class="kpi-value">${escapeHtml(totalPromisedText)}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width: 5%; white-space: nowrap;">លេខរៀង</th>
        <th style="width: 10%;">មន្ត្រីឥណទាន</th>
        <th style="width: 10%;">ភូមិ</th>
        <th style="width: 9%;">លេខកូដកម្ចី</th>
        <th style="width: 12%;">ឈ្មោះអតិថិជន</th>
        <th style="width: 10%;">ប្រាក់សន្យាបង់</th>
        <th style="width: 11%;">កាលបរិច្ឆេទសន្យា</th>
        <th style="width: 12%;">ចំណាត់ថ្នាក់អតិថិជន</th>
        <th style="width: 21%;">ដំណោះស្រាយ</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="5" class="total-label">សរុបរួម (${records.length} ករណី)</td>
        <td class="total-amount">${escapeHtml(totalPromisedText)}</td>
        <td colspan="3"></td>
      </tr>
    </tfoot>
  </table>

  <div class="report-note">
    <strong>សម្គាល់៖</strong> សូមមន្ត្រីឥណទានទទួលបន្ទុក មេត្តាជួយចុះជួប និងតាមដានការប្រមូលបំណុលឱ្យបានទាន់ពេលវេលា។ សូមអរគុណ!
  </div>
</body>
</html>`;
}

function groupRecordsByCreditOfficer(records) {
  const map = new Map();
  for (const r of records || []) {
    const coName = (r.credit_officer || '').trim() || 'មិនបញ្ជាក់មន្ត្រី';
    if (!map.has(coName)) {
      map.set(coName, []);
    }
    map.get(coName).push(r);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0], 'km'))
    .map(([creditOfficer, coRecords]) => ({
      creditOfficer,
      filename: buildOfficerPdfFilename(creditOfficer),
      records: coRecords
    }));
}

function buildOfficerPdfFilename(creditOfficer) {
  const cleanName = String(creditOfficer || '')
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${cleanName || 'មន្ត្រីឥណទាន'}.pdf`;
}

async function renderPageToPdfBuffer(browser, html) {
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: 1123, height: 794, deviceScaleFactor: 2 });
    await page.setContent(html, { waitUntil: 'load', timeout: 30000 });
    await page.evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve()));

    const pdfUint8 = await page.pdf({
      format: 'A4',
      landscape: true,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: `
        <div style="width: 100%; font-size: 8px; color: #64748b; padding: 0 12mm; display: flex; justify-content: space-between; font-family: Arial, sans-serif;">
          <span>Loan PAR Management System</span>
          <span>Page <span class="pageNumber"></span> / <span class="totalPages"></span></span>
        </div>
      `,
      margin: {
        top: '10mm',
        bottom: '13mm',
        left: '10mm',
        right: '10mm'
      }
    });

    return Buffer.from(pdfUint8);
  } finally {
    await page.close();
  }
}

async function generateParReportPdf({ records, checkDate, today, filterBranch, filterCO }) {
  const html = buildParReportHtml({ records, checkDate, today, filterBranch, filterCO });
  const browser = await launchBrowser();
  try {
    return await renderPageToPdfBuffer(browser, html);
  } finally {
    await browser.close();
  }
}

async function generateParReportPdfsByCO({ records, checkDate, today, filterBranch }) {
  const groups = groupRecordsByCreditOfficer(records);
  if (groups.length === 0) return [];

  const browser = await launchBrowser();
  try {
    const results = [];

    for (const group of groups) {
      const coBranch =
        (filterBranch && filterBranch !== 'all' && filterBranch !== 'ទូទាំងស្ថាប័ន')
          ? filterBranch
          : ((group.records[0] && group.records[0].branch_name) || 'ទូទាំងស្ថាប័ន');

      const html = buildParReportHtml({
        records: group.records,
        checkDate,
        today,
        filterBranch: coBranch,
        filterCO: group.creditOfficer
      });

      const pdfBuffer = await renderPageToPdfBuffer(browser, html);
      results.push({
        creditOfficer: group.creditOfficer,
        branchLabel: coBranch,
        filename: group.filename,
        count: group.records.length,
        totalPromisedFormatted: formatTotalSummary(group.records),
        pdfBuffer
      });
    }

    return results;
  } finally {
    await browser.close();
  }
}

function buildPdfFilename(filterBranch, checkDate, filterCO) {
  if (filterCO && String(filterCO).trim() !== '') {
    return buildOfficerPdfFilename(filterCO);
  }
  const safeDate = (checkDate || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, '');
  const rawBranch = (filterBranch || '').trim();
  const isAll = !rawBranch || rawBranch === 'all' || rawBranch === 'ទូទាំងស្ថាប័ន';
  if (isAll) {
    return `PAR_Report_All_${safeDate}.pdf`;
  }
  const cleanBranch = rawBranch.replace(/[\\/:*?"<>|\s]+/g, '_');
  return `PAR_Report_${cleanBranch}_${safeDate}.pdf`;
}

module.exports = {
  buildParReportHtml,
  generateParReportPdf,
  generateParReportPdfsByCO,
  groupRecordsByCreditOfficer,
  buildOfficerPdfFilename,
  buildPdfFilename,
  formatCurrencyAmount,
  formatTotalSummary
};
