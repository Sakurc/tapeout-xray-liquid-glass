# TapeOut X-Ray — liquid-glass draft

Draft redesign of the live [TapeOut X-Ray](https://sakurc.github.io/tapeout-xray/)
page using [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass)
(MIT) WebGL2 refraction components. **Draft only — not deployed; the live page
is unchanged.**

Same content, data and read-only logic as the original (ecosystem stats,
circuit/processor verifier with optional in-browser live RPC check, NAND gate
lab, DeWEB site index, 7-day activity, honesty notes). Only the visual and
interaction layer changed:

- `GlassCard` — section panels, stat cards, header pills
- `GlassTabs` — sticky section nav (lens travels to the section in view)
- `GlassButton` — verify / live check / refresh / example chips
- `GlassInput` — verifier reference field, DeWEB filter
- `Switch` (controls) — gate-lab inputs
- `GlassBadge` — flowing "DRAFT" badge by the title
- Aurora gradient + grid backdrop for the glass to refract

## Run

```sh
npm install
npm run dev      # develop
npm run build    # static dist/ (base './', serve over HTTP)
npm test         # logic parity tests vs the original verify-core
```

Snapshot data: `public/data/snapshot.json`, copied from the original repo
(2026-12-04 fetch). Live refresh and the on-chain check run from the visitor's
browser only, exactly as on the live page. No wallet, no transaction, no gas.

## Verify

- `npm test` — 5/5 (parse/range/gates/snapshot parity)
- `npm run build` — passes; `dist/` served locally and screenshot-checked
  (`screenshots/`)
