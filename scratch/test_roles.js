const { initDB } = require('../src/config/db');
const express = require('express');
const http = require('http');

(async () => {
  await initDB();
  const app = express();
  app.use(express.json());
  app.use('/api', require('../src/routes/api'));

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(3099, resolve));

  const fetchJson = async (path) => {
    const res = await fetch(`http://localhost:3099${path}`);
    return res.json();
  };

  console.log('--- TEST 1: Credit Officer (ខន ចិត្រា, អង្គរជ័យ, days_late=1) ---');
  let res = await fetchJson('/api/loans?userRole=' + encodeURIComponent('មន្ត្រីឥណទាន') + '&userBranch=' + encodeURIComponent('អង្គរជ័យ') + '&userName=' + encodeURIComponent('ខន ចិត្រា'));
  console.log('CO Loans count:', res.data.length);
  if (res.data.length > 0) {
    console.log('Sample loan days_late:', res.data[0].daysLate, 'CO:', res.data[0].creditOfficer, 'Branch:', res.data[0].branchName);
  }

  console.log('--- TEST 2: Senior Credit Officer (កំពង់ត្រាច, days_late 2-3) ---');
  res = await fetchJson('/api/loans?userRole=' + encodeURIComponent('ប្រធានមន្ត្រីឥណទាន') + '&userBranch=' + encodeURIComponent('កំពង់ត្រាច'));
  console.log('Senior CO Loans count:', res.data.length);
  res.data.forEach(l => console.log('Loan:', l.loanCode, 'days_late:', l.daysLate, 'branch:', l.branchName));

  console.log('--- TEST 3: Branch Manager (កំពង់ត្រាច, days_late >= 4) ---');
  res = await fetchJson('/api/loans?userRole=' + encodeURIComponent('ប្រធានសាខា') + '&userBranch=' + encodeURIComponent('កំពង់ត្រាច'));
  console.log('Branch Manager Loans count:', res.data.length);
  const minDays = Math.min(...res.data.map(l => l.daysLate));
  console.log('Min days_late:', minDays);

  console.log('--- TEST 4: General Manager (កំពង់ត្រាច, all days) ---');
  res = await fetchJson('/api/loans?userRole=' + encodeURIComponent('អ្នកគ្រប់គ្រងទូទៅ') + '&userBranch=' + encodeURIComponent('កំពង់ត្រាច'));
  console.log('General Manager Loans count in Kampong Trach:', res.data.length);

  console.log('--- TEST 5: Admin (All branches, all days) ---');
  res = await fetchJson('/api/loans?userRole=Admin');
  console.log('Admin total loans count:', res.data.length);

  console.log('--- TEST 6: PAR Report Isolation (កំពង់ត្រាច) ---');
  res = await fetchJson('/api/reports?userRole=' + encodeURIComponent('ប្រធានសាខា') + '&userBranch=' + encodeURIComponent('កំពង់ត្រាច'));
  console.log('PAR Report Kampong Trach records count:', res.data ? res.data.length : 0);

  server.close();
  process.exit(0);
})();
