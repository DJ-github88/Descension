'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8'
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

async function killProcessTree(pid, waitMs = 2000) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return { attempted: false, killed: false, stillAlive: false };
  }
  if (!isPidAlive(pid)) {
    return { attempted: false, killed: false, stillAlive: false };
  }
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } catch (_) {}
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch (_) {
      try { process.kill(pid, 'SIGKILL'); } catch (_) {}
    }
  }
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) {
      return { attempted: true, killed: true, stillAlive: false };
    }
    await sleep(100);
  }
  return { attempted: true, killed: !isPidAlive(pid), stillAlive: isPidAlive(pid) };
}

function withTimeout(promise, ms, label) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${ms}ms`);
      err.code = 'CLEANUP_TIMEOUT';
      reject(err);
    }, ms);
    timer.unref();
  });
  return Promise.race([Promise.resolve(promise), timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function httpGetBuffer(urlStr, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const req = http.get(urlStr, { agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`HTTP GET timeout after ${timeoutMs}ms: ${urlStr}`));
    });
    req.on('error', reject);
  });
}

function resolveUnderRoot(rootDir, relPosix) {
  if (!rootDir) return null;
  const resolvedRoot = path.resolve(rootDir);
  const relOs = relPosix.split('/').join(path.sep);
  const candidate = path.resolve(resolvedRoot, relOs);
  if (candidate !== resolvedRoot && !candidate.startsWith(resolvedRoot + path.sep)) {
    return null;
  }
  return candidate;
}

function createStaticBundleServer({ buildDir, stagePublicDir, repoPublicDir, stageRoot, repoRoot }) {
  const socketIoCandidates = [
    stageRoot ? path.join(stageRoot, 'vtt-react', 'node_modules', 'socket.io-client', 'dist', 'socket.io.js') : null,
    stageRoot ? path.join(stageRoot, 'server', 'node_modules', 'socket.io', 'client-dist', 'socket.io.js') : null,
    repoRoot ? path.join(repoRoot, 'vtt-react', 'node_modules', 'socket.io-client', 'dist', 'socket.io.js') : null,
    repoRoot ? path.join(repoRoot, 'server', 'node_modules', 'socket.io', 'client-dist', 'socket.io.js') : null
  ].filter(Boolean);
  const socketIoPath = socketIoCandidates.find((p) => fs.existsSync(p)) || null;

  const roots = [buildDir, stagePublicDir, repoPublicDir].filter(Boolean).map((d) => path.resolve(d));
  const resolvedBuild = path.resolve(buildDir);
  const openSockets = new Set();

  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let rawUrlPath;
    try {
      rawUrlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    } catch (_) {
      res.statusCode = 400;
      res.end('Bad request');
      return;
    }

    if (rawUrlPath === '/integration-io.js') {
      if (!socketIoPath) {
        res.statusCode = 404;
        res.end('socket.io.js missing');
        return;
      }
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.end(fs.readFileSync(socketIoPath));
      return;
    }

    const stripped = rawUrlPath.replace(/^\/+/, '');
    if (stripped.split(/[\\/]+/).includes('..')) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    const rel = stripped === '' ? 'index.html' : stripped.replace(/\\/g, '/');
    let hit = null;
    for (const root of roots) {
      const candidate = resolveUnderRoot(root, rel);
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        hit = candidate;
        break;
      }
    }

    if (!hit && !path.extname(rel)) {
      const fallbackIndex = path.join(resolvedBuild, 'index.html');
      if (fs.existsSync(fallbackIndex)) hit = fallbackIndex;
    }

    if (!hit) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }

    const ext = path.extname(hit).toLowerCase();
    res.setHeader('Content-Type', MIME_MAP[ext] || 'application/octet-stream');
    fs.createReadStream(hit).pipe(res);
  });

  server.on('connection', (socket) => {
    openSockets.add(socket);
    socket.on('close', () => openSockets.delete(socket));
  });

  let started = false;
  return {
    server,
    async start() {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      started = true;
      return `http://127.0.0.1:${server.address().port}`;
    },
    async stop(timeoutMs = 5000) {
      if (!started) return;
      started = false;
      for (const s of openSockets) {
        try { s.destroy(); } catch (_) {}
      }
      openSockets.clear();
      server.closeAllConnections?.();
      await withTimeout(
        new Promise((resolve) => server.close(() => resolve())),
        timeoutMs,
        'staticSrv.close'
      );
    }
  };
}

async function stopBackendSafely(backend, timeoutMs = 5000) {
  if (!backend) return;
  try {
    backend.httpServer?.closeAllConnections?.();
  } catch (_) {}
  await withTimeout(backend.stop(), timeoutMs, 'backend.stop');
}

function resolveBrowserPid(browser) {
  if (!browser) return null;
  try {
    if (typeof browser.process === 'function') {
      const p = browser.process()?.pid;
      if (Number.isInteger(p) && p > 0) return p;
    }
  } catch (_) {}
  try {
    const impl = browser._connection?.toImpl?.(browser);
    const p = impl?.options?.browserProcess?.process?.pid;
    if (Number.isInteger(p) && p > 0) return p;
  } catch (_) {}
  return null;
}

async function runGuardedCleanup({
  contexts = [],
  browser = null,
  browserPid = null,
  sockets = [],
  backend = null,
  staticSrv = null,
  timeoutMs = 30000
} = {}) {
  const startedAt = Date.now();
  const stuckItems = [];
  const pid = Number.isInteger(browserPid) && browserPid > 0
    ? browserPid
    : resolveBrowserPid(browser);

  for (let i = 0; i < contexts.length; i += 1) {
    const ctx = contexts[i];
    if (!ctx) continue;
    const t0 = Date.now();
    try {
      await withTimeout(ctx.close(), timeoutMs, `context[${i}].close`);
    } catch (err) {
      stuckItems.push({
        phase: `context[${i}].close`,
        elapsedMs: Date.now() - t0,
        error: err.message || String(err)
      });
    }
  }

  let browserCloseStuck = false;
  if (browser && typeof browser.close === 'function') {
    const t0 = Date.now();
    try {
      await withTimeout(browser.close(), timeoutMs, 'browser.close');
    } catch (err) {
      browserCloseStuck = true;
      stuckItems.push({
        phase: 'browser.close',
        pid,
        elapsedMs: Date.now() - t0,
        error: err.message || String(err)
      });
    }
  }

  let pidAliveAfterGraceful = false;
  if (Number.isInteger(pid) && pid > 0) {
    const reapDeadline = Date.now() + 1000;
    while (Date.now() < reapDeadline && isPidAlive(pid)) {
      await sleep(100);
    }
    pidAliveAfterGraceful = isPidAlive(pid);
    if (pidAliveAfterGraceful && !browserCloseStuck) {
      stuckItems.push({
        phase: 'browser-pid-still-alive',
        pid,
        elapsedMs: Date.now() - startedAt,
        error: `Browser process PID ${pid} remained alive after browser.close()`
      });
    }
  }

  let forceKilled = false;
  let stillAliveAfterForceKill = false;
  if (Number.isInteger(pid) && pid > 0 && (browserCloseStuck || pidAliveAfterGraceful)) {
    const killRes = await killProcessTree(pid, 2000);
    forceKilled = killRes.killed;
    stillAliveAfterForceKill = killRes.stillAlive;
  }

  for (const sock of sockets) {
    if (!sock) continue;
    try { sock.disconnect?.(); } catch (_) {}
  }

  if (backend) {
    const t0 = Date.now();
    try {
      await stopBackendSafely(backend, timeoutMs);
    } catch (err) {
      stuckItems.push({
        phase: 'backend.stop',
        elapsedMs: Date.now() - t0,
        error: err.message || String(err)
      });
    }
  }

  if (staticSrv) {
    const t0 = Date.now();
    try {
      await staticSrv.stop(timeoutMs);
    } catch (err) {
      stuckItems.push({
        phase: 'staticSrv.stop',
        elapsedMs: Date.now() - t0,
        error: err.message || String(err)
      });
    }
  }

  const cleanupMs = Date.now() - startedAt;
  const stuck = stuckItems.length > 0;
  return {
    ok: !stuck,
    stuck,
    failureCategory: stuck ? 'CLEANUP_FAILURE' : 'NONE',
    cleanupMs,
    browserPid: pid,
    forceKilled,
    stillAliveAfterForceKill,
    stuckItems
  };
}

module.exports = {
  isPidAlive,
  killProcessTree,
  resolveBrowserPid,
  withTimeout,
  httpGetBuffer,
  createStaticBundleServer,
  stopBackendSafely,
  runGuardedCleanup
};
