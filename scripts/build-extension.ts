import * as fs from "node:fs";
import * as path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dir, "..");
const EXT_DIR = path.join(ROOT_DIR, "extension");

const ENTRYPOINTS: ReadonlyArray<{ entry: string; outName: string }> = [
  { entry: "src/extension/content/index.ts", outName: "content.js" },
  { entry: "src/extension/popup.ts", outName: "popup.js" },
  { entry: "src/extension/background.ts", outName: "background.js" },
];

async function buildExtension(): Promise<void> {
  for (const { entry, outName } of ENTRYPOINTS) {
    const entryPath = path.join(ROOT_DIR, entry);
    const result = await Bun.build({
      entrypoints: [entryPath],
      outdir: EXT_DIR,
      naming: outName,
      target: "browser",
      format: "iife",
      minify: false,
    });

    if (!result.success) {
      console.error(`[build:ext] Failed to build ${entry} -> extension/${outName}`);
      for (const log of result.logs) {
        console.error(log);
      }
      process.exit(1);
    }

    const outPath = path.join(EXT_DIR, outName);
    const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(2);
    console.log(`[build:ext] extension/${outName} (${sizeKb} KB)`);
  }
}

await buildExtension();
