# Testnet evidence

Written by `scripts/demo.sh` on 2026-12-27T20:36:32Z.

| Contract | Link |
|---|---|
| Lifeline | https://stellar.expert/explorer/testnet/contract/CAVLQHPCSFQIO4LX3YW46I3HQOQ6M3NZ6I52NDR7B4NAAX3X7EYEPDTH |
| Pool with Lifeline (Blend code) | https://stellar.expert/explorer/testnet/contract/CBNST6KWC6STLI56Y2W6LOEYQDGGXLI7TKWU3LRUT72I6HNL5XQQEJXT |
| Pool without Lifeline (Blend code) | https://stellar.expert/explorer/testnet/contract/CD3VCQYQ3Z4G4BZQJRCZI74NFIISDC5IJCFLVNA4PHN5EEOXYU3OCWMU |
| Pool factory (Blend code) | https://stellar.expert/explorer/testnet/contract/CCRGPNUWGQ2KEYWMB3VVPOWIWI7CN5DLQWDOWJ577BFK44WQN66FY3NB |
| Test USDC | https://stellar.expert/explorer/testnet/contract/CDBB6WX2YHOKCDF7KIEBTTFORRP7LFHNSF7D3ZH2C73QSSGTGRBRKUG6 |

| Step | Transaction |
|---|---|
| The pool joins Lifeline | https://stellar.expert/explorer/testnet/tx/c844bfa5b609fc92b7d8575fd903eb61ebb354382db12c5254191ac6955a187c |
| **Ben withdraws 110,000 with help** (Lifeline added 178260.96) | https://stellar.expert/explorer/testnet/tx/c83cdd32b3d41868e028c0ad5fccfae52669ac0ffa91eaaf40c12a25da40e79d |
| The price is faked | https://stellar.expert/explorer/testnet/tx/d07e4a94209698cf8f17f2ee2ab5500842cf26cb9186ec97d645e142e9f2c61f |
| Dev repays 300,000 | https://stellar.expert/explorer/testnet/tx/333b6d869f5f6eb3d19a3cf152ee32718770075b00ad82e0a01633c101f6b19e |
| The money comes home (178261.00) | https://stellar.expert/explorer/testnet/tx/7e9c592604776064c6503c98ec8ecaf67799ee2c3e96403a594ed774294f8f57 |

Refused withdrawals have no transaction: the network rejects them when they are
simulated, so nothing is sent.
