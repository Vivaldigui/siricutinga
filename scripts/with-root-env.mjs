import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const rootEnvPath = resolve(root, ".env");
const fileEnv = {};
if (existsSync(rootEnvPath)) {
  for (const line of readFileSync(rootEnvPath, "utf8").split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) fileEnv[match[1]] = match[2];
  }
}

if (!process.argv[2]) {
  process.stderr.write("Informe o executavel e seus argumentos.\n");
  process.exit(2);
}

const result = spawnSync("pnpm", ["exec", ...process.argv.slice(2)], {
  cwd: resolve(root, "packages/database"),
  env: { ...fileEnv, ...process.env },
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
