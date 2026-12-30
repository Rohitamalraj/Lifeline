#!/usr/bin/env bash
# Deploys the shared parts the website needs and saves their public IDs in
# web/src/deployed.json. Only needed after changing a contract.
set -euo pipefail
shopt -s inherit_errexit
cd "$(dirname "$0")/.."
NET=testnet
WASM=target/wasm32v1-none/release
export XDG_CONFIG_HOME="$PWD/.demo-keys"
mkdir -p "$XDG_CONFIG_HOME"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
run() { local n=$1; shift; "$@" >"$TMP/$n" & JOBS+=("$!:$n"); }
join() { local j bad=0; for j in "${JOBS[@]}"; do wait "${j%%:*}" || { echo "Failed: ${j#*:}" >&2; bad=1; }; done; JOBS=(); return $bad; }
got() { tr -d '\r' <"$TMP/$1"; }
JOBS=()

[ -n "${SKIP_BUILD:-}" ] || stellar contract build >"$TMP/build" 2>&1 || { cat "$TMP/build"; exit 1; }
# Separate signers, so uploads can go out side by side.
for s in web1 web2 web3 web4 web5; do run "k.$s" stellar keys generate "$s" --network $NET --fund --overwrite; done; join
BOSS=$(stellar keys address web1 | tr -d '\r')
# Reflector's feed of market prices on testnet. See https://reflector.network/docs
REFLECTOR=CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63
up()  { stellar contract upload --quiet --wasm "$2" --source "$1" --network $NET; }
new() { local s=$1 w=$2; shift 2; stellar contract deploy --quiet --wasm "$w" --source "$s" --network $NET -- "$@"; }

run oracle up web1 $WASM/demo_oracle.wasm
run life   up web2 $WASM/lifeline.wasm
run pool   up web3 vendor/blend/pool.wasm
run usdc   new web4 $WASM/demo_token.wasm --admin "$BOSS" --name "Test USDC" --symbol USDC
run ins    new web5 $WASM/demo_insurance.wasm --admin "$BOSS"
join
run xlm    new web4 $WASM/demo_token.wasm --admin "$BOSS" --name "Test XLM" --symbol TXLM
run fac    new web3 vendor/blend/pool_factory.wasm --pool_init_meta \
  "{\"backstop\":\"$(got ins)\",\"blnd_id\":\"$(got usdc)\",\"pool_hash\":\"$(got pool)\"}"
join
run real new web4 $WASM/reflector_feed.wasm --source $REFLECTOR --names "{\"$(got usdc)\":\"USDC\",\"$(got xlm)\":\"XLM\"}"
join
STAGE=$(new web1 $WASM/demo_stage.wasm --parts "{\"usdc\":\"$(got usdc)\",\"xlm\":\"$(got xlm)\",\"factory\":\"$(got fac)\",\"insurance\":\"$(got ins)\",\"real_feed\":\"$(got real)\",\"oracle_wasm\":\"$(got oracle)\",\"lifeline_wasm\":\"$(got life)\"}" | tr -d '\r')
for t in usdc xlm; do   # the stage hands out test money
  stellar contract invoke --quiet --id "$(got $t)" --source web1 --network $NET --send=yes -- set_admin --new_admin "$STAGE" >/dev/null
done
cat >web/src/deployed.json <<J
{
  "stage": "$STAGE",
  "usdc": "$(got usdc)",
  "prices": "$(got real)",
  "factory": "$(got fac)",
  "lifelineWasm": "$(got life)"
}
J
cat web/src/deployed.json
