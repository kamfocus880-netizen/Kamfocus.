// Rebuilds the PNG/JPG assets from binary-assets/**/*.b64.
// The GitHub copy of Kam Focus stores images as base64 text; run this before any build.
// Safe to run twice: an existing file is overwritten with the same bytes.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "binary-assets");

function walk(dir) {
  let out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out = out.concat(walk(full));
    else if (name.endsWith(".b64")) out.push(full);
  }
  return out;
}

let count = 0;
try {
  for (const file of walk(source)) {
    const target = join(root, relative(source, file).replace(/\.b64$/, ""));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(readFileSync(file, "utf8").replace(/\s+/g, ""), "base64"));
    count += 1;
  }
} catch (error) {
  if (error && error.code === "ENOENT") process.exit(0);
  throw error;
}
console.log(`[assets] ${count} fichier(s) image restauré(s).`);
