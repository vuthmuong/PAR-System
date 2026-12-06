const XLSX = require('xlsx');

// -------------------------------------------------------------
// System Standard Columns Specification (23-Column Schema)
// -------------------------------------------------------------
const LOAN_SYSTEM_COLUMNS = [
  { key: 'no', kh: 'ល.រ', en: 'No' },
  { key: 'village', kh: 'ភូមិ', en: 'Village' },
  { key: 'customer_code', kh: 'លេខកូដអតិថិជន', en: 'Customer Code' },
  { key: 'loan_code', kh: 'លេខកូដកម្ចី', en: 'Loan Code' },
  { key: 'customer_name', kh: 'ឈ្មោះអតិថិជន', en: 'Customer Name' },
  { key: 'guarantor', kh: 'ឈ្មោះអ្នកធានា', en: 'Guarantor' },
  { key: 'customer_phone', kh: 'លេខទូរស័ព្ទ', en: 'Phone' },
  { key: 'product_type', kh: 'ប្រភេទផលិតផល', en: 'Product Type' },
  { key: 'loan_cycle', kh: 'វគ្គកម្ចី', en: 'Loan Cycle' },
  { key: 'currency', kh: 'រូបបិយប័ណ្ណ', en: 'Currency' },
  { key: 'disbursement_date', kh: 'កាលបរិច្ចេទទំលាក់ទុន', en: 'Disbursement Date' },
  { key: 'maturity_date', kh: 'ថ្ងៃផុតកំណត់', en: 'Maturity Date' },
  { key: 'principal_due', kh: 'ប្រាក់ដើមត្រូវបង់', en: 'Principal Due' },
  { key: 'interest_due', kh: 'ការប្រាក់ត្រូវបង់', en: 'Interest Due' },
  { key: 'operation_fee_due', kh: 'សេវាប្រតិបត្តិការត្រូវបង់', en: 'Operation Fee Due' },
  { key: 'amount_due', kh: 'ប្រាក់នៅត្រូវបង់សរុប', en: 'Total Amount Due' },
  { key: 'penalty_amount', kh: 'ប្រាក់ពិន័យ', en: 'Penalty Amount' },
  { key: 'overdue_period', kh: 'រយះពេលនៅជំពាក់', en: 'Overdue Period' },
  { key: 'days_late', kh: 'ចំនួនថ្ងៃយឺត', en: 'Days Late' },
  { key: 'credit_officer', kh: 'មន្ត្រីឥណទាន', en: 'Credit Officer' },
  { key: 'last_payment_date', kh: 'ថ្ងៃបង់ចុងក្រោយ', en: 'Last Payment Date' },
  { key: 'outstanding_principal', kh: 'ប្រាក់ដើមនៅជំពាក់', en: 'Outstanding Principal' },
  { key: 'payoff_amount', kh: 'ប្រាក់ត្រូវផ្តាច់', en: 'Payoff Amount' }
];

const STAFF_SYSTEM_COLUMNS = [
  { key: 'staff_code', kh: 'លេខកូដបុគ្គលិក', en: 'Staff Code' },
  { key: 'name', kh: 'ឈ្មោះបុគ្គលិក / មន្ត្រីឥណទាន', en: 'Staff Name' },
  { key: 'position', kh: 'តួនាទី / មុខតំណែង', en: 'Position' },
  { key: 'branch_name', kh: 'ឈ្មោះសាខា', en: 'Branch Name' },
  { key: 'passcode', kh: 'លេខសំងាត់', en: 'Passcode' },
  { key: 'group_chat_id', kh: 'Group Chat ID / Telegram', en: 'Group Chat ID' }
];

// -------------------------------------------------------------
// Normalize Khmer unicode and whitespace
// Handles zero-width chars & subscript consonant cluster variations
// e.g. មន្រ្តី (\u17D2\u179A\u17D2\u178F) vs មន្ត្រី (\u17D2\u178F\u17D2\u179A)
// -------------------------------------------------------------
function normalizeKhmer(str) {
  if (!str) return '';
  return str
    .toString()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u17D2\u179A\u17D2\u178F/g, '\u17D2\u178F\u17D2\u179A')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

// -------------------------------------------------------------
// Normalize header names strictly matching system schemas
// Any column header not matching the target schema returns null (IGNORED)
// -------------------------------------------------------------
function normalizeKey(header, targetSchema = 'loan') {
  if (!header) return null;
  const h = normalizeKhmer(header);

  if (!h) return null;

  // Explicitly ignore export, ticket, meeting, report metadata headers
  if (h.includes('នាំចេញ') || h.includes('របាយការណ៍') || h.includes('ចុះជួប') || h.includes('ticket')) {
    return null;
  }

  // -----------------------------------------------------------
  // Target Schema: LOAN (23 Columns + Legacy Fallbacks)
  // -----------------------------------------------------------
  if (targetSchema === 'loan') {
    // 1. Serial No (ល.រ)
    if (['no', 'ល.រ', 'លរ', 'ល.រ.', '#', 'id', 'item', 'seq', 'num'].includes(h)) return 'no';

    // 2. Village (ភូមិ) - exclude staff/branch
    if (['village', 'ភូមិ', 'ទីកន្លែង', 'address'].includes(h) || (h.includes('ភូមិ') && !h.includes('បុគ្គលិក') && !h.includes('សាខា') && !h.includes('មន្ត្រី'))) {
      return 'village';
    }

    // 3. Customer Code (លេខកូដអតិថិជន)
    if (['customer_code', 'customercode', 'customer code', 'លេខកូដអតិថិជន', 'កូដអតិថិជន', 'លេខអតិថិជន', 'cus_id', 'cus_code', 'customer_id', 'client_id'].includes(h) || (h.includes('កូដ') && h.includes('អតិថិជន'))) {
      return 'customer_code';
    }

    // 4. Loan Code (លេខកូដកម្ចី)
    if (['loan_code', 'loancode', 'loan code', 'លេខកូដកម្ចី', 'កូដកម្ចី', 'loan id', 'loan_id', 'account', 'acc_no', 'លេខកម្ចី', 'កូដ', 'code'].includes(h) || h.includes('កូដកម្ចី') || h.includes('លេខកម្ចី')) {
      return 'loan_code';
    }

    // 5. Customer Phone (លេខទូរស័ព្ទ) - check BEFORE guarantor & customer name
    if (['customer_phone', 'customerphone', 'phone', 'tel', 'mobile', 'លេខទូរស័ព្ទ', 'លេខទូរស័ព្ទ អតិថិជន', 'លេខទូរស័ព្ទអតិថិជន', 'លេខអ្នកខ្ចី និងអ្នកធានា', 'លេខអ្នកខ្ចី', 'ទូរស័ព្ទ'].includes(h) || h.includes('ទូរស័ព្ទ') || h.includes('លេខអ្នកខ្ចី') || (h.includes('លេខ') && h.includes('ធានា'))) {
      return 'customer_phone';
    }

    // 6. Guarantor (ឈ្មោះអ្នកធានា / អ្នកធានា)
    if (['guarantor', 'អ្នកធានា', 'ឈ្មោះអ្នកធានា', 'អ្នករួមខ្ចី'].includes(h) || (h.includes('ធានា') && !h.includes('លេខ') && !h.includes('ទូរស័ព្ទ'))) {
      return 'guarantor';
    }

    // 7. Customer Name (ឈ្មោះអតិថិជន) - check AFTER phone/guarantor, exclude staff/branch
    if (!h.includes('មន្ត្រី') && !h.includes('បុគ្គលិក') && !h.includes('សាខា')) {
      if ([
        'customer_name', 'customername', 'customer name',
        'ឈ្មោះអតិថិជន', 'ឈ្មោះអតិថិជន និងអ្នករួមខ្ចី', 'ឈ្មោះអតិថិជន និងរួមខ្ចី', 'ឈ្មោះអតិថិជននិងរួមខ្ចី', 'ឈ្មោះអតិថិជននិងអ្នករួមខ្ចី',
        'អតិថិជន', 'customer', 'borrower', 'client_name'
      ].includes(h) || (h.includes('ឈ្មោះ') && (h.includes('អតិថិជន') || h.includes('ខ្ចី')))) {
        return 'customer_name';
      }
    }

    // 8. Product Type (ប្រភេទផលិតផល)
    if (['product_type', 'producttype', 'product type', 'ប្រភេទផលិតផល', 'ផលិតផល', 'product'].includes(h) || h.includes('ផលិតផល')) {
      return 'product_type';
    }

    // 9. Loan Cycle (វគ្គកម្ចី)
    if (['loan_cycle', 'loancycle', 'loan cycle', 'វគ្គកម្ចី', 'វគ្គ', 'cycle'].includes(h) || h.includes('វគ្គ')) {
      return 'loan_cycle';
    }

    // 10. Currency (រូបបិយប័ណ្ណ / រូបិយប័ណ្ណ)
    if (['currency', 'រូបបិយប័ណ្ណ', 'រូបិយប័ណ្ណ', 'រូបិយវត្ថុ', 'curr', 'ccy'].includes(h) || h.includes('រូបបិយ') || h.includes('រូបិយ')) {
      return 'currency';
    }

    // 11. Disbursement Date (កាលបរិច្ចេទទំលាក់ទុន)
    if ([
      'disbursement_date', 'disbursement', 'disbursed_date', 'release_date',
      'កាលបរិច្ចេទទំលាក់ទុន', 'កាលបរិច្ឆេទវិនិយោគ', 'កាលបរិច្ឆេទទម្លាក់ទុន', 'កាលបរិច្ឆេទទំលាក់ទុន',
      'ថ្ងៃទម្លាក់ទុន', 'ថ្ងៃទំលាក់ទុន'
    ].includes(h) || h.includes('ទំលាក់ទុន') || h.includes('ទម្លាក់ទុន')) {
      return 'disbursement_date';
    }

    // 12. Last Payment Date (ថ្ងៃបង់ចុងក្រោយ)
    if ([
      'last_payment_date', 'last_pay_date', 'last_paid_date',
      'ថ្ងៃបង់ចុងក្រោយ', 'កាលបរិច្ឆេទបង់ចុងក្រោយ', 'ថ្ងៃសងចុងក្រោយ'
    ].includes(h) || ((h.includes('បង់') || h.includes('សង')) && h.includes('ចុងក្រោយ'))) {
      return 'last_payment_date';
    }

    // 13. Maturity Date / Due Date (ថ្ងៃផុតកំណត់ / ថ្ងៃត្រូវបង់ប្រាក់)
    if ([
      'maturity_date', 'expire_date', 'due_date', 'duedate',
      'ថ្ងៃផុតកំណត់', 'ថ្ងៃត្រូវបង់ប្រាក់', 'ថ្ងៃត្រូវបង់', 'កាលបរិច្ឆេទត្រូវបង់', 'កាលបរិច្ឆេទបង់', 'ថ្ងៃសង'
    ].includes(h) || h.includes('ផុតកំណត់') || (h.includes('ត្រូវបង់') && (h.includes('ថ្ងៃ') || h.includes('កាលបរិច្ឆេទ')))) {
      return 'maturity_date';
    }

    // 14. Principal Due (ប្រាក់ដើមត្រូវបង់) - check BEFORE total amount due
    if ([
      'principal_due', 'principaldue', 'ប្រាក់ដើមត្រូវបង់', 'ដើមត្រូវបង់'
    ].includes(h) || ((h.includes('ប្រាក់ដើម') || h.includes('ដើម')) && h.includes('ត្រូវបង់'))) {
      return 'principal_due';
    }

    // 15. Interest Due (ការប្រាក់ត្រូវបង់)
    if ([
      'interest_due', 'interestdue', 'interest',
      'ការប្រាក់ត្រូវបង់', 'ការប្រាក់', 'ការប្រាក់ត្រូវសង'
    ].includes(h) || h.includes('ការប្រាក់')) {
      return 'interest_due';
    }

    // 16. Operation Fee Due (សេវាប្រតិបត្តិការត្រូវបង់)
    if ([
      'operation_fee_due', 'fee_due', 'operation_fee', 'fee',
      'សេវាប្រតិបត្តិការត្រូវបង់', 'សេវាប្រតិបត្តិការ', 'សេវាត្រូវបង់', 'សេវា'
    ].includes(h) || h.includes('សេវា')) {
      return 'operation_fee_due';
    }

    // 17. Penalty Amount (ប្រាក់ពិន័យ)
    if ([
      'penalty_amount', 'penaltyamount', 'penalty', 'fine',
      'ប្រាក់ពិន័យ', 'ពិន័យ'
    ].includes(h) || h.includes('ពិន័យ')) {
      return 'penalty_amount';
    }

    // 18. Payoff Amount (ប្រាក់ត្រូវផ្តាច់ / ប្រាក់ត្រូវសងផ្តាច់)
    if ([
      'payoff_amount', 'payoffamount', 'payoff', 'total_payoff',
      'ប្រាក់ត្រូវផ្តាច់', 'ប្រាក់ត្រូវបង់ផ្តាច់', 'ប្រាក់ត្រូវសងផ្តាច់', 'ប្រាក់បង់ផ្តាច់', 'ប្រាក់សងផ្តាច់', 'បង់ផ្តាច់', 'សងផ្តាច់', 'ផ្តាច់'
    ].includes(h) || h.includes('ផ្តាច់')) {
      return 'payoff_amount';
    }

    // 19. Total Amount Due (ប្រាក់នៅត្រូវបង់សរុប / ប្រាក់ត្រូវបង់)
    if ([
      'amount_due', 'amountdue', 'total_amount_due', 'total_due',
      'ប្រាក់នៅត្រូវបង់សរុប', 'ប្រាក់ត្រូវបង់សរុប', 'ប្រាក់ត្រូវបង់', 'ត្រូវបង់', 'ចំនួនត្រូវបង់', 'due_amount'
    ].includes(h) || h.includes('ត្រូវបង់សរុប') || (h.includes('ត្រូវបង់') && !h.includes('ថ្ងៃ') && !h.includes('កាលបរិច្ឆេទ'))) {
      return 'amount_due';
    }

    // 20. Overdue Period / Times Late (រយះពេលនៅជំពាក់ / ដង/ថ្ងៃយឺត)
    if ([
      'overdue_period', 'times_late', 'timeslate',
      'រយះពេលនៅជំពាក់', 'រយៈពេលនៅជំពាក់', 'រយះពេលជំពាក់', 'រយៈពេលជំពាក់', 'ដង/ថ្ងៃយឺត', 'ដងយឺត', 'ចំនួនដងយឺត', 'times'
    ].includes(h) || h.includes('រយះពេល') || h.includes('រយៈពេល') || h.includes('ដង')) {
      return 'overdue_period';
    }

    // 21. Days Late (ចំនួនថ្ងៃយឺត / ចំនួនថ្ងៃជំពាក់)
    if ([
      'days_late', 'dayslate', 'ចំនួនថ្ងៃយឺត', 'ថ្ងៃយឺត', 'ចំនួនថ្ងៃជំពាក់', 'ថ្ងៃជំពាក់', 'យឺត(ថ្ងៃ)', 'dpd', 'late_days'
    ].includes(h) || (h.includes('ថ្ងៃ') && (h.includes('យឺត') || h.includes('ជំពាក់')))) {
      return 'days_late';
    }

    // 22. Credit Officer (មន្ត្រីឥណទាន)
    if ([
      'credit_officer', 'co', 'co_name', 'officer', 'loan_officer',
      'មន្ត្រីឥណទាន', 'ឈ្មោះមន្ត្រីឥណទាន', 'មន្ត្រី', 'ឈ្មោះមន្ត្រី',
      'ភ្នាក់ងារឥណទាន', 'ភ្នាក់ងារ', 'ឈ្មោះ co', 'ឈ្មោះ c.o', 'co name'
    ].includes(h) || (h.includes('មន្ត្រី') && !h.includes('សាខា')) || h.startsWith('co ') || h === 'co') {
      return 'credit_officer';
    }

    // 23. Outstanding Principal (ប្រាក់ដើមនៅជំពាក់ / ប្រាក់ដើមអនុម័ត)
    if ([
      'outstanding_principal', 'principal_amount', 'principalamount', 'principal', 'loan_amount',
      'ប្រាក់ដើមនៅជំពាក់', 'ប្រាក់ដើមជំពាក់', 'ប្រាក់ដើមអនុម័ត', 'ប្រាក់ដើមអនុម័ត្ត', 'ប្រាក់ដើម', 'កម្ចីដើម'
    ].includes(h) || h.includes('ប្រាក់ដើម')) {
      return 'outstanding_principal';
    }

    // 24. Remark (សម្គាល់)
    if (['remark', 'សម្គាល់', 'កំណត់សម្គាល់', 'note', 'notes'].includes(h) || h.includes('សម្គាល់')) {
      return 'remark';
    }

    // 25. Branch Name (ឈ្មោះសាខា / សាខា)
    if (['branch', 'branch_name', 'branchname', 'branch name', 'សាខា', 'ឈ្មោះសាខា', 'ឈ្មោះ សាខា', 'សាខាធនាគារ', 'សាខាប្រតិបត្តិការ'].includes(h) || h.includes('សាខា')) {
      return 'branch_name';
    }

    return null;
  }

  // -----------------------------------------------------------
  // Target Schema: STAFF
  // -----------------------------------------------------------
  if (targetSchema === 'staff') {
    if (
      ['staff_code', 'staffcode', 'staff code', 'staff_id', 'staffid', 'staff id', 'emp_code', 'employee_code', 'code', 'id', 'លេខកូដបុគ្គលិក', 'កូដបុគ្គលិក', 'លេខកូដមន្ត្រី', 'អត្តលេខ'].includes(h) ||
      (h.includes('កូដ') && !h.includes('សំងាត់') && !h.includes('សម្ងាត់'))
    ) {
      return 'staff_code';
    }
    if (
      ['passcode', 'password', 'pass', 'pin', 'secret', 'លេខសំងាត់', 'លេខសម្ងាត់', 'លេខកូដសំងាត់', 'លេខកូដសម្ងាត់'].includes(h) ||
      h.includes('សំងាត់') ||
      h.includes('សម្ងាត់') ||
      h.includes('pass')
    ) {
      return 'passcode';
    }
    if (['name', 'staff_name', 'staffname', 'staff name', 'ឈ្មោះបុគ្គលិក', 'ឈ្មោះមន្ត្រីឥណទាន', 'ឈ្មោះមន្ត្រី', 'មន្ត្រីឥណទាន', 'មន្ត្រី'].includes(h) || (h.includes('ឈ្មោះ') && (h.includes('បុគ្គលិក') || h.includes('មន្ត្រី')))) {
      return 'name';
    }
    if (['position', 'តួនាទី', 'មុខតំណែង', 'នាទី', 'role'].includes(h) || h.includes('តួនាទី') || h.includes('មុខតំណែង')) {
      return 'position';
    }
    if (['branch_name', 'branchname', 'branch name', 'branch', 'ឈ្មោះសាខា', 'សាខា'].includes(h) || h.includes('សាខា')) {
      return 'branch_name';
    }
    if (['group_chat_id', 'groupchatid', 'group chat id', 'chat_id', 'chatid', 'group id', 'group_id', 'telegram_id'].includes(h) || h.includes('chat') || h.includes('telegram')) {
      return 'group_chat_id';
    }
    return null;
  }

  return null;
}

// -------------------------------------------------------------
// Parse Excel Buffer to Array of Objects strictly matching System Column Headers
// - Scans all sheets to find best match
// - Extracts columns strictly by system header match
// - Extra columns in file are ignored
// - Missing columns are populated with safe defaults
// -------------------------------------------------------------
function parseExcelBuffer(buffer, targetSchema = 'loan') {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    const emptyRes = [];
    emptyRes.matchedHeaders = [];
    emptyRes.unmappedColumns = [];
    emptyRes.missingHeaders = [];
    return emptyRes;
  }

  // Find the sheet and header row that has the highest match score with system headers
  let bestSheet = workbook.SheetNames[0];
  let bestScore = -1;
  let bestHeaderRowIndex = -1;
  let bestMatrix = [];

  for (const s of workbook.SheetNames) {
    const ws = workbook.Sheets[s];
    if (!ws) continue;
    const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
    if (!matrix || matrix.length === 0) continue;

    for (let r = 0; r < Math.min(matrix.length, 15); r++) {
      const row = matrix[r];
      if (!Array.isArray(row)) continue;
      let score = 0;
      for (const cell of row) {
        if (normalizeKey(cell, targetSchema)) {
          score++;
        }
      }
      // Prefer sheet name containing 'collection' or 'staff' if scores are equal
      const isPreferredSheet = s.toLowerCase().includes('collection') || s.toLowerCase().includes('កម្ចី') || (targetSchema === 'staff' && s.toLowerCase().includes('staff'));
      if (score > bestScore || (score === bestScore && isPreferredSheet)) {
        bestScore = score;
        bestSheet = s;
        bestHeaderRowIndex = r;
        bestMatrix = matrix;
      }
    }
  }

  if (bestHeaderRowIndex === -1 || bestScore < 1) {
    // No recognized header row found
    const emptyRes = [];
    emptyRes.matchedHeaders = [];
    emptyRes.unmappedColumns = [];
    emptyRes.missingHeaders = targetSchema === 'loan' ? LOAN_SYSTEM_COLUMNS : STAFF_SYSTEM_COLUMNS;
    emptyRes.sheetName = bestSheet;
    return emptyRes;
  }

  const headerRow = bestMatrix[bestHeaderRowIndex] || [];
  const colIndexToKey = {};
  const matchedHeaders = [];
  const unmappedColumns = [];
  const assignedKeys = new Set();

  // Map columns strictly by matching header names
  headerRow.forEach((cell, idx) => {
    const rawH = String(cell || '').trim();
    if (!rawH) return;
    const stdKey = normalizeKey(rawH, targetSchema);
    if (stdKey && !assignedKeys.has(stdKey)) {
      assignedKeys.add(stdKey);
      colIndexToKey[idx] = stdKey;
      const sysCol = (targetSchema === 'loan' ? LOAN_SYSTEM_COLUMNS : STAFF_SYSTEM_COLUMNS).find(c => c.key === stdKey);
      matchedHeaders.push({
        colIndex: idx,
        rawHeader: rawH,
        key: stdKey,
        label: sysCol ? sysCol.kh : stdKey
      });
    } else {
      unmappedColumns.push({
        colIndex: idx,
        rawHeader: rawH
      });
    }
  });

  // Calculate missing system headers
  const systemCols = targetSchema === 'loan' ? LOAN_SYSTEM_COLUMNS : STAFF_SYSTEM_COLUMNS;
  const missingHeaders = systemCols
    .filter(c => !assignedKeys.has(c.key))
    .map(c => ({ key: c.key, kh: c.kh, en: c.en }));

  // Safe default values for missing columns
  const defaultLoanValues = {
    no: '',
    village: 'មិនស្គាល់ (Unknown)',
    customer_code: '',
    loan_code: '',
    customer_name: '',
    guarantor: '',
    customer_phone: '',
    product_type: 'ផ្សេងៗ',
    loan_cycle: '',
    currency: 'KHR',
    disbursement_date: '',
    maturity_date: '',
    due_date: '',
    principal_due: 0,
    interest_due: 0,
    operation_fee_due: 0,
    amount_due: 0,
    penalty_amount: 0,
    overdue_period: '',
    times_late: '',
    days_late: 0,
    credit_officer: '',
    last_payment_date: '',
    outstanding_principal: 0,
    principal_amount: 0,
    payoff_amount: 0,
    branch_name: '',
    remark: ''
  };

  const defaultStaffValues = {
    staff_code: '',
    name: '',
    position: 'Credit Officer',
    branch_name: '',
    passcode: '',
    group_chat_id: ''
  };

  const results = [];

  // Parse data rows
  for (let r = bestHeaderRowIndex + 1; r < bestMatrix.length; r++) {
    const row = bestMatrix[r];
    if (!row || !Array.isArray(row)) continue;
    const isBlank = row.every(cell => cell === null || cell === undefined || String(cell).trim() === '');
    if (isBlank) continue;

    if (targetSchema === 'loan') {
      const obj = { ...defaultLoanValues };

      // Strictly map ONLY recognized system columns
      for (const [colIdx, stdKey] of Object.entries(colIndexToKey)) {
        const cellVal = row[colIdx];
        if (cellVal !== undefined && cellVal !== null) {
          obj[stdKey] = String(cellVal).trim();
        }
      }

      // Cross-sync twin fields for backwards and forwards compatibility
      if (obj.maturity_date && !obj.due_date) obj.due_date = obj.maturity_date;
      if (obj.due_date && !obj.maturity_date) obj.maturity_date = obj.due_date;
      if (obj.outstanding_principal && !obj.principal_amount) obj.principal_amount = obj.outstanding_principal;
      if (obj.principal_amount && !obj.outstanding_principal) obj.outstanding_principal = obj.principal_amount;
      if (obj.overdue_period && !obj.times_late) obj.times_late = obj.overdue_period;
      if (obj.times_late && !obj.overdue_period) obj.overdue_period = obj.times_late;

      // Skip summary / total rows or invalid rows
      const lc = String(obj.loan_code || '').trim();
      const cn = String(obj.customer_name || '').trim();
      if (!lc || !cn) continue;
      if (lc.startsWith('សរុប') || lc.toLowerCase().startsWith('total') || lc.includes('កូដ')) continue;

      results.push(obj);
    } else {
      const obj = { ...defaultStaffValues };

      for (const [colIdx, stdKey] of Object.entries(colIndexToKey)) {
        const cellVal = row[colIdx];
        if (cellVal !== undefined && cellVal !== null) {
          obj[stdKey] = String(cellVal).trim();
        }
      }

      const name = String(obj.name || '').trim();
      if (!name || name.startsWith('សរុប') || name.toLowerCase().startsWith('total')) continue;

      results.push(obj);
    }
  }

  // Attach metadata properties to results array
  results.matchedHeaders = matchedHeaders;
  results.unmappedColumns = unmappedColumns;
  results.missingHeaders = missingHeaders;
  results.sheetName = bestSheet;
  results.headerRowIndex = bestHeaderRowIndex;
  results.totalRows = results.length;

  return results;
}

// -------------------------------------------------------------
// Generate Excel Template matching the exact 23-Column Format
// -------------------------------------------------------------
function generateLoanTemplate() {
  const headers = [
    'ល.រ',
    'ភូមិ',
    'លេខកូដអតិថិជន',
    'លេខកូដកម្ចី',
    'ឈ្មោះអតិថិជន',
    'ឈ្មោះអ្នកធានា',
    'លេខទូរស័ព្ទ',
    'ប្រភេទផលិតផល',
    'វគ្គកម្ចី',
    'រូបបិយប័ណ្ណ',
    'កាលបរិច្ចេទទំលាក់ទុន',
    'ថ្ងៃផុតកំណត់',
    'ប្រាក់ដើមត្រូវបង់',
    'ការប្រាក់ត្រូវបង់',
    'សេវាប្រតិបត្តិការត្រូវបង់',
    'ប្រាក់នៅត្រូវបង់សរុប',
    'ប្រាក់ពិន័យ',
    'រយះពេលនៅជំពាក់',
    'ចំនួនថ្ងៃយឺត',
    'មន្ត្រីឥណទាន',
    'ថ្ងៃបង់ចុងក្រោយ',
    'ប្រាក់ដើមនៅជំពាក់',
    'ប្រាក់ត្រូវផ្តាច់'
  ];

  const sampleRows = [
    [
      1,
      'ភូមិព្រៃវែង',
      'CUS-000220',
      'L-01812',
      'ហុក សារឿន',
      'ប្រពន្ធ',
      '090283023',
      'កសិកម្ម',
      3,
      'KHR',
      '2025-03-12',
      '2026-03-12',
      600000,
      150000,
      34000,
      784000,
      0,
      '82 ថ្ងៃ',
      16,
      'សុខ សុវណ្ណ',
      '2026-02-12',
      1800000,
      1405000
    ],
    [
      2,
      'ភូមិកោះធំ',
      'CUS-000585',
      'L-02849',
      'ប៊ុន ស្រីពៅ និង សុខ ថន',
      'ប៊ុន ស្រីពៅ',
      '090283023',
      'ឆ្នើម',
      2,
      'KHR',
      '2025-06-19',
      '2026-06-19',
      20000,
      6000,
      2000,
      28000,
      0,
      '2 ដង',
      22,
      'ចាន់ ដារ៉ា',
      '2026-05-19',
      700000,
      614000
    ],
    [
      3,
      'ភូមិត្រពាំងថ្លឹង',
      'CUS-000611',
      'L-02660',
      'ចាន់ ដារ៉ា',
      'ចាន់ ដារ៉ា',
      '012345678',
      'ឆ្នើម',
      1,
      'KHR',
      '2025-06-19',
      '2026-06-19',
      15000,
      4000,
      1000,
      20000,
      0,
      '1 ដង',
      26,
      'ហេង សុភ័ក្រ',
      '2026-05-19',
      500000,
      518000
    ]
  ];

  // Assemble Title row + Headers + Sample Rows
  const wsData = [
    ['អតិថិជនប្រមូលប្រចាំថ្ងៃ (23 Columns)'], // Row 1 Title
    [],                                       // Row 2 blank
    headers,                                  // Row 3 Column headers
    ...sampleRows                             // Data rows
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(wsData);

  // Column width settings for perfect readability in Excel
  ws['!cols'] = [
    { wch: 6 },  // 1: ល.រ
    { wch: 18 }, // 2: ភូមិ
    { wch: 16 }, // 3: លេខកូដអតិថិជន
    { wch: 14 }, // 4: លេខកូដកម្ចី
    { wch: 28 }, // 5: ឈ្មោះអតិថិជន
    { wch: 18 }, // 6: ឈ្មោះអ្នកធានា
    { wch: 16 }, // 7: លេខទូរស័ព្ទ
    { wch: 16 }, // 8: ប្រភេទផលិតផល
    { wch: 10 }, // 9: វគ្គកម្ចី
    { wch: 12 }, // 10: រូបបិយប័ណ្ណ
    { wch: 18 }, // 11: កាលបរិច្ចេទទំលាក់ទុន
    { wch: 16 }, // 12: ថ្ងៃផុតកំណត់
    { wch: 16 }, // 13: ប្រាក់ដើមត្រូវបង់
    { wch: 16 }, // 14: ការប្រាក់ត្រូវបង់
    { wch: 20 }, // 15: សេវាប្រតិបត្តិការត្រូវបង់
    { wch: 18 }, // 16: ប្រាក់នៅត្រូវបង់សរុប
    { wch: 14 }, // 17: ប្រាក់ពិន័យ
    { wch: 16 }, // 18: រយះពេលនៅជំពាក់
    { wch: 14 }, // 19: ចំនួនថ្ងៃយឺត
    { wch: 20 }, // 20: មន្ត្រីឥណទាន
    { wch: 16 }, // 21: ថ្ងៃបង់ចុងក្រោយ
    { wch: 18 }, // 22: ប្រាក់ដើមនៅជំពាក់
    { wch: 18 }  // 23: ប្រាក់ត្រូវផ្តាច់
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Collection');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// -------------------------------------------------------------
// Generate Excel Template for Staff / Credit Officers
// Format: Staff Code, Staff Name, Position, Branch name, Group chat ID
// -------------------------------------------------------------
function generateStaffTemplate() {
  const sampleData = [
    {
      'Staff Code': '001',
      'Staff Name': 'សុខ សុវណ្ណ',
      'Position': 'Credit Officer',
      'Branch name': 'កំពង់ត្រាច',
      'Group chat ID': '-1001234567890'
    },
    {
      'Staff Code': '002',
      'Staff Name': 'ចាន់ ដារ៉ា',
      'Position': 'Senior Credit Officer',
      'Branch name': 'កំពង់ត្រាច',
      'Group chat ID': '-1009876543210'
    },
    {
      'Staff Code': '003',
      'Staff Name': 'ហេង សុភ័ក្រ',
      'Position': 'Branch Manager',
      'Branch name': 'អង្គរជ័យ',
      'Group chat ID': '-1001122334455'
    },
    {
      'Staff Code': '004',
      'Staff Name': 'គឹម ស្រីនាង',
      'Position': 'General Manager',
      'Branch name': 'អង្គរជ័យ',
      'Group chat ID': '-1005566778899'
    }
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sampleData);

  ws['!cols'] = [
    { wch: 14 }, // Staff Code
    { wch: 25 }, // Staff Name
    { wch: 25 }, // Position
    { wch: 22 }, // Branch name
    { wch: 22 }  // Group chat ID
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Staff_List');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = {
  normalizeKhmer,
  normalizeKey,
  parseExcelBuffer,
  generateLoanTemplate,
  generateStaffTemplate,
  LOAN_SYSTEM_COLUMNS,
  STAFF_SYSTEM_COLUMNS
};
