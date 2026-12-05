# Campus Equipment Rental Escrow (CSE446 Final Project)

A decentralized Web3 equipment rental and escrow DApp built with **Solidity `^0.8.20`**, **Foundry (`anvil` & `forge`)**, **Ethers.js v6**, **MetaMask**, and **IPFS (Pinata API)**.

- **Off-Chain Storage Layer (IPFS via Pinata):** Stores heavy assets (profile avatars, equipment specification JSON + condition photos, return proof, and dispute evidence) off-chain and records only immutable Content Identifiers (CIDs) on-chain.
- **On-Chain Settlement Layer (EVM Smart Contract):** Manages single-registration user profiles, Coordinator role isolation, exact-Wei escrow locking, booking state transitions, 2% protocol fee calculation, dispute arbitration, and pull-payment withdrawals (`claimFunds()`).

---

## Team Members & Contributions

| Role | Name | Student ID | Contribution Summary |
|---|---|---|---|
| **Member 1 (Smart Contract Engineer)** | `[Member 1 Name]` | `[ID]` | `[To be updated: CampusRentalEscrow.sol, Foundry tests, Anvil deployment & ABI]` |
| **Member 2 (Frontend & IPFS Developer)** | `[Member 2 Name]` | `[ID]` | `[To be updated: Role-based UI/dashboards, ipfsHelper.js Pinata pipeline, client-side filter & sort]` |
| **Member 3 (Web3 & Event Integrator)** | `Hasib Ali Rishad` | `[ID]` | `[Repo setup & collaboration workflow, MetaMask/Ethers.js v6 integration, tx lifecycle UI, claimFunds(), live event sync, integration testing & README]` |

> See [CONTRACT_INTERFACE.md](./CONTRACT_INTERFACE.md) for the locked contract specification and [COLLABORATION.md](./COLLABORATION.md) for our GitHub branching & PR workflow.

---

## Prerequisites

- [Foundry](https://book.getfoundry.sh/getting-started/installation) (`anvil`, `forge`, `cast`)
- [Node.js](https://nodejs.org/) (v22+)
- [MetaMask](https://metamask.io/) browser extension
- A free [Pinata](https://pinata.cloud/) account + API **JWT**
- VS Code **Live Server** extension (or `npx serve`)

---

## Environment & Secret Setup

> **Security Warning:** Never commit `.env` or `frontend/config.js` to GitHub. Only commit `.env.example` and `frontend/config.example.js`.

1. **Install Foundry standard library (`forge-std`):**
   ```bash
   forge install foundry-rs/forge-std --no-git
   ```
2. **Optional CLI env template:**
   ```bash
   cp .env.example .env
   ```
3. **Frontend Pinata & Contract config:**
   ```bash
   cp frontend/config.example.js frontend/config.js
   ```
   Open `frontend/config.js` and fill in your `PINATA_JWT` and deployed `CONTRACT_ADDRESS`.

---

## Running Locally (Anvil + Forge + Frontend)

### 1. Start the Local Blockchain (`anvil`)
Open Terminal 1 and keep it running:
```bash
anvil
```
- RPC URL: `http://127.0.0.1:8545`
- Chain ID: `31337`

### 2. Run Smart Contract Tests (`forge test`)
Open Terminal 2:
```bash
forge test -vv
```

### 3. Deploy the Smart Contract (`forge create`)
Deploy using Anvil Account `0` (this address becomes the immutable `Coordinator` / Admin):
```bash
forge create src/CampusRentalEscrow.sol:CampusRentalEscrow --rpc-url http://127.0.0.1:8545 --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 --broadcast
```
Copy the `Deployed to: 0x...` address into `frontend/config.js` (or `frontend/app.js`).

### 4. Configure MetaMask for Anvil
1. Add a custom network in MetaMask:
   - **Network Name:** `Anvil Localhost`
   - **RPC URL:** `http://127.0.0.1:8545`
   - **Chain ID:** `31337`
   - **Currency Symbol:** `ETH`
2. Import 3 funded Anvil accounts from the `anvil` terminal using their private keys:
   - **Account 0:** Coordinator (Admin — contract deployer)
   - **Account 1:** Equipment Owner
   - **Account 2:** Borrower

### 5. Launch the Frontend
- Open `frontend/index.html` using VS Code **Live Server** (`Go Live`), **or** run:
  ```bash
  npx serve frontend
  ```

---

## Implementation Checkpoints Checklist

- [ ] **Checkpoint 1 (Environment):** `anvil` running, MetaMask on Chain ID `31337` with 3 funded accounts imported, Pinata JWT configured locally.
- [ ] **Checkpoint 2 (Contract Deployment & Logic):** Deployed via `forge create`, ABI + address shared, `forge test` passing role guards, exact-Wei checks, and 2% fee math.
- [ ] **Checkpoint 3 (IPFS Metadata Pipeline):** Pinning files/JSON to Pinata, storing CIDs on-chain, and rendering via IPFS gateway.
- [ ] **Checkpoint 4 (Escrow & Pull-Payment Flow):** Listing, client-side filter/sort, exact-payment booking, pickup, return, approval, `claimFunds()` withdrawals, and rejected wrong-payment/unauthorized calls.
- [ ] **Checkpoint 5 (Dispute Arbitration & Live Event Sync):** Partial deposit dispute resolution verifying all 3 balances + two-window live event sync without page reload.
