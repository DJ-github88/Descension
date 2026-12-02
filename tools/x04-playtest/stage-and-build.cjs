'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawn, spawnSync } = require('node:child_process');

const PRELOAD_PATH = path.join(__dirname, 'build-preload.cjs');
const ROOT_PUBLIC_ALLOWLIST = new Set([
  'index.html',
  'manifest.json',
  'robots.txt',
  'favicon.ico',
  'favicon.png',
  'favicon-16x16.png',
  'favicon-32x32.png',
  'apple-touch-icon.png',
  'logo192.png',
  'logo512.png',
  'version.json',
  'service-worker.js',
  'deployment-test.html',
  '_headers',
  '_redirects'
]);

const SKIP_ANY_DEPTH_DIRS = new Set(['.git', 'node_modules']);
const SKIP_ROOT_DIRS = new Set([
  'build',
  'coverage',
  'images',
  'handoff',
  'claude outputs',
  '.lore-audit-work',
  '.playwright-mcp',
  '.vibemole',
  'docs',
  'mobile-test-screenshots'
]);

class StageBuildError extends Error {
  constructor(failureCategory, detail, extra = {}) {
    super(`[${failureCategory}] ${detail}`);
    this.name = 'StageBuildError';
    this.failureCategory = failureCategory;
    this.detail = detail;
    Object.assign(this, extra);
  }
}

function toPosix(p) {
  return String(p).replace(/\\/g, '/');
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function sha256Json(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {
    return null;
  }
}

function listFilesRecursive(rootDir, opts = {}) {
  const out = [];
  if (!rootDir || !fs.existsSync(rootDir)) return out;
  const skipDirs = opts.skipDirs || new Set();
  function walk(cur) {
    const entries = fs.readdirSync(cur).sort();
    for (const name of entries) {
      if (skipDirs.has(name) || skipDirs.has(name.toLowerCase())) continue;
      const full = path.join(cur, name);
      let st;
      try {
        st = fs.lstatSync(full);
      } catch (_) {
        continue;
      }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        walk(full);
      } else if (st.isFile()) {
        out.push(toPosix(path.relative(rootDir, full)));
      }
    }
  }
  walk(rootDir);
  return out;
}

function copyFileIncremental(src, dst) {
  const srcSt = fs.statSync(src);
  if (fs.existsSync(dst)) {
    try {
      const dstSt = fs.lstatSync(dst);
      if (dstSt.isSymbolicLink()) {
        fs.unlinkSync(dst);
      } else if (
        dstSt.isFile() &&
        dstSt.size === srcSt.size &&
        Math.floor(dstSt.mtimeMs) === Math.floor(srcSt.mtimeMs)
      ) {
        return false;
      }
    } catch (_) {}
  }
  ensureDir(path.dirname(dst));
  fs.copyFileSync(src, dst);
  fs.utimesSync(dst, srcSt.atime, srcSt.mtime);
  return true;
}

function removePathSafe(target) {
  if (!fs.existsSync(target)) {
    try {
      const st = fs.lstatSync(target);
      if (st.isSymbolicLink()) fs.unlinkSync(target);
    } catch (_) {}
    return;
  }
  const st = fs.lstatSync(target);
  if (st.isSymbolicLink()) {
    fs.unlinkSync(target);
  } else if (st.isDirectory()) {
    fs.rmSync(target, { recursive: true, force: true });
  } else {
    fs.unlinkSync(target);
  }
}

function ensureJunction(target, linkPath) {
  const resolvedTarget = path.resolve(target);
  if (!fs.existsSync(resolvedTarget)) {
    throw new StageBuildError('STAGE_FAILURE', `Junction target does not exist: ${resolvedTarget}`);
  }
  ensureDir(path.dirname(linkPath));
  try {
    const st = fs.lstatSync(linkPath);
    if (st.isSymbolicLink()) {
      const existing = path.resolve(path.dirname(linkPath), fs.readlinkSync(linkPath));
      if (existing.toLowerCase() === resolvedTarget.toLowerCase()) {
        return false;
      }
      fs.unlinkSync(linkPath);
    } else if (st.isDirectory()) {
      fs.rmSync(linkPath, { recursive: true, force: true });
    } else {
      fs.unlinkSync(linkPath);
    }
  } catch (_) {}
  fs.symlinkSync(resolvedTarget, linkPath, 'junction');
  return true;
}

function discoverCssPublicAssets(srcDir, vttReactDir) {
  const publicRoot = path.resolve(vttReactDir, 'public');
  const publicPrefix = publicRoot.toLowerCase() + path.sep;
  const assetRefs = new Map();

  if (!fs.existsSync(srcDir)) return [];

  function walk(dir) {
    for (const entry of fs.readdirSync(dir).sort()) {
      if (entry === '__tests__' || entry === 'node_modules') continue;
      const full = path.join(dir, entry);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        walk(full);
      } else if (/\.(css|scss|less)$/i.test(entry)) {
        const text = fs.readFileSync(full, 'utf8');
        const re = /url\(\s*(?:'([^']+)'|"([^"]+)"|([^)"'\s]+))\s*\)/g;
        let match;
        while ((match = re.exec(text)) !== null) {
          const rawUrl = (match[1] || match[2] || match[3] || '').trim();
          if (!rawUrl || /^(data:|https?:|#|%23|\/)/i.test(rawUrl)) continue;
          const cleanUrl = rawUrl.split(/[?#]/)[0];
          if (!cleanUrl) continue;
          const resolved = path.resolve(path.dirname(full), cleanUrl);
          if (resolved.toLowerCase().startsWith(publicPrefix)) {
            const rel = toPosix(path.relative(publicRoot, resolved));
            if (!assetRefs.has(rel)) assetRefs.set(rel, new Set());
            assetRefs.get(rel).add(toPosix(path.relative(vttReactDir, full)));
          }
        }
      }
    }
  }

  walk(srcDir);
  return [...assetRefs.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([relPath, refs]) => ({ relPath, referencedBy: [...refs].sort() }));
}

function syncSelectedPublicFiles(fileMap, targetDir) {
  // Replace a junction with a real minimal folder so repo public/ is never polluted.
  try {
    if (fs.lstatSync(targetDir).isSymbolicLink()) {
      fs.unlinkSync(targetDir);
    }
  } catch (_) {}
  ensureDir(targetDir);

  let copied = 0;
  let skipped = 0;
  for (const [rel, srcFile] of fileMap.entries()) {
    const dst = path.join(targetDir, rel);
    if (copyFileIncremental(srcFile, dst)) copied += 1;
    else skipped += 1;
  }

  const existing = listFilesRecursive(targetDir);
  let removed = 0;
  for (const rel of existing) {
    if (!fileMap.has(rel)) {
      removePathSafe(path.join(targetDir, rel));
      removed += 1;
    }
  }
  return { copied, skipped, removed };
}

function prepareFastPublic({ sourcePublicDir, repoPublicDir, stageVttReactDir, fastPublicDir }) {
  const startedAt = Date.now();
  const srcDir = path.join(stageVttReactDir, 'src');
  const cssAssets = discoverCssPublicAssets(srcDir, stageVttReactDir);
  const desired = new Map();

  const pickPublicFile = (relPosix) => {
    const relOs = relPosix.split('/').join(path.sep);
    if (sourcePublicDir) {
      const candidate = path.join(sourcePublicDir, relOs);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    if (repoPublicDir) {
      const fallback = path.join(repoPublicDir, relOs);
      if (fs.existsSync(fallback) && fs.statSync(fallback).isFile()) return fallback;
    }
    return null;
  };

  for (const rootName of ROOT_PUBLIC_ALLOWLIST) {
    const hit = pickPublicFile(rootName);
    if (hit) desired.set(rootName, hit);
  }
  if (!desired.has('index.html')) {
    throw new StageBuildError('STAGE_FAILURE', `Missing required public/index.html in ${sourcePublicDir || '(none)'} and ${repoPublicDir || '(none)'}`);
  }

  const dataNames = new Set();
  for (const base of [repoPublicDir, sourcePublicDir]) {
    if (!base) continue;
    const dataDir = path.join(base, 'data');
    if (fs.existsSync(dataDir) && fs.statSync(dataDir).isDirectory()) {
      for (const f of fs.readdirSync(dataDir)) {
        const p = path.join(dataDir, f);
        if (fs.statSync(p).isFile()) dataNames.add(f);
      }
    }
  }
  const dataAssets = [];
  for (const name of [...dataNames].sort()) {
    const rel = `data/${name}`;
    const hit = pickPublicFile(rel);
    if (hit) {
      desired.set(rel, hit);
      dataAssets.push(rel);
    }
  }

  const missingCssAssets = [];
  for (const asset of cssAssets) {
    const hit = pickPublicFile(asset.relPath);
    if (!hit) {
      missingCssAssets.push(asset);
    } else {
      desired.set(asset.relPath, hit);
    }
  }
  if (missingCssAssets.length > 0) {
    const details = missingCssAssets
      .map((m) => `${m.relPath} (referenced by ${m.referencedBy.join(', ')})`)
      .join('; ');
    throw new StageBuildError(
      'STAGE_FAILURE',
      `Missing CSS-referenced public asset(s): ${details}`,
      { missingCssAssets }
    );
  }

  const fastSync = syncSelectedPublicFiles(desired, fastPublicDir);
  const stagePublicDir = path.join(stageVttReactDir, 'public');
  const stageSync = syncSelectedPublicFiles(desired, stagePublicDir);

  let totalBytes = 0;
  for (const file of desired.values()) {
    totalBytes += fs.statSync(file).size;
  }

  return {
    fastPublicDir,
    stagePublicDir,
    fileCount: desired.size,
    totalBytes,
    stagedFiles: [...desired.keys()].sort(),
    cssAssets,
    dataAssets,
    fastSync,
    stageSync,
    durationMs: Date.now() - startedAt
  };
}

function shouldSkipMirrorEntry(relPosix, isDir, name) {
  const lower = name.toLowerCase();
  if (isDir) {
    if (SKIP_ANY_DEPTH_DIRS.has(lower)) return true;
    if (!relPosix.includes('/')) {
      if (SKIP_ROOT_DIRS.has(lower) || lower.startsWith('mobile-audit-')) return true;
    }
    if (
      relPosix === 'vtt-react/public' ||
      relPosix.startsWith('vtt-react/public/') ||
      relPosix === 'vtt-react/build' ||
      relPosix === 'vtt-react/coverage' ||
      relPosix === 'vtt-react/verification/release-verification/runs' ||
      relPosix === 'server/coverage'
    ) {
      return true;
    }
    return false;
  }
  if (!relPosix.includes('/') && lower.endsWith('.png')) return true;
  return false;
}

function mirrorSourceToStageNode(sourceDir, stageDir) {
  ensureDir(stageDir);
  const desiredFiles = new Map();

  function scanSource(curDir) {
    for (const name of fs.readdirSync(curDir)) {
      const full = path.join(curDir, name);
      let st;
      try {
        st = fs.lstatSync(full);
      } catch (_) {
        continue;
      }
      if (st.isSymbolicLink()) continue;
      const relPosix = toPosix(path.relative(sourceDir, full));
      if (shouldSkipMirrorEntry(relPosix, st.isDirectory(), name)) continue;
      if (st.isDirectory()) {
        scanSource(full);
      } else if (st.isFile()) {
        desiredFiles.set(relPosix, full);
      }
    }
  }
  scanSource(sourceDir);

  let copied = 0;
  let unchanged = 0;
  for (const [relPosix, srcFull] of desiredFiles.entries()) {
    const dstFull = path.join(stageDir, relPosix.split('/').join(path.sep));
    if (copyFileIncremental(srcFull, dstFull)) copied += 1;
    else unchanged += 1;
  }

  const existingFiles = listFilesRecursive(stageDir, {
    skipDirs: new Set(['.git', 'node_modules', 'build', 'public'])
  });
  let deleted = 0;
  for (const relPosix of existingFiles) {
    if (!desiredFiles.has(relPosix)) {
      removePathSafe(path.join(stageDir, relPosix.split('/').join(path.sep)));
      deleted += 1;
    }
  }

  return { method: 'node', fileCount: desiredFiles.size, copied, unchanged, deleted };
}

function mirrorDirRobocopy(srcDir, dstDir, excludeFullPaths) {
  ensureDir(dstDir);
  const args = [
    srcDir,
    dstDir,
    '/MIR',
    '/MT:16',
    '/XJ',
    '/R:1',
    '/W:1',
    '/NFL',
    '/NDL',
    '/NJH',
    '/NJS',
    '/NP'
  ];
  if (excludeFullPaths.length > 0) {
    args.push('/XD', ...excludeFullPaths);
  }
  const res = spawnSync('robocopy', args, {
    windowsHide: true,
    encoding: 'utf8'
  });
  if (res.error || typeof res.status !== 'number' || res.status >= 8) {
    return {
      ok: false,
      status: res.status ?? null,
      error: res.error ? res.error.message : (res.stderr || res.stdout || '').trim()
    };
  }
  return { ok: true, status: res.status };
}

function mirrorSourceToStage(sourceDir, stageDir) {
  ensureDir(stageDir);
  if (process.platform === 'win32') {
    const srcVtt = path.join(sourceDir, 'vtt-react');
    const srcSrv = path.join(sourceDir, 'server');
    const hasVtt = fs.existsSync(srcVtt) && fs.statSync(srcVtt).isDirectory();
    const hasSrv = fs.existsSync(srcSrv) && fs.statSync(srcSrv).isDirectory();
    if (hasVtt || hasSrv) {
      let ok = true;
      if (hasVtt) {
        const dstVtt = path.join(stageDir, 'vtt-react');
        const vttRes = mirrorDirRobocopy(srcVtt, dstVtt, [
          path.join(srcVtt, '.git'),
          path.join(srcVtt, 'node_modules'),
          path.join(srcVtt, 'public'),
          path.join(srcVtt, 'build'),
          path.join(srcVtt, 'coverage'),
          path.join(srcVtt, 'verification', 'release-verification', 'runs'),
          path.join(dstVtt, '.git'),
          path.join(dstVtt, 'node_modules'),
          path.join(dstVtt, 'public'),
          path.join(dstVtt, 'build'),
          path.join(dstVtt, 'coverage'),
          path.join(dstVtt, 'verification', 'release-verification', 'runs')
        ]);
        if (!vttRes.ok) ok = false;
      }
      if (ok && hasSrv) {
        const dstSrv = path.join(stageDir, 'server');
        const srvRes = mirrorDirRobocopy(srcSrv, dstSrv, [
          path.join(srcSrv, '.git'),
          path.join(srcSrv, 'node_modules'),
          path.join(srcSrv, 'coverage'),
          path.join(dstSrv, '.git'),
          path.join(dstSrv, 'node_modules'),
          path.join(dstSrv, 'coverage')
        ]);
        if (!srvRes.ok) ok = false;
      }
      if (ok) {
        const rootFiles = new Set();
        let copied = 0;
        let unchanged = 0;
        for (const name of fs.readdirSync(sourceDir)) {
          const full = path.join(sourceDir, name);
          let st;
          try {
            st = fs.lstatSync(full);
          } catch (_) {
            continue;
          }
          if (st.isSymbolicLink() || st.isDirectory()) continue;
          if (name.toLowerCase().endsWith('.png')) continue;
          rootFiles.add(name);
          if (copyFileIncremental(full, path.join(stageDir, name))) copied += 1;
          else unchanged += 1;
        }
        for (const name of fs.readdirSync(stageDir)) {
          const dst = path.join(stageDir, name);
          let st;
          try {
            st = fs.lstatSync(dst);
          } catch (_) {
            continue;
          }
          if (st.isFile() && !rootFiles.has(name)) {
            removePathSafe(dst);
          }
        }
        return { method: 'robocopy', rootFilesCopied: copied, rootFilesUnchanged: unchanged };
      }
    }
  }
  return mirrorSourceToStageNode(sourceDir, stageDir);
}

function readGitMetadata(dir) {
  const runGit = (args) => {
    try {
      return execFileSync('git', ['-C', dir, ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }).trim();
    } catch (_) {
      return null;
    }
  };
  const commit = runGit(['rev-parse', 'HEAD']);
  if (!commit) return null;
  const branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
  const tree = runGit(['rev-parse', 'HEAD^{tree}']);
  const statusOut = runGit(['status', '--porcelain']);
  return {
    commit,
    branch,
    tree,
    dirtyCount: statusOut ? statusOut.split(/\r?\n/).filter(Boolean).length : 0
  };
}

function preparePlaytestStage({ sourceDir, stageDir, repoRoot, fastPublicDir }) {
  const startedAt = Date.now();
  const resolvedSource = path.resolve(sourceDir);
  const resolvedStage = path.resolve(stageDir);
  const resolvedRepo = path.resolve(repoRoot);

  if (!fs.existsSync(resolvedSource) || !fs.statSync(resolvedSource).isDirectory()) {
    throw new StageBuildError('STAGE_FAILURE', `Source directory does not exist: ${resolvedSource}`);
  }
  if (!fs.existsSync(path.join(resolvedSource, 'vtt-react', 'src'))) {
    throw new StageBuildError('STAGE_FAILURE', `Source is missing vtt-react/src: ${resolvedSource}`);
  }
  if (!fs.existsSync(path.join(resolvedSource, 'server', 'scripts', 'sync-shared.js'))) {
    throw new StageBuildError('STAGE_FAILURE', `Source is missing server/scripts/sync-shared.js: ${resolvedSource}`);
  }

  const mirrorStats = mirrorSourceToStage(resolvedSource, resolvedStage);

  const stageVttReactDir = path.join(resolvedStage, 'vtt-react');
  const stageServerDir = path.join(resolvedStage, 'server');
  ensureJunction(path.join(resolvedRepo, 'vtt-react', 'node_modules'), path.join(stageVttReactDir, 'node_modules'));
  ensureJunction(path.join(resolvedRepo, 'server', 'node_modules'), path.join(stageServerDir, 'node_modules'));

  const sourcePublicCandidate = path.join(resolvedSource, 'vtt-react', 'public');
  const sourcePublicDir = fs.existsSync(sourcePublicCandidate) ? sourcePublicCandidate : null;
  const repoPublicDir = path.join(resolvedRepo, 'vtt-react', 'public');

  const publicStaging = prepareFastPublic({
    sourcePublicDir,
    repoPublicDir,
    stageVttReactDir,
    fastPublicDir: path.resolve(fastPublicDir)
  });

  const syncT0 = Date.now();
  try {
    execFileSync(process.execPath, [path.join(stageServerDir, 'scripts', 'sync-shared.js'), '--check'], {
      cwd: stageServerDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (err) {
    throw new StageBuildError(
      'STAGE_FAILURE',
      `server/shared out of sync in stage (${err.stderr || err.stdout || err.message})`
    );
  }
  const syncSharedMs = Date.now() - syncT0;

  return {
    sourceDir: resolvedSource,
    stageDir: resolvedStage,
    repoRoot: resolvedRepo,
    gitInfo: readGitMetadata(resolvedSource),
    mirrorStats,
    publicStaging,
    syncSharedMs,
    stagePrepMs: Date.now() - startedAt
  };
}

function computeBuildFingerprint({ stageDir, fastPublicDir, envOverrides = {}, repoRoot }) {
  const t0 = Date.now();
  const fileHashes = {};
  const vttDir = path.join(stageDir, 'vtt-react');

  const srcFiles = listFilesRecursive(path.join(vttDir, 'src'));
  for (const rel of srcFiles) {
    fileHashes[`vtt-react/src/${rel}`] = sha256File(path.join(vttDir, 'src', rel.split('/').join(path.sep)));
  }

  const configFiles = [
    'package.json',
    'package-lock.json',
    'craco.config.js',
    'babel.config.js',
    '.env',
    '.env.production',
    '.env.local',
    '.env.production.local'
  ];
  for (const cfg of configFiles) {
    const p = path.join(vttDir, cfg);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) {
      fileHashes[`vtt-react/${cfg}`] = sha256File(p);
    }
  }

  const pubFiles = listFilesRecursive(fastPublicDir);
  for (const rel of pubFiles) {
    fileHashes[`vtt-react/public/${rel}`] = sha256File(path.join(fastPublicDir, rel.split('/').join(path.sep)));
  }

  const reactScriptsPkg = readJsonSafe(path.join(repoRoot, 'vtt-react', 'node_modules', 'react-scripts', 'package.json'));
  const cracoPkg = readJsonSafe(path.join(repoRoot, 'vtt-react', 'node_modules', '@craco', 'craco', 'package.json'));
  const buildEnv = {
    CI: String(envOverrides.CI ?? 'true'),
    GENERATE_SOURCEMAP: String(envOverrides.GENERATE_SOURCEMAP ?? 'false'),
    PUBLIC_URL: String(envOverrides.PUBLIC_URL ?? ''),
    INLINE_RUNTIME_CHUNK: String(envOverrides.INLINE_RUNTIME_CHUNK ?? '')
  };
  for (const k of Object.keys(envOverrides).sort()) {
    if (k.startsWith('REACT_APP_')) buildEnv[k] = String(envOverrides[k]);
  }
  const toolchain = {
    nodeMajor: process.versions.node.split('.')[0],
    reactScripts: reactScriptsPkg?.version || null,
    craco: cracoPkg?.version || null
  };

  const fullSha256 = sha256Json({ fileHashes, buildEnv, toolchain });
  return {
    key: fullSha256.slice(0, 24),
    fullSha256,
    fileCount: Object.keys(fileHashes).length,
    fileHashes,
    buildEnv,
    toolchain,
    fingerprintMs: Date.now() - t0
  };
}

function compareFingerprints(prev, current) {
  if (!prev || !prev.fileHashes) {
    return { changed: true, reason: 'no_previous_fingerprint', changedFiles: [] };
  }
  const changedFiles = [];
  const prevMap = prev.fileHashes || {};
  const currMap = current.fileHashes || {};
  const allKeys = new Set([...Object.keys(prevMap), ...Object.keys(currMap)]);
  for (const k of [...allKeys].sort()) {
    if (prevMap[k] !== currMap[k]) {
      changedFiles.push({
        file: k,
        status: !(k in prevMap) ? 'added' : (!(k in currMap) ? 'removed' : 'modified')
      });
    }
  }
  const envChanged = JSON.stringify(prev.buildEnv || {}) !== JSON.stringify(current.buildEnv || {});
  const toolChanged = JSON.stringify(prev.toolchain || {}) !== JSON.stringify(current.toolchain || {});
  return {
    changed: prev.fullSha256 !== current.fullSha256,
    reason: changedFiles.length
      ? 'source_or_asset_edit'
      : (envChanged ? 'env_changed' : (toolChanged ? 'toolchain_changed' : 'matched')),
    changedFiles
  };
}

function verifyBundleDir(buildDir, expectedMeta = null) {
  const startedAt = Date.now();
  const fail = (reason) => ({ ok: false, reason, verifyMs: Date.now() - startedAt });

  if (!buildDir || !fs.existsSync(buildDir) || !fs.statSync(buildDir).isDirectory()) {
    return fail(`Build directory missing: ${buildDir}`);
  }
  const indexPath = path.join(buildDir, 'index.html');
  const manifestPath = path.join(buildDir, 'asset-manifest.json');
  if (!fs.existsSync(indexPath) || !fs.statSync(indexPath).isFile()) {
    return fail(`Missing index.html in ${buildDir}`);
  }
  if (!fs.existsSync(manifestPath) || !fs.statSync(manifestPath).isFile()) {
    return fail(`Missing asset-manifest.json in ${buildDir}`);
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    return fail(`Invalid asset-manifest.json: ${err.message}`);
  }
  if (!manifest || !manifest.files || typeof manifest.files !== 'object') {
    return fail('asset-manifest.json missing files map');
  }
  if (!manifest.files['main.js'] || !manifest.files['main.css']) {
    return fail('asset-manifest.json missing main.js or main.css');
  }

  const resolvedBuild = path.resolve(buildDir);
  for (const [entry, val] of Object.entries(manifest.files)) {
    if (typeof val !== 'string' || !val || /^[a-z]+:\/\//i.test(val)) {
      return fail(`Invalid manifest entry ${entry}: ${val}`);
    }
    const rel = val.replace(/^\/+/, '').split('/').join(path.sep);
    const full = path.resolve(resolvedBuild, rel);
    if (full !== resolvedBuild && !full.startsWith(resolvedBuild + path.sep)) {
      return fail(`Manifest entry ${entry} escapes build dir: ${val}`);
    }
    if (!fs.existsSync(full) || !fs.statSync(full).isFile() || fs.statSync(full).size === 0) {
      return fail(`Manifest entry ${entry} missing or empty on disk: ${rel}`);
    }
  }

  const mainJsRel = String(manifest.files['main.js']).replace(/^\/+/, '');
  const mainCssRel = String(manifest.files['main.css']).replace(/^\/+/, '');
  const mainJsPath = path.join(resolvedBuild, mainJsRel.split('/').join(path.sep));
  const mainCssPath = path.join(resolvedBuild, mainCssRel.split('/').join(path.sep));

  const indexHtmlSha256 = sha256File(indexPath);
  const assetManifestSha256 = sha256File(manifestPath);
  const mainJsSha256 = sha256File(mainJsPath);
  const mainCssSha256 = sha256File(mainCssPath);

  if (expectedMeta) {
    if (expectedMeta.indexHtmlSha256 && expectedMeta.indexHtmlSha256 !== indexHtmlSha256) {
      return fail('index.html SHA-256 mismatch vs verified metadata');
    }
    if (expectedMeta.assetManifestSha256 && expectedMeta.assetManifestSha256 !== assetManifestSha256) {
      return fail('asset-manifest.json SHA-256 mismatch vs verified metadata');
    }
    if (expectedMeta.mainJs?.sha256 && expectedMeta.mainJs.sha256 !== mainJsSha256) {
      return fail('main.js SHA-256 mismatch vs verified metadata');
    }
    if (expectedMeta.mainCss?.sha256 && expectedMeta.mainCss.sha256 !== mainCssSha256) {
      return fail('main.css SHA-256 mismatch vs verified metadata');
    }
  }

  return {
    ok: true,
    verifyMs: Date.now() - startedAt,
    manifestFileCount: Object.keys(manifest.files).length,
    indexHtmlSha256,
    assetManifestSha256,
    mainJs: {
      file: mainJsRel,
      urlPath: '/' + mainJsRel,
      bytes: fs.statSync(mainJsPath).size,
      sha256: mainJsSha256
    },
    mainCss: {
      file: mainCssRel,
      urlPath: '/' + mainCssRel,
      bytes: fs.statSync(mainCssPath).size,
      sha256: mainCssSha256
    }
  };
}

function decodeWindowsExitCode(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { valid: false, code: null, interrupted: true, label: 'EMPTY_EXIT_FILE' };
  const code = Number(trimmed);
  if (!Number.isInteger(code)) return { valid: false, code: null, interrupted: true, label: `INVALID_EXIT(${trimmed})` };
  const INTERRUPT_CODES = new Map([
    [1073807364, '0x40010004 (DBG_TERMINATE_PROCESS / interrupted)'],
    [-1073741510, '0xC000013A (STATUS_CONTROL_C_EXIT / Ctrl+C)'],
    [3221225786, '0xC000013A (STATUS_CONTROL_C_EXIT / Ctrl+C)'],
    [-1073740791, '0xC0000409 (STATUS_STACK_BUFFER_OVERRUN / ConPTY abort)'],
    [3221226505, '0xC0000409 (STATUS_STACK_BUFFER_OVERRUN / ConPTY abort)'],
    [-1073741819, '0xC0000005 (ACCESS_VIOLATION)'],
    [3221225477, '0xC0000005 (ACCESS_VIOLATION)'],
    [130, 'SIGINT (130)'],
    [137, 'SIGKILL (137)'],
    [143, 'SIGTERM (143)']
  ]);
  const known = INTERRUPT_CODES.get(code) || null;
  const interrupted = code !== 0 && (Boolean(known) || code < 0 || code >= 0x40000000);
  return { valid: true, code, interrupted, label: known || `EXIT_${code}` };
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function killPidTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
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
}

function readLogTail(logPath, maxLines = 25) {
  try {
    if (!fs.existsSync(logPath)) return '';
    const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/);
    return lines.slice(-maxLines).join('\n').trim();
  } catch (_) {
    return '';
  }
}

function parseTimingsJsonl(timingsPath) {
  const out = { emptyDirMs: 0, copyPublicMs: 0, webpackMs: 0, errors: [] };
  try {
    if (!fs.existsSync(timingsPath)) return out;
    for (const line of fs.readFileSync(timingsPath, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const item = JSON.parse(line);
      if (item.event === 'emptyDirSync') out.emptyDirMs += item.durationMs || 0;
      if (item.event === 'copyPublicFolder') out.copyPublicMs += item.durationMs || 0;
      if (item.event === 'webpack') {
        out.webpackMs += item.durationMs || 0;
        if (Array.isArray(item.errors) && item.errors.length) {
          out.errors.push(...item.errors);
        }
      }
    }
  } catch (_) {}
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runDetachedCracoBuild({
  stageDir,
  fastPublicDir,
  cacheDir,
  fingerprint,
  gitInfo,
  envOverrides = {},
  timeoutMs = 45 * 60 * 1000,
  buildCommandOverride = null
}) {
  const startedAt = Date.now();
  const buildsRoot = ensureDir(path.join(cacheDir, 'builds'));
  const targetBuildDir = path.join(buildsRoot, fingerprint.key);
  const tmpBuildDir = path.join(buildsRoot, `.tmp-${fingerprint.key}-${process.pid}-${Date.now()}`);
  const runMetaDir = ensureDir(path.join(cacheDir, 'build-logs', `${fingerprint.key}-${Date.now()}`));
  const webpackCacheDir = ensureDir(path.join(cacheDir, 'webpack-cache'));
  const babelCacheDir = ensureDir(path.join(cacheDir, 'babel-cache'));

  const buildLogPath = path.join(runMetaDir, 'build.log');
  const buildExitPath = path.join(runMetaDir, 'build.exit');
  const buildPidPath = path.join(runMetaDir, 'build.pid');
  const timingsPath = path.join(runMetaDir, 'timings.jsonl');
  const cmdPath = path.join(runMetaDir, 'run-build.cmd');

  const vttReactDir = path.join(stageDir, 'vtt-react');
  const childEnv = {
    ...process.env,
    CI: 'true',
    GENERATE_SOURCEMAP: 'false',
    ...envOverrides,
    BUILD_PATH: tmpBuildDir,
    X04_FAST_PUBLIC_DIR: fastPublicDir,
    X04_WEBPACK_CACHE_DIR: webpackCacheDir,
    X04_BABEL_CACHE_DIR: babelCacheDir,
    X04_TIMINGS_FILE: timingsPath,
    ...(buildCommandOverride ? {} : { X04_BUILD_EXIT_FILE: buildExitPath })
  };

  let child;
  try {
    if (buildCommandOverride) {
      const buildCmdBody = typeof buildCommandOverride === 'function'
        ? buildCommandOverride({ vttReactDir, buildLogPath, buildExitPath, tmpBuildDir, timingsPath })
        : buildCommandOverride;
      fs.writeFileSync(cmdPath, buildCmdBody + '\r\n', 'utf8');
      child = spawn('cmd.exe', ['/d', '/c', cmdPath], {
        cwd: vttReactDir,
        env: childEnv,
        detached: true,
        windowsHide: true,
        stdio: 'ignore'
      });
    } else {
      const nodeArgs = [
        '--max-old-space-size=8192',
        '--require',
        PRELOAD_PATH,
        path.join('node_modules', '@craco', 'craco', 'dist', 'scripts', 'build.js')
      ];
      fs.writeFileSync(
        cmdPath,
        `REM Spawned directly via node.exe (stdout/stderr -> build.log)\r\n"${process.execPath}" ${nodeArgs.map((a) => `"${a}"`).join(' ')}\r\n`,
        'utf8'
      );
      const logFd = fs.openSync(buildLogPath, 'w');
      try {
        child = spawn(process.execPath, nodeArgs, {
          cwd: vttReactDir,
          env: childEnv,
          detached: true,
          windowsHide: true,
          stdio: ['ignore', logFd, logFd]
        });
      } finally {
        try {
          fs.closeSync(logFd);
        } catch (_) {}
      }
    }
    fs.writeFileSync(buildPidPath, String(child.pid || ''), 'utf8');
    child.unref();
  } catch (err) {
    removePathSafe(tmpBuildDir);
    throw new StageBuildError('BUILD_INTERRUPTED', `Failed to spawn detached craco build: ${err.message}`, { buildLogPath });
  }

  let exitStatus = null;
  let processDiedWithoutExit = false;
  let timedOut = false;

  while (true) {
    if (!isPidAlive(child.pid)) {
      await sleep(400);
      if (fs.existsSync(buildExitPath) && fs.readFileSync(buildExitPath, 'utf8').trim().length > 0) {
        exitStatus = decodeWindowsExitCode(fs.readFileSync(buildExitPath, 'utf8'));
      } else {
        processDiedWithoutExit = true;
      }
      break;
    }
    if (Date.now() - startedAt > timeoutMs) {
      timedOut = true;
      killPidTree(child.pid);
      break;
    }
    await sleep(500);
  }

  const wallBuildMs = Date.now() - startedAt;
  const logTail = readLogTail(buildLogPath);

  if (timedOut) {
    removePathSafe(tmpBuildDir);
    throw new StageBuildError(
      'BUILD_INTERRUPTED',
      `Detached craco build (PID ${child.pid}) timed out after ${Math.round(timeoutMs / 1000)}s and was terminated; partial build discarded`,
      { buildLogPath, buildExitPath, pid: child.pid, logTail }
    );
  }

  if (processDiedWithoutExit) {
    removePathSafe(tmpBuildDir);
    throw new StageBuildError(
      'BUILD_INTERRUPTED',
      `Detached craco build (PID ${child.pid}) was interrupted or killed before writing build.exit; partial build discarded`,
      { buildLogPath, buildExitPath, pid: child.pid, logTail }
    );
  }

  if (!exitStatus || !exitStatus.valid || exitStatus.code !== 0) {
    const partialTimings = parseTimingsJsonl(timingsPath);
    const tailSnippet = logTail
      ? logTail.split(/\r?\n/).filter((l) => l.trim()).slice(-6).join(' | ')
      : '';
    const errExcerpt = partialTimings.errors[0] || tailSnippet;
    removePathSafe(tmpBuildDir);
    const category = exitStatus?.interrupted ? 'BUILD_INTERRUPTED' : 'BUILD_FAILED';
    throw new StageBuildError(
      category,
      `Detached craco build failed (${exitStatus ? exitStatus.label : 'unknown'}); partial build discarded.${errExcerpt ? ` Cause: ${errExcerpt}` : ''} Log: ${buildLogPath}`,
      { buildLogPath, buildExitPath, exitCode: exitStatus?.code ?? 1, pid: child.pid, logTail, compilerErrors: partialTimings.errors }
    );
  }

  const verified = verifyBundleDir(tmpBuildDir);
  if (!verified.ok) {
    removePathSafe(tmpBuildDir);
    throw new StageBuildError(
      'BUILD_FAILED',
      `Build exited 0 but failed bundle verification (${verified.reason}); partial build discarded`,
      { buildLogPath, buildExitPath, logTail }
    );
  }

  const phaseTimings = parseTimingsJsonl(timingsPath);
  const identity = {
    schemaVersion: 1,
    fingerprint: fingerprint.fullSha256,
    fingerprintKey: fingerprint.key,
    fileCount: fingerprint.fileCount,
    fileHashes: fingerprint.fileHashes,
    buildEnv: fingerprint.buildEnv,
    toolchain: fingerprint.toolchain,
    gitInfo,
    indexHtmlSha256: verified.indexHtmlSha256,
    assetManifestSha256: verified.assetManifestSha256,
    manifestFileCount: verified.manifestFileCount,
    mainJs: verified.mainJs,
    mainCss: verified.mainCss,
    timings: {
      ...phaseTimings,
      wallBuildMs,
      verifyMs: verified.verifyMs
    },
    buildLogPath,
    builtAt: new Date().toISOString()
  };

  fs.writeFileSync(path.join(tmpBuildDir, 'BUNDLE_VERIFIED.json'), JSON.stringify(identity, null, 2), 'utf8');

  if (fs.existsSync(targetBuildDir)) {
    const existingMeta = readJsonSafe(path.join(targetBuildDir, 'BUNDLE_VERIFIED.json'));
    const existingCheck = existingMeta ? verifyBundleDir(targetBuildDir, existingMeta) : { ok: false };
    if (existingCheck.ok && existingMeta.fingerprint === fingerprint.fullSha256) {
      removePathSafe(tmpBuildDir);
      return { buildDir: targetBuildDir, identity: existingMeta, wallBuildMs, phaseTimings };
    }
    removePathSafe(targetBuildDir);
  }
  fs.renameSync(tmpBuildDir, targetBuildDir);

  return { buildDir: targetBuildDir, identity, wallBuildMs, phaseTimings };
}

async function ensureVerifiedBundle({
  stageResult,
  cacheDir,
  workDir,
  reuseOnly = false,
  forceRebuild = false,
  envOverrides = {},
  timeoutMs = 45 * 60 * 1000,
  buildCommandOverride = null
}) {
  const fp = computeBuildFingerprint({
    stageDir: stageResult.stageDir,
    fastPublicDir: stageResult.publicStaging.fastPublicDir,
    envOverrides,
    repoRoot: stageResult.repoRoot
  });

  ensureDir(workDir);
  const lastFpPath = path.join(workDir, 'last-fingerprint.json');
  const prevFp = readJsonSafe(lastFpPath);
  const diff = compareFingerprints(prevFp, fp);

  const cachedBuildDir = path.join(cacheDir, 'builds', fp.key);
  const cachedMetaPath = path.join(cachedBuildDir, 'BUNDLE_VERIFIED.json');
  const cachedMeta = readJsonSafe(cachedMetaPath);
  const cacheVerify = (!forceRebuild && cachedMeta && cachedMeta.fingerprint === fp.fullSha256)
    ? verifyBundleDir(cachedBuildDir, cachedMeta)
    : { ok: false, reason: forceRebuild ? 'force_rebuild' : 'cache_miss' };

  if (cacheVerify.ok) {
    fs.writeFileSync(lastFpPath, JSON.stringify(fp, null, 2), 'utf8');
    return {
      reused: true,
      buildDir: cachedBuildDir,
      identity: cachedMeta,
      fingerprint: fp,
      invalidation: { invalidated: false, reason: 'matched_verified_bundle', changedFiles: [] },
      timings: {
        stagePrepMs: stageResult.stagePrepMs,
        publicStagingMs: stageResult.publicStaging.durationMs,
        syncSharedMs: stageResult.syncSharedMs,
        fingerprintMs: fp.fingerprintMs,
        emptyDirMs: 0,
        copyPublicMs: 0,
        webpackMs: 0,
        wallBuildMs: 0,
        bundleVerifyMs: cacheVerify.verifyMs
      }
    };
  }

  if (reuseOnly) {
    const changedSummary = diff.changedFiles.slice(0, 10).map((c) => `${c.status}:${c.file}`).join(', ');
    throw new StageBuildError(
      'CACHE_MISS',
      `No verified bundle for fingerprint ${fp.key} (${diff.reason}${changedSummary ? `; changed: ${changedSummary}` : ''})`,
      { fingerprint: fp, invalidation: { invalidated: diff.changed, reason: diff.reason, changedFiles: diff.changedFiles }, exitCode: 2 }
    );
  }

  const built = await runDetachedCracoBuild({
    stageDir: stageResult.stageDir,
    fastPublicDir: stageResult.publicStaging.fastPublicDir,
    cacheDir,
    fingerprint: fp,
    gitInfo: stageResult.gitInfo,
    envOverrides,
    timeoutMs,
    buildCommandOverride
  });

  fs.writeFileSync(lastFpPath, JSON.stringify(fp, null, 2), 'utf8');

  return {
    reused: false,
    buildDir: built.buildDir,
    identity: built.identity,
    fingerprint: fp,
    invalidation: {
      invalidated: Boolean(prevFp && prevFp.fullSha256 !== fp.fullSha256),
      reason: prevFp ? diff.reason : 'cold_cache',
      changedFiles: diff.changedFiles
    },
    timings: {
      stagePrepMs: stageResult.stagePrepMs,
      publicStagingMs: stageResult.publicStaging.durationMs,
      syncSharedMs: stageResult.syncSharedMs,
      fingerprintMs: fp.fingerprintMs,
      emptyDirMs: built.phaseTimings.emptyDirMs,
      copyPublicMs: built.phaseTimings.copyPublicMs,
      webpackMs: built.phaseTimings.webpackMs,
      wallBuildMs: built.wallBuildMs,
      bundleVerifyMs: built.identity.timings.verifyMs
    }
  };
}

module.exports = {
  StageBuildError,
  discoverCssPublicAssets,
  prepareFastPublic,
  mirrorSourceToStage,
  preparePlaytestStage,
  computeBuildFingerprint,
  compareFingerprints,
  verifyBundleDir,
  decodeWindowsExitCode,
  runDetachedCracoBuild,
  ensureVerifiedBundle,
  isPidAlive,
  killPidTree,
  sha256File,
  readJsonSafe
};
