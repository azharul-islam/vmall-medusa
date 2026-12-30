#!/usr/bin/env node
/**
 * Entry point for `npm run product-images`.
 *
 * Medusa's own `exec` CLI rejects unknown flags (yargs strict), so this tiny
 * launcher gives the script normal `--flags`:
 *  - `--dry-run` (or no `--product`) runs through ts-node with no Medusa
 *    container, database or S3 connection, so conversion previews work offline.
 *  - a real `--product <id|handle>` upload goes through Medusa's exec command
 *    directly so the script gets the initialized container.
 */
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const root = path.resolve(__dirname, "..")
const script = path.join(root, "src/scripts/upload-product-images.ts")
const args = process.argv.slice(2)
const dryRun = args.includes("--dry-run")
const hasProduct = args.some(
  (arg) => arg === "--product" || arg.startsWith("--product=")
)

if (!dryRun && hasProduct) {
  const { default: exec } = require("@medusajs/medusa/commands/exec")
  exec({ file: script, args })
} else {
  const tsNodeBin = require.resolve("ts-node/dist/bin.js")
  const result = spawnSync(
    process.execPath,
    [tsNodeBin, "--transpile-only", script, ...args],
    { cwd: root, stdio: "inherit" }
  )
  process.exit(result.status ?? 1)
}
