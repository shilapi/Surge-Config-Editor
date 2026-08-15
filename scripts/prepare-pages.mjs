import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(new URL("..", import.meta.url).pathname);
const server = resolve(root, "dist/server");
const client = resolve(root, "dist/client");
const serverCopy = resolve(client, "_server");

const workerConfigPath = resolve(server, "wrangler.json");
const workerConfig = JSON.parse(await readFile(workerConfigPath, "utf8"));
if (Array.isArray(workerConfig.compatibility_flags)) {
  workerConfig.compatibility_flags = [...new Set(workerConfig.compatibility_flags)];
}
delete workerConfig.build;
await writeFile(workerConfigPath, `${JSON.stringify(workerConfig)}\n`, "utf8");

await mkdir(client, { recursive: true });
await cp(server, serverCopy, { recursive: true, force: true });
await build({
  entryPoints: [resolve(serverCopy, "index.js")],
  outfile: resolve(client, "_worker.js"),
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  external: ["node:*", "cloudflare:*"],
  minify: false,
});

const assetsIgnorePath = resolve(client, ".assetsignore");
let assetsIgnore = "";
try { assetsIgnore = await readFile(assetsIgnorePath, "utf8"); } catch { /* generated on first build */ }
if (!assetsIgnore.split(/\r?\n/).includes("_server")) {
  await writeFile(assetsIgnorePath, `${assetsIgnore.trimEnd()}\n_server\n`, "utf8");
}

console.log("Cloudflare Pages output prepared at dist/client (Advanced Mode).");
