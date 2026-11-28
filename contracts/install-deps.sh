#!/usr/bin/env sh
# Installs the pinned Solidity dependencies into contracts/lib (gitignored).
# Used locally and in CI.
set -eu
cd "$(dirname "$0")"
forge install --no-git foundry-rs/forge-std@v1.17.0 OpenZeppelin/openzeppelin-contracts@v5.7.0
