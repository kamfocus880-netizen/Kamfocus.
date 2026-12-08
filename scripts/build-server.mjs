/**
 * Bundle the API for Node.
 * The native esbuild binary does not run on Termux (android-arm64).
 * This script falls back to esbuild-wasm, which is pure WebAssembly.
 */
import { createRequire } from "node:module";
import fs from "node:fs";

const require = createRequire(import.meta.url);

async function loadEsbuild() {
  try {
    const esbuild = await import("esbuild");
    await esbuild.transform("export {}", { loader: "js" });
    console.log("[build] esbuild natif");
    return esbuild;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[build] esbuild natif indisponible (${reason}). Repli esbuild-wasm.`);
    const esbuild = await import("esbuild-wasm");
    const wasmPath = require.resolve("esbuild-wasm/esbuild.wasm");
    const wasmModule = await WebAssembly.compile(fs.readFileSync(wasmPath));
    await esbuild.initialize({ wasmModule });
    return esbuild;
  }
}

const esbuild = await loadEsbuild();
await esbuild.build({
  entryPoints: ["server/_core/index.ts"],
  platform: "node",
  packages: "external",
  bundle: true,
  format: "esm",
  outfile: "dist/index.mjs",
  logLevel: "info",
});
console.log("[build] dist/index.mjs");
