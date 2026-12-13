import process from "node:process";
import { tmpdir } from "node:os";
// Build only the card and its synthetic snapshot. No application env or Supabase client.
import { build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwind from "@tailwindcss/vite";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const snapshot = JSON.parse(readFileSync("spy-simulation.local", "utf8"));
if (!snapshot.result.length) throw Error("请先运行 pnpm investment:simulate");
const outDir = mkdtempSync(resolve(tmpdir(), "homebank-spy-"));
const options = {
  configFile: false,
  envDir: false,
  publicDir: false,
  build: { outDir, emptyOutDir: false },
};
await build({
  ...options,
  build: {
    ...options.build,
    rollupOptions: { input: resolve("scripts/spy-preview.html") },
  },
  plugins: [vue(), tailwind()],
});
writeFileSync(resolve(outDir, "snapshot.json"), JSON.stringify(snapshot));
const server = await preview({
  ...options,
  preview: { host: "127.0.0.1", port: 4188, strictPort: true },
});
process.stdout.write(
  server.resolvedUrls.local[0] + "scripts/spy-preview.html\n",
);
