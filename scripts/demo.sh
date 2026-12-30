#!/usr/bin/env bash
# One-command demo on Stellar testnet. Runs the same panic on two lending
# pools: one without Lifeline, one with it.
# Needs: Rust with the wasm32v1-none target, Stellar CLI 30.x, bash 4.4+, openssl.
# The pools are Blend's real, unmodified code (vendor/blend).
# USDC, XLM, the price feeds and the insurance are test stand-ins.
set -euo pipefail
shopt -s inherit_errexit   # needs bash 4.4+. On macOS: brew install bash
cd "$(dirname "$0")/.."
NET=testnet
WASM=target/wasm32v1-none/release
OUT=docs/evidence.md
PEOPLE="council builder feed1 feed2 sponsor asha ben chen dev fay"
NOTICE=10               # seconds. Real use would be days.

# Demo keys live in this folder (ignored by git), so the script can never
# overwrite keys you already have in your own Stellar config.
export XDG_CONFIG_HOME="$PWD/.demo-keys"
mkdir -p "$XDG_CONFIG_HOME" docs
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
addr() { cat "$TMP/addr.$1"; }
usd()  { echo "${1}0000000"; }
show() { awk -v n="$1" 'BEGIN { printf "%.2f", n / 10000000 }'; }
# The public testnet node is sometimes too busy to answer. `patient` tries again,
# but only if the log shows nothing was sent, so no step can happen twice.
BUSY='Account not found|queue full|retry later|429|502|503|504|timed? ?out|connection|error sending request'
patient() { local log=$1 try; shift
  for try in 1 2 3 4 5 6; do
    if "$@" 2>"$log"; then return 0; fi
    if grep -q 'Sending transaction' "$log" || ! grep -qiE "$BUSY" "$log"; then break; fi
    sleep $((try * 2))
  done
  cat "$log" >&2; return 1; }
# call <signer> <contract> <function> [args...]   prints the result
call() { local who=$1 id=$2 out; shift 2
  out=$(patient "$TMP/log.$who" stellar contract invoke --id "$id" --source "$who" --network $NET --send=yes -- "$@") || return 1
  tr -d '"\r' <<<"$out"; }
# Hash of the last transaction this person sent.
hash() { grep -oE '\b[0-9a-f]{64}\b' "$TMP/log.$1" | tail -1; }
# deploy <signer> <wasm> [constructor args...]
deploy() { local who=$1 w=$2; shift 2
  patient "$TMP/log.$who" stellar contract deploy --wasm "$w" --source "$who" --network $NET -- "$@" | tr -d '\r'; }
# act <who> <pool> <requests json>
act() { call "$1" "$2" submit --from "$(addr "$1")" --spender "$(addr "$1")" --to "$(addr "$1")" --requests "$3" >/dev/null; }
# req <kind> <asset> <amount>   0 deposit, 1 withdraw, 2 collateral, 4 borrow, 5 repay
req() { echo "{\"request_type\":$1,\"address\":\"$2\",\"amount\":\"$3\"}"; }

# Steps that don't depend on each other run side by side, each with its own
# signer. bg <name> <command...>, then `join` waits and stops on any failure.
JOBS=()
bg()   { local n=$1; shift; "$@" >"$TMP/$n" & JOBS+=("$!:$n"); }
join() { local j bad=0
  for j in "${JOBS[@]}"; do wait "${j%%:*}" || { echo "Step failed: ${j#*:}" >&2; bad=1; }; done
  JOBS=(); return $bad; }
got()  { cat "$TMP/$1"; }

say "1. Build"
stellar contract build >"$TMP/build" 2>&1 || { cat "$TMP/build"; exit 1; }
ls $WASM/*.wasm

say "2. Fresh demo accounts"
new_key() { stellar keys generate "$1" --network $NET --fund --overwrite >/dev/null 2>"$TMP/log.$1" || { cat "$TMP/log.$1" >&2; return 1; }
  stellar keys address "$1" | tr -d '\r' >"$TMP/addr.$1"
  # Friendbot sometimes drops a request. Make sure the account is really there.
  local try; for try in 1 2 3 4 5 6; do
    curl -sfo /dev/null "https://horizon-testnet.stellar.org/accounts/$(addr "$1")" && return 0
    sleep $((try * 2)); stellar keys fund "$1" --network $NET >/dev/null 2>&1
  done
  echo "Friendbot didn't fund $1." >&2; return 1; }
for p in $PEOPLE; do bg "key.$p" new_key "$p"; done; join
BOSS=$(addr council)

say "3. Test money, two price feeds, stand-in insurance and Blend's pool code"
bg usdc   deploy council $WASM/demo_token.wasm --admin "$BOSS" --name "Test USDC" --symbol USDC
bg feed   deploy sponsor $WASM/demo_oracle.wasm --admin "$(addr feed1)" --decimals 7
bg ins    deploy fay $WASM/demo_insurance.wasm --admin "$BOSS"
bg pool   patient "$TMP/log.builder" stellar contract upload --wasm vendor/blend/pool.wasm --source builder --network $NET
join
bg xlm    deploy sponsor $WASM/demo_token.wasm --admin "$(addr feed2)" --name "Test XLM" --symbol TXLM
bg second deploy fay $WASM/demo_oracle.wasm --admin "$(addr feed2)" --decimals 7
join
USDC=$(got usdc); XLM=$(got xlm); FEED=$(got feed); SECOND=$(got second); INS=$(got ins)
POOL_HASH=$(got pool | tr -d '\r')

prices() { # <signer> <feed>
  call "$1" "$2" set_price --asset "$USDC" --price 10000000
  call "$1" "$2" set_price --asset "$XLM"  --price 3000000; }
second_feed() { prices feed2 "$SECOND"; call feed2 "$XLM" mint --to "$(addr dev)" --amount "$(usd 10000000)"; }

say "4. Blend's real pool factory, and two identical pools"
FACTORY=$(deploy builder vendor/blend/pool_factory.wasm --pool_init_meta \
  "{\"backstop\":\"$INS\",\"blnd_id\":\"$XLM\",\"pool_hash\":\"$POOL_HASH\"}")
RC='{"index":0,"decimals":7,"c_factor":7500000,"l_factor":9500000,"util":8000000,"max_util":9000000,"r_base":100000,"r_one":400000,"r_two":1200000,"r_three":5000000,"reactivity":20,"supply_cap":"1000000000000000","enabled":true}'
make_pool() { # <signer and admin> <name>
  local p a
  p=$(call "$1" "$FACTORY" deploy --admin "$(addr "$1")" --name "$2" --salt "$(openssl rand -hex 32)" \
      --oracle "$FEED" --backstop_take_rate 1000000 --max_positions 4 --min_collateral 0)
  for a in "$USDC" "$XLM"; do
    call "$1" "$p" queue_set_reserve --asset "$a" --metadata "$RC" >/dev/null
    call "$1" "$p" set_reserve --asset "$a" >/dev/null
  done
  call "$1" "$p" set_status --pool_status 3 >/dev/null
  call "$1" "$p" update_status >/dev/null
  echo "$p"; }
mints() {
  local row
  for row in "fay 500000" "sponsor 35000" "asha 180000" "ben 220000" "chen 1600000" "dev 300000"; do set -- $row
    call council "$USDC" mint --to "$(addr "$1")" --amount "$(usd "$2")"
  done; }
bg mints  mints
bg prices prices feed1 "$FEED"
bg second_feed second_feed
bg life   deploy ben $WASM/lifeline.wasm --council "$BOSS" --cash "$USDC" --factory "$FACTORY" --notice_secs $NOTICE
bg bare  make_pool builder "No Lifeline"
bg safe  make_pool sponsor "With Lifeline"
join
BARE=$(got bare); SAFE=$(got safe); LIFE=$(got life)
echo "without=$BARE"; echo "with=$SAFE"

say "5. People deposit. Fay funds Lifeline with 500,000. The second pool joins."
# In each pool Asha puts in 90k, Ben 110k and Chen 800k. Dev borrows 900k against XLM.
both() { local p; for p in "$BARE" "$SAFE"; do act "$1" "$p" "[$2]"; done; }
TERMS="{\"limit\":\"$(usd 250000)\",\"pledge\":\"$(usd 25000)\",\"trigger_pct\":\"9500000\",\"target_pct\":\"9200000\",\"standby_bps\":100,\"use_bps\":500,\"max_gap_bps\":300,\"max_price_age\":3600,\"term_secs\":86400}"
enrol() {
  call council "$LIFE" invite --pool "$SAFE" --sponsor "$(addr sponsor)" --insurance "$INS" --second_feed "$SECOND" --terms "$TERMS"
  call sponsor "$LIFE" join --pool "$SAFE" --terms "$TERMS" --fees "$(usd 10000)"
  date +%s >"$TMP/joined"; }
bg asha  both asha "$(req 0 "$USDC" "$(usd 90000)")"
bg ben   both ben  "$(req 0 "$USDC" "$(usd 110000)")"
bg chen  both chen "$(req 0 "$USDC" "$(usd 800000)")"
bg fund  call fay "$LIFE" deposit --from "$(addr fay)" --amount "$(usd 500000)" --min_shares 0
bg enrol enrol
join
TX_JOIN=$(hash sponsor)
both dev "$(req 2 "$XLM" "$(usd 5000000)"),$(req 4 "$USDC" "$(usd 900000)")"
LEFT=$(( $(got joined) + NOTICE * 2 + 10 - $(date +%s) ))
[ $LEFT -le 0 ] || { echo "Waiting $LEFT seconds for the member to become active..."; sleep $LEFT; }
HEALTH=$(call council "$LIFE" health --pool "$SAFE")
echo "Health: $HEALTH   (0 means ready to help)"
[ "$HEALTH" = 0 ] || { echo "PROBLEM: the member should be ready"; exit 1; }

say "6. Panic on the pool WITHOUT Lifeline"
act asha "$BARE" "[$(req 1 "$USDC" "$(usd 90000)")]"; echo "Asha got out."
if act ben "$BARE" "[$(req 1 "$USDC" "$(usd 110000)")]" 2>"$TMP/ben"; then
  echo "PROBLEM: Ben should have been stuck"; exit 1
fi
# 1207 is Blend saying the pool would be more than 100% lent out.
grep -q 'Error(Contract, #1207)' "$TMP/ben" || { echo "PROBLEM: refused for the wrong reason"; cat "$TMP/ben"; exit 1; }
echo "Ben is stuck. Blend refused the withdrawal (error 1207)."

say "7. The same panic WITH Lifeline"
act asha "$SAFE" "[$(req 1 "$USDC" "$(usd 90000)")]"; echo "Asha got out."
BEFORE=$(call ben "$USDC" balance --id "$(addr ben)")
ADDED=$(call ben "$LIFE" withdraw_with_help --user "$(addr ben)" --pool "$SAFE" --amount "$(usd 110000)")
TX_HELP=$(hash ben)
AFTER=$(call ben "$USDC" balance --id "$(addr ben)")
echo "Ben got out with $(show $((AFTER - BEFORE))) USDC. Lifeline added $(show "$ADDED")."
[ $((AFTER - BEFORE)) = "$(usd 110000)" ] && [ "$ADDED" -gt 0 ] || { echo "PROBLEM: Ben wasn't paid in full by Lifeline"; exit 1; }

say "8. A faked price. Lifeline must refuse to add more money."
call feed1 "$FEED" set_price --asset "$XLM" --price 300000000 >/dev/null
TX_FAKE=$(hash feed1)
HEALTH=$(call council "$LIFE" health --pool "$SAFE")
echo "Health: $HEALTH   (8 means the price feeds disagree)"
[ "$HEALTH" = 8 ] || { echo "PROBLEM: the faked price wasn't noticed"; exit 1; }
if call chen "$LIFE" withdraw_with_help --user "$(addr chen)" --pool "$SAFE" --amount "$(usd 100000)" >/dev/null 2>"$TMP/chen"; then
  echo "PROBLEM: Lifeline paid into a pool with a faked price"; exit 1
fi
grep -q 'Error(Contract, #12)' "$TMP/chen" || { echo "PROBLEM: refused for the wrong reason"; cat "$TMP/chen"; exit 1; }
echo "Refused, as it should be."
call feed1 "$FEED" set_price --asset "$XLM" --price 3000000 >/dev/null

say "9. Dev repays 300,000 and the money comes home"
act dev "$SAFE" "[$(req 5 "$USDC" "$(usd 300000)")]"; TX_REPAY=$(hash dev)
BACK=$(call council "$LIFE" recover --pool "$SAFE"); TX_BACK=$(hash council)
echo "Lifeline added $(show "$ADDED") and got back $(show "$BACK")."
[ "$BACK" -ge "$ADDED" ] || { echo "PROBLEM: the fund got back less than it put in"; exit 1; }
echo "Fund (cash, cautious total, full total, shares): $(call council "$LIFE" fund)"

C=https://stellar.expert/explorer/testnet/contract; T=https://stellar.expert/explorer/testnet/tx
cat > $OUT <<EOT
# Testnet evidence

Written by \`scripts/demo.sh\` on $(date -u +%FT%TZ).

| Contract | Link |
|---|---|
| Lifeline | $C/$LIFE |
| Pool with Lifeline (Blend code) | $C/$SAFE |
| Pool without Lifeline (Blend code) | $C/$BARE |
| Pool factory (Blend code) | $C/$FACTORY |
| Test USDC | $C/$USDC |

| Step | Transaction |
|---|---|
| The pool joins Lifeline | $T/$TX_JOIN |
| **Ben withdraws 110,000 with help** (Lifeline added $(show "$ADDED")) | $T/$TX_HELP |
| The price is faked | $T/$TX_FAKE |
| Dev repays 300,000 | $T/$TX_REPAY |
| The money comes home ($(show "$BACK")) | $T/$TX_BACK |

Refused withdrawals have no transaction: the network rejects them when they are
simulated, so nothing is sent.
EOT
say "Done. Links saved in $OUT"
