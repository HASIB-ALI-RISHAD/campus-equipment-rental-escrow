# Campus Equipment Rental Escrow (CSE446)

Campus Gear is a local Web3 equipment rental dashboard. Solidity tracks listings, bookings, escrowed Wei, disputes, and withdrawals. Equipment photos, avatars, return proofs, and dispute evidence are pinned to IPFS through Pinata. The contract stores their CIDs. The dashboard uses MetaMask and Ethers.js v6.

![Live two-browser Campus Gear demo with Owner and Borrower MetaMask wallets connected to local Anvil](docs/live-two-browser-demo.jpg)

*Live two-browser demonstration running against local Anvil (`31337`): Owner (`0x7099...79C8`) and Borrower (`0x3C44...93BC`) registered with Pinata IPFS avatars and real MetaMask extensions.*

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

## Grading demo & two-browser walkthrough (Checkpoints 1–5)

### Live two-browser setup
Open `http://127.0.0.1:3000` in **two separate browser profiles** side by side:
- **Window 1 (Coordinator + Owner):** Import Anvil accounts `(0)` (`0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`, Coordinator) and `(1)` (`0x70997970C51812dc3A010C7d01b50e0d17dc79C8`, Owner) from the keys printed by `anvil` in Terminal 1. Connect both to Campus Gear on `Anvil Localhost` (`http://127.0.0.1:8545`, Chain ID `31337`).
- **Window 2 (Borrower):** Import Anvil account `(2)` (`0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC`, Borrower) and connect it on `Anvil Localhost`.
- **Important:** After restarting a fresh `anvil` chain, clear cached nonces in both MetaMask profiles (**Settings → Advanced → Clear activity tab data**).

### Step-by-step Checkpoint 1–5 demonstration (zero page reloads)

1. **Checkpoint 1 & 2 — Environment, Contract Deployment & Role Isolation:**
   - Select **Account 0 (Coordinator)** in Window 1 and confirm the wallet card displays **`Coordinator workspace`** with **`Register profile`** and **`+ List equipment`** hidden.
   - Show the running `anvil` node (`31337`), deployed contract (`0x5FbDB2315678afecb367f032d93F642f64180aa3`), [frontend/abi.js](frontend/abi.js), and `forge test -vv --gas-report` (**1,439,388** deploy gas, 12 passing unit/fuzz tests covering Coordinator isolation, 1-Wei under/overpayment reverts, and 2% protocol fee math).
2. **Checkpoint 3 — IPFS Metadata Pipeline & Client-Side Filter/Sort:**
   - Switch Window 1 to **Account 1 (Owner)** and click **Register profile** with a display name and an image avatar (`image/*`, ≤ 10 MB). Watch Pinata upload + MetaMask confirm complete and the avatar load from the IPFS gateway.
   - Click **+ List equipment** in Window 1 to list **Item #1** (e.g. `Canon EOS Camera`, **`0.02 ETH`** rental fee, **`0.08 ETH`** deposit, condition photo), then list **Item #2** (e.g. `Studio Tripod`, **`0.01 ETH`** rental fee, **`0.04 ETH`** deposit, condition photo). Notice Window 1 does not show **Book equipment** on its own listings.
   - In Window 2 (**Account 2 — Borrower**), click **Register profile** with an image avatar and confirm **both listings + condition photos appear automatically without reloading Window 2**. Click **IPFS details** and the condition photo to verify gateway rendering, then toggle **Availability** and **Sort by** (`Lowest rental fee` / `Highest rental fee`).
3. **Checkpoint 4 — Escrow Settlement, Separate Pull-Payments & Revert Proofs:**
   - In Window 2 (Borrower), click **Book equipment** on Item #1 (**`0.10 ETH`** exact escrow) → confirm → watch Window 1 flip live to **`Unavailable`** and **`Booked`**.
   - In Window 2 (Borrower), click **Confirm pickup** (`In use`) → **Report return** and upload a `.png`/`.jpg`/`.pdf` proof (`Return reported`).
   - In Window 1 (Owner), open **Return proof** on IPFS, then click **Approve return** (`Resolved`, listing resets to **`Available`**).
   - Verify live **Withdrawable balance** and click **Claim funds** separately in each wallet:
     - **Owner (Account 1):** `0.0196 ETH` → `0.0 ETH`
     - **Borrower (Account 2):** `0.08 ETH` → `0.0 ETH`
     - **Coordinator (switch Window 1 to Account 0):** `0.0004 ETH` (2% of `0.02 ETH`) → `0.0 ETH`
   - Run live `cast call` revert proofs against the running Anvil node:

```sh
# Wrong Wei payment (0.0999 ETH instead of 0.10 ETH) -> reverts 0x6992e1ff IncorrectPaymentAmount()
LATEST=$(cast block latest --field timestamp --rpc-url http://127.0.0.1:8545)
cast call 0x5FbDB2315678afecb367f032d93F642f64180aa3 \
  "bookEquipment(uint256,uint256,uint256)" 1 $((LATEST + 3600)) $((LATEST + 7200)) \
  --from 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC --value 0.0999ether \
  --rpc-url http://127.0.0.1:8545

# Unauthorized role call (Coordinator attempting to register) -> reverts 0xf2495225 CoordinatorCannotParticipate()
cast call 0x5FbDB2315678afecb367f032d93F642f64180aa3 \
  "registerUser(string,string)" "Admin" "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi" \
  --from 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 \
  --rpc-url http://127.0.0.1:8545

# Owner attempting to book their own listing -> reverts 0x740d814e CannotBookOwnListing()
cast call 0x5FbDB2315678afecb367f032d93F642f64180aa3 \
  "bookEquipment(uint256,uint256,uint256)" 1 $((LATEST + 3600)) $((LATEST + 7200)) \
  --from 0x70997970C51812dc3A010C7d01b50e0d17dc79C8 --value 0.1ether \
  --rpc-url http://127.0.0.1:8545
```

4. **Checkpoint 5 — Dispute Arbitration & Live Two-Window Sync:**
   - Keep Window 1 on **Account 0 (Coordinator)**.
   - In Window 2 (Borrower), book Item #1 again (`0.10 ETH`) → **Confirm pickup** → **Report return** (with proof) → click **Open dispute** and upload evidence (`.png`/`.jpg`/`.pdf`).
   - Watch Window 1 update live (without reloading) to **`Disputed`**, showing **Return proof**, **Dispute evidence**, and **Resolve dispute**.
   - Click **Resolve dispute** as Coordinator in Window 1, enter **`0.03`** ETH owner deposit award, and confirm. Watch Window 2 update live to **`Resolved`** and verify exact escrow conservation across all three wallets:
     - **Coordinator (Account 0):** `0.0004 ETH`
     - **Owner (switch Window 1 to Account 1):** `0.0496 ETH` (`0.0196 ETH` net fee + `0.03 ETH` award)
     - **Borrower (Window 2):** `0.05 ETH` (`0.08 ETH - 0.03 ETH`)
   - *(Optional overdue non-return demo)* Leave a booking in **`In use`** and advance Anvil time past `returnDeadline` to show Owner opening a non-return dispute where the Coordinator award input locks `readOnly` to the full `0.08 ETH` deposit and the listing stays **`Unavailable`**:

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

The browser suite starts its own Anvil node, deploys the compiled contract, and exercises real escrow transactions across separate Chromium sessions. Its wallet adapter implements the MetaMask provider interface, and its Pinata responses are mocked. The full Checkpoints 1–5 flow was also verified live across two separate browser profiles using real MetaMask extensions and Pinata IPFS uploads (`0.0004` / `0.0196` / `0.08 ETH` normal claims, live custom-error reverts, and `0.0004` / `0.0496` / `0.05 ETH` dispute arbitration with zero-reload event sync). Use real MetaMask profiles and a local Pinata JWT for the presentation.

Catalog header photo by [Ahmadreza Rezaie on Unsplash](https://unsplash.com/photos/MDtSuHD6Hro).
