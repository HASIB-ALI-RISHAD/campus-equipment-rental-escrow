import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const address = `0x${"ab".repeat(20)}`;
const hash = `0x${"cd".repeat(32)}`;
const abi = [{ type: "constructor", inputs: [], stateMutability: "nonpayable" }];
const previous = "// Previous working deployment\n";

async function runExporter(t, edit = () => {}) {
    const root = await mkdtemp(path.join(tmpdir(), "escrow-export-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const script = path.join(root, "script/export-deployment.mjs");
    const artifactFile = path.join(root, "out/CampusRentalEscrow.sol/CampusRentalEscrow.json");
    const broadcastFile = path.join(root, "broadcast/Deploy.s.sol/31337/run-latest.json");
    const frontendFile = path.join(root, "frontend/abi.js");
    for (const file of [script, artifactFile, broadcastFile, frontendFile]) {
        await mkdir(path.dirname(file), { recursive: true });
    }
    const artifact = { abi, bytecode: { object: "0x60ab6000" } };
    const deployment = {
        hash, contractName: "CampusRentalEscrow", transactionType: "CREATE", contractAddress: address,
        transaction: { input: "0x60AB6000", chainId: "0x7a69" },
    };
    const receipt = { transactionHash: hash, contractAddress: address, status: "0x1", gasUsed: "0x5208" };
    const broadcast = { chain: 31337, transactions: [deployment], receipts: [receipt] };
    edit({ artifact, broadcast, deployment, receipt });
    await copyFile(new URL("../script/export-deployment.mjs", import.meta.url), script);
    await writeFile(artifactFile, JSON.stringify(artifact));
    await writeFile(broadcastFile, JSON.stringify(broadcast));
    await writeFile(frontendFile, previous);
    const result = spawnSync(process.execPath, [script], { encoding: "utf8" });
    assert.ifError(result.error);
    return { ...result, frontend: await readFile(frontendFile, "utf8") };
}

test("exports the confirmed address and ABI and reports receipt gas", async (t) => {
    const result = await runExporter(t);
    assert.equal(result.status, 0, result.stderr);
    const exported = await import(`data:text/javascript,${encodeURIComponent(result.frontend)}`);
    assert.deepEqual(exported.deployment, { address, chainId: 31337 });
    assert.deepEqual(exported.abi, abi);
    assert.match(result.stdout, /21000 gas/);
});

test("accepts a broadcast with the chain ID and creation data recorded in the transaction", async (t) => {
    const result = await runExporter(t, ({ broadcast, deployment }) => {
        delete broadcast.chain;
        deployment.transaction.data = deployment.transaction.input;
        delete deployment.transaction.input;
    });
    assert.equal(result.status, 0, result.stderr);
});

const invalid = [
    ["stale bytecode", ({ artifact }) => { artifact.bytecode.object = "0x6001"; }, /bytecode differs/],
    ["wrong broadcast chain", ({ broadcast }) => { broadcast.chain = 1; }, /chain 31337/],
    ["wrong transaction chain", ({ deployment }) => { deployment.transaction.chainId = "0x1"; }, /chain 31337/],
    ["unrelated receipt", ({ receipt }) => { receipt.transactionHash = `0x${"ef".repeat(32)}`; }, /successfully/],
    ["reverted deployment", ({ receipt }) => { receipt.status = "0x0"; }, /successfully/],
    ["mismatched address", ({ receipt }) => { receipt.contractAddress = `0x${"ef".repeat(20)}`; }, /address must match/],
];
for (const [description, edit, diagnostic] of invalid) {
    test(`preserves the frontend deployment on ${description}`, async (t) => {
        const result = await runExporter(t, edit);
        assert.equal(result.status, 1);
        assert.match(result.stderr, diagnostic);
        assert.equal(result.frontend, previous);
    });
}
