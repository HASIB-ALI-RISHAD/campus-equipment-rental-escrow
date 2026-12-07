// Copy to frontend/config.js and add a Pinata key scoped to file and JSON pinning.
// Serve this file only on localhost. Leave CONTRACT_ADDRESS empty to use abi.js.
window.APP_CONFIG = {
    PINATA_JWT: "",
    CONTRACT_ADDRESS: "",
    CHAIN_ID: 31337,
    RPC_URL: "http://127.0.0.1:8545",
    IPFS_GATEWAY: "https://gateway.pinata.cloud/ipfs/",
};
