import { BrowserProvider, Contract, JsonRpcProvider, MaxUint256, isAddress, parseEther } from "./ethers.js";
import { abi, deployment } from "./abi.js";
import { ipfsUrl, pinFileToIPFS, pinJSONToIPFS, readEquipmentMetadata } from "./ipfsHelper.js";
import {
    BookingStatus, bookingActions, canBook, formatEth, renderBookings, renderListings, sameAccount, shortAddress, showCards,
} from "./view.js";

const config = window.APP_CONFIG ?? {};
const chainId = BigInt(config.CHAIN_ID ?? deployment.chainId);
const contractAddress = config.CONTRACT_ADDRESS || deployment.address;
const rpcUrl = config.RPC_URL || "http://127.0.0.1:8545";
const reader = new JsonRpcProvider(rpcUrl, undefined, { polling: true, pollingInterval: 1000, cacheTimeout: -1 });
const contract = isAddress(contractAddress) ? new Contract(contractAddress, abi, reader) : null;
function resolveEthereum() {
    let announced = null;
    const onAnnounce = (event) => {
        const rdns = event?.detail?.info?.rdns;
        if (event?.detail?.provider && (rdns === "io.metamask" || rdns === "io.metamask.flask")) {
            announced = event.detail.provider;
        }
    };
    window.addEventListener?.("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent?.(new Event("eip6963:requestProvider"));
    window.removeEventListener?.("eip6963:announceProvider", onAnnounce);
    if (announced) return announced;
    const providers = window.ethereum?.providers;
    return providers?.find((p) => p.isMetaMask && !p.isBraveWallet && !p.isRabby && !p.isPhantom)
        ?? providers?.find((p) => p.isMetaMask)
        ?? window.ethereum;
}
const ethereum = resolveEthereum();

const ui = Object.fromEntries([
    "connect", "wallet-role", "wallet-name", "wallet-detail", "avatar", "balance", "claim", "register", "list",
    "connection-status", "transaction-status", "chain-status", "equipment-count", "booking-count", "availability",
    "sort", "equipment-scope", "equipment-scope-label", "booking-scope", "listing-list", "booking-list",
    "action-dialog", "action-form", "action-title", "action-description", "action-fields", "action-submit",
    "close-dialog", "dialog-status",
].map((id) => [id, document.getElementById(id)]));

const state = {
    account: null,
    walletChainId: null,
    walletRevision: 0,
    profile: null,
    balance: 0n,
    coordinator: null,
    listings: [],
    bookings: [],
    metadata: new Map(),
    now: 0n,
    blockNumber: -1,
    connected: false,
    loaded: false,
    connectionError: "",
    busy: false,
    action: null,
};

const actions = {
    register: { title: "Register profile", fields: "register", call: "registerUser", uploads: true },
    list: { title: "List equipment", fields: "list", call: "listEquipment", uploads: true },
    book: { title: "Book equipment", fields: "book", call: "bookEquipment" },
    pickup: { title: "Confirm pickup", call: "confirmPickup", description: "Confirm that you collected the equipment." },
    cancel: { title: "Cancel booking", call: "cancelBooking", description: "The full escrow will become withdrawable by the borrower." },
    expire: { title: "Expire booking", call: "expireBooking", description: "The pickup deadline has passed. The borrower can claim the full escrow." },
    return: { title: "Report return", fields: "file", call: "reportReturn", uploads: true },
    approve: { title: "Approve return", call: "approveReturn", description: "Release the deposit to the borrower and split the rental fee between the owner and Coordinator." },
    dispute: { title: "Open dispute", fields: "file", call: "openDispute", uploads: true },
    resolve: { title: "Resolve dispute", fields: "resolve", call: "resolveDispute" },
    claim: { title: "Claim funds", call: "claimFunds" },
};

const contractErrors = {
    OnlyCoordinator: "Only the Coordinator can resolve disputes.",
    CoordinatorCannotParticipate: "The Coordinator cannot register, own equipment, or book it.",
    AlreadyRegistered: "This wallet is already registered.",
    NotRegistered: "Register this wallet first.",
    InvalidInput: "One or more required values are invalid.",
    ListingNotFound: "This listing no longer exists on the configured chain.",
    ListingNotAvailable: "This equipment is unavailable.",
    CannotBookOwnListing: "You cannot book your own equipment.",
    InvalidDeadlines: "Pickup must be in the future and return must be later than pickup.",
    IncorrectPaymentAmount: "The payment must equal the rental fee plus the deposit.",
    BookingNotFound: "This booking no longer exists on the configured chain.",
    UnauthorizedCaller: "This wallet is not allowed to take that action.",
    InvalidBookingState: "The booking has changed and this action is no longer available.",
    DeadlinePassed: "The pickup deadline has passed.",
    DeadlineNotReached: "The required deadline has not passed.",
    InvalidDepositAward: "The deposit award violates the rules for this dispute.",
    NoFundsToClaim: "This wallet has no withdrawable funds.",
    TransferFailed: "The wallet could not receive the transfer. Its withdrawable balance is intact.",
};

function notice(element, message, tone = "") {
    element.textContent = message;
    element.hidden = !message;
    element.dataset.tone = tone;
}

function walletState() {
    return {
        account: state.account,
        ready: state.connected && state.walletChainId === chainId && Boolean(state.profile),
        isCoordinator: sameAccount(state.account, state.coordinator),
        registered: Boolean(state.profile?.isRegistered),
    };
}

function renderWallet() {
    const wallet = walletState();
    const wrongChain = state.walletChainId !== null && state.walletChainId !== chainId;
    ui.connect.textContent = state.account
        ? (wrongChain ? "Switch to Anvil" : shortAddress(state.account))
        : "Connect MetaMask";
    ui.connect.disabled = !ethereum || Boolean(state.account && !wrongChain);
    ui["wallet-role"].textContent = wallet.isCoordinator ? "Coordinator" : wallet.registered ? "Owner / Borrower" : "Your wallet";
    ui["wallet-name"].textContent = wallet.isCoordinator ? "Coordinator workspace"
        : wallet.registered ? state.profile.name
            : state.account ? (wallet.ready ? "Register to participate" : "Wallet connected") : "Connect to get started";
    ui["wallet-detail"].textContent = state.account
        ? `${state.account} · Chain ${state.walletChainId ?? "—"}`
        : ethereum ? "Connect MetaMask to list or book equipment." : "Install MetaMask to list or book equipment.";

    const avatarUrl = ipfsUrl(state.profile?.ipfsAvatarCID);
    ui.avatar.hidden = !avatarUrl;
    if (avatarUrl && ui.avatar.getAttribute("src") !== avatarUrl) ui.avatar.src = avatarUrl;
    if (!avatarUrl) ui.avatar.removeAttribute("src");
    ui.balance.textContent = wallet.ready ? formatEth(state.balance) : "—";
    ui.claim.disabled = !wallet.ready || state.balance === 0n || state.busy;
    ui.register.hidden = !wallet.ready || wallet.registered || wallet.isCoordinator;
    ui.register.disabled = state.busy;
    ui.list.hidden = !wallet.ready || !wallet.registered;
    ui.list.disabled = state.busy;
    ui["equipment-scope-label"].hidden = !wallet.registered;
    if (!wallet.registered) ui["equipment-scope"].value = "all";
    const scope = ui["booking-scope"];
    const participantViews = ["mine", "owner", "borrower"];
    for (const view of participantViews) scope.querySelector(`option[value="${view}"]`).disabled = !wallet.registered;
    if (!wallet.registered && participantViews.includes(scope.value)) scope.value = "all";
    ui["chain-status"].textContent = state.connected ? `Anvil · Chain ${chainId} · ${shortAddress(contractAddress)}` : `Anvil · Chain ${chainId}`;
    notice(ui["connection-status"], state.connectionError || (wrongChain && state.account
        ? `Switch MetaMask to the local Anvil network (chain ${chainId}) to submit transactions.` : ""), "error");
}

function renderEquipment() {
    const wallet = walletState();
    let listings = state.listings.filter((listing) => {
        if (ui["equipment-scope"].value === "mine" && !sameAccount(listing.owner, wallet.account)) return false;
        if (ui.availability.value === "available") return listing.status === 0n;
        if (ui.availability.value === "unavailable") return listing.status !== 0n;
        return true;
    });
    listings.reverse();
    if (ui.sort.value !== "recent") {
        const direction = ui.sort.value === "asc" ? 1 : -1;
        listings.sort((a, b) => a.rentalFee < b.rentalFee ? -direction : a.rentalFee > b.rentalFee ? direction : 0);
    }
    ui["equipment-count"].textContent = state.loaded
        ? `${listings.length} shown · ${state.listings.filter((listing) => listing.status === 0n).length} available`
        : "Waiting for the local contract";
    showCards(ui["listing-list"], renderListings(listings, state.metadata, wallet, state.busy),
        state.listings.length ? "No equipment matches these filters."
            : state.loaded ? "There are no listings yet. Register a wallet and list the first item." : "Equipment will appear after the contract is deployed.");
}

function renderBookingList() {
    const wallet = walletState();
    const scope = ui["booking-scope"].value;
    const bookings = state.bookings.filter((booking) => {
        if (scope === "disputes") return booking.status === BookingStatus.Disputed;
        if (scope === "mine") return sameAccount(wallet.account, booking.owner) || sameAccount(wallet.account, booking.borrower);
        if (scope === "owner") return sameAccount(wallet.account, booking.owner);
        if (scope === "borrower") return sameAccount(wallet.account, booking.borrower);
        return true;
    }).reverse();
    ui["booking-count"].textContent = state.loaded
        ? `${bookings.length} shown · ${state.bookings.filter((booking) => booking.status === BookingStatus.Disputed).length} open disputes`
        : "Waiting for the local contract";
    showCards(ui["booking-list"], renderBookings(bookings, wallet, state.now, state.busy),
        state.bookings.length ? "No bookings match this view."
            : state.loaded ? "Bookings appear here after a borrower reserves equipment." : "Bookings will appear after the contract is deployed.");
}

function render() {
    renderWallet();
    renderEquipment();
    renderBookingList();
}

async function readRecords(getter, count, blockTag) {
    const records = [];
    for (let first = 1n; first <= count; first += 32n) {
        const batch = [];
        for (let id = first; id < first + 32n && id <= count; id++) batch.push(getter(id, { blockTag }));
        records.push(...await Promise.all(batch));
    }
    return records;
}

function loadMetadata(listings) {
    for (const { ipfsDetailsCID: cid } of listings) {
        if (state.metadata.has(cid)) continue;
        state.metadata.set(cid, null);
        readEquipmentMetadata(cid).then((metadata) => {
            if (metadata) {
                state.metadata.set(cid, metadata);
                renderEquipment();
            } else {
                state.metadata.delete(cid);
            }
        }).catch(() => {
            // Allow future refreshes to retry while keeping the on-chain listing and IPFS link visible.
            state.metadata.delete(cid);
        });
    }
}

async function readDashboard() {
    const { account, walletRevision } = state;
    if (!contract) throw new Error("Export a valid contract address and ABI before starting the dashboard.");

    const [network, block, code] = await Promise.all([
        reader.getNetwork(), reader.getBlock("latest"), reader.getCode(contractAddress),
    ]);
    if (network.chainId !== chainId) throw new Error(`The configured RPC does not match chain ${chainId}.`);
    if (code === "0x") throw new Error("Deploy the escrow to local Anvil and export its address to frontend/abi.js.");
    const blockTag = block.number;
    const [coordinator, listingCount, bookingCount, profile, balance] = await Promise.all([
        contract.coordinator({ blockTag }),
        contract.listingCount({ blockTag }),
        contract.bookingCount({ blockTag }),
        account ? contract.users(account, { blockTag }) : null,
        account ? contract.withdrawableBalances(account, { blockTag }) : 0n,
    ]);
    const [listings, bookings] = await Promise.all([
        readRecords(contract.listings, listingCount, blockTag), readRecords(contract.bookings, bookingCount, blockTag),
    ]);
    if (walletRevision === state.walletRevision) Object.assign(state, { profile, balance });
    if (blockTag >= state.blockNumber) Object.assign(state, { now: BigInt(block.timestamp), blockNumber: blockTag });
    Object.assign(state, { coordinator, listings, bookings, connected: true, loaded: true, connectionError: "" });
    render();
    loadMetadata(listings);
}

let refreshPending = false;
let refreshTask;
function refresh() {
    refreshPending = true;
    if (refreshTask) return refreshTask;
    refreshTask = (async () => {
        while (refreshPending) {
            refreshPending = false;
            try {
                await readDashboard();
            } catch (error) {
                state.connected = false;
                state.connectionError = error.code || error instanceof TypeError
                    ? "Cannot read the escrow. Check that the local Anvil node and deployment are running."
                    : error.message;
                render();
            }
        }
    })().finally(() => { refreshTask = null; });
    return refreshTask;
}

async function updateTime(blockNumber) {
    if (!state.connected) {
        await refresh();
        return;
    }
    const block = await reader.getBlock(blockNumber);
    if (!block || blockNumber <= state.blockNumber) return;
    const old = state.now;
    const now = BigInt(block.timestamp);
    Object.assign(state, { now, blockNumber });
    const crossedDeadline = state.bookings.some((booking) =>
        (booking.status === BookingStatus.Booked && (old >= booking.pickupDeadline) !== (now >= booking.pickupDeadline))
        || (booking.status === BookingStatus.InUse && (old > booking.returnDeadline) !== (now > booking.returnDeadline)));
    if (crossedDeadline) renderBookingList();
}

async function syncWallet() {
    if (!ethereum) return;
    const revision = ++state.walletRevision;
    Object.assign(state, { profile: null, balance: 0n });
    if (ui["action-dialog"].open && !state.busy) ui["action-dialog"].close();
    render();
    try {
        const [accounts, currentChain] = await Promise.all([
            ethereum.request({ method: "eth_accounts" }), ethereum.request({ method: "eth_chainId" }),
        ]);
        if (revision !== state.walletRevision) return;
        state.account = accounts[0] ?? null;
        state.walletChainId = BigInt(currentChain);
        await refresh();
    } catch (error) {
        if (revision !== state.walletRevision) return;
        Object.assign(state, { account: null, walletChainId: null });
        render();
        notice(ui["transaction-status"], `Wallet connection failed. ${errorMessage(error)}`, "error");
    }
}

async function connectWallet() {
    ui.connect.disabled = true;
    try {
        if (state.account && state.walletChainId !== chainId) {
            const hexChain = `0x${chainId.toString(16)}`;
            try {
                await ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hexChain }] });
            } catch (error) {
                if (error?.code !== 4902 && error?.data?.originalError?.code !== 4902) throw error;
                await ethereum.request({ method: "wallet_addEthereumChain", params: [{
                    chainId: hexChain, chainName: "Anvil Localhost", rpcUrls: [rpcUrl],
                    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
                }] });
            }
        } else {
            await ethereum.request({ method: "eth_requestAccounts" });
        }
        await syncWallet();
    } catch (error) {
        notice(ui["transaction-status"], errorMessage(error), "error");
    } finally {
        renderWallet();
    }
}

function findTarget(key, id) {
    if (key === "book") return state.listings.find((item) => item.listingId.toString() === id);
    return state.bookings.find((item) => item.bookingId.toString() === id);
}

function canAct(key, target) {
    const wallet = walletState();
    if (!wallet.ready) return false;
    if (key === "register") return !wallet.isCoordinator && !wallet.registered;
    if (key === "list") return wallet.registered;
    if (key === "claim") return state.balance > 0n;
    if (!target) return false;
    return key === "book" ? canBook(target, wallet) : bookingActions(target, wallet, state.now).includes(key);
}

function dateInput(seconds) {
    const local = new Date(seconds * 1000);
    return new Date(local.getTime() - local.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function openAction(key, id) {
    const action = actions[key];
    const target = findTarget(key, id);
    if (state.busy || !action || !canAct(key, target)) return;
    state.action = { key, id };
    ui["action-title"].textContent = action.title;
    ui["action-submit"].textContent = action.title;
    const fields = ui["action-fields"];
    const template = action.fields && document.getElementById(`${action.fields}-fields`);
    fields.replaceChildren(...(template ? [template.content.cloneNode(true)] : []));

    let description = action.description;
    if (key === "book") {
        const now = Math.max(Number(state.now), Date.now() / 1000);
        fields.querySelector('[name="pickup"]').value = dateInput(now + 3600);
        fields.querySelector('[name="return"]').value = dateInput(now + 7200);
        description = `Pay exactly ${formatEth(target.rentalFee + target.deposit)} into escrow, plus transaction gas.`;
    } else if (key === "resolve") {
        const award = fields.querySelector('[name="award"]');
        award.value = target.returnReported ? "0" : formatEth(target.deposit).split(" ")[0];
        award.readOnly = !target.returnReported;
        description = target.returnReported ? `Select an award between 0 and ${formatEth(target.deposit)}.`
            : "The return was never reported. The full deposit goes to the owner.";
    } else if (key === "claim") {
        description = `Withdraw ${formatEth(state.balance)} to this wallet.`;
    } else if (action.uploads) {
        description = "The file will be pinned to public IPFS before the wallet transaction.";
        if (key === "return") fields.querySelector("#evidence-label").textContent = "Return proof";
    }
    ui["action-description"].textContent = description || "";
    ui["action-description"].hidden = !description;
    notice(ui["dialog-status"], "");
    ui["action-dialog"].showModal();
}

function etherInput(value, label, allowZero = false) {
    const input = value.trim();
    if (!/^(?:\d{1,78})(?:\.\d{1,18})?$/.test(input)) throw new Error(`Enter a valid ${label} in ETH with up to 18 decimals.`);
    const wei = parseEther(input);
    if (wei > MaxUint256 || (!allowZero && wei === 0n)) throw new Error(`Enter a valid ${label} in ETH.`);
    return wei;
}

function requiredText(value, label) {
    const text = value.trim();
    if (!text) throw new Error(`Enter ${label}.`);
    return text;
}

function imageInput(file) {
    if (!file?.type.startsWith("image/")) throw new Error("Select an image file.");
    return file;
}

async function transactionArgs(key, target, form) {
    switch (key) {
        case "register": {
            const name = requiredText(form.get("name"), "a display name");
            return [name, await pinFileToIPFS(imageInput(form.get("avatar")))];
        }
        case "list": {
            const title = requiredText(form.get("title"), "an equipment name");
            const description = requiredText(form.get("description"), "equipment details");
            const fee = etherInput(form.get("fee"), "rental fee");
            const deposit = etherInput(form.get("deposit"), "deposit");
            if (fee + deposit > MaxUint256) throw new Error("The rental fee plus deposit exceeds the amount limit.");
            const photoCID = await pinFileToIPFS(imageInput(form.get("photo")));
            return [fee, deposit, await pinJSONToIPFS({ title, description, photoCID })];
        }
        case "book": {
            const pickupMs = Date.parse(form.get("pickup"));
            const returnMs = Date.parse(form.get("return"));
            const pickup = Math.floor(pickupMs / 1000);
            const returns = Math.floor(returnMs / 1000);
            if (!Number.isFinite(pickupMs) || !Number.isFinite(returnMs) || !(pickup > Number(state.now) && returns > pickup)) {
                throw new Error(contractErrors.InvalidDeadlines);
            }
            return [target.listingId, pickup, returns, { value: target.rentalFee + target.deposit }];
        }
        case "return":
        case "dispute":
            return [target.bookingId, await pinFileToIPFS(form.get("evidence"))];
        case "resolve": {
            const award = target.returnReported ? etherInput(form.get("award"), "deposit award", true) : target.deposit;
            if (award > target.deposit) throw new Error(contractErrors.InvalidDepositAward);
            return [target.bookingId, award];
        }
        case "claim":
            return [];
        default:
            return [target.bookingId];
    }
}

function extractRevertHex(error) {
    for (const candidate of [
        error?.data,
        error?.data?.data,
        error?.info?.error?.data,
        error?.info?.error?.data?.data,
        error?.info?.error?.data?.originalError?.data,
    ]) {
        if (typeof candidate === "string" && /^0x[0-9a-fA-F]{8,}$/.test(candidate)) return candidate;
    }
    return null;
}

function errorMessage(error) {
    if (error?.code === "ACTION_REJECTED" || error?.code === 4001 || error?.info?.error?.code === 4001) {
        return "Request rejected in MetaMask.";
    }
    if (error?.code === "TRANSACTION_REPLACED" && error.cancelled) return "Transaction cancelled or replaced in MetaMask.";
    const rawMessage = `${error?.shortMessage ?? ""} ${error?.message ?? ""} ${error?.info?.error?.message ?? ""}`;
    if (error?.code === "NONCE_EXPIRED" || /nonce too (?:low|high)|nonce has already been used/i.test(rawMessage)) {
        return "MetaMask account nonce is out of sync with Anvil. Open MetaMask → Settings → Advanced → Clear activity tab data, then retry.";
    }
    if (error?.code === "INSUFFICIENT_FUNDS" || /insufficient funds/i.test(rawMessage)) {
        return "Insufficient ETH in this wallet to cover the escrow amount and gas.";
    }
    const revertHex = extractRevertHex(error);
    if (error?.code === "CALL_EXCEPTION" || revertHex) {
        let name = error?.revert?.name;
        if (!name && revertHex) {
            try {
                name = contract?.interface.parseError(revertHex)?.name;
            } catch {
                return "Transaction reverted.";
            }
        }
        return `Transaction reverted. ${contractErrors[name] ?? ""}`.trim();
    }
    return error?.shortMessage || error?.message || "Transaction failed.";
}

async function submitAction(event) {
    event.preventDefault();
    if (state.busy || !state.action) return;
    const { key, id } = state.action;
    const action = actions[key];
    const target = findTarget(key, id);
    if (!canAct(key, target)) {
        notice(ui["dialog-status"], "This action is no longer available. Close the dialog to see the latest state.", "error");
        return;
    }

    const { account, walletRevision } = state;
    const form = new FormData(ui["action-form"]);
    state.busy = true;
    ui["action-fields"].disabled = true;
    ui["action-submit"].disabled = true;
    ui["close-dialog"].disabled = true;
    notice(ui["transaction-status"], "");
    render();

    try {
        notice(ui["dialog-status"], action.uploads ? "Uploading to IPFS…" : "Preparing the transaction…");
        const args = await transactionArgs(key, target, form);
        const [accounts, currentChain] = await Promise.all([
            ethereum.request({ method: "eth_accounts" }), ethereum.request({ method: "eth_chainId" }),
        ]);
        if (walletRevision !== state.walletRevision || !sameAccount(account, accounts[0]) || BigInt(currentChain) !== chainId) {
            throw new Error("The active wallet or network changed. Reopen this action to continue.");
        }
        const signer = await new BrowserProvider(ethereum).getSigner(account);
        notice(ui["dialog-status"], "Confirm the transaction in MetaMask…");
        const transaction = await contract.connect(signer)[action.call](...args);
        notice(ui["dialog-status"], `Pending confirmation · ${transaction.hash}`);
        let receipt;
        try {
            receipt = await transaction.wait(1, 120_000);
        } catch (error) {
            if (error.code !== "TRANSACTION_REPLACED" || error.cancelled) throw error;
            receipt = error.receipt;
        }
        if (!receipt || receipt.status !== 1) throw new Error("Transaction reverted.");
        notice(ui["transaction-status"], `${action.title} confirmed · ${receipt.hash}`, "success");
        ui["action-dialog"].close();
        await refresh();
    } catch (error) {
        notice(ui["dialog-status"], errorMessage(error), "error");
        await refresh();
    } finally {
        state.busy = false;
        ui["action-fields"].disabled = false;
        ui["action-submit"].disabled = false;
        ui["close-dialog"].disabled = false;
        render();
    }
}

ui.connect.addEventListener("click", connectWallet);
ui.avatar.addEventListener("error", () => { ui.avatar.hidden = true; });
ui["action-form"].addEventListener("submit", submitAction);
ui["close-dialog"].addEventListener("click", () => ui["action-dialog"].close());
ui["action-dialog"].addEventListener("cancel", (event) => {
    if (state.busy) event.preventDefault();
});
document.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (button) openAction(button.dataset.action, button.dataset.id);
});
for (const filter of [ui.availability, ui.sort, ui["equipment-scope"]]) filter.addEventListener("change", renderEquipment);
ui["booking-scope"].addEventListener("change", renderBookingList);

ethereum?.on?.("accountsChanged", syncWallet);
ethereum?.on?.("chainChanged", syncWallet);
renderWallet();
if (contract) {
    await contract.on("*", refresh);
    await reader.on("block", (number) => { updateTime(number).catch(refresh); });
}
if (ethereum) await syncWallet();
else await refresh();
