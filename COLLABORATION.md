# GitHub Collaboration Plan — Campus Equipment Rental Escrow

To avoid merge conflicts and keep a clean, sequential commit history from all 3 members before **December 10, 8:00 AM**, follow this workflow.

---

## 1. Branching Strategy & File Ownership

Never push untested work directly to `main`. Each member works on their own feature branch and merges into `main` via Pull Requests:

| Member | Role | Branch Name | Owned Files |
|---|---|---|---|
| **Member 1** | Smart Contract Engineer | `feat/smart-contract` | `src/`, `test/`, `script/`, plus pushing deployed contract address & ABI (`frontend/abi.js`) |
| **Member 2** | Frontend & IPFS Developer | `feat/frontend-ipfs` | `frontend/index.html`, `frontend/styles.css`, `frontend/ipfsHelper.js`, role forms/dashboards, client-side filter & sort |
| **Member 3** | Web3 & Event Integrator (Repo Lead) | `feat/web3-events` | `frontend/app.js` (MetaMask, Ethers.js v6, tx states, `claimFunds()`, `contract.on` live sync), `README.md`, `COLLABORATION.md`, integration testing |

---

## 2. One-Time Setup for Each Teammate

1. Accept the GitHub collaborator invitation sent by Member 3.
2. Configure your Git identity so every commit counts toward your GitHub profile:
   ```bash
   git config --global user.name "Your Name"
   git config --global user.email "your-github-email@example.com"
   ```
3. Clone the repository and install the dependencies listed in the [README](./README.md).
   ```bash
   git clone <REPO_URL>
   cd campus-equipment-rental-escrow
   forge install foundry-rs/forge-std@f3dae6e6ee381f25eb6a246f7da9b85c91a68219 --no-git
   npm ci
   ```
4. Create your local secret config (never committed):
   ```bash
   cp frontend/config.example.js frontend/config.js
   ```
   Set the Pinata JWT in the local `frontend/config.js`. The deployment script and `npm run export:deployment` generate `frontend/abi.js` with the ABI and address for the current Anvil instance.

---

## 3. Daily Git Workflow (Sequential Commits + PRs)

Before starting work each session, pull the latest `main`:

```bash
git checkout main
git pull origin main
git checkout -b feat/your-branch   # first time only
# (next times: git checkout feat/your-branch && git merge main)
```

Work in small milestones and commit sequentially as you finish each piece:

```bash
git status                         # double-check NO secrets (.env or frontend/config.js) appear!
git add <changed-files>
git commit -m "feat(scope): clear description of what you built"
git push -u origin feat/your-branch
```

Then open a **Pull Request (PR)** on GitHub targeting `main`. Member 3 reviews and merges once tested.

---

## 4. Recommended 4-Day Milestone Schedule

- **Day 1 (Dec 6):**
  - **Member 3:** Initializes repo, `.gitignore`, `.env.example`, `CONTRACT_INTERFACE.md`, `COLLABORATION.md`; invites collaborators.
  - **Member 1:** Confirms/locks `CONTRACT_INTERFACE.md` and begins `src/CampusRentalEscrow.sol` (Registry, Role Isolation, Listing).
  - **Member 2:** Sets up `frontend/index.html`, styling, and `frontend/ipfsHelper.js` (Pinata `pinFileToIPFS` + `pinJSONToIPFS`).
- **Day 2 (Dec 7) — Checkpoints 1 & 2:**
  - **Member 1:** Completes Escrow booking, pickup/cancel/expire, 2% fee math, disputes, `claimFunds()`, and `test/CampusRentalEscrow.t.sol` (`forge test`), deploys to `anvil`, and merges deployed address + ABI via PR.
  - **Member 2:** Completes role-based dashboards (Owner / Borrower / Coordinator) and client-side availability filter & fee sort via PR.
- **Day 3 (Dec 8) — Checkpoints 3 & 4:**
  - **Member 3:** Wires MetaMask (`accountsChanged`, `chainChanged`, Chain ID `31337`), Ethers.js v6 contract reads/writes, transaction lifecycle feedback, live `Withdrawable Balance` + `claimFunds()`, and Coordinator non-return award locking via PR.
- **Day 4 (Dec 9) — Checkpoint 5 & Viva Prep:**
  - **All Members:** Verify real-time two-window `contract.on(...)` event syncing without page refresh, run through all 5 Checkpoints end-to-end, finalize `README.md` with names/IDs/contributions, and practice explaining the entire architecture for the Individual Viva.

---

## 5. Strict Safety Rules

- **NEVER commit `.env` or `frontend/config.js` (Pinata JWT / private keys).**
- **NEVER commit `lib/`, `out/`, or `cache/`.**
- **If a merge conflict occurs:** run `git pull origin main` inside your feature branch, resolve the conflict markers in VS Code, test that everything still builds/runs, then `git add`, `git commit`, and `git push`.
