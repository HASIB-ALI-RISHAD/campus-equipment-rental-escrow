const pinningApi = "https://api.pinata.cloud/pinning/";
const defaultGateway = "https://gateway.pinata.cloud/ipfs/";

function isCid(value) {
    return typeof value === "string" && /^[a-zA-Z0-9]{20,128}$/.test(value);
}

export function ipfsUrl(cid) {
    if (!isCid(cid)) return "";
    const gateway = new URL(window.APP_CONFIG?.IPFS_GATEWAY || defaultGateway);
    if (gateway.protocol !== "https:" && gateway.protocol !== "http:") return "";
    return `${gateway.href.replace(/\/?$/, "/")}${cid}`;
}

async function pin(endpoint, body, json = false) {
    const token = window.APP_CONFIG?.PINATA_JWT?.trim();
    if (!token || token === "YOUR_PINATA_JWT_HERE") {
        throw new Error("Add your Pinata JWT to frontend/config.js before uploading.");
    }
    const headers = { Authorization: `Bearer ${token}` };
    if (json) headers["Content-Type"] = "application/json";

    const response = await fetch(new URL(endpoint, pinningApi), {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(60_000),
    });
    if (response.status === 401) {
        throw new Error("Pinata rejected the credential. Copy the full JWT from Pinata into frontend/config.js.");
    }
    if (response.status === 403) {
        throw new Error("Pinata denied this upload. Check that the key has file and JSON pinning permissions.");
    }
    if (!response.ok) throw new Error(`Pinata upload failed (HTTP ${response.status}).`);
    const { IpfsHash } = await response.json();
    if (!isCid(IpfsHash)) throw new Error("Pinata did not return a valid CID.");
    return IpfsHash;
}

export function pinFileToIPFS(file) {
    if (!(file instanceof File) || !file.size) throw new Error("Select a non-empty file.");
    const body = new FormData();
    body.append("file", file);
    body.append("pinataOptions", JSON.stringify({ cidVersion: 1 }));
    return pin("pinFileToIPFS", body);
}

export function pinJSONToIPFS(metadata) {
    return pin("pinJSONToIPFS", JSON.stringify({
        pinataContent: metadata,
        pinataOptions: { cidVersion: 1 },
    }), true);
}

export async function readEquipmentMetadata(cid) {
    const url = ipfsUrl(cid);
    if (!url) return null;
    let response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if ([404, 429, 502, 503, 504].includes(response.status)) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    }
    if (!response.ok) throw new Error(`Equipment metadata could not be loaded (HTTP ${response.status}).`);
    const { title, description, photoCID } = await response.json();
    return {
        title: typeof title === "string" ? title.slice(0, 100) : "",
        description: typeof description === "string" ? description.slice(0, 1600) : "",
        photoCID: isCid(photoCID) ? photoCID : "",
    };
}
