# MYTHRILL X04 Playtest Prove Tool (`tools/x04-playtest/`)

Fast, repeatable Windows build + browser verification for X04 candidate stages without modifying `vtt-react/src/`, `server/`, or peer X04 stages.

## One Command

```powershell
node tools/x04-playtest/x04-playtest.cjs --source <x04-stage-or-repo-dir> --journeys combat,wizard,laws
```

Or via npm:

```powershell
npm run x04:prove -- --source <x04-stage-or-repo-dir> --journeys combat,wizard,laws
```

## What It Fixes

1. **Eliminates the `public/` Copy Stall (`9,079` files / `1.62 GB` -> ~`20` files / ~`4 MB`)**
   - `build-preload.cjs` redirects CRA `paths.appPublic`, `paths.appHtml`, and `paths.appWebpackCache` + `babel-loader` cache away from the bloated `D:\VTT\vtt-react\public` & shared `.cache` while running the repository's detached `craco build` (`--max-old-space-size=8192`).
   - `createStaticBundleServer` serves the compiled bundle first and falls back to stage `public/` -> `D:\VTT\vtt-react\public`, so runtime assets (`/assets/images/...`, `/data/*.json`) work with zero 1.6 GB copies.
2. **Fixes Missing CSS Assets (`druid-hud-public-min` failure)**
   - `discoverCssPublicAssets` scans `.css`/`.scss`/`.less` under `vtt-react/src` for relative `url(...public/...)` paths (currently `parchment_bg.png`, `mythril-preview.jpg`, `nordhalla-preview.jpg`) and stages them into both `fast-public/` and `stage/vtt-react/public/`, failing fast before Webpack if any CSS asset is missing.
3. **Content-Addressed Verified Bundle Reuse**
   - `computeBuildFingerprint` hashes `vtt-react/src/**`, client build/config files (`package.json`, `package-lock.json`, `craco.config.js`, `babel.config.js`, `.env*`), staged `public/` inputs (`index.html`, `data/*.json`, CSS assets), and build env/toolchain versions.
   - Verified builds are promoted atomically (`BUNDLE_VERIFIED.json`) and reused (`--reuse-only` supported) until any source, config, or relevant asset changes.
4. **Clear Failures on Interrupted Builds & Stuck Cleanup**
   - Detached build polling catches process termination without `build.exit` and Windows interruption exit codes (`1073807364`, `0xC000013A`, `0xC0000409`) -> cleans partial `.tmp` dirs and exits non-zero (`BUILD_INTERRUPTED`).
   - Guarded cleanup enforces bounded timeouts on context/browser/backend/static close, checks exact spawned `browserPid`, kills only that PID tree if stuck, and reports `CLEANUP_FAILURE`.

## Options

- `--source <dir>`: Read-only source repo or X04 stage root (defaults to repo root).
- `--stage <dir>`: Isolated stage workspace (`D:\AppData\Temp\opencode\x04-playtest-work\<hash>\stage`).
- `--cache-dir <dir>`: Shared verified bundle + isolated Webpack/Babel cache (`D:\AppData\Temp\opencode\x04-playtest-cache`).
- `--output <dir>`: Output directory for `report.json`, `REPORT.md`, and journey screenshots.
- `--journeys <list>`: `combat,wizard,laws` (default), `all`, `none`, or comma-separated subset.
- `--reuse-only`: Exit `2` (`CACHE_MISS`) with changed-file diff if no verified bundle matches.
- `--force-rebuild`: Ignore cached bundle and run detached `craco build`.
- `--cleanup-timeout-ms <ms>`: Guarded teardown timeout (default `8000`).

## Unit & Failure-Mode Tests

```powershell
node --test tools/x04-playtest/x04-playtest.test.cjs
```
