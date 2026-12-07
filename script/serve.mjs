import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const port = Number(process.env.PORT ?? 3000);
const frontend = new URL("../frontend/", import.meta.url);
const ethers = new URL("../node_modules/ethers/dist/ethers.min.js", import.meta.url);
const localHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
const contentTypes = {
    html: "text/html; charset=utf-8",
    css: "text/css; charset=utf-8",
    js: "text/javascript; charset=utf-8",
    jpg: "image/jpeg",
    webp: "image/webp",
};

createServer(async (request, response) => {
    if (!localHosts.has(request.headers.host)) {
        response.writeHead(403).end();
        return;
    }
    const path = request.url?.split("?")[0];
    const file = path === "/" ? "index.html" : path?.slice(1);
    const extension = file?.match(/^[a-z][a-z0-9.-]*\.(html|css|js|jpg|webp)$/i)?.[1];
    if (!["GET", "HEAD"].includes(request.method) || !extension || file.includes("..")) {
        response.writeHead(404).end();
        return;
    }

    try {
        const body = await readFile(file === "ethers.js" ? ethers : new URL(file, frontend));
        response.writeHead(200, {
            "Content-Type": contentTypes[extension],
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        });
        response.end(request.method === "HEAD" ? undefined : body);
    } catch (error) {
        if (error.code === "ENOENT") {
            if (file === "config.js") {
                response.writeHead(200, { "Content-Type": contentTypes.js, "Cache-Control": "no-store" }).end();
                return;
            }
            response.writeHead(404).end();
            return;
        }
        response.writeHead(500).end();
        console.error(error.message);
    }
}).listen(port, "127.0.0.1", () => console.log(`Campus Equipment Rental at http://127.0.0.1:${port}`));
