# Campus Equipment Rental Escrow (CSE446)

Campus Gear is a local Web3 equipment rental dashboard. Solidity tracks listings, bookings, escrowed Wei, disputes, and withdrawals. Equipment photos, avatars, return proofs, and dispute evidence are pinned to IPFS through Pinata. The contract stores their CIDs. The dashboard uses MetaMask and Ethers.js v6.

## Team members and contributions

| Role | Member | Student ID | Contribution area |
| --- | --- | --- | --- |
| Smart Contract Engineer | Abir Saha | 23201199 | Smart contract registry, listings, exact-escrow state machine, 2% settlement & dispute math, Foundry unit/fuzz tests, and atomic deployment exporter |
| Frontend & IPFS Developer | Arefin Ahmed | 24301384 | Role-based forms and dashboards, availability/fee catalog filters, Pinata IPFS upload pipeline, CID validation, and gateway rendering |
| Web3 & Event Integrator | Hasib Ali Rishad | 23101389 | Repository architecture, MetaMask & Ethers.js v6 integration, transaction/error lifecycle, pull-payment & live event sync, Playwright multi-browser tests, and documentation |

[Contract interface](CONTRACT_INTERFACE.md) · [Team workflow](COLLABORATION.md)

## Run locally

Install [Foundry](https://getfoundry.sh/introduction/installation), Node.js 22 or newer, and [MetaMask](https://metamask.io/). Run these commands from the repository root.

```sh
forge install foundry-rs/forge-std@f3dae6e6ee381f25eb6a246f7da9b85c91a68219 --no-git
npm ci
cp frontend/config.example.js frontend/config.js
```

In Pinata, open **API Keys** and choose **New Key**. Enable `pinFileToIPFS` and `pinJSONToIPFS` and copy the complete value labeled **JWT** into `PINATA_JWT` in `frontend/config.js`. Leave `CONTRACT_ADDRESS` empty (`""`) so the dashboard automatically uses the exported address in `frontend/abi.js`. Copy the JWT from the key creation confirmation because Pinata shows it once. `frontend/config.js` is Git-ignored and served only by the localhost development server (`npm run dev` on `http://127.0.0.1:3000`; do not use VS Code Live Server, because `script/serve.mjs` serves Ethers.js v6 from `node_modules` at `/ethers.js`). Keep any CLI secrets in the ignored `.env` if you use them. Use demo images (`image/*` up to 10 MB for avatars and condition photos; `image/*` or `application/pdf` up to 10 MB for return proofs and dispute evidence) because the IPFS content and on-chain CIDs are public. [Pinata setup guide](https://docs.pinata.cloud/account-management/api-keys)

**Terminal 1 — local chain**

```sh
anvil --host 127.0.0.1 --port 8545 --chain-id 31337 --block-time 1
```

**Terminal 2 — test, deploy, export, and serve**

```sh
forge test --gas-report
forge script script/Deploy.s.sol:Deploy \
  --rpc-url http://127.0.0.1:8545 \
  --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 --unlocked --broadcast
npm run export:deployment
npm run dev
```

The sender is Anvil's default unlocked account 0 and becomes the Coordinator. The export command generates the contract address, chain ID, and ABI in `frontend/abi.js`. Run deploy and export again after starting a fresh Anvil chain. The verified local deployment was `0x5FbDB2315678afecb367f032d93F642f64180aa3` on chain 31337. Its deployment receipt used **1,439,388 gas**. Run `forge test --gas-report` for per-function figures.

**MetaMask and dashboard**

| Setting | Value |
| --- | --- |
| Network name | Anvil Localhost |
| RPC URL | `http://127.0.0.1:8545` |
| Chain ID | `31337` |
| Currency symbol | ETH |

Import the first three funded Anvil test accounts using the keys printed by Anvil. Use account 0 for Coordinator, account 1 for Owner, and account 2 for Borrower. Open [the dashboard](http://127.0.0.1:3000), select the local network, and connect MetaMask. For live sync, use two browser profiles with different active Anvil accounts and connect both to the same local node.

> **MetaMask nonce note:** Whenever you restart a fresh `anvil` chain, MetaMask may keep cached account nonces from the previous run. Clear them in **MetaMask → Settings → Advanced → Clear activity tab data** if a transaction fails with a nonce error.

## Escrow rules

- The Coordinator is the deployer and can resolve disputes and claim protocol fees. Other accounts register once and can be an owner or borrower in different bookings.
- Booking locks exactly the rental fee plus deposit. Pickup and cancellation require a time strictly before the pickup deadline. At or after the deadline, either party can expire a booking that was never picked up. Cancellation and expiry credit the full escrow to the borrower and free the listing.
- The borrower can report a late return while the booking is still in use. Owner approval credits the borrower the deposit, the Coordinator 2% of the fee rounded down in Wei, and the owner the balance of the fee.
- After a reported return, either party can open a dispute. The Coordinator can award the owner any amount from zero to the full deposit. For non-return, only the owner can open a dispute after the return deadline. Resolution awards the full deposit to the owner and keeps the listing unavailable.
- Each wallet withdraws its own credits in a separate `claimFunds()` transaction. The dashboard reads public view functions without sending transactions and resynchronizes listings, bookings, and balances on contract events.

## Grading demo (Checkpoints 1–5)

1. **Checkpoint 1 & 2 (Environment, Contract Deployment & Logic):** Show the running Anvil chain and 3 imported MetaMask accounts on Chain ID `31337`, the deployed contract address (`0x5FbDB2315678afecb367f032d93F642f64180aa3`), `frontend/abi.js`, and `forge test -vv --gas-report` (showing **1,439,388** deploy gas, Coordinator isolation, 1-Wei under/overpayment reverts, and 2% protocol fee tests).
2. **Checkpoint 3 (IPFS Metadata Pipeline):** Register both participant wallets with profile avatars, then list an item with a condition photo (`0.02 ETH` fee, `0.08 ETH` deposit). Open its IPFS details link and photo via the Pinata gateway, and demonstrate the client-side availability filter and rental fee sort.
3. **Checkpoint 4 (Escrow, Pull-Payment & Revert Proof):** Book with exact payment (`0.10 ETH`), confirm pickup, report return with proof, and approve return. Verify withdrawable balances (**0.0004 ETH** Coordinator, **0.0196 ETH** Owner, **0.08 ETH** Borrower) and claim each balance in a separate `claimFunds()` transaction. Prove wrong-payment and unauthorized-caller reverts against the live node:

```sh
# Wrong Wei payment (0.0999 ETH instead of 0.10 ETH) -> reverts with IncorrectPaymentAmount()
cast call 0x5FbDB2315678afecb367f032d93F642f64180aa3 \
  "bookEquipment(uint256,uint256,uint256)" 1 1999999999 2000003600 \
  --from 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC --value 0.0999ether \
  --rpc-url http://127.0.0.1:8545

# Unauthorized role call (Coordinator attempting to register) -> reverts with CoordinatorCannotParticipate()
cast call 0x5FbDB2315678afecb367f032d93F642f64180aa3 \
  "registerUser(string,string)" "Admin" "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi" \
  --from 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 \
  --rpc-url http://127.0.0.1:8545
```

4. **Checkpoint 5 (Dispute Arbitration & Live Two-Window Event Sync):** Book the item again, confirm pickup, report return, and open a post-return dispute with evidence. Resolve it as the Coordinator with a **0.03 ETH** owner deposit award and verify live updates in the second browser window **without reloading** (**0.0004 ETH** Coordinator, **0.0496 ETH** Owner, **0.05 ETH** Borrower). To demonstrate a live overdue non-return dispute (award locked read-only to full `0.08 ETH` deposit, listing remains `Unavailable`), advance Anvil time past `returnDeadline`:

```sh
cast rpc evm_increaseTime 7201 --rpc-url http://127.0.0.1:8545
cast rpc evm_mine --rpc-url http://127.0.0.1:8545
```

## Automated verification

```sh
forge fmt --check
forge test --gas-report
npm ci
npm run test:export
npx playwright install chromium
npm run test:browser
```

The browser suite starts its own Anvil node, deploys the compiled contract, and exercises real escrow transactions across separate Chromium sessions. Its wallet adapter implements the MetaMask provider interface, and its Pinata responses are mocked. A separate live check uploaded an image and its JSON to Pinata, stored the JSON CID in an Anvil listing, and rendered the image through the IPFS gateway. Use real MetaMask profiles and a local Pinata JWT for the presentation.

Catalog header photo by [Ahmadreza Rezaie on Unsplash](https://unsplash.com/photos/MDtSuHD6Hro).
