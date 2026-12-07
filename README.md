# Campus Equipment Rental Escrow (CSE446)

Campus Gear is a local Web3 equipment rental dashboard. Solidity tracks listings, bookings, escrowed Wei, disputes, and withdrawals. Equipment photos, avatars, return proofs, and dispute evidence are pinned to IPFS through Pinata. The contract stores their CIDs. The dashboard uses MetaMask and Ethers.js v6.

## Team members and contributions

| Role | Member | Student ID | Contribution area |
| --- | --- | --- | --- |
| Smart Contract Engineer | Abir Saha | 23201199 | Registry, listings, escrow state machine, settlement, Foundry tests, and deployment export |
| Frontend & IPFS Developer | Pending team confirmation | Pending | Role-based forms and dashboards, catalog filters, Pinata uploads, and gateway rendering |
| Web3 & Event Integrator | Hasib Ali Rishad | Pending | Repository coordination, wallet and event integration, transaction feedback, and documentation |

[Contract interface](CONTRACT_INTERFACE.md) · [Team workflow](COLLABORATION.md)

## Run locally

Install [Foundry](https://getfoundry.sh/introduction/installation), Node.js 22 or newer, and [MetaMask](https://metamask.io/). Run these commands from the repository root.

```sh
forge install foundry-rs/forge-std@f3dae6e6ee381f25eb6a246f7da9b85c91a68219 --no-git
npm ci
cp frontend/config.example.js frontend/config.js
```

In Pinata, open **API Keys** and choose **New Key**. Enable `pinFileToIPFS` and `pinJSONToIPFS` and copy the complete value labeled **JWT** into `PINATA_JWT` in `frontend/config.js`. Copy it from the key creation confirmation. Pinata shows it once. That config is Git-ignored and served only by the localhost development server. Keep any CLI secrets in the ignored `.env` if you use them. The tracked files are examples. Use demo images and evidence you can publish because the IPFS content and on-chain CIDs are public. [Pinata setup guide](https://docs.pinata.cloud/account-management/api-keys)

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

The sender is Anvil's default unlocked account 0 and becomes the Coordinator. The export command generates the contract address, chain ID, and ABI in `frontend/abi.js`. Run deploy and export again after starting a fresh Anvil chain. The verified local deployment was `0x5FbDB2315678afecb367f032d93F642f64180aa3` on chain 31337. Its deployment receipt used **1,545,337 gas**. Run `forge test --gas-report` for per-function figures.

**MetaMask and dashboard**

| Setting | Value |
| --- | --- |
| Network name | Anvil Localhost |
| RPC URL | `http://127.0.0.1:8545` |
| Chain ID | `31337` |
| Currency symbol | ETH |

Import the first three funded Anvil test accounts using the keys printed by Anvil. Use account 0 for Coordinator, account 1 for Owner, and account 2 for Borrower. Open [the dashboard](http://127.0.0.1:3000), select the local network, and connect MetaMask. For live sync, use two browser profiles with different active Anvil accounts and connect both to the same local node.

## Escrow rules

- The Coordinator is the deployer and can resolve disputes and claim protocol fees. Other accounts register once and can be an owner or borrower in different bookings.
- Booking locks exactly the rental fee plus deposit. Pickup and cancellation require a time strictly before the pickup deadline. At or after the deadline, either party can expire a booking that was never picked up. Cancellation and expiry credit the full escrow to the borrower and free the listing.
- The borrower can report a late return while the booking is still in use. Owner approval credits the borrower the deposit, the Coordinator 2% of the fee rounded down in Wei, and the owner the balance of the fee.
- After a reported return, either party can open a dispute. The Coordinator can award the owner any amount from zero to the full deposit. For non-return, only the owner can open a dispute after the return deadline. Resolution awards the full deposit to the owner and keeps the listing unavailable.
- Each wallet withdraws its own credits in a separate `claimFunds()` transaction. The dashboard reads public view functions without sending transactions and resynchronizes listings, bookings, and balances on contract events.

## Grading demo

1. Show the Anvil chain and MetaMask accounts, the deployment address and ABI, and the Foundry gas report. Show the tests for Coordinator isolation and payment one Wei below and above the required total.
2. Register both participant wallets, then list an item with a photo. Open its IPFS details link and show the image loaded from its photo CID. Demonstrate the availability filter and fee sort.
3. List equipment for **0.02 ETH** with a **0.08 ETH** deposit. Book with **0.10 ETH**, confirm pickup, report return with proof, and approve. Check the Coordinator's **0.0004 ETH**, the owner's **0.0196 ETH**, and the borrower's **0.08 ETH** in withdrawable funds. Claim each balance separately.
4. Book the item again, report the return, and open a dispute with evidence. Resolve it as the Coordinator with a **0.03 ETH** owner deposit award. After claiming the previous credits, the new balances are **0.0004 ETH** for the Coordinator, **0.0496 ETH** for the owner, and **0.05 ETH** for the borrower. Show the second browser updating without a reload. Also demonstrate that a non-return dispute locks the award to the full deposit and keeps the equipment unavailable.

## Automated verification

```sh
forge fmt --check
forge test --gas-report
npm ci
npx playwright install chromium
npm run test:browser
```

The browser suite starts its own Anvil node, deploys the compiled contract, and exercises real escrow transactions across separate Chromium sessions. Its wallet adapter implements the MetaMask provider interface, and its Pinata responses are mocked. A separate live check uploaded an image and its JSON to Pinata, stored the JSON CID in an Anvil listing, and rendered the image through the IPFS gateway. Use real MetaMask profiles and a local Pinata JWT for the presentation.

Catalog header photo by [Ahmadreza Rezaie on Unsplash](https://unsplash.com/photos/MDtSuHD6Hro).
