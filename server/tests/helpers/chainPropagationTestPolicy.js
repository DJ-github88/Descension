'use strict';

/**
 * TEST-ONLY POLICY MODULE
 *
 * Wraps shipped `server/shared/services/chainPropagationPolicy.js` and overrides
 * `approved()` ONLY when Mocha preloads `chainPropagationTestLoader.cjs`.
 *
 * Production code never requires this file.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const shippedPath = path.resolve(__dirname, '../../shared/services/chainPropagationPolicy.js');
const shippedSource = fs.readFileSync(shippedPath, 'utf8');
const sandbox = { module: { exports: {} }, exports: {}, Object };
vm.runInNewContext(shippedSource, sandbox, { filename: shippedPath });
const shipped = sandbox.module.exports;
const LOADER_SYMBOL = Symbol.for('mythrill.chainPropagationTestLoader');

let testChainApproved = true;

function approved() {
  return testChainApproved === true;
}

function setChainApprovedForTest(value) {
  testChainApproved = Boolean(value);
}

function resetChainPolicyForTest() {
  testChainApproved = true;
}

const POLICY = Object.freeze({
  ...shipped.POLICY,
  creatorApproval: Object.freeze({
    reference: 'TEST-ONLY-INJECTION:prop-chain-1-isolated-verification',
    testOnly: true
  })
});

const exportedPolicy = Object.freeze({
  ...shipped,
  POLICY,
  approved,
  setChainApprovedForTest,
  resetChainPolicyForTest,
  isPolicySwapLoaderActive,
  requirePolicySwapLoader
});

function isPolicySwapLoaderActive() {
  if (process[LOADER_SYMBOL] !== true) {
    return false;
  }
  const resolved = require('../../shared/services/chainPropagationPolicy');
  return resolved === exportedPolicy;
}

function requirePolicySwapLoader(ctx, reason) {
  if (isPolicySwapLoaderActive()) {
    return true;
  }
  const message = reason || 'Requires test-only policy-swap loader (--require tests/helpers/chainPropagationTestLoader.cjs)';
  if (process.env.CHAIN_REQUIRE_TEST_LOADER === '1') {
    throw new Error(`Required test-only loader is not active: ${message}`);
  }
  if (ctx && typeof ctx.skip === 'function') {
    ctx.skip(message);
  }
  return false;
}

module.exports = exportedPolicy;
