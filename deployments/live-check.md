Run 2026-11-29T02:37:40.627Z to 2026-11-29T02:44:02.441Z (UTC) on qorechain-diana. Owner and submitter: account B `0x7B4Be2cD435815335A29598c420A695203fd045c`, signing with its registered ML-DSA-87 key. Wallet `0xC958A93fbe841bA1Dbc9927BCB6370E2CF55f571`.

**24/24 steps passed. 6/6 sentences the contract wrote on chain matched the TypeScript renderer byte for byte.**

| Step | Expected | Observed | Transaction |
|---|---|---|---|
| ✅ create a wallet (factory, scoped window) (internal CREATE under a window scoped to the factory) | success | success | [0xb4545244…](https://explore.qore.network/tx/0xb45452449d77712b6424380d063d945af604417f134758a807f355173aa5941a) |
| ✅ UPGRADE: move an earlier wallet's funds into the new one (signed, relayed) (from 0x8224207F649C4A560c20c0a49b78584A657C0928) | success | success | [0xe0ca5f0b…](https://explore.qore.network/tx/0xe0ca5f0b29150d6c53049a75f2efb6c6f4790b1b8ac7ce4ee5a0128953cb68e5) |
| ✅ the new wallet received everything the earlier one held | 1200000000000000000 | 1200000000000000000 | - |
| ✅ SET_LIMIT 1 QOR per day (signed, relayed) | success | success | [0x4dd82acf…](https://explore.qore.network/tx/0x4dd82acf1cc1a0914ebc43882539dab40aaa87cb26a0ecbe7cec015d8f690401) |
| ✅ ADD_PAYEE @alice (signed, relayed) | success | success | [0xb8788e5a…](https://explore.qore.network/tx/0xb8788e5a50bd3c5dea4f66ad6a5bca3d8c3d3ada5f837a7512de0da4d07d6bf0) |
| ✅ ADD_PAYEE @bob (signed, relayed) | success | success | [0x721e143d…](https://explore.qore.network/tx/0x721e143d3f3a4c249adfabc3f12c21078719b698bb6dd9cc9e8801ebc6b29d3c) |
| ✅ bonus: finalise @alice before the timelock | Timelocked | Timelocked | [0x653a05b1…](https://explore.qore.network/tx/0x653a05b1bcbbe51ea36e716376091ec57ad4b98a1e0254e8aea66a90abc62426) |
| ✅ bonus: pay @alice while still pending | PayeeNotAllowed | PayeeNotAllowed | [0x5974b8bc…](https://explore.qore.network/tx/0x5974b8bc7ae68e729eb9f32f813df1f0ae120c4cd0fa571db703935ec353ec40) |
| ✅ drill 3: add a lookalike of @alice (validly signed) (same first 4 and last 4 hex digits as @alice: 0x7Cee5Ee55EE55Ee55Ee55Ee55eE55eE55ee56a83) | Lookalike | Lookalike | [0xc8bef1f1…](https://explore.qore.network/tx/0xc8bef1f1675af4c68eab844efcbaeb70d23990fa2162d4661445eed5d64db916) |
| ✅ drill 2: classical key adds an attacker payee (ECDSA signature) (sent by the owner's own secp256k1 address) | BadPqcSignature | BadPqcSignature | [0xad7072a1…](https://explore.qore.network/tx/0xad7072a1b1fb4e4c186219eff5a45ac1ebc5cddd3dcfdee36409be649771a0d0) |
| ✅ drill 2: classical key raises the limit to 100 QOR | LimitRaiseNeedsPq | LimitRaiseNeedsPq | [0xc9b4b196…](https://explore.qore.network/tx/0xc9b4b19658591c45a91c781a8c2592ddd21256cab1113b9d572688e54820b2e1) |
| ✅ drill 2: raise the limit with a forged 4,627-byte signature | BadPqcSignature | BadPqcSignature | [0xcce875bb…](https://explore.qore.network/tx/0xcce875bb93d78ec6004ed446b000d9a02f264cab4e1a98666756fb95d97e5bf2) |
| ✅ bonus: an expired intent (expiry one block ago) | Expired | Expired | [0xeeacc2b2…](https://explore.qore.network/tx/0xeeacc2b2d6c307eebf505601694d218d495f37cd235e1dfb395cb5472aa7fe49) |
| ✅ finalise @alice after the timelock (relayed) | success | success | [0x5dde454e…](https://explore.qore.network/tx/0x5dde454e9a106bf031e0c3939a9d106ac43f53b5e46cb1cdf53d0da59aa2faf9) |
| ✅ finalise @bob after the timelock (relayed) | success | success | [0xc4e48108…](https://explore.qore.network/tx/0xc4e48108d337a6827ac83790ec4c802724ac93cdc5f33b96fa5f0ff0be5fcfc6) |
| ✅ TRANSFER 0.05 QOR to @alice (signed, relayed) | success | success | [0xb8bfc892…](https://explore.qore.network/tx/0xb8bfc89205fd351730dc9b809a20266f68eef0e68f23c3901bccf3387bf50ac3) |
| ✅ @alice received exactly 0.05 QOR | 50000000000000000 | 50000000000000000 | - |
| ✅ drill 1: hacked screen submits 0.5 QOR to @bob with that signature (the user signed TRANSFER 0.05 QOR to @alice) | BadPqcSignature | BadPqcSignature | [0x8dc6e080…](https://explore.qore.network/tx/0x8dc6e08014299b9a2696436277a4ff5097a6da5fa9ea22c030dfe90842b90c8e) |
| ✅ drill 1: the same signature on the honest call goes through | success | success | [0x9d755a7c…](https://explore.qore.network/tx/0x9d755a7ca507495eb4e87a8f5b1525a0564b00d76aefa0fedfe9da377bbfd30f) |
| ✅ bonus: replay the first transfer | BadNonce | BadNonce | [0x52f93e03…](https://explore.qore.network/tx/0x52f93e031516e7a56c82d3b53cf876a68ffda6b5db40c13499744ffd23778b04) |
| ✅ drill 2: classical key moves funds (ECDSA signature) (sent by the owner's own secp256k1 address) | BadPqcSignature | BadPqcSignature | [0xc867fbb2…](https://explore.qore.network/tx/0xc867fbb207375e267073e6d132fe93ab3fcaf69d0e4ca97cbf1be534aa6c01ff) |
| ✅ drill 2: classical key removes @bob (a safety action) | success | success | [0x09446eec…](https://explore.qore.network/tx/0x09446eec43bbfbb49182a291ca9d144a16bd0d74712540f9a8983e4a21dee21c) |
| ✅ drill 2: that classical call moved no funds | 1100000000000000000 | 1100000000000000000 | - |
| ✅ MyEscrow: release with the buyer's ML-DSA-87 signature | success | success | [0xc5ebdec7…](https://explore.qore.network/tx/0xc5ebdec7429359ea3afc5524ae2bf633392b6f1acb9e60ca21e0151152d1aed6) |
