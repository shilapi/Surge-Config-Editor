import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(new URL("..", import.meta.url).pathname);
const server = resolve(root, "dist/server");
const client = resolve(root, "dist/client");
const serverCopy = resolve(client, "_server");

await mkdir(client, { recursive: true });
await cp(server, serverCopy, { recursive: true, force: true });
await writeFile(
  resolve(client, "_worker.js"),
  'export { default } from "./_server/index.js";\n',
  "utf8",
);

const assetsIgnorePath = resolve(client, ".assetsignore");
let assetsIgnore = "";
try { assetsIgnore = await readFile(assetsIgnorePath, "utf8"); } catch { /* generated on first build */ }
if (!assetsIgnore.split(/\r?\n/).includes("_server")) {
  await writeFile(assetsIgnorePath, `${assetsIgnore.trimEnd()}\n_server\n`, "utf8");
}

console.log("Cloudflare Pages output prepared at dist/client (Advanced Mode).");
