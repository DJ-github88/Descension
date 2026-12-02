'use strict';

const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { isMainThread } = require('node:worker_threads');

const fastPublicDir = process.env.X04_FAST_PUBLIC_DIR ? path.resolve(process.env.X04_FAST_PUBLIC_DIR) : null;
const webpackCacheDir = process.env.X04_WEBPACK_CACHE_DIR ? path.resolve(process.env.X04_WEBPACK_CACHE_DIR) : null;
const babelCacheDir = process.env.X04_BABEL_CACHE_DIR ? path.resolve(process.env.X04_BABEL_CACHE_DIR) : null;
const timingsFile = process.env.X04_TIMINGS_FILE ? path.resolve(process.env.X04_TIMINGS_FILE) : null;
const isDirectBuildProcess = isMainThread && typeof process.send !== 'function';
const buildExitFile = isDirectBuildProcess && process.env.X04_BUILD_EXIT_FILE
  ? path.resolve(process.env.X04_BUILD_EXIT_FILE)
  : null;

if (buildExitFile) {
  delete process.env.X04_BUILD_EXIT_FILE;
  process.on('exit', (code) => {
    try {
      fs.mkdirSync(path.dirname(buildExitFile), { recursive: true });
      fs.writeFileSync(buildExitFile, `${code}\n`, 'utf8');
    } catch (_) {}
  });
}

function appendTiming(entry) {
  if (!timingsFile) return;
  try {
    fs.mkdirSync(path.dirname(timingsFile), { recursive: true });
    fs.appendFileSync(timingsFile, JSON.stringify(entry) + '\n', 'utf8');
  } catch (_) {}
}

function normalizePath(p) {
  return String(p || '').replace(/\\/g, '/').toLowerCase();
}

function patchBabelCacheInRules(rules, targetDir) {
  if (!Array.isArray(rules)) return;
  for (const rule of rules) {
    if (!rule || typeof rule !== 'object') continue;
    if (typeof rule.loader === 'string' && rule.loader.includes('babel-loader') && rule.options && typeof rule.options === 'object') {
      if (rule.options.cacheDirectory) {
        rule.options.cacheDirectory = targetDir;
      }
    }
    if (Array.isArray(rule.use)) patchBabelCacheInRules(rule.use, targetDir);
    if (Array.isArray(rule.oneOf)) patchBabelCacheInRules(rule.oneOf, targetDir);
    if (Array.isArray(rule.rules)) patchBabelCacheInRules(rule.rules, targetDir);
  }
}

function capMinimizerParallel(cfg, maxWorkers) {
  const minimizers = cfg?.optimization?.minimizer;
  if (!Array.isArray(minimizers)) return;
  for (const plugin of minimizers) {
    if (!plugin || typeof plugin !== 'object') continue;
    const name = plugin.constructor?.name || '';
    if ((name === 'TerserPlugin' || name === 'CssMinimizerPlugin') && plugin.options && typeof plugin.options === 'object') {
      if (plugin.options.parallel === true || (typeof plugin.options.parallel === 'number' && plugin.options.parallel > maxWorkers)) {
        plugin.options.parallel = maxWorkers;
      }
    }
  }
}

const patchedModules = new WeakSet();
const webpackProxies = new WeakMap();
const origLoad = Module._load;

Module._load = function patchedLoad(request, parent, isMain) {
  const exported = origLoad.apply(this, arguments);
  let resolved = '';
  try {
    resolved = normalizePath(Module._resolveFilename(request, parent, isMain));
  } catch (_) {
    resolved = normalizePath(request);
  }

  // 1. Redirect CRA paths (appPublic, appHtml, appWebpackCache) in-place before craco/build.js reads them.
  if (resolved.endsWith('/react-scripts/config/paths.js') && exported && typeof exported === 'object') {
    if (fastPublicDir) {
      exported.appPublic = fastPublicDir;
      exported.appHtml = path.join(fastPublicDir, 'index.html');
    }
    if (webpackCacheDir) {
      fs.mkdirSync(webpackCacheDir, { recursive: true });
      exported.appWebpackCache = webpackCacheDir;
    }
    return exported;
  }

  // 2. Isolate or disable babel-loader disk cache & cap minimizer workers on SMR HDD hosts.
  if ((babelCacheDir || webpackCacheDir) && resolved.endsWith('/react-scripts/config/webpack.config.js') && typeof exported === 'function') {
    if (!exported.__x04WrappedFactory) {
      const origFactory = exported;
      const wrappedFactory = function x04WebpackConfigFactory(webpackEnv) {
        const cfg = origFactory.apply(this, arguments);
        const disableBabelDiskCache = Boolean(webpackCacheDir) && process.env.X04_KEEP_BABEL_CACHE !== '1';
        if (disableBabelDiskCache) {
          patchBabelCacheInRules(cfg?.module?.rules, false);
        } else if (babelCacheDir) {
          fs.mkdirSync(babelCacheDir, { recursive: true });
          patchBabelCacheInRules(cfg?.module?.rules, babelCacheDir);
        }
        const maxWorkers = Math.min(Number(process.env.X04_MINIMIZE_PARALLEL) || 4, Math.max(1, os.cpus().length - 1));
        capMinimizerParallel(cfg, maxWorkers);
        return cfg;
      };
      wrappedFactory.__x04WrappedFactory = true;
      return wrappedFactory;
    }
    return exported;
  }

  // 3. Measure emptyDirSync & copySync in CRA build.js without touching product files.
  if (timingsFile && (resolved.endsWith('/fs-extra/lib/index.js') || /(?:^|\/)fs-extra$/.test(normalizePath(request))) && exported && !patchedModules.has(exported)) {
    patchedModules.add(exported);
    const origEmptyDirSync = exported.emptyDirSync;
    const origCopySync = exported.copySync;
    if (typeof origEmptyDirSync === 'function') {
      exported.emptyDirSync = function timedEmptyDirSync(...args) {
        const startMs = Date.now();
        try {
          return origEmptyDirSync.apply(this, args);
        } finally {
          const endMs = Date.now();
          appendTiming({ event: 'emptyDirSync', startMs, endMs, durationMs: endMs - startMs });
        }
      };
    }
    if (typeof origCopySync === 'function') {
      exported.copySync = function timedCopySync(...args) {
        const startMs = Date.now();
        try {
          return origCopySync.apply(this, args);
        } finally {
          const endMs = Date.now();
          appendTiming({ event: 'copyPublicFolder', startMs, endMs, durationMs: endMs - startMs });
        }
      };
    }
  }

  // 4. Measure webpack compiler.run duration & flush persistent cache via Proxy.
  if ((timingsFile || webpackCacheDir) && (resolved.endsWith('/webpack/lib/index.js') || normalizePath(request) === 'webpack') && typeof exported === 'function') {
    let proxy = webpackProxies.get(exported);
    if (!proxy) {
      proxy = new Proxy(exported, {
        apply(target, thisArg, argList) {
          const compiler = Reflect.apply(target, thisArg, argList);
          if (compiler && typeof compiler.run === 'function' && !compiler.__x04WrappedRun) {
            compiler.__x04WrappedRun = true;
            const origRun = compiler.run.bind(compiler);
            compiler.run = function timedRun(cb) {
              const startMs = Date.now();
              return origRun((err, stats) => {
                const endMs = Date.now();
                const hasErrors = Boolean(err || stats?.hasErrors?.());
                let errors = [];
                if (hasErrors) {
                  try {
                    if (err) {
                      errors = [String(err.message || err).slice(0, 800)];
                    } else if (stats && typeof stats.toJson === 'function') {
                      const json = stats.toJson({ all: false, errors: true });
                      errors = (json.errors || []).slice(0, 5).map((e) => String(e?.message || e).slice(0, 800));
                    }
                  } catch (_) {}
                }
                appendTiming({
                  event: 'webpack',
                  startMs,
                  endMs,
                  durationMs: endMs - startMs,
                  hasErrors,
                  ...(errors.length ? { errors } : {})
                });
                if (!hasErrors && typeof compiler.close === 'function') {
                  const closeStart = Date.now();
                  return compiler.close(() => {
                    const closeEnd = Date.now();
                    appendTiming({ event: 'webpackCacheClose', startMs: closeStart, endMs: closeEnd, durationMs: closeEnd - closeStart });
                    cb(err, stats);
                  });
                }
                cb(err, stats);
              });
            };
          }
          return compiler;
        }
      });
      webpackProxies.set(exported, proxy);
    }
    return proxy;
  }

  return exported;
};
