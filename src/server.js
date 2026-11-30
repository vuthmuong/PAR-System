const express = require('express');
const cors = require('cors');
const path = require('path');
const os = require('os');
const dotenv = require('dotenv');
const { initDB } = require('./config/db');
const apiRoutes = require('./routes/api');

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middlewares
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static files (Web Interface)
app.use(express.static(path.join(__dirname, '../public')));

// Mount API routes
app.use('/api', apiRoutes);

// Fallback for Single Page Application navigation
app.get('{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

const { startAutoClearScheduler } = require('./services/autoClearService');

function getLocalIp() {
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
  return wifiOrLanIp || otherIp || '127.0.0.1';
}

// Start Server
async function startServer() {
  await initDB();
  startAutoClearScheduler();
  const localIp = getLocalIp();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`====================================================`);
    console.log(`🚀 Loan PAR Management System is running!`);
    console.log(`🌐 Local Web:    http://localhost:${PORT}`);
    console.log(`📱 Mobile Web:   http://${localIp}:${PORT}`);
    console.log(`📡 API Base URL: http://localhost:${PORT}/api`);
    console.log(`====================================================`);
  });
}

startServer();
