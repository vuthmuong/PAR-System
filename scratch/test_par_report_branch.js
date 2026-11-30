const { initDB, getPool } = require('../src/config/db');
const express = require('express');
const http = require('http');

(async () => {
  await initDB();
  const pool = getPool();
  const app = express();
  app.use(express.json());
  app.use('/api', require('../src/routes/api'));

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(3098, resolve));

  const fetchJson = async (path, options) => {
    const res = await fetch(`http://localhost:3098${path}`, options);
    return res.json();
  };

  // Insert a test resolution for a Kampong Trach loan
  console.log('Submitting resolution for Kampong Trach loan KTR-01002...');
  const submitRes = await fetchJson('/api/resolutions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      loanCode: 'KTR-01002',
      customerName: 'អ៊ុក សម្បត្តិ',
      creditOfficer: 'សេង សាយ៉ាន់',
      paymentDate: '2026-12-05',
      promisedAmount: 150000,
      solution: 'អតិថិជនសន្យាបង់នៅថ្ងៃទី 05 ខែធ្នូ',
      meetingDate: '2026-11-30'
    })
  });
  console.log('Submit result:', submitRes);

  // Check PAR report as Kampong Trach Branch Manager
  console.log('Checking PAR report as Kampong Trach Branch Manager...');
  let repKT = await fetchJson('/api/reports?userRole=' + encodeURIComponent('ប្រធានសាខា') + '&userBranch=' + encodeURIComponent('កំពង់ត្រាច'));
  console.log('Kampong Trach reports count:', repKT.data ? repKT.data.length : 0);
  if (repKT.data && repKT.data.length > 0) {
    console.log('Report loan:', repKT.data[0].loanCode, 'Customer:', repKT.data[0].customerName);
  }

  // Check PAR report as Angkor Chey Branch Manager
  console.log('Checking PAR report as Angkor Chey Branch Manager (must NOT see Kampong Trach records)...');
  let repAC = await fetchJson('/api/reports?userRole=' + encodeURIComponent('ប្រធានសាខា') + '&userBranch=' + encodeURIComponent('អង្គរជ័យ'));
  console.log('Angkor Chey reports count (should be 0 or only Angkor Chey):', repAC.data ? repAC.data.length : 0);
  const leaked = (repAC.data || []).filter(r => r.loanCode === 'KTR-01002');
  console.log('Leaked Kampong Trach records in Angkor Chey query:', leaked.length);

  // Check PAR report as Admin
  console.log('Checking PAR report as Admin (should see everything)...');
  let repAdmin = await fetchJson('/api/reports?userRole=Admin');
  console.log('Admin reports count:', repAdmin.data ? repAdmin.data.length : 0);

  server.close();
  process.exit(0);
})();
