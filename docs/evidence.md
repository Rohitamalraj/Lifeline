# Testnet evidence

Written by `scripts/demo.sh` on 2026-12-30T22:48:08Z.

| Contract | Link |
|---|---|
| Lifeline | https://stellar.expert/explorer/testnet/contract/CDYDL6HLUGOYALO72XXNSFVA7PVZLOEEOSBV3OUELU2AQN6QY5VXMBRF |
| Pool with Lifeline (Blend code) | https://stellar.expert/explorer/testnet/contract/CC5OV4PUXXVACHCPJBFQEDD4IGXCNW6ITSNGIJFS4BDLZWSOVYKBE7IJ |
| Pool without Lifeline (Blend code) | https://stellar.expert/explorer/testnet/contract/CC6B34SQLJR5KQ6PK5UMXWEHHQBL4NARLI5GUG4YBBT6EPARDCUKR5XG |
| Pool factory (Blend code) | https://stellar.expert/explorer/testnet/contract/CDQ7PFLJRNVFLHB5AOHOQVB3M63N5UU3233THMJQUIFTPWNXQKFIDJXY |
| Test USDC | https://stellar.expert/explorer/testnet/contract/CDA4LDNTREFUMBSMALK67X6HSKZDXASKYXCSZXZ7GHOKUVAF23LG6HSV |

| Step | Transaction |
|---|---|
| The pool joins Lifeline | https://stellar.expert/explorer/testnet/tx/e126ca364590ac0f700c91172e73764e0dfa807944c9f8850a3199e7b9a10640 |
| **Ben withdraws 110,000 with help** (Lifeline added 178260.96) | https://stellar.expert/explorer/testnet/tx/deeadc1e40a1759c81e8641a066491844c1f696f748628fb41a7a205851dde12 |
| The price is faked | https://stellar.expert/explorer/testnet/tx/9e43579fbd69ca822d18f34fc8b388c5dc1799d4c76efe775b0fa2ed971a3ca1 |
| Dev repays 300,000 | https://stellar.expert/explorer/testnet/tx/474342130a686147c9f40bdf8b35799c6022eb9a2f801ca7b6be1113abd3259c |
| The money comes home (178261.00) | https://stellar.expert/explorer/testnet/tx/b86022063d2f639e4932a5961d7eea929390f569409bfb3561f2439b60a8969e |

Refused withdrawals have no transaction: the network rejects them when they are
simulated, so nothing is sent.
