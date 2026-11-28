#!/usr/bin/env sh
# Builds one Solidity file of the SeeSign contracts to paste into the QoreChain
# dashboard Contract Auditor (dashboard.qorechain.io/audit, setting
# "Ethereum (EVM/Solidity)"). OpenZeppelin is imported, not inlined, so the
# auditor reviews our code rather than OpenZeppelin's.
#
#   script/audit-bundle.sh ../docs/audit/stage1-source.sol
set -eu
cd "$(dirname "$0")/.."
out="$1"
mkdir -p "$(dirname "$out")"
commit="$(git rev-parse --short HEAD)"
{
  echo "// SPDX-License-Identifier: MIT"
  echo "pragma solidity 0.8.28;"
  echo ""
  echo "// SeeSign Kit contracts, bundled for the QCAI Contract Auditor."
  echo "// Repository commit ${commit}: contracts/src/ClearSign.sol, SeeSignWallet.sol,"
  echo "// SeeSignFactory.sol and contracts/examples/MyEscrow.sol."
  echo "// Target: QoreChain qorechain-diana testnet (EVM chain id 9800). The precompiles at"
  echo "// 0x...0a01 (pqcVerify) and 0x...0a02 (pqcKeyStatus) verify ML-DSA-87 signatures."
  echo ""
  echo 'import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";'
  echo 'import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";'
  echo 'import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";'
  for f in src/ClearSign.sol src/SeeSignWallet.sol src/SeeSignFactory.sol examples/MyEscrow.sol; do
    echo ""
    echo "// ===================================================================== ${f}"
    grep -v -E '^(// SPDX-License-Identifier|pragma solidity|import )' "$f"
  done
} > "$out"
echo "wrote $out ($(wc -c < "$out" | tr -d ' ') bytes, commit ${commit})"
