'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const {
  StageBuildError,
  discoverCssPublicAssets,
  prepareFastPublic,
  mirrorSourceToStage,
  computeBuildFingerprint,
  compareFingerprints,
  verifyBundleDir,
  decodeWindowsExitCode,
  runDetachedCracoBuild,
  ensureVerifiedBundle
} = require('./stage-and-build.cjs');

const {
  isPidAlive,
  createStaticBundleServer,
  httpGetBuffer,
  runGuardedCleanup
} = require('./runtime-and-cleanup.cjs');

const { parseArgs } = require('./x04-playtest.cjs');

const REPO_ROOT = path.resolve(__dirname, '../..');

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFiles(base, files) {
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(base, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
}

test('discoverCssPublicAssets finds all real CSS public/assets refs and prepareFastPublic stages minimal tree + fails fast when missing', () => {
  const realRefs = discoverCssPublicAssets(path.join(REPO_ROOT, 'vtt-react', 'src'), path.join(REPO_ROOT, 'vtt-react'));
  const relPaths = realRefs.map((r) => r.relPath);
  assert.deepEqual(relPaths, [
    'assets/images/backgrounds/atlas/mythril-preview.jpg',
    'assets/images/backgrounds/atlas/nordhalla-preview.jpg',
    'assets/ui/wow-window/parchment_bg.png'
  ]);

  const tmp = makeTmpDir('x04-fast-pub-');
  try {
    const stageVtt = path.join(tmp, 'stage', 'vtt-react');
    const fastPub = path.join(tmp, 'fast-public');
    writeFiles(stageVtt, {
      'src/styles/app.css': 'body { background: url("../../public/assets/ui/wow-window/parchment_bg.png?v=1"); }\n',
      'src/components/world/Map.css': '.m { background: url("../../../public/assets/images/backgrounds/atlas/mythril-preview.jpg"); }\n'
    });

    const res = prepareFastPublic({
      sourcePublicDir: null,
      repoPublicDir: path.join(REPO_ROOT, 'vtt-react', 'public'),
      stageVttReactDir: stageVtt,
      fastPublicDir: fastPub
    });

    assert.ok(res.fileCount < 40, `Expected minimal staged file count (<40), got ${res.fileCount}`);
    assert.ok(res.totalBytes < 15 * 1024 * 1024, `Expected <15 MB staged, got ${res.totalBytes}`);
    assert.ok(fs.existsSync(path.join(fastPub, 'index.html')));
    assert.ok(fs.existsSync(path.join(fastPub, 'data', 'rules.json')));
    assert.ok(fs.existsSync(path.join(fastPub, 'assets', 'ui', 'wow-window', 'parchment_bg.png')));
    assert.ok(fs.existsSync(path.join(stageVtt, 'public', 'assets', 'images', 'backgrounds', 'atlas', 'mythril-preview.jpg')));

    // Now reference a nonexistent public asset -> must fail BEFORE Webpack starts
    writeFiles(stageVtt, {
      'src/styles/broken.css': '.x { background: url("../../public/assets/ui/missing-texture.png"); }\n'
    });
    assert.throws(
      () => prepareFastPublic({
        sourcePublicDir: null,
        repoPublicDir: path.join(REPO_ROOT, 'vtt-react', 'public'),
        stageVttReactDir: stageVtt,
        fastPublicDir: fastPub
      }),
      (err) => err instanceof StageBuildError && err.failureCategory === 'STAGE_FAILURE' && err.message.includes('assets/ui/missing-texture.png')
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('computeBuildFingerprint & compareFingerprints detect edits across src, config, rules.json, and CSS assets', () => {
  const tmp = makeTmpDir('x04-fp-');
  try {
    const stageDir = path.join(tmp, 'stage');
    const fastPub = path.join(tmp, 'fast-public');
    writeFiles(stageDir, {
      'vtt-react/src/index.js': 'console.log(1);\n',
      'vtt-react/craco.config.js': 'module.exports = {};\n',
      'vtt-react/package.json': '{"name":"vtt-react"}\n'
    });
    writeFiles(fastPub, {
      'index.html': '<html></html>',
      'data/rules.json': '{"v":1}',
      'assets/ui/parchment.png': 'pngbytes-v1'
    });

    const fp1 = computeBuildFingerprint({ stageDir, fastPublicDir: fastPub, repoRoot: REPO_ROOT });
    const fp1Again = computeBuildFingerprint({ stageDir, fastPublicDir: fastPub, repoRoot: REPO_ROOT });
    assert.equal(fp1.fullSha256, fp1Again.fullSha256);
    assert.equal(compareFingerprints(fp1, fp1Again).changed, false);

    // Source edit
    writeFiles(stageDir, { 'vtt-react/src/index.js': 'console.log(2);\n' });
    const fpSrc = computeBuildFingerprint({ stageDir, fastPublicDir: fastPub, repoRoot: REPO_ROOT });
    const diffSrc = compareFingerprints(fp1, fpSrc);
    assert.equal(diffSrc.changed, true);
    assert.deepEqual(diffSrc.changedFiles, [{ file: 'vtt-react/src/index.js', status: 'modified' }]);

    // Config edit
    writeFiles(stageDir, { 'vtt-react/craco.config.js': 'module.exports = { webpack: {} };\n' });
    const fpCfg = computeBuildFingerprint({ stageDir, fastPublicDir: fastPub, repoRoot: REPO_ROOT });
    const diffCfg = compareFingerprints(fpSrc, fpCfg);
    assert.deepEqual(diffCfg.changedFiles, [{ file: 'vtt-react/craco.config.js', status: 'modified' }]);

    // Relevant asset / rules.json edit
    writeFiles(fastPub, { 'data/rules.json': '{"v":2}' });
    const fpAsset = computeBuildFingerprint({ stageDir, fastPublicDir: fastPub, repoRoot: REPO_ROOT });
    const diffAsset = compareFingerprints(fpCfg, fpAsset);
    assert.deepEqual(diffAsset.changedFiles, [{ file: 'vtt-react/public/data/rules.json', status: 'modified' }]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('decodeWindowsExitCode, runDetachedCracoBuild, and verifyBundleDir catch interrupted/partial builds clearly and refuse reuse', async () => {
  assert.equal(decodeWindowsExitCode('1073807364').interrupted, true);
  assert.equal(decodeWindowsExitCode('3221225786').interrupted, true);
  assert.equal(decodeWindowsExitCode('0').code, 0);

  const tmp = makeTmpDir('x04-interrupted-');
  try {
    const stageDir = path.join(tmp, 'stage');
    const fastPub = path.join(tmp, 'fast-public');
    const cacheDir = path.join(tmp, 'cache');
    const workDir = path.join(tmp, 'work');
    writeFiles(stageDir, {
      'vtt-react/src/index.js': 'console.log("x");\n',
      'vtt-react/package.json': '{"name":"vtt-react"}\n'
    });
    writeFiles(fastPub, { 'index.html': '<html></html>' });

    const fp = computeBuildFingerprint({ stageDir, fastPublicDir: fastPub, repoRoot: REPO_ROOT });

    // Case 1: NTSTATUS DBG_TERMINATE_PROCESS (1073807364) exit code
    await assert.rejects(
      () => runDetachedCracoBuild({
        stageDir,
        fastPublicDir: fastPub,
        cacheDir,
        fingerprint: fp,
        gitInfo: null,
        buildCommandOverride: ({ buildLogPath, buildExitPath }) => [
          '@echo off',
          `echo Simulated ConPTY interruption > "${buildLogPath}"`,
          `echo 1073807364 > "${buildExitPath}"`
        ].join('\r\n')
      }),
      (err) => err instanceof StageBuildError && err.failureCategory === 'BUILD_INTERRUPTED' && err.message.includes('DBG_TERMINATE_PROCESS')
    );
    assert.equal(fs.existsSync(path.join(cacheDir, 'builds', fp.key)), false, 'Interrupted build must never enter verified cache');

    // Case 2: Process dies before writing build.exit
    await assert.rejects(
      () => runDetachedCracoBuild({
        stageDir,
        fastPublicDir: fastPub,
        cacheDir,
        fingerprint: fp,
        gitInfo: null,
        buildCommandOverride: ({ buildLogPath }) => [
          '@echo off',
          `echo Simulated silent termination > "${buildLogPath}"`,
          'exit /b 1'
        ].join('\r\n')
      }),
      (err) => err instanceof StageBuildError && err.failureCategory === 'BUILD_INTERRUPTED' && err.message.includes('before writing build.exit')
    );

    // Case 3: Corrupt/tampered bundle refuses reuse (--reuse-only returns CACHE_MISS)
    const fakeBuild = path.join(cacheDir, 'builds', fp.key);
    writeFiles(fakeBuild, {
      'index.html': '<html></html>',
      'static/js/main.abc.js': 'console.log(1);',
      'static/css/main.abc.css': 'body{}',
      'asset-manifest.json': JSON.stringify({ files: { 'main.js': '/static/js/main.abc.js', 'main.css': '/static/css/main.abc.css' } }),
      'BUNDLE_VERIFIED.json': JSON.stringify({
        fingerprint: fp.fullSha256,
        indexHtmlSha256: 'deadbeef',
        assetManifestSha256: 'deadbeef',
        mainJs: { sha256: 'deadbeef' },
        mainCss: { sha256: 'deadbeef' }
      })
    });
    assert.equal(verifyBundleDir(fakeBuild, JSON.parse(fs.readFileSync(path.join(fakeBuild, 'BUNDLE_VERIFIED.json'), 'utf8'))).ok, false);

    await assert.rejects(
      () => ensureVerifiedBundle({
        stageResult: { stageDir, repoRoot: REPO_ROOT, gitInfo: null, publicStaging: { fastPublicDir: fastPub, durationMs: 1 }, stagePrepMs: 1, syncSharedMs: 1 },
        cacheDir,
        workDir,
        reuseOnly: true
      }),
      (err) => err instanceof StageBuildError && err.failureCategory === 'CACHE_MISS' && err.exitCode === 2
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('runGuardedCleanup catches stuck browser close, kills ONLY spawned child PID, and reports CLEANUP_FAILURE', async () => {
  const dummy = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000);'], {
    stdio: 'ignore',
    windowsHide: true
  });
  const dummyPid = dummy.pid;
  assert.ok(isPidAlive(dummyPid), 'Dummy child must start alive');

  const stuckBrowser = {
    process: () => ({ pid: dummyPid }),
    close: () => new Promise(() => {}) // never resolves
  };

  const cleanup = await runGuardedCleanup({
    browser: stuckBrowser,
    browserPid: dummyPid,
    timeoutMs: 300
  });

  assert.equal(cleanup.ok, false);
  assert.equal(cleanup.stuck, true);
  assert.equal(cleanup.failureCategory, 'CLEANUP_FAILURE');
  assert.equal(cleanup.forceKilled, true);
  assert.equal(cleanup.stillAliveAfterForceKill, false);
  assert.equal(isPidAlive(dummyPid), false, 'Targeted PID tree kill must terminate stuck process');
  assert.ok(cleanup.stuckItems.some((s) => s.phase === 'browser.close'));
});

test('createStaticBundleServer serves build first, falls back to stage/repo public, handles SPA routes, and stops cleanly', async () => {
  const tmp = makeTmpDir('x04-srv-');
  try {
    const buildDir = path.join(tmp, 'build');
    const stagePub = path.join(tmp, 'stage-pub');
    writeFiles(buildDir, {
      'index.html': '<!doctype html><html><body>BUILD_INDEX</body></html>',
      'static/js/main.111.js': 'console.log("ok");'
    });
    writeFiles(stagePub, {
      'data/rules.json': '{"rules":"stage-override"}'
    });

    const srv = createStaticBundleServer({
      buildDir,
      stagePublicDir: stagePub,
      repoPublicDir: path.join(REPO_ROOT, 'vtt-react', 'public'),
      stageRoot: REPO_ROOT,
      repoRoot: REPO_ROOT
    });
    const baseUrl = await srv.start();
    try {
      const rMain = await httpGetBuffer(`${baseUrl}/static/js/main.111.js`);
      assert.equal(rMain.status, 200);
      assert.equal(rMain.body.toString('utf8'), 'console.log("ok");');

      const rRules = await httpGetBuffer(`${baseUrl}/data/rules.json`);
      assert.equal(rRules.status, 200);
      assert.equal(rRules.body.toString('utf8'), '{"rules":"stage-override"}');

      // Asset in repoPublicDir fallback (not copied to build/)
      const rAsset = await httpGetBuffer(`${baseUrl}/assets/images/watercolor_sword_divider.png`);
      assert.equal(rAsset.status, 200);
      assert.ok(rAsset.body.length > 0);

      // SPA route falls back to index.html
      const rCodex = await httpGetBuffer(`${baseUrl}/codex/getting-started/quick-start`);
      assert.equal(rCodex.status, 200);
      assert.ok(rCodex.body.toString('utf8').includes('BUILD_INDEX'));

      // Traversal blocked (raw path bypasses URL client normalization)
      const u = new URL(baseUrl);
      const traversalStatus = await new Promise((resolve, reject) => {
        const req = http.get({ host: u.hostname, port: Number(u.port), path: '/%2e%2e/package.json', agent: false }, (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        });
        req.on('error', reject);
      });
      assert.equal(traversalStatus, 403);
    } finally {
      await srv.stop(3000);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('parseArgs supports fight-ui journey flag, all preset, and preserves combat,wizard,laws default', () => {
  const def = parseArgs([]);
  assert.deepEqual(def.journeys, ['combat', 'wizard', 'laws']);

  const single = parseArgs(['--journeys', 'fight-ui']);
  assert.deepEqual(single.journeys, ['fight-ui']);

  const all = parseArgs(['--journeys', 'all']);
  assert.deepEqual(all.journeys, ['combat', 'wizard', 'laws', 'fight-ui', 'creature']);
  assert.ok(all.journeys.includes('fight-ui'));
  assert.ok(all.journeys.includes('creature'));

  const creature = parseArgs(['--journeys', 'creature']);
  assert.deepEqual(creature.journeys, ['creature']);

  const combo = parseArgs(['--journeys', 'combat,fight-ui']);
  assert.deepEqual(combo.journeys, ['combat', 'fight-ui']);

  const none = parseArgs(['--journeys', 'none']);
  assert.deepEqual(none.journeys, []);

  assert.throws(() => parseArgs(['--journeys', 'unknown-journey']), /Unknown journey/);
});

test('mirrorSourceToStage preserves nested src/persistence/handoff & junctions while detached preload captures build.log + build.exit', async () => {
  const tmp = makeTmpDir('x04-mirror-log-');
  try {
    const srcDir = path.join(tmp, 'src');
    const stageDir = path.join(tmp, 'stage');
    writeFiles(srcDir, {
      'vtt-react/src/persistence/handoff/coord.js': 'export const ok = true;\n',
      'vtt-react/public/big.png': 'ignore-public\n',
      'vtt-react/node_modules/pkg/index.js': 'module.exports = 1;\n',
      'handoff/note.md': 'skip-root-handoff\n',
      'firestore.rules': 'rules_version = "2";\n'
    });

    // Seed an existing node_modules entry inside stage/vtt-react to verify /MIR skips deleting it.
    writeFiles(stageDir, {
      'vtt-react/node_modules/existing-dep/index.js': 'keep-me\n'
    });

    mirrorSourceToStage(srcDir, stageDir);
    mirrorSourceToStage(srcDir, stageDir);

    assert.equal(fs.existsSync(path.join(stageDir, 'vtt-react', 'src', 'persistence', 'handoff', 'coord.js')), true);
    assert.equal(fs.existsSync(path.join(stageDir, 'firestore.rules')), true);
    assert.equal(fs.existsSync(path.join(stageDir, 'vtt-react', 'node_modules', 'existing-dep', 'index.js')), true);
    assert.equal(fs.existsSync(path.join(stageDir, 'vtt-react', 'public', 'big.png')), false);
    assert.equal(fs.existsSync(path.join(stageDir, 'vtt-react', 'node_modules', 'pkg', 'index.js')), false);
    assert.equal(fs.existsSync(path.join(stageDir, 'handoff', 'note.md')), false);

    const preloadPath = path.join(__dirname, 'build-preload.cjs');
    for (const code of [0, 1]) {
      const logPath = path.join(tmp, `build-${code}.log`);
      const exitPath = path.join(tmp, `build-${code}.exit`);
      const logFd = fs.openSync(logPath, 'w');
      await new Promise((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ['--require', preloadPath, '-e', `console.log("OUT_${code}"); console.error("ERR_${code}"); process.exit(${code});`],
          {
            detached: true,
            windowsHide: true,
            stdio: ['ignore', logFd, logFd],
            env: { ...process.env, X04_BUILD_EXIT_FILE: exitPath }
          }
        );
        fs.closeSync(logFd);
        child.on('error', reject);
        child.on('close', resolve);
      });
      const logText = fs.readFileSync(logPath, 'utf8');
      const exitText = fs.readFileSync(exitPath, 'utf8').trim();
      assert.match(logText, new RegExp(`OUT_${code}`));
      assert.match(logText, new RegExp(`ERR_${code}`));
      assert.equal(exitText, String(code));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('build-preload ignores forked child workers exiting early and records root exit code only', async () => {
  const tmp = makeTmpDir('x04-preload-fork-');
  try {
    const preloadPath = path.join(__dirname, 'build-preload.cjs');
    const exitPath = path.join(tmp, 'build.exit');
    const workerScript = path.join(tmp, 'worker.js');
    const parentScript = path.join(tmp, 'parent.js');
    fs.writeFileSync(workerScript, 'process.exit(0);\n', 'utf8');
    fs.writeFileSync(parentScript, [
      "const { fork } = require('node:child_process');",
      "const fs = require('node:fs');",
      'const workerPath = process.argv[2];',
      'const exitFile = process.argv[3];',
      'const child = fork(workerPath, [], { execArgv: process.execArgv, stdio: "ignore" });',
      'child.on("close", (workerCode) => {',
      '  if (workerCode !== 0) process.exit(2);',
      '  if (fs.existsSync(exitFile)) {',
      '    console.error("EARLY_EXIT_FILE");',
      '    process.exit(3);',
      '  }',
      '  setTimeout(() => process.exit(0), 150);',
      '});'
    ].join('\n'), 'utf8');

    const { code, stderr } = await new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ['--require', preloadPath, parentScript, workerScript, exitPath],
        {
          detached: true,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, X04_BUILD_EXIT_FILE: exitPath }
        }
      );
      let stderrBuf = '';
      child.stderr.on('data', (chunk) => { stderrBuf += chunk.toString('utf8'); });
      child.on('error', reject);
      child.on('close', (exitCode) => resolve({ code: exitCode, stderr: stderrBuf }));
    });

    assert.equal(code, 0, `Parent unexpectedly failed: ${stderr}`);
    assert.equal(stderr.includes('EARLY_EXIT_FILE'), false);
    assert.equal(fs.existsSync(exitPath), true);
    assert.equal(fs.readFileSync(exitPath, 'utf8').trim(), '0');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
