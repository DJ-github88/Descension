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
- `--journeys <list>`: `combat,wizard,laws` (default), `fight-ui`, `creature`, `all`, `none`, or comma-separated subset.
- `--reuse-only`: Exit `2` (`CACHE_MISS`) with changed-file diff if no verified bundle matches.
- `--force-rebuild`: Ignore cached bundle and run detached `craco build`.
- `--cleanup-timeout-ms <ms>`: Guarded teardown timeout (default `30000`).
- `--build-timeout-ms <ms>`: Detached `craco build` timeout (default `2700000`).

## Measured Comparison (X04 Candidate `f2e5080e`)

Measured against isolated X04 candidate `x04-b38-b39-20261130` (`f2e5080e61d98663f81000e04fa2207c041555e3`) on Windows (`D:` SMR HDD `WDC WD20EZBX-00AYRA0`):

| Phase / Run | Baseline X04 Stages | New Tool (`tools/x04-playtest`) | Notes |
|---|---|---|---|
| Public folder staged | `9,079` files / `1,703,217,794` B (`1,624.3 MiB`) | `22` files / `4.77–4.86 MB` (`3` CSS assets + `4` `data/*.json`) | `copyPublicFolder`: `0.03s–5.89s` (cold/warm), `0.00s` (reuse) |
| Run 1 cold build (`run1-cold`, `665339bd`) | `227.9s–830.3s` (`build` btime -> `index.html`); `1,160.7s` on `x04-b38-b39`; `468.6s` lost to `1073807364` | `emptyDir: 1ms`, `copyPublic: 30ms`, `webpack: 1214.56s`, `webpackCacheClose: 1049.68s`, `wallBuild: 2579.56s` | One-time persistent `.pack` cache flush under concurrent `D:` SMR HDD I/O; `combat` PASS (`57.64s` setup / `49.53s` run / `0.29s` cleanup) |
| Warm rebuild after edit (`run2-repeat`, `73a25d36` on `rules.json`) | Full rebuild (`227.9s–1,160.7s`) | `emptyDir: 27ms`, `copyPublic: 71ms`, **`webpack: 74.53s`**, `wallBuild: 80.76s` | ~16x faster Webpack / ~32x faster wall build vs cold; `combat` PASS (`28.20s`/`35.23s`), `wizard` PASS (`22.92s`/`301.80s`) |
| Warm rebuild after source edit (`run3b-rebuilt`, `270f3dc9` on `RulesPage.jsx`) | Full rebuild | `emptyDir: 710ms`, `copyPublic: 5894ms`, **`webpack: 72.80s`**, `webpackCacheClose: 92.39s`, `wallBuild: 306.12s` | `laws` PASS (`6.31s`/`24.48s`); caught `8000ms` timeout `CLEANUP_FAILURE` -> fixed via `resolveBrowserPid` + `30000ms` default |
| Repeat reuse on ONE verified bundle (`run2-reuse-pass`, `73a25d36`) | No bundle reuse | `bundle.reused: true`, `emptyDir: 0s`, `copyPublic: 0s`, **`webpack: 0s`**, **`wallBuild: 0s`**, `bundleVerify: 2.61s`, `httpVerify: 0.09s` | All 3 default journeys PASS on `main.5eb235dc.js` (`d1db162a...`): `combat` (`59.68s`/`49.04s`), `wizard` (`23.16s`/`260.14s`), `laws` (`0.55s`/`20.27s`); `cleanup: 1.27s` (`stuck: false`) |
| Source-edit invalidation (`run3a-invalidated-check` + `--reuse-only`) | Manual tracking | Exit `2` (`CACHE_MISS`), `73a25d36` -> `270f3dc9`, diff: `modified: vtt-react/src/components/rules/RulesPage.jsx` (`58.26s` total) | Proves any `vtt-react/src`, config, or staged asset edit invalidates reuse cleanly |
| Post-edit `laws` reuse + PID cleanup (`run3b-rebuilt-pass`, `689a5add`) | — | `bundle.reused: true`, `stagePrep: 1.00s`, `publicStaging: 0.55s`, `webpack: 0s`, `laws`: `0.20s`/`21.75s`, **`cleanup: 0.76s` (`browserPid: 13428`)**, **`total: 27.15s`** | Uncontended repeat verification exits `0` in `27.15s` with exact spawned `browserPid` tracking |

> **Storage Note:** `D:` on this host is a SATA SMR HDD (`WDC WD20EZBX-00AYRA0`), while `C:` (`KINGSTON SV300S37A240G`) and `E:` (`WD_BLACK SN770 1TB` NVMe) are SSDs. When running concurrent verification waves, passing `--stage` and `--cache-dir` on an SSD (e.g., `E:\...`) avoids `D:` SMR HDD random-I/O queuing stalls during mirror/fingerprint/`.pack` cache writes.

## Unit & Failure-Mode Tests

```powershell
node --test tools/x04-playtest/x04-playtest.test.cjs
```
