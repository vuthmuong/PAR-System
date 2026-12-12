const { spawn, exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const net = require('net');

const logFile = path.join(__dirname, 'system.log');
const urlFile = path.join(__dirname, 'public_url.txt');
const tunnelStateFile = path.join(__dirname, 'tunnel_state.json');

function isPidAlive(pid) {
  if (!pid || typeof pid !== 'number') return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e && e.code === 'EPERM';
  }
}

function writeTunnelState(state) {
  try {
    fs.writeFileSync(tunnelStateFile, JSON.stringify({
      ...state,
      updatedAt: new Date().toISOString()
    }, null, 2));
  } catch (e) {}
}

function readTunnelState() {
  try {
    if (fs.existsSync(tunnelStateFile)) {
      return JSON.parse(fs.readFileSync(tunnelStateFile, 'utf8'));
    }
  } catch (e) {}
  return null;
}

function clearStalePublicUrl(status = 'offline') {
  try {
    if (fs.existsSync(urlFile)) fs.unlinkSync(urlFile);
  } catch (e) {}
  writeTunnelState({ status, url: null, pid: null });
}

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
    const socket = net.createConnection({ port, host: '127.0.0.1' });
    socket.setTimeout(1000);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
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
    clearStalePublicUrl('missing');
    return;
  }

  publicUrl = null;
  clearStalePublicUrl('starting');
  log('🌐 កំពុងបង្កើត Cloudflare Public Tunnel...');
  tunnelProcess = spawn(cloudflaredPath, ['tunnel', '--url', 'http://127.0.0.1:3001'], {
    cwd: __dirname,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  writeTunnelState({ status: 'starting', url: null, pid: tunnelProcess.pid });

  const urlRegex = /https:\/\/(?!api\.)[a-zA-Z0-9-]+\.trycloudflare\.com/;

  tunnelProcess.stderr.on('data', (d) => {
    const str = d.toString();
    const match = str.match(urlRegex);
    if (match && !publicUrl) {
      publicUrl = match[0];
      try { fs.writeFileSync(urlFile, publicUrl); } catch (e) {}
      writeTunnelState({ status: 'active', url: publicUrl, pid: tunnelProcess.pid });
      log(`🎉 ==============================================`);
      log(`🎉 PUBLIC MOBILE URL: ${publicUrl}`);
      log(`🎉 Link សម្រាប់ប្រើលើទូរសព្ទ: ${publicUrl}`);
      log(`🎉 ==============================================`);
    }
  });

  tunnelProcess.on('close', (code) => {
    log(`[TUNNEL] Exited with code ${code}. Restarting in 5s...`);
    publicUrl = null;
    clearStalePublicUrl('reconnecting');
    setTimeout(startTunnel, 5000);
  });
}

// Handle exit cleanly
function cleanup() {
  clearStalePublicUrl('offline');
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
    const state = readTunnelState();
    const tunnelAlive = !!(state && state.url && isPidAlive(state.pid));

    log('====================================================');
    log('✅ PAR Loan System កំពុងដំណើរការស្រាប់រួចរាល់ហើយ!');
    log('🌐 កំពុងបើកកម្មវិធីលើ Browser (http://localhost:3001)...');
    if (tunnelAlive) {
      log(`🎉 Link សម្រាប់ប្រើលើទូរសព្ទ: ${state.url}`);
      log('====================================================');
      openBrowser();
      setTimeout(() => process.exit(0), 2000);
      return;
    }

    log('⚠️ រកមិនឃើញ Cloudflare Tunnel កំពុងដំណើរការទេ — កំពុងបង្កើត Tunnel ថ្មីសម្រាប់ទូរសព្ទ...');
    log('====================================================');
    openBrowser();
    startTunnel();
    return;
  }

  clearStalePublicUrl('starting');
  log('🚀 ចាប់ផ្តើមដំណើរការ PAR Loan Management System...');
  startServer();
  setTimeout(startTunnel, 1500);
  setTimeout(openBrowser, 4000);
}

main();
