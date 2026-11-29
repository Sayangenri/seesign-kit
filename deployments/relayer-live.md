Relayer `0xcDa3F1Eef1b724aF1D9f7bb2eF23dA2d0D15BD8C` (`qor1ek3lrmh3kuj278vl0wew7g7695x3t0vv2sn38u`), 2026-11-29T03:07:35.897Z. **8/8 checks passed.**

| Step | Expected | HTTP | Result | Transaction |
|---|---|---|---|---|
| ✅ POST /wallets for the owner's QoreX account | 200 | 200 | wallet 0xDc1143d8DaE88e5F531fcFb5cE0CBE642DdBFd51 (created: true) | [0x2280758e…](https://explore.qore.network/tx/0x2280758eb59c7ccd8d2d9c425f41fdcbb4a8de73b14651a68c9550a567154af1) |
| ✅ signed ADD_PAYEE @carol, relayed | success | 200 | success | [0xdbff8b21…](https://explore.qore.network/tx/0xdbff8b216a4f7ca45bcc8fe2c2abc980c536eb0cbab63c4f32fa5ffd9f39152a) |
| ✅ tampered transfer (0.01 signed, 0.5 sent): refused, nothing sent | 422 BadPqcSignature | 422 | WOULD_REVERT BadPqcSignature | - |
| ✅ the same tampered transfer as a drill: on chain, reverted | reverted BadPqcSignature | 200 | reverted BadPqcSignature | [0x6ee777a9…](https://explore.qore.network/tx/0x6ee777a9c738e636b89d93f4d1e525327e848fe592adcc4f2531cf1812732b03) |
| ✅ the honest transfer with the same signature | success | 200 | success | [0x25d73dd3…](https://explore.qore.network/tx/0x25d73dd3e22268628fdbba791706b143e1977fe10518cb964b1e0407ffbf3f03) |
| ✅ finalise @carol before the timelock: refused, nothing sent | 422 Timelocked | 422 | WOULD_REVERT Timelocked | - |
| ✅ the same as a drill: on chain, reverted | reverted Timelocked | 200 | reverted Timelocked | [0x209e8633…](https://explore.qore.network/tx/0x209e86337da9c89cec6f2325837362e2f5c2a33c00481381117e0836b4b6bd13) |
| ✅ a wallet the factory did not create | 404 | 404 | UNKNOWN_WALLET | - |
