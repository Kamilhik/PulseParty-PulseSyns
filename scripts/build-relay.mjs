import { build } from "esbuild";
import { cp, mkdir, writeFile, readFile } from "node:fs/promises";
import { zipSync } from "fflate";
const version = JSON.parse(await readFile("package.json", "utf8")).version;
await mkdir("dist/relay", { recursive: true });
await build({ entryPoints: ["server/main.ts"], outfile: "dist/relay/main.mjs", bundle: true,
  platform: "node", target: "node22", format: "esm", legalComments: "eof" });
await cp("web", "dist/relay/web", { recursive: true });
const notices = "PulseParty HTTP relay bundles Zod under the MIT license.\n\n" + await readFile("node_modules/zod/LICENSE", "utf8");
await writeFile("dist/relay/THIRD_PARTY_NOTICES.txt", notices);
await writeFile("dist/relay/package.json", JSON.stringify({ name: "pulseparty-relay", version,
  private: true, type: "module", engines: { node: ">=22.12" }, scripts: { start: "node main.mjs" } }, null, 2));
const files = { "main.mjs": new Uint8Array(await readFile("dist/relay/main.mjs")),
  "package.json": new Uint8Array(await readFile("dist/relay/package.json")),
  "THIRD_PARTY_NOTICES.txt": new TextEncoder().encode(notices) };
for (const file of ["invite.html", "invite.js", "invite.css"])
  files["web/" + file] = new Uint8Array(await readFile("web/" + file));
await writeFile(`dist/PulseParty-relay-${version}.zip`, zipSync(files, { level: 9 }));
console.log(`Portable HTTP relay: dist/PulseParty-relay-${version}.zip (Node only, no npm install or Cloudflare SDK)`);
