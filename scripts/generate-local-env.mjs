import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const target = resolve(root, ".env");
const force = process.argv.includes("--force");
const webhooksOnly = process.argv.includes("--webhooks-only");
if (existsSync(target) && !force && !webhooksOnly) {
  process.stderr.write(".env ja existe; use --force somente depois de confirmar que nao contem credenciais reais.\n");
  process.exit(2);
}

const secret = (bytes = 32) => randomBytes(bytes).toString("base64url");
const postgresPassword = secret(24);
const storagePassword = secret(24);
const replacements = new Map([
  ["POSTGRES_PASSWORD", postgresPassword],
  ["DATABASE_URL", `postgresql://sucupira:${postgresPassword}@localhost:15432/sucupira_crm?schema=public`],
  ["JWT_ACCESS_SECRET", secret()],
  ["JWT_REFRESH_SECRET", secret()],
  ["CREDENTIAL_ENCRYPTION_KEY", randomBytes(32).toString("base64")],
  ["META_APP_SECRET", secret()],
  ["META_VERIFY_TOKEN", secret()],
  ["UAZAPI_WEBHOOK_SECRET", secret()],
  ["N8N_ENCRYPTION_KEY", secret()],
  ["N8N_WEBHOOK_SECRET", secret()],
  ["N8N_CALLBACK_SECRET", secret()],
  ["WORKER_CALLBACK_SECRET", secret()],
  ["PASSWORD_RESET_WEBHOOK_SECRET", secret()],
  ["PASSWORD_RESET_WEBHOOK_URL", "http://n8n:5678/webhook/password-reset"],
  ["ORDERS_INTEGRATION_SECRET", secret()],
  ["MINIO_ROOT_USER", "minio-local"],
  ["MINIO_ROOT_PASSWORD", storagePassword],
  ["S3_ACCESS_KEY", "minio-local"],
  ["S3_SECRET_KEY", storagePassword],
  ["AUTOMATION_ENGINE", "N8N"],
  ["INBOUND_OWNER", "N8N"],
  ["N8N_DRY_RUN", "true"],
  ["OUTBOUND_ENABLED", "false"],
  ["CAMPAIGNS_ENABLED", "false"],
  ["CAMPAIGN_REAL_SEND_ENABLED", "false"],
  ["CANARY_PHONE_NUMBERS", ""],
]);

if (webhooksOnly) {
  for (const key of [...replacements.keys()]) {
    if (!["META_APP_SECRET", "META_VERIFY_TOKEN", "UAZAPI_WEBHOOK_SECRET"].includes(key)) replacements.delete(key);
  }
}

const template = readFileSync(webhooksOnly ? target : resolve(root, ".env.example"), "utf8");
const output = template
  .split(/\r?\n/)
  .map((line) => {
    const match = /^([A-Z0-9_]+)=/.exec(line);
    return match && replacements.has(match[1]) ? `${match[1]}=${replacements.get(match[1])}` : line;
  })
  .join("\n");
writeFileSync(target, output, { encoding: "utf8", mode: 0o600 });
process.stdout.write(webhooksOnly ? "Segredos locais de webhook atualizados.\n" : ".env local gerado; outbound e campanhas permanecem bloqueados.\n");
