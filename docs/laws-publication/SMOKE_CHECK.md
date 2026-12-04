# X04 Laws Packaging — Build-Owner Smoke Check

**Target:** `1eae02ea25e07b7d247941e85824737e7efcceb4` (`x04-candidate-20261201`).

The patch adds `vtt-react/public/data/rules.json` as a tracked file. No generation step is required; a clean checkout now contains the approved Laws data on the normal `/data/rules.json` path.

## Apply

```bash
git apply --check laws-prism-rulebook-x04-1eae02e.patch
git apply laws-prism-rulebook-x04-1eae02e.patch
git ls-files vtt-react/public/data/rules.json   # must print the path
npm --prefix vtt-react run build                # or the normal X04 build command
```

## Smoke check

1. **First Session opens:** `/codex/getting-started/quick-start` shows **First Session Walkthrough**, **Branvig**, and **Ash-Stalker**.
2. **Search finds damage order:** open Laws search (the search button in the Laws header; `Ctrl+K` also raises the app-wide quick switcher), search `damage order of operations flat DR`, open the **Combat → Attacks & Damage** result, and confirm `Equipment DR → Flat DR → Typed Resistance → Temp HP → Base HP`.
3. **Search finds class resources:** search `Hunter Flow`, choose the **Magic System** result, and confirm the **Hunter Flow** worked loop under `#signed-playable-class-loops`.
4. **Direct link survives reload:** open `/codex/combat-system/attacks-damage#damage-order-of-operations`, reload, and confirm the URL keeps the hash and the section is in view with the copy-link button.

Optional focused regression:

```bash
npm --prefix vtt-react test -- --watchAll=false --runInBand \
  src/components/rules/__tests__/PrismRulebookLaws.test.jsx \
  src/components/rules/__tests__/FirstTableLawsRendered.test.jsx
```
