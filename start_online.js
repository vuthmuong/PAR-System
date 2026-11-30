const { spawn, exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const net = require('net');

const logFile = path.join(__dirname, 'system.log');
const urlFile = path.join(__dirname, 'public_url.txt');

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try { fs.appendFileSync(logFile, line); } catch (e) {}
  console.log(msg);
}

let browserOpened = false;
function openBrowser() {
  if (browserOpened) return;
  browserOpened = true;
  const startCmd = process.platform === 'win32' ? 'cmd /c start http://localhost:3001' : 'xdg-open http://localhost:3001';
  exec(startCmd, (err) => {
    if (!err) {
      log('🌐 បានបើកផ្ទាំងកម្មវិធីលើ Browser (http://localhost:3001) រួចរាល់');
    }
  });
}

function checkPortInUse(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        resolve(true);
      } else {
        resolve(false);
      }
    });
    server.once('listening', () => {
      server.close(() => resolve(false));
    });
    server.listen(port, '127.0.0.1');
  });
}

// 1. Start Server
let serverProcess = null;
function startServer() {
  serverProcess = spawn(process.execPath, [path.join(__dirname, 'src/server.js')], {
    cwd: __dirname,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  serverProcess.stdout.on('data', (d) => {
    const text = d.toString().trim();
    log(`[SERVER] ${text}`);
    if (text.includes('Loan PAR Management System is running')) {
      setTimeout(openBrowser, 500);
    }
  });

  serverProcess.stderr.on('data', (d) => log(`[SERVER ERROR] ${d.toString().trim()}`));
  serverProcess.on('close', (code) => {
    log(`[SERVER] Exited with code ${code}. Restarting in 3s...`);
    setTimeout(startServer, 3000);
  });
}

// 2. Start Cloudflare Tunnel
const cloudflaredPath = path.join(__dirname, 'cloudflared.exe');
let publicUrl = null;
let tunnelProcess = null;

function startTunnel() {
  if (!fs.existsSync(cloudflaredPath)) {
    log('⚠️ cloudflared.exe not found!');
    return;
  }

  log('🌐 កំពុងបង្កើត Cloudflare Public Tunnel...');
  tunnelProcess = spawn(cloudflaredPath, ['tunnel', '--url', 'http://localhost:3001'], {
    cwd: __dirname,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const urlRegex = /https:\/\/(?!api\.)[a-zA-Z0-9-]+\.trycloudflare\.com/;

  tunnelProcess.stderr.on('data', (d) => {
    const str = d.toString();
    const match = str.match(urlRegex);
    if (match && !publicUrl) {
      publicUrl = match[0];
      try { fs.writeFileSync(urlFile, publicUrl); } catch (e) {}
      log(`🎉 ==============================================`);
      log(`🎉 PUBLIC MOBILE URL: ${publicUrl}`);
      log(`🎉 Link សម្រាប់ប្រើលើទូរសព្ទ: ${publicUrl}`);
      log(`🎉 ==============================================`);
    }
  });

  tunnelProcess.on('close', (code) => {
    log(`[TUNNEL] Exited with code ${code}. Restarting in 5s...`);
    publicUrl = null;
    setTimeout(startTunnel, 5000);
  });
}

// Handle exit cleanly
function cleanup() {
  if (serverProcess) {
    try { serverProcess.kill(); } catch (e) {}
  }
  if (tunnelProcess) {
    try { tunnelProcess.kill(); } catch (e) {}
  }
  process.exit();
}
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

async function main() {
  const isRunning = await checkPortInUse(3001);
  if (isRunning) {
    log('====================================================');
    log('✅ PAR Loan System កំពុងដំណើរការស្រាប់រួចរាល់ហើយ!');
    log('🌐 កំពុងបើកកម្មវិធីលើ Browser (http://localhost:3001)...');
    if (fs.existsSync(urlFile)) {
      try {
        const savedUrl = fs.readFileSync(urlFile, 'utf8').trim();
        if (savedUrl) {
          log(`🎉 Link សម្រាប់ប្រើលើទូរសព្ទ: ${savedUrl}`);
        }
      } catch (e) {}
    }
    log('====================================================');
    openBrowser();
    setTimeout(() => process.exit(0), 2000);
    return;
  }

  log('🚀 ចាប់ផ្តើមដំណើរការ PAR Loan Management System...');
  startServer();
  setTimeout(startTunnel, 2000);
  setTimeout(openBrowser, 4000);
}

main();
