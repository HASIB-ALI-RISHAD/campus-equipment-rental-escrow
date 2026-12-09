import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ContractFactory, JsonRpcProvider, encodeBase58, parseEther } from "ethers";
import { chromium } from "playwright";
import { ipfsUrl } from "../frontend/ipfsHelper.js";

const root = new URL("../", import.meta.url);
const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ioAAAAASUVORK5CYII=", "base64");
const photoInput = { name: "photo.png", mimeType: "image/png", buffer: photo };

function sha256Multihash(body) {
    const digest = createHash("sha256").update(body).digest();
    return Buffer.concat([Buffer.from([0x12, digest.length]), digest]);
}

function rawCid(body) {
    // CIDv1 with the raw codec and a SHA-256 multihash.
    const bytes = Buffer.concat([Buffer.from([0x01, 0x55]), sha256Multihash(body)]);
    const bits = Array.from(bytes, (byte) => byte.toString(2).padStart(8, "0")).join("");
    const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
    let cid = "b";
    for (let offset = 0; offset < bits.length; offset += 5) {
        const chunk = bits.slice(offset, offset + 5).padEnd(5, "0");
        cid += alphabet[Number.parseInt(chunk, 2)];
    }
    return cid;
}

test("IPFS gateway links require a well-formed CID", () => {
    const gateway = "https://gateway.pinata.cloud/ipfs/";
    const cidV0 = encodeBase58(sha256Multihash(photo));
    const cidV1 = rawCid(photo);
    assert.equal(ipfsUrl(cidV0), gateway + cidV0);
    assert.equal(ipfsUrl(cidV1), gateway + cidV1);
    assert.equal(ipfsUrl("bafybei" + "0".repeat(52)), "");
    assert.equal(ipfsUrl(cidV1 + "a"), "");
    assert.equal(ipfsUrl(cidV1.slice(0, -1)), "");
});

async function unusedPort() {
    const server = createServer();
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address();
    await new Promise((resolve) => server.close(resolve));
    return port;
}

async function waitForService(started, check, description) {
    for (let attempts = 0; attempts < 50; attempts++) {
        if (started.exitCode !== null) throw new Error(`${description} exited with code ${started.exitCode}.`);
        try {
            if (await check()) return;
        } catch {
            // Give the service time to bind its localhost port.
        }
        await delay(100);
    }
    throw new Error(`Could not connect to ${description}.`);
}

async function openAction(page, button, fields = async () => {}) {
    await button.click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await fields(dialog);
    return dialog;
}

async function confirm(page, dialog) {
    await dialog.locator('button[type="submit"]').click();
    await page.locator("#transaction-status[data-tone=success]").waitFor({ timeout: 20_000 });
    await dialog.waitFor({ state: "hidden" });
}

async function readState(page, bookingId, status) {
    await page.locator(`[data-booking="${bookingId}"] .status-chip`).filter({ hasText: new RegExp(`^${status}$`) }).waitFor();
}

async function assertBalance(page, eth) {
    await page.locator("#balance").filter({ hasText: `${eth} ETH` }).waitFor();
}

test("rental and dispute dashboards sync across browser sessions on Anvil", { timeout: 120_000 }, async (t) => {
    const [rpcPort, webPort] = [await unusedPort(), await unusedPort()];
    const rpcUrl = `http://127.0.0.1:${rpcPort}`;
    const appUrl = `http://127.0.0.1:${webPort}`;
    const anvil = spawn("anvil", ["--host", "127.0.0.1", "--port", String(rpcPort), "--chain-id", "31337", "--silent"],
        { stdio: ["ignore", "ignore", "inherit"] });
    const web = spawn(process.execPath, ["script/serve.mjs"], {
        cwd: root, env: { ...process.env, PORT: String(webPort) }, stdio: ["ignore", "ignore", "inherit"],
    });
    t.after(() => {
        anvil.kill();
        web.kill();
    });

    await Promise.all([
        waitForService(anvil, async () => (await fetch(rpcUrl, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
        })).ok, "Anvil"),
        waitForService(web, async () => (await fetch(appUrl)).ok, "the frontend"),
    ]);
    const rpc = new JsonRpcProvider(rpcUrl, undefined, { pollingInterval: 100, cacheTimeout: -1 });
    t.after(() => rpc.destroy());
    const artifact = JSON.parse(await readFile(new URL("out/CampusRentalEscrow.sol/CampusRentalEscrow.json", root), "utf8"));
    const [coordinator, owner, borrower] = await Promise.all([0, 1, 2].map((index) => rpc.getSigner(index)));
    const escrow = await new ContractFactory(artifact.abi, artifact.bytecode.object, coordinator).deploy();
    await escrow.waitForDeployment();
    const contractAddress = await escrow.getAddress();

    const browser = await chromium.launch();
    t.after(() => browser.close());
    const content = new Map();
    const gatewayRequests = new Set();
    const pageErrors = [];
    let rejectFirstPin = true;
    let borrowerTripodRequestFailed = false;
    const tripodMetadata = Promise.withResolvers();
    async function dashboard(address) {
        const context = await browser.newContext();
        await context.exposeFunction("sendWalletRpc", async ({ method, params }) => {
            try {
                return { result: await rpc.send(method, params ?? []) };
            } catch (error) {
                const rpcError = error.info?.error;
                return { error: { code: rpcError?.code ?? -32000, data: rpcError?.data, message: rpcError?.message ?? error.message } };
            }
        });
        await context.addInitScript(({ address }) => {
            let selectedAddress = address;
            let reconnectAddress = address;
            let chain = "0x7a69";
            let rejectNext = false;
            let staleNonceNext = false;
            let failWrapped4902Next = false;
            const addedChains = [];
            const listeners = new Map();
            function emit(event, value) {
                listeners.get(event)?.forEach((listener) => listener(value));
            }
            window.testWallet = {
                addedChains,
                rejectNext() { rejectNext = true; },
                failNextWithStaleNonce() { staleNonceNext = true; },
                failSwitchWithWrapped4902() { failWrapped4902Next = true; },
                disconnect() {
                    if (selectedAddress) reconnectAddress = selectedAddress;
                    selectedAddress = null;
                    emit("accountsChanged", []);
                },
                switchAccount(next) {
                    selectedAddress = next;
                    reconnectAddress = next;
                    emit("accountsChanged", [next]);
                },
                switchChain(next) {
                    chain = next;
                    emit("chainChanged", next);
                },
            };
            window.ethereum = {
                isMetaMask: true,
                on(event, listener) {
                    if (!listeners.has(event)) listeners.set(event, []);
                    listeners.get(event).push(listener);
                },
                async request({ method, params }) {
                    if (method === "eth_accounts") return selectedAddress ? [selectedAddress] : [];
                    if (method === "eth_requestAccounts") {
                        if (!selectedAddress) selectedAddress = reconnectAddress;
                        return [selectedAddress];
                    }
                    if (method === "eth_chainId") return chain;
                    if (method === "wallet_switchEthereumChain") {
                        if (failWrapped4902Next) {
                            failWrapped4902Next = false;
                            throw Object.assign(new Error("Unrecognized chain ID"), {
                                code: -32603,
                                data: { originalError: { code: 4902 } },
                            });
                        }
                        window.testWallet.switchChain(params[0].chainId);
                        return null;
                    }
                    if (method === "wallet_addEthereumChain") {
                        addedChains.push(params[0]);
                        window.testWallet.switchChain(params[0].chainId);
                        return null;
                    }
                    if (method === "eth_sendTransaction" && rejectNext) {
                        rejectNext = false;
                        throw Object.assign(new Error("User rejected the request"), { code: 4001 });
                    }
                    if (method === "eth_sendTransaction" && staleNonceNext) {
                        staleNonceNext = false;
                        throw Object.assign(new Error("nonce too high"), { code: -32000 });
                    }
                    const { result, error } = await window.sendWalletRpc({ method, params });
                    if (error) throw Object.assign(new Error(error.message), error);
                    return result;
                },
            };
        }, { address });
        await context.route("**/config.js", (route) => route.fulfill({
            contentType: "text/javascript",
            body: `window.APP_CONFIG = ${JSON.stringify({ CONTRACT_ADDRESS: contractAddress, RPC_URL: rpcUrl, PINATA_JWT: "browser-test-token" })};`,
        }));
        await context.route("https://api.pinata.cloud/pinning/**", async (route) => {
            const request = route.request();
            assert.equal(request.method(), "POST");
            assert.equal(request.headers().authorization, "Bearer browser-test-token");
            if (rejectFirstPin) {
                rejectFirstPin = false;
                await route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*" } });
                return;
            }
            let entry;
            if (request.url().endsWith("/pinJSONToIPFS")) {
                const json = request.postDataJSON().pinataContent;
                assert(content.has(json.photoCID));
                assert(json.title && json.description);
                entry = { contentType: "application/json", body: JSON.stringify(json) };
            } else {
                assert(request.headers()["content-type"].startsWith("multipart/form-data"));
                assert(request.postDataBuffer().includes(Buffer.from("photo.png")));
                entry = { contentType: "image/png", body: photo };
            }
            const cid = rawCid(entry.body);
            content.set(cid, entry);
            await route.fulfill({
                json: { IpfsHash: cid },
                headers: { "access-control-allow-origin": "*" },
            });
        });
        await context.route("https://gateway.pinata.cloud/ipfs/**", async (route) => {
            const cid = new URL(route.request().url()).pathname.split("/").at(-1);
            const entry = content.get(cid);
            const isBorrowerTripodRequest = address === borrower.address && entry?.contentType === "application/json"
                && JSON.parse(entry.body).title === "Tripod";
            if (isBorrowerTripodRequest) {
                if (!borrowerTripodRequestFailed) {
                    borrowerTripodRequestFailed = true;
                    await route.fulfill({
                        status: 503,
                        body: "transient gateway failure",
                        headers: { "access-control-allow-origin": "*" },
                    });
                    return;
                }
                await tripodMetadata.promise;
            }
            gatewayRequests.add(cid);
            await route.fulfill({
                ...(entry ?? { status: 404, body: "missing CID" }),
                headers: { "access-control-allow-origin": "*" },
            });
        });
        const page = await context.newPage();
        page.on("pageerror", (error) => pageErrors.push(error.message));
        await page.goto(appUrl);
        return page;
    }

    const [ownerPage, borrowerPage, coordinatorPage] = await Promise.all([
        dashboard(owner.address), dashboard(borrower.address), dashboard(coordinator.address),
    ]);
    const button = (page, name) => page.getByRole("button", { name, exact: true });
    const booking = (page, id) => page.locator(`[data-booking="${id}"]`);
    const listing = (page, id) => page.locator(`[data-listing="${id}"]`);
    async function act(page, name, fields, parent = page) {
        await confirm(page, await openAction(page, button(parent, name), fields));
    }
    const uploadEvidence = (dialog) => dialog.locator('input[type="file"]').setInputFiles(photoInput);

    await coordinatorPage.getByText("Coordinator workspace").waitFor();
    assert.equal(await button(coordinatorPage, "Register profile").isVisible(), false);
    for (const [page, name] of [[ownerPage, "Taylor"], [borrowerPage, "Morgan"]]) {
        const registerDialog = await openAction(page, button(page, "Register profile"), async (dialog) => {
            await dialog.getByLabel("Display name").fill(name);
            await uploadEvidence(dialog);
        });
        if (page === ownerPage) {
            await registerDialog.locator('button[type="submit"]').click();
            await registerDialog.getByText(/Pinata rejected the credential/).waitFor();
            assert.equal((await escrow.users(owner.address)).isRegistered, false);
        }
        await confirm(page, registerDialog);
        await page.getByRole("heading", { name, exact: true }).waitFor();
    }
    assert(content.has((await escrow.users(owner.address)).ipfsAvatarCID));

    async function listEquipment(title, fee) {
        await act(ownerPage, "+ List equipment", async (dialog) => {
            await dialog.getByLabel("Equipment name").fill(title);
            await dialog.getByLabel("Details and condition").fill("Good working condition");
            await dialog.getByLabel("Rental fee (ETH)").fill(fee);
            await dialog.getByLabel("Security deposit (ETH)").fill("0.08");
            await uploadEvidence(dialog);
        });
    }
    await listEquipment("Campus camera", "0.02");
    await borrowerPage.getByRole("heading", { name: "Campus camera", exact: true }).waitFor();
    // Let the gateway retry succeed after the borrower has seen the fallback heading.
    try {
        await listEquipment("Tripod", "0.01");
        await listing(borrowerPage, 2).getByRole("heading", { name: "Equipment #2", exact: true }).waitFor();
    } finally {
        tripodMetadata.resolve();
    }
    await listing(borrowerPage, 2).getByRole("heading", { name: "Tripod", exact: true }).waitFor();
    assert(borrowerTripodRequestFailed);
    await borrowerPage.locator('[data-listing="1"] img').waitFor();
    const cameraCid = (await escrow.listings(1)).ipfsDetailsCID;
    assert(gatewayRequests.has(cameraCid));
    assert.equal(await listing(ownerPage, 1).getByRole("button", { name: "Book equipment" }).count(), 0);
    await borrowerPage.getByLabel("Sort by").selectOption("asc");
    assert.equal(await borrowerPage.locator("[data-listing]").first().getAttribute("data-listing"), "2");

    await borrowerPage.evaluate(() => {
        window.testWallet.failSwitchWithWrapped4902();
        window.testWallet.switchChain("0x1");
    });
    await borrowerPage.getByText(/Switch MetaMask to the local Anvil network/).waitFor();
    await button(borrowerPage, "Switch to Anvil").click();
    await listing(borrowerPage, 1).getByRole("button", { name: "Book equipment" }).waitFor();
    const addedChains = await borrowerPage.evaluate(() => window.testWallet.addedChains);
    assert.equal(addedChains.length, 1);
    assert.equal(addedChains[0].chainId, "0x7a69");
    await borrowerPage.evaluate((address) => window.testWallet.switchAccount(address), owner.address);
    await borrowerPage.getByRole("heading", { name: "Taylor", exact: true }).waitFor();
    assert.equal(await listing(borrowerPage, 1).getByRole("button", { name: "Book equipment" }).count(), 0);
    await borrowerPage.evaluate(() => window.testWallet.disconnect());
    await button(borrowerPage, "Connect MetaMask").waitFor();
    await borrowerPage.locator("#balance").filter({ hasText: /^—$/ }).waitFor();
    assert.equal(await listing(borrowerPage, 1).getByRole("button", { name: "Book equipment" }).count(), 0);
    await button(borrowerPage, "Connect MetaMask").click();
    await borrowerPage.getByRole("heading", { name: "Taylor", exact: true }).waitFor();
    await borrowerPage.evaluate((address) => window.testWallet.switchAccount(address), borrower.address);
    await borrowerPage.getByRole("heading", { name: "Morgan", exact: true }).waitFor();

    const block = await rpc.getBlock("latest");
    await assert.rejects(
        escrow.connect(borrower).bookEquipment.staticCall(1, block.timestamp + 3600, block.timestamp + 7200, {
            value: parseEther("0.0999"),
        }),
        (error) => error.revert?.name === "IncorrectPaymentAmount",
    );

    const bookButton = () => button(listing(borrowerPage, 1), "Book equipment");
    const bookDialog = await openAction(borrowerPage, bookButton());
    await borrowerPage.evaluate(() => window.testWallet.rejectNext());
    await bookDialog.locator('button[type="submit"]').click();
    await bookDialog.getByText("Request rejected in MetaMask.").waitFor();
    await borrowerPage.evaluate(() => window.testWallet.failNextWithStaleNonce());
    await bookDialog.locator('button[type="submit"]').click();
    await bookDialog.getByText(/Clear activity tab data/).waitFor();
    assert.equal(await escrow.bookingCount(), 0n);
    await rpc.send("evm_setAutomine", [false]);
    await bookDialog.locator('button[type="submit"]').click();
    await bookDialog.getByText(/Pending confirmation/).waitFor();
    await rpc.send("evm_mine", []);
    await rpc.send("evm_setAutomine", [true]);
    await borrowerPage.locator("#transaction-status[data-tone=success]").waitFor();
    await bookDialog.waitFor({ state: "hidden" });
    await readState(ownerPage, 1, "Booked");
    const ownerBookingScope = ownerPage.getByRole("combobox", { name: "Show bookings" });
    await ownerBookingScope.selectOption("borrower");
    assert.equal(await booking(ownerPage, 1).count(), 0);
    await ownerBookingScope.selectOption("owner");
    await readState(ownerPage, 1, "Booked");
    await borrowerPage.getByLabel("Availability").selectOption("available");
    assert.equal(await listing(borrowerPage, 1).count(), 0);
    await borrowerPage.getByLabel("Availability").selectOption("all");
    await act(borrowerPage, "Confirm pickup", undefined, booking(borrowerPage, 1));
    await act(borrowerPage, "Report return", uploadEvidence, booking(borrowerPage, 1));
    await readState(ownerPage, 1, "Return reported");
    await booking(ownerPage, 1).getByRole("link", { name: "Return proof" }).waitFor();
    assert(content.has((await escrow.bookings(1)).ipfsReturnCID));
    await act(ownerPage, "Approve return", undefined, booking(ownerPage, 1));
    await readState(borrowerPage, 1, "Resolved");
    await Promise.all([
        assertBalance(coordinatorPage, "0.0004"), assertBalance(ownerPage, "0.0196"), assertBalance(borrowerPage, "0.08"),
    ]);
    // Claim sequentially so the second and third dashboards must observe another wallet's event.
    for (const page of [ownerPage, borrowerPage, coordinatorPage]) {
        await act(page, "Claim funds");
        await assertBalance(page, "0.0");
    }
    assert.equal(await rpc.getBalance(contractAddress), 0n);

    await act(borrowerPage, "Book equipment", undefined, listing(borrowerPage, 1));
    await act(borrowerPage, "Confirm pickup", undefined, booking(borrowerPage, 2));
    await act(borrowerPage, "Report return", uploadEvidence, booking(borrowerPage, 2));
    await act(borrowerPage, "Open dispute", uploadEvidence, booking(borrowerPage, 2));
    await readState(coordinatorPage, 2, "Disputed");
    await booking(coordinatorPage, 2).getByRole("link", { name: "Dispute evidence" }).waitFor();
    await assert.rejects(escrow.connect(owner).approveReturn.staticCall(2),
        (error) => error.revert?.name === "InvalidBookingState");
    await act(coordinatorPage, "Resolve dispute", async (dialog) => {
        await dialog.getByLabel("Owner's deposit award (ETH)").fill("0.03");
    }, booking(coordinatorPage, 2));
    await readState(ownerPage, 2, "Resolved");
    await Promise.all([
        assertBalance(coordinatorPage, "0.0004"), assertBalance(ownerPage, "0.0496"), assertBalance(borrowerPage, "0.05"),
    ]);

    await act(borrowerPage, "Book equipment", undefined, listing(borrowerPage, 1));
    await act(borrowerPage, "Confirm pickup", undefined, booking(borrowerPage, 3));
    await rpc.send("evm_increaseTime", [7201]);
    await rpc.send("evm_mine", []);
    await act(ownerPage, "Open dispute", uploadEvidence, booking(ownerPage, 3));
    await act(coordinatorPage, "Resolve dispute", async (dialog) => {
        const award = dialog.getByLabel("Owner's deposit award (ETH)");
        assert.equal(await award.inputValue(), "0.08");
        assert.equal(await award.getAttribute("readonly"), "");
    }, booking(coordinatorPage, 3));
    await readState(borrowerPage, 3, "Resolved");
    await listing(borrowerPage, 1).getByText("Unavailable", { exact: true }).waitFor();
    assert.equal((await escrow.listings(1)).status, 1n);
    await Promise.all([
        assertBalance(coordinatorPage, "0.0008"), assertBalance(ownerPage, "0.1492"), assertBalance(borrowerPage, "0.05"),
    ]);
    assert.equal(await rpc.getBalance(contractAddress), parseEther("0.2"));

    await act(borrowerPage, "Book equipment", undefined, listing(borrowerPage, 2));
    const pickupDialog = await openAction(borrowerPage, button(booking(borrowerPage, 4), "Confirm pickup"));
    await rpc.send("evm_setAutomine", [false]);
    await pickupDialog.locator('button[type="submit"]').click();
    await pickupDialog.getByText(/Pending confirmation/).waitFor();
    await rpc.send("evm_increaseTime", [3601]);
    await rpc.send("evm_mine", []);
    await rpc.send("evm_setAutomine", [true]);
    await pickupDialog.getByText(/Transaction reverted/).waitFor();
    await pickupDialog.getByRole("button", { name: "Close", exact: true }).click();
    await act(ownerPage, "Expire booking", undefined, booking(ownerPage, 4));
    await readState(borrowerPage, 4, "Expired");
    await assertBalance(borrowerPage, "0.14");

    await act(borrowerPage, "Book equipment", undefined, listing(borrowerPage, 2));
    await act(borrowerPage, "Cancel booking", undefined, booking(borrowerPage, 5));
    await readState(ownerPage, 5, "Cancelled");
    await assertBalance(borrowerPage, "0.23");
    assert.deepEqual(pageErrors, []);
});
