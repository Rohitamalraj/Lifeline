# Testnet evidence

Written by `scripts/demo.sh` on 2026-12-27T17:48:19Z.

| Contract | Link |
|---|---|
| Lifeline | https://stellar.expert/explorer/testnet/contract/CB5NOQ7D4NLCCXQ5KOLOAM5QHHOAOY3IIGG7BQSFZZJNZQCQUKQIDQ3N |
| Pool with Lifeline (Blend code) | https://stellar.expert/explorer/testnet/contract/CCL4NPB6K6MSNKVMM3L4TKXFEYPMBAAMLMPVJWLVAVZF6VAUF4ESRXUO |
| Pool without Lifeline (Blend code) | https://stellar.expert/explorer/testnet/contract/CDWKB37CPYRBRYSFVZPQCZTBUNG43U37T6BDLDDB2FAI72OK7NO6RUQO |
| Pool factory (Blend code) | https://stellar.expert/explorer/testnet/contract/CDSELDJUWOL5MNNVNX4V3KFRWLNTFUXCUBGKMGHLXXM7F5NZBUGWCGOV |
| Test USDC | https://stellar.expert/explorer/testnet/contract/CB4OWWXGRVG4CZ3BVJPQIIIBG7P2YXPY2J4OPJVPPQEGSFQGZ4RFXUDD |

| Step | Transaction |
|---|---|
| The pool joins Lifeline | https://stellar.expert/explorer/testnet/tx/eaaf4f91101f21515ceca82a22a649ccc15ff011be15678715d8ecd58c3e1ced |
| **Ben withdraws 110,000 with help** (Lifeline added 178260.99) | https://stellar.expert/explorer/testnet/tx/833b81a5c627921203d3119c467e347a58b622c7caeca21218d8b356b423b6d7 |
| The price is faked | https://stellar.expert/explorer/testnet/tx/0f0b8b565c296fdfd09ff60cefe023e8e8f9dee27d1b209a5440c892cbd5c595 |
| Dev repays 300,000 | https://stellar.expert/explorer/testnet/tx/694c1ed9eb6cbad875b68e4484a1232be8a3c91765d6b2868e580138046f7fd3 |
| The money comes home (178261.05) | https://stellar.expert/explorer/testnet/tx/c73eea80c0dc893682d127d96f12d8c978e04b87c3070e8c799d4f5368a9cf0b |

Refused withdrawals have no transaction: the network rejects them when they are
simulated, so nothing is sent.
