#!/usr/bin/env node
'use strict';

/**
 * Serve an existing locked X04 build (no rebuild) and run the B42/B46 live
 * ingredient-cast witness against the matching stage server.
 *
 * Usage:
 *   node tools/x04-playtest/run-material-witness.cjs \
 *     --stage D:\AppData\Temp\opencode\x04-candidate-20261201\stage \
 *     --build D:\AppData\Temp\opencode\x04-candidate-20261201\stage\vtt-react\build \
 *     --output D:\AppData\Temp\opencode\x04-material-witness-<stamp>
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createStaticBundleServer, runGuardedCleanup, httpGetBuffer } = require('./runtime-and-cleanup.cjs');
const { runSelectedJourneys } = require('./journeys.cjs');

function parseArgs(argv) {
  const opts = { repoRoot: path.resolve(__dirname, '../..'), stage: null, build: null, output: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`);
      i += 1;
      return argv[i];
    };
    if (a === '--stage') opts.stage = path.resolve(next());
    else if (a === '--build') opts.build = path.resolve(next());
    else if (a === '--output') opts.output = path.resolve(next());
    else if (a === '--repo-root') opts.repoRoot = path.resolve(next());
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!opts.stage) throw new Error('--stage is required');
  if (!opts.build) opts.build = path.join(opts.stage, 'vtt-react', 'build');
  if (!opts.output) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    opts.output = path.join('D:\\AppData\\Temp\\opencode', `x04-material-witness-${stamp}`);
  }
  return opts;
}

function readIdentity(buildDir) {
  const manifestPath = path.join(buildDir, 'asset-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const mainJsUrl = manifest.files && manifest.files['main.js'];
  const mainCssUrl = manifest.files && manifest.files['main.css'];
  if (!mainJsUrl) throw new Error('asset-manifest.json has no main.js entry');
  const mainJsPath = path.join(buildDir, mainJsUrl.replace(/^\//, '').split('/').join(path.sep));
  const body = fs.readFileSync(mainJsPath);
  return {
    fingerprintKey: `locked-${path.basename(buildDir)}`,
    mainJs: {
      file: path.basename(mainJsPath),
      urlPath: mainJsUrl,
      sha256: crypto.createHash('sha256').update(body).digest('hex'),
      bytes: body.length
    },
    mainCss: mainCssUrl ? { urlPath: mainCssUrl, file: path.basename(mainCssUrl) } : null
  };
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readStageGit(stageDir) {
  try {
    const git = (args) => execFileSync('git', ['-C', stageDir, ...args], { encoding: 'utf8' }).trim();
    return {
      head: git(['rev-parse', 'HEAD']),
      subject: git(['log', '-1', '--format=%s']),
      committedAt: git(['log', '-1', '--format=%ci']),
      dirtyCount: git(['status', '--porcelain']).split(/\r?\n/).filter(Boolean).length
    };
  } catch (err) {
    return { error: err.message || String(err) };
  }
}

function readServerIdentity(stageDir) {
  const serverRoot = path.join(stageDir, 'server');
  const files = [
    'server.js',
    'handlers/actorConsequenceHandlers.js',
    'services/actorConsequences.js',
    'services/privateHoldings.js',
    'services/spellPayments.js',
    'services/installedAuthoredAbilities.js',
    'shared/services/spellMaterialPolicy.js'
  ];
  const out = {};
  for (const rel of files) {
    const full = path.join(serverRoot, rel.split('/').join(path.sep));
    out[rel] = fs.existsSync(full) ? sha256File(full) : null;
  }
  return out;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(opts.output, { recursive: true });
  const identity = readIdentity(opts.build);
  const stageGit = readStageGit(opts.stage);
  const serverIdentity = readServerIdentity(opts.stage);
  const stagePublicDir = path.join(opts.stage, 'vtt-react', 'public');
  const staticSrv = createStaticBundleServer({
    buildDir: opts.build,
    stagePublicDir: fs.existsSync(stagePublicDir) ? stagePublicDir : null,
    repoPublicDir: path.join(opts.repoRoot, 'vtt-react', 'public'),
    stageRoot: opts.stage,
    repoRoot: opts.repoRoot
  });
  const staticUrl = await staticSrv.start();
  let run = null;
  let cleanup = null;
  let error = null;
  try {
    const served = await httpGetBuffer(`${staticUrl}${identity.mainJs.urlPath}`);
    const servedSha = crypto.createHash('sha256').update(served.body).digest('hex');
    if (served.status !== 200 || servedSha !== identity.mainJs.sha256) {
      throw new Error(`Served main.js mismatch (${served.status} ${servedSha} != ${identity.mainJs.sha256})`);
    }
    run = await runSelectedJourneys({
      journeys: ['material'],
      stageRoot: opts.stage,
      repoRoot: opts.repoRoot,
      buildDir: opts.build,
      stagePublicDir: fs.existsSync(stagePublicDir) ? stagePublicDir : null,
      identity,
      staticUrl,
      outputDir: opts.output
    });
  } catch (err) {
    error = err.stack || err.message || String(err);
  } finally {
    cleanup = await runGuardedCleanup({ browser: run?.browser || null, browserPid: run?.browserPid || null, staticSrv });
  }

  const result = run?.results?.[0] || null;
  const report = {
    schemaVersion: 1,
    stageDir: opts.stage,
    buildDir: opts.build,
    staticUrl,
    stageGit,
    bundle: identity,
    serverIdentity,
    verdict: result?.passed && !error ? 'PASS' : 'FAIL',
    result,
    cleanup,
    error
  };
  fs.writeFileSync(path.join(opts.output, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  const d = result?.details || {};
  const lines = [
    '# MYTHRILL B42/B46 Live Ingredient Cast Witness',
    '',
    `- **Verdict:** ${report.verdict}`,
    `- **Stage HEAD:** \`${stageGit.head || 'unknown'}\`${stageGit.subject ? ` — ${stageGit.subject}` : ''}`,
    `- **Bundle:** \`${identity.mainJs.file}\` sha256 \`${identity.mainJs.sha256}\` (${identity.mainJs.bytes} bytes)`,
    `- **Server:** \`${opts.stage}\\server\` (hashes in report.json)`,
    '',
    '## First cast (player button -> GM button)',
    `- AP ${d.beforeFirst?.kael?.ap} -> ${d.afterFirst?.kael?.ap}; mana ${d.beforeFirst?.kael?.mana} -> ${d.afterFirst?.kael?.mana}; target HP ${d.beforeFirst?.ashclaw?.hp} -> ${d.afterFirst?.ashclaw?.hp}; receipts +1`,
    `- Holdings after cast: ${JSON.stringify(d.holdingsAfterFirst || [])}`,
    `- Public consumed: \`${JSON.stringify(d.publicMaterialsConsumed || [])}\``,
    `- Server-private deduction: \`${JSON.stringify(d.internalDeduction || [])}\``,
    '',
    '## Reloaded result history',
    '```text',
    String(d.historyAfterReload || '').trim(),
    '```',
    'Expanded details:',
    '```text',
    String(d.historyMaterialsDetail || '').trim(),
    '```',
    '',
    '## Privacy',
    `- GM view: \`${d.privacy?.gmViewCode}\`; bystander view: \`${d.privacy?.bystanderViewCode}\``,
    `- Projection exposes privateHoldings: ${d.privacy?.projectionHasPrivateHoldings}; leaks stack id: ${d.privacy?.projectionLeaksStackId}; leaks remaining quantities: ${d.privacy?.projectionLeaksQuantities}`,
    '',
    '## Second cast removed while awaiting approval',
    `- Pending approvals before removal: ${d.pendingSecondBeforeRemoval}`,
    `- Refusal: ${d.refusalText ? `"${d.refusalText}"` : '(no UI text captured; server state below)'}`,
    `- Zero spend/effect: AP ${d.afterRefusal?.kael?.ap}, mana ${d.afterRefusal?.kael?.mana}, target HP ${d.afterRefusal?.ashclaw?.hp}, receipts ${d.afterRefusal?.receiptCount}`,
    `- Holdings after refusal: ${JSON.stringify(d.holdingsAfterRefusal || [])}`,
    '',
    '## Screenshots',
    ...(result?.screenshots || []).map((s) => `- ${s}`),
    ''
  ];
  fs.writeFileSync(path.join(opts.output, 'WITNESS.md'), lines.join('\n'), 'utf8');
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  return report.verdict === 'PASS' ? 0 : 1;
}

if (require.main === module) {
  main().then((code) => process.exit(code), (err) => {
    process.stderr.write(`${err && err.stack ? err.stack : err}\n`);
    process.exit(1);
  });
}

module.exports = { parseArgs, readIdentity };
