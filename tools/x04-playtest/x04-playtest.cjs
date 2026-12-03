#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  StageBuildError,
  preparePlaytestStage,
  ensureVerifiedBundle
} = require('./stage-and-build.cjs');
const {
  createStaticBundleServer,
  httpGetBuffer,
  runGuardedCleanup
} = require('./runtime-and-cleanup.cjs');
const { runSelectedJourneys } = require('./journeys.cjs');

const DEFAULT_JOURNEYS = ['combat', 'wizard', 'laws'];
const VALID_JOURNEYS = ['combat', 'wizard', 'laws', 'fight-ui', 'creature'];

function printUsage() {
  process.stdout.write([
    'Usage: node tools/x04-playtest/x04-playtest.cjs [options]',
    '',
    'Options:',
    '  --source <dir>             Source repo or X04 stage root (default: repo root)',
    '  --stage <dir>              Isolated playtest stage directory',
    '  --cache-dir <dir>          Shared verified bundle & Webpack cache dir',
    '  --output <dir>             Readable evidence output directory',
    '  --journeys <list>          combat,wizard,laws (default) | all | none | comma list (fight-ui, creature)',
    '  --reuse-only               Fail with exit 2 if no matching verified bundle exists',
    '  --force-rebuild            Ignore cached verified bundle and rebuild',
    '  --cleanup-timeout-ms <ms>  Bounded browser/server close timeout (default: 30000)',
    '  --build-timeout-ms <ms>    Detached craco build timeout (default: 2700000)',
    '  --repo-root <dir>          Workspace root holding node_modules and fallback public/',
    '  --json                     Emit report.json payload to stdout',
    '  --help                     Show usage',
    ''
  ].join('\n'));
}

function parseJourneys(raw) {
  if (!raw || !raw.length) return [...DEFAULT_JOURNEYS];
  const tokens = raw.flatMap((v) => String(v).split(','))
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.includes('none')) return [];
  if (tokens.includes('all')) return [...VALID_JOURNEYS];
  const out = [];
  for (const t of tokens) {
    if (!VALID_JOURNEYS.includes(t)) {
      throw new StageBuildError('CLI_ARGS', `Unknown journey "${t}". Expected: ${VALID_JOURNEYS.join(', ')}, all, or none`, { exitCode: 2 });
    }
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

function parseArgs(argv) {
  const defaultRepoRoot = path.resolve(__dirname, '../..');
  const opts = {
    repoRoot: defaultRepoRoot,
    source: null,
    stage: null,
    cacheDir: 'D:\\AppData\\Temp\\opencode\\x04-playtest-cache',
    output: null,
    journeysRaw: [],
    reuseOnly: false,
    forceRebuild: false,
    cleanupTimeoutMs: 30000,
    buildTimeoutMs: 45 * 60 * 1000,
    json: false,
    help: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new StageBuildError('CLI_ARGS', `Missing value for ${a}`, { exitCode: 2 });
      i += 1;
      return argv[i];
    };
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--source') opts.source = path.resolve(next());
    else if (a === '--stage') opts.stage = path.resolve(next());
    else if (a === '--cache-dir') opts.cacheDir = path.resolve(next());
    else if (a === '--output') opts.output = path.resolve(next());
    else if (a === '--journeys') opts.journeysRaw.push(next());
    else if (a === '--reuse-only') opts.reuseOnly = true;
    else if (a === '--force-rebuild') opts.forceRebuild = true;
    else if (a === '--cleanup-timeout-ms') opts.cleanupTimeoutMs = Number(next());
    else if (a === '--build-timeout-ms') opts.buildTimeoutMs = Number(next());
    else if (a === '--repo-root') opts.repoRoot = path.resolve(next());
    else if (a === '--json') opts.json = true;
    else if (a.startsWith('--')) throw new StageBuildError('CLI_ARGS', `Unknown option: ${a}`, { exitCode: 2 });
    else throw new StageBuildError('CLI_ARGS', `Unexpected positional argument: ${a}`, { exitCode: 2 });
  }

  if (!Number.isFinite(opts.cleanupTimeoutMs) || opts.cleanupTimeoutMs < 500) {
    throw new StageBuildError('CLI_ARGS', `Invalid --cleanup-timeout-ms: ${opts.cleanupTimeoutMs}`, { exitCode: 2 });
  }
  if (!Number.isFinite(opts.buildTimeoutMs) || opts.buildTimeoutMs < 10000) {
    throw new StageBuildError('CLI_ARGS', `Invalid --build-timeout-ms: ${opts.buildTimeoutMs}`, { exitCode: 2 });
  }

  if (!opts.source) opts.source = opts.repoRoot;
  const srcKey = crypto.createHash('sha1').update(opts.source.toLowerCase()).digest('hex').slice(0, 10);
  const workRoot = path.join('D:\\AppData\\Temp\\opencode\\x04-playtest-work', srcKey);
  if (!opts.stage) opts.stage = path.join(workRoot, 'stage');
  if (!opts.output) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    opts.output = path.join(workRoot, 'runs', stamp);
  }
  opts.workRoot = workRoot;
  opts.journeys = parseJourneys(opts.journeysRaw);
  return opts;
}

function fmtSec(ms) {
  return `${((ms || 0) / 1000).toFixed(2)}s`;
}

function formatMarkdown(report) {
  const lines = [
    '# MYTHRILL X04 Playtest Prove Report',
    '',
    `- **Verdict:** \`${report.verdict}\` (${report.failureCategory})`,
    `- **Source:** \`${report.sourceDir}\``,
    `- **Stage:** \`${report.stageDir}\``,
    `- **Git Commit:** \`${report.gitInfo?.commit || 'unknown'}\` (branch: \`${report.gitInfo?.branch || 'n/a'}\`, dirty: ${report.gitInfo?.dirtyCount ?? 'n/a'})`,
    `- **Fingerprint:** \`${report.bundle?.fingerprintKey || 'none'}\` (reused: \`${Boolean(report.bundle?.reused)}\`)`,
    `- **Main JS:** \`${report.bundle?.mainJs?.file || 'none'}\` (sha256: \`${report.bundle?.mainJs?.sha256 || 'none'}\`)`,
    `- **Total Wall Time:** ${fmtSec(report.timings.totalMs)}`,
    '',
    '## Phase Timings',
    '| Phase | Duration | Notes |',
    '|---|---:|---|',
    `| Stage sync & shared check | ${fmtSec(report.timings.stagePrepMs)} | sync-shared: ${fmtSec(report.timings.syncSharedMs)} |`,
    `| Public asset staging | ${fmtSec(report.timings.publicStagingMs)} | ${report.publicStaging?.fileCount ?? 0} files (${((report.publicStaging?.totalBytes ?? 0) / 1048576).toFixed(2)} MB), ${report.publicStaging?.cssAssetCount ?? 0} CSS assets |`,
    `| CRA emptyDir + copyPublic | ${fmtSec((report.timings.emptyDirMs || 0) + (report.timings.copyPublicMs || 0))} | emptyDir=${fmtSec(report.timings.emptyDirMs)}, copyPublic=${fmtSec(report.timings.copyPublicMs)} |`,
    `| Webpack production compile | ${fmtSec(report.timings.webpackMs)} | wallBuild=${fmtSec(report.timings.wallBuildMs)} |`,
    `| Bundle verification | ${fmtSec(report.timings.bundleVerifyMs)} | staticHttpVerify=${fmtSec(report.timings.httpVerifyMs)} |`,
    `| Browser launch + journeys | ${fmtSec(report.timings.journeysTotalMs)} | launch=${fmtSec(report.timings.browserLaunchMs)} |`,
    `| Guarded cleanup | ${fmtSec(report.timings.cleanupMs)} | stuck=${Boolean(report.cleanup?.stuck)} |`
  ];

  if (report.bundle?.invalidation?.changedFiles?.length) {
    lines.push('', '## Cache Invalidation Diff');
    for (const c of report.bundle.invalidation.changedFiles.slice(0, 20)) {
      lines.push(`- \`${c.status}\`: \`${c.file}\``);
    }
  }

  if (report.journeys?.length) {
    lines.push('', '## Journeys', '| Journey | Result | Setup | Run | Cleanup | Evidence |', '|---|---|---:|---:|---:|---|');
    for (const j of report.journeys) {
      lines.push(`| ${j.id} | ${j.passed ? 'PASS' : 'FAIL'} | ${fmtSec(j.testSetupMs)} | ${fmtSec(j.journeyMs)} | ${fmtSec(j.cleanupMs)} | ${j.screenshot || j.error || ''} |`);
    }
  }

  if (report.error) {
    lines.push('', '## Failure Detail', '```text', report.error, '```');
  }
  return lines.join('\n') + '\n';
}

async function runPlaytestCli(argv = process.argv.slice(2)) {
  const totalT0 = Date.now();
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    return err.exitCode || 2;
  }

  if (opts.help) {
    printUsage();
    return 0;
  }

  fs.mkdirSync(opts.output, { recursive: true });
  const fastPublicDir = path.join(opts.workRoot, 'fast-public');
  let stageRes = null;
  let bundleRes = null;
  let staticSrv = null;
  let journeyRun = null;
  let cleanup = null;
  let failureCategory = 'NONE';
  let failureMessage = null;
  let exitCode = 0;
  let httpVerifyMs = 0;

  try {
    stageRes = preparePlaytestStage({
      sourceDir: opts.source,
      stageDir: opts.stage,
      repoRoot: opts.repoRoot,
      fastPublicDir
    });

    bundleRes = await ensureVerifiedBundle({
      stageResult: stageRes,
      cacheDir: opts.cacheDir,
      workDir: opts.workRoot,
      reuseOnly: opts.reuseOnly,
      forceRebuild: opts.forceRebuild,
      timeoutMs: opts.buildTimeoutMs
    });

    staticSrv = createStaticBundleServer({
      buildDir: bundleRes.buildDir,
      stagePublicDir: stageRes.publicStaging.stagePublicDir,
      repoPublicDir: path.join(opts.repoRoot, 'vtt-react', 'public'),
      stageRoot: stageRes.stageDir,
      repoRoot: opts.repoRoot
    });
    const staticUrl = await staticSrv.start();

    const httpT0 = Date.now();
    const httpMain = await httpGetBuffer(`${staticUrl}${bundleRes.identity.mainJs.urlPath}`);
    if (httpMain.status !== 200) {
      throw new StageBuildError('SERVE_FAILURE', `Static server returned HTTP ${httpMain.status} for ${bundleRes.identity.mainJs.urlPath}`);
    }
    const servedSha = crypto.createHash('sha256').update(httpMain.body).digest('hex');
    if (servedSha !== bundleRes.identity.mainJs.sha256) {
      throw new StageBuildError('SERVE_FAILURE', `Served main.js SHA-256 mismatch (${servedSha} !== ${bundleRes.identity.mainJs.sha256})`);
    }
    httpVerifyMs = Date.now() - httpT0;

    journeyRun = await runSelectedJourneys({
      journeys: opts.journeys,
      stageRoot: stageRes.stageDir,
      repoRoot: opts.repoRoot,
      buildDir: bundleRes.buildDir,
      stagePublicDir: stageRes.publicStaging.stagePublicDir,
      identity: bundleRes.identity,
      staticUrl,
      outputDir: opts.output
    });

    const failedJourney = journeyRun.results.find((r) => !r.passed);
    if (failedJourney) {
      failureCategory = 'GAMEPLAY_FAILURE';
      failureMessage = `Journey "${failedJourney.id}" failed: ${failedJourney.error}`;
      exitCode = 1;
    }
  } catch (err) {
    failureCategory = err.failureCategory || 'UNEXPECTED_FAILURE';
    failureMessage = err.stack || err.message || String(err);
    exitCode = Number.isInteger(err.exitCode) ? err.exitCode : 1;
    if (err.invalidation || err.fingerprint) {
      bundleRes = bundleRes || {
        reused: false,
        fingerprint: err.fingerprint || null,
        invalidation: err.invalidation || null,
        timings: {}
      };
    }
  } finally {
    cleanup = await runGuardedCleanup({
      browser: journeyRun?.browser || null,
      browserPid: journeyRun?.browserPid || null,
      staticSrv,
      timeoutMs: opts.cleanupTimeoutMs
    });
    if (cleanup.stuck) {
      if (failureCategory === 'NONE') {
        failureCategory = 'CLEANUP_FAILURE';
        failureMessage = `Stuck cleanup detected: ${cleanup.stuckItems.map((s) => `${s.phase}: ${s.error}`).join('; ')}`;
      }
      exitCode = 1;
    }
  }

  const totalMs = Date.now() - totalT0;
  const report = {
    schemaVersion: 1,
    verdict: exitCode === 0 ? 'PASS' : (failureCategory === 'CACHE_MISS' ? 'CACHE_MISS' : 'FAIL'),
    failureCategory,
    exitCode,
    sourceDir: opts.source,
    stageDir: opts.stage,
    cacheDir: opts.cacheDir,
    outputDir: opts.output,
    gitInfo: stageRes?.gitInfo || null,
    publicStaging: stageRes ? {
      fileCount: stageRes.publicStaging.fileCount,
      totalBytes: stageRes.publicStaging.totalBytes,
      cssAssetCount: stageRes.publicStaging.cssAssets.length,
      cssAssets: stageRes.publicStaging.cssAssets.map((a) => a.relPath),
      dataAssets: stageRes.publicStaging.dataAssets
    } : null,
    bundle: bundleRes ? {
      reused: Boolean(bundleRes.reused),
      buildDir: bundleRes.buildDir || null,
      fingerprintKey: bundleRes.fingerprint?.key || bundleRes.identity?.fingerprintKey || null,
      fingerprintSha256: bundleRes.fingerprint?.fullSha256 || bundleRes.identity?.fingerprint || null,
      invalidation: bundleRes.invalidation || null,
      mainJs: bundleRes.identity?.mainJs || null,
      mainCss: bundleRes.identity?.mainCss || null,
      buildLogPath: bundleRes.identity?.buildLogPath || null
    } : null,
    journeys: journeyRun?.results || [],
    cleanup,
    timings: {
      stagePrepMs: stageRes?.stagePrepMs || 0,
      publicStagingMs: stageRes?.publicStaging?.durationMs || 0,
      syncSharedMs: stageRes?.syncSharedMs || 0,
      fingerprintMs: bundleRes?.timings?.fingerprintMs || 0,
      emptyDirMs: bundleRes?.timings?.emptyDirMs || 0,
      copyPublicMs: bundleRes?.timings?.copyPublicMs || 0,
      webpackMs: bundleRes?.timings?.webpackMs || 0,
      wallBuildMs: bundleRes?.timings?.wallBuildMs || 0,
      bundleVerifyMs: bundleRes?.timings?.bundleVerifyMs || 0,
      httpVerifyMs,
      browserLaunchMs: journeyRun?.browserLaunchMs || 0,
      journeysTotalMs: journeyRun?.totalJourneyMs || 0,
      cleanupMs: cleanup?.cleanupMs || 0,
      totalMs
    },
    error: failureMessage
  };

  fs.writeFileSync(path.join(opts.output, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  const md = formatMarkdown(report);
  fs.writeFileSync(path.join(opts.output, 'REPORT.md'), md, 'utf8');

  if (opts.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    process.stdout.write(md);
    process.stdout.write(`Evidence: ${opts.output}\\report.json\n`);
  }

  return exitCode;
}

if (require.main === module) {
  runPlaytestCli().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`${err && err.stack ? err.stack : err}\n`);
      process.exit(1);
    }
  );
}

module.exports = { parseArgs, runPlaytestCli };
