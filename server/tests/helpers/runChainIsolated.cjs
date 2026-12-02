#!/usr/bin/env node
'use strict';

/**
 * Isolated PROP-CHAIN-1 verification runner.
 *
 * Default: runs the isolated proof on the ACTUAL signed PROP-CHAIN-1 policy (no loader, no policy swap):
 * Chain compilation, sharing, 3-target execution, falloff from the original roll, primary-miss stop,
 * temp-HP-absorbed hit continuing, hidden exclusion, target-order drift re-approval, and out-of-scope refusal.
 *
 * `--unsigned-boundary`: rollback check only. Preloads the test-only loader to represent an UNSIGNED policy
 * and proves Chain fails closed again. Never exercises production policy.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SERVER_DIR = path.resolve(__dirname, '../..');
const MOCHA_BIN = path.join(SERVER_DIR, 'node_modules', 'mocha', 'bin', 'mocha.js');
const SIGNED_FILES = [
  'tests/b41ChainFailClosed.production.test.js',
  'tests/b41ChainSpellExecution.isolated.test.js'
];
const UNSIGNED_FILES = ['tests/b41ChainUnsignedBoundary.loader.test.js'];

const SIGNED_TITLES = [
  'the shipped policy records PROP-CHAIN-1 as signed with exactly the signed scope',
  'a three-target Chain inside the signed scope compiles, admits and validates',
  'everything outside the signed scope is refused as GM-managed before admission or payment',
  'Wizard-authored Chain spell shares cleanly via export/import normalization, admits, and reaches 3 legal enemies for one upfront payment',
  'falloff comes from the ORIGINAL roll, rounded down once, then each target settles its own defenses',
  'a primary miss stops the chain: nothing is applied, the cast price is paid once, and a forged continuation is refused',
  'a hit that temporary HP fully absorbs is still a hit: the chain continues to the later targets',
  'a GM tie ruling recorded with the confirmation is kept on the receipt and never changes the approved order or the payment',
  'excludes a hidden enemy placed closer than the next visible enemy without leaking hidden identity',
  'requests fresh approval (owner_reapproval_required) when target order changes before confirmation, then settles the re-approved order',
  'settings outside the signed scope are refused with zero state change, and the older four-jump draft still round-trips'
];
const UNSIGNED_TITLES = [
  'with the approval removed, the Wizard, registry and approval path all refuse a Chain before admission or payment'
];

function main() {
  const unsigned = process.argv.includes('--unsigned-boundary');
  const TEST_FILES = unsigned ? UNSIGNED_FILES : SIGNED_FILES;
  const REQUIRED_TITLES = unsigned ? UNSIGNED_TITLES : SIGNED_TITLES;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chain-runner-'));
  const jsonOut = path.join(tmpDir, 'mocha-results.json');
  const args = [MOCHA_BIN, ...TEST_FILES];
  if (unsigned) {
    args.push('--require', 'tests/helpers/chainPropagationTestLoader.cjs');
  }
  args.push('--timeout', '30000', '--exit', '--reporter', 'json', '--reporter-option', `output=${jsonOut}`);

  const env = { ...process.env };
  if (unsigned) env.CHAIN_REQUIRE_TEST_LOADER = '1'; else delete env.CHAIN_REQUIRE_TEST_LOADER;
  const res = spawnSync(process.execPath, args, {
    cwd: SERVER_DIR,
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });

  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
  } catch (_) {
    parsed = null;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  if (!parsed) {
    console.error('Chain isolated runner failed: unreadable Mocha JSON output.');
    if (res.stderr) console.error(res.stderr);
    if (res.stdout) console.error(res.stdout);
    process.exit(res.status || 1);
  }

  const { stats, passes, failures } = parsed;
  const passedTitles = new Set((passes || []).map(t => t.title));
  const missingRequired = REQUIRED_TITLES.filter(title => !passedTitles.has(title));

  console.log(`Chain ${unsigned ? 'unsigned-boundary' : 'signed-policy'} run: ${stats.passes} passing, ${stats.failures} failing, ${stats.pending} pending.`);
  if (failures && failures.length > 0) {
    for (const f of failures) {
      console.error(`FAIL: ${f.fullTitle}\n  ${f.err && f.err.message}`);
    }
  }
  if (missingRequired.length > 0) {
    console.error('Missing required isolated test passes:');
    for (const title of missingRequired) {
      console.error(`  - ${title}`);
    }
  }

  if (res.status !== 0 || stats.failures > 0 || stats.pending > 0 || missingRequired.length > 0) {
    process.exit(res.status || 1);
  }
}

if (require.main === module) {
  main();
}
