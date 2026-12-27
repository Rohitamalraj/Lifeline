# Working on Lifeline

## Run it

```bash
cd web && npm ci && npm run dev    # the website, on Stellar testnet
cargo test                         # contract tests
cd web && npm run e2e              # the website's flow on testnet, checked
bash scripts/demo.sh                  # everything from scratch on testnet
```

No environment variables or secrets are needed. Accounts are throwaway and funded by Friendbot.

## Layout

| Path | What |
|---|---|
| `contracts/lifeline/src/lib.rs` | The product |
| `contracts/lifeline/src/outside.rs` | Types and calls for Blend and SEP-40 price feeds |
| `contracts/lifeline/src/test.rs` | Tests, using `vendor/blend/*.wasm` |
| `contracts/demo-*` | Stand-ins and the website's stage. Not part of the product. |
| `web/src/app/` | Next.js page, fonts and all styles |
| `web/src/components/` | The page. `Site.tsx` has the copy, `motion.ts` all scroll and intro motion |
| `web/src/components/pool3d.ts` | The 3D pool, coins and life ring. One renderer draws every view. `Scene.tsx` holds the shots |
| `web/src/useBankRun.ts` | Bank-run state for the page |
| `web/src/bank-run.ts` | Everything the site does on-chain. No UI. |
| `web/src/chain.ts` | Send and read helpers, with retries |
| `scripts/deploy-web.sh` | Redeploys the site's contracts and rewrites `web/src/deployed.json` |

## Rules

- Amounts are integers with 7 decimals. `*_pct` values also use 7 decimals: 92% is `9200000`. Use `bigint` in TypeScript.
- Struct fields in `outside.rs` must match Blend v2 exactly, or decoding fails.
- `Terms` is declared in both `lifeline` and `demo-stage`. Change them together.
- After changing a contract, run `cargo test`, then `scripts/deploy-web.sh`, then `npm run e2e`.
- The public testnet node is often busy. Only retry a step when nothing was sent.
- On Windows, use Git Bash or WSL. `.cargo/config.toml` has a linker flag that the GNU toolchain needs.
