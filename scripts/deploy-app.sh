#!/usr/bin/env bash
# Deploys the shared testnet market the app uses, and saves its public IDs in
# web/src/market.json. Only needed after changing a contract.
set -euo pipefail
shopt -s inherit_errexit
cd "$(dirname "$0")/.."
NET=testnet
WASM=target/wasm32v1-none/release
export XDG_CONFIG_HOME="$PWD/.demo-keys"
mkdir -p "$XDG_CONFIG_HOME"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
run() { local n=$1; shift; "$@" >"$TMP/$n" 2>"$TMP/$n.err" & JOBS+=("$!:$n"); }
join() { local j bad=0; for j in "${JOBS[@]}"; do wait "${j%%:*}" || { echo "Failed: ${j#*:}" >&2; tail -5 "$TMP/${j#*:}.err" >&2; bad=1; }; done; JOBS=(); return $bad; }
got() { tr -d '\r"\n' <"$TMP/$1"; }
JOBS=()
step() { echo "[$SECONDS s] $*"; }

[ -n "${SKIP_BUILD:-}" ] || stellar contract build >"$TMP/build" 2>&1 || { cat "$TMP/build"; exit 1; }
# Separate signers, so these can go out side by side.
for s in app1 app2 app3 app4; do run "k.$s" stellar keys generate "$s" --network $NET --fund --overwrite; done; join
BOSS=$(stellar keys address app1 | tr -d '\r')
new()  { local s=$1 w=$2; shift 2; stellar contract deploy --quiet --wasm "$w" --source "$s" --network $NET -- "$@"; }
call() { local s=$1 id=$2; shift 2; stellar contract invoke --quiet --id "$id" --source "$s" --network $NET --send=yes -- "$@"; }
ONE=0000000
# Reflector's feed of market prices on testnet. See https://reflector.network/docs
REFLECTOR=CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63

step "Tokens, price feeds, insurance and Blend's code"
run usdc  new app1 $WASM/demo_token.wasm --admin "$BOSS" --name "Test USDC" --symbol USDC
run feed  new app2 $WASM/demo_oracle.wasm --admin "$BOSS" --decimals 14
run ins   new app3 $WASM/demo_insurance.wasm --admin "$BOSS"
run pool  stellar contract upload --quiet --wasm vendor/blend/pool.wasm --source app4 --network $NET
join
run xlm   new app1 $WASM/demo_token.wasm --admin "$BOSS" --name "Test XLM" --symbol TXLM
run fac   new app3 vendor/blend/pool_factory.wasm --pool_init_meta \
  "{\"backstop\":\"$(got ins)\",\"blnd_id\":\"$(got usdc)\",\"pool_hash\":\"$(got pool)\"}"
join

step "Real prices, the market, the joining desk and Lifeline"
run real new app4 $WASM/reflector_feed.wasm --source $REFLECTOR --names "{\"$(got usdc)\":\"USDC\",\"$(got xlm)\":\"XLM\"}"; join
run market new app2 $WASM/demo_market.wasm --parts "{\"usdc\":\"$(got usdc)\",\"xlm\":\"$(got xlm)\",\"factory\":\"$(got fac)\",\"feed\":\"$(got feed)\"}"
run desk   new app3 $WASM/desk.wasm --rules "{\"founder\":\"$BOSS\",\"cash\":\"$(got usdc)\",\"feed\":\"$(got feed)\",\"second_feed\":\"$(got real)\",\"insurance\":\"$(got ins)\",\"min_limit\":\"1000$ONE\",\"max_limit\":\"100000$ONE\",\"stay_secs\":172800,\"open_limit\":\"400000$ONE\",\"min_saved\":\"100000$ONE\"}"
join
# Leaving the fund takes 10 minutes here, so people can try it. Real use would be days.
run life   new app4 $WASM/lifeline.wasm --council "$(got desk)" --cash "$(got usdc)" --factory "$(got fac)" --notice_secs 300
join
# The pools' own feed passes Reflector's prices on.
call app1 "$(got feed)" follow --source "$(got real)" >/dev/null
call app1 "$(got desk)" open --lifeline "$(got life)" >/dev/null
call app1 "$(got usdc)" mint --to "$BOSS" --amount 1100000$ONE >/dev/null
call app1 "$(got life)" deposit --from "$BOSS" --amount 1000000$ONE --min_shares 0 >/dev/null
for t in usdc xlm; do call app1 "$(got $t)" set_admin --new_admin "$(got market)" >/dev/null; done

step "Three pools"
i=0; for n in Harbour Meadow Summit; do
  call app1 "$(got market)" create --owner "$BOSS" --name $n >"$TMP/p$i"; i=$((i+1))
done
for i in 0 1 2; do run "open$i" call "app$((i+2))" "$(got market)" open --pool "$(got p$i)"; done; join
step "Harbour's owner pays for cover. Meadow is open to its savers. Summit has nothing."
call app1 "$(got desk)" apply --sponsor "$BOSS" --pool "$(got p0)" --limit 100000$ONE >"$TMP/terms"
call app1 "$(got life)" join --pool "$(got p0)" --terms "$(tr -d '\r\n' <"$TMP/terms")" --fees 5000$ONE >/dev/null
call app1 "$(got desk)" offer --caller "$BOSS" --pool "$(got p1)" >/dev/null
cat >web/src/market.json <<J
{
  "market": "$(got market)",
  "desk": "$(got desk)",
  "lifeline": "$(got life)",
  "usdc": "$(got usdc)",
  "xlm": "$(got xlm)",
  "factory": "$(got fac)",
  "prices": "$(got real)"
}
J
step "Done"; cat web/src/market.json
