'use strict';

/**
 * TEST-ONLY MODULE LOADER
 *
 * Preloaded by Mocha (`--require ./tests/helpers/chainPropagationTestLoader.cjs`)
 * to test signed PROP-CHAIN-1 execution in isolation while the shipped
 * policy module remains fail-closed (`creatorApproval: null`).
 *
 * Production never loads this file.
 */
const Module = require('module');
const path = require('path');

const testPolicyPath = path.resolve(__dirname, 'chainPropagationTestPolicy.js');
const originalLoad = Module._load;

process[Symbol.for('mythrill.chainPropagationTestLoader')] = true;

Module._load = function patchedLoad(request, parent, isMain) {
  if (typeof request === 'string' && request.endsWith('chainPropagationPolicy') && !request.endsWith('chainPropagationTestPolicy')) {
    return originalLoad.call(this, testPolicyPath, parent, isMain);
  }
  return originalLoad.call(this, request, parent, isMain);
};
