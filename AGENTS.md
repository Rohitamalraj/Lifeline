# Working on Lifeline

## Run it

```bash
cd web && npm ci && npm run dev    # the website, on Stellar testnet
cargo test                         # contract tests
cd web && npm run e2e:app          # every action in the app on testnet, checked
cd web && npm run e2e              # the front page's bank run on testnet, checked
cd web && npm run judge            # 13 claims tested on testnet, with links
cd web && npm run bot              # the rescue bot. --once for one round, --dry to do nothing
bash scripts/demo.sh                  # everything from scratch on testnet
```

No environment variables or secrets are needed. The bot can take `TELEGRAM_TOKEN`, `TELEGRAM_CHAT` and `BOT_SECRET`. Accounts are throwaway and funded by Friendbot.

## Layout

| Path | What |
|---|---|
| `contracts/lifeline/src/lib.rs` | The product |
| `contracts/lifeline/src/outside.rs` | Types and calls for Blend and SEP-40 price feeds |
| `contracts/lifeline/src/test.rs` | Tests, using `vendor/blend/*.wasm` |
| `contracts/desk/` | Lifeline's council as fixed rules: pools apply, nobody approves by hand |
| `contracts/reflector-feed/` | Lets Lifeline and Blend read Reflector's prices by token address |
| `contracts/demo-market/` | The app's faucet, its shared pools and the crowd in them. Not part of the product. |
| `contracts/demo-*` | Stand-ins and the website's stage. Not part of the product. |
| `web/src/app/` | Next.js page, fonts and all styles |
| `web/src/components/` | The page. `Site.tsx` has the copy, `motion.ts` all scroll and intro motion |
| `web/src/components/pool3d.ts` | The 3D pool, coins and life ring. One renderer draws every view. `Scene.tsx` holds the shots |
| `web/src/components/app/` | The app under `/app`. `account.tsx` runs every action, `ui.tsx` has the shared parts |
| `web/src/market.ts` | Everything the app does on-chain. No UI. |
| `web/src/judge.ts` | The claims check behind `npm run judge` and `/judge`. No UI. |
| `web/scripts/bot.ts` | The rescue bot |
| `web/src/live-pools.ts` | Reads Blend's real pools on the main network. Can't sign anything. |
| `web/src/useBankRun.ts` | Bank-run state for the page |
| `web/src/bank-run.ts` | Everything the site does on-chain. No UI. |
| `web/src/chain.ts` | Send and read helpers, with retries |
| `scripts/deploy-app.sh` | Redeploys the app's market and rewrites `web/src/market.json` |
| `scripts/deploy-web.sh` | Redeploys the site's contracts and rewrites `web/src/deployed.json` |

## Rules

- Amounts are integers with 7 decimals. `*_pct` values also use 7 decimals: 92% is `9200000`. Use `bigint` in TypeScript.
- Struct fields in `outside.rs` must match Blend v2 exactly, or decoding fails.
- `Terms` is declared in `lifeline`, `desk` and `demo-stage`. Change them together.
- A pool's stage says who pays: `Joined` means the owner covers everyone, `Open` means savers buy their own cover.
- Cash promised to savers (`promised`) must never be more than the cash on hand. Nothing else may spend it.
- After changing a contract, run `cargo test`, then both deploy scripts, then both `e2e` commands. New pools in the app get cover 10 minutes after a deploy.
- One contract call can only read a few pools before it hits the network's memory limit. `look` in `demo-market` is paged for that reason.
- The public testnet node is often busy. Only retry a step when nothing was sent.
- On Windows, use Git Bash or WSL. `.cargo/config.toml` has a linker flag that the GNU toolchain needs.
