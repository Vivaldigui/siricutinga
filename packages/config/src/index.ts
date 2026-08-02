import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";

const optionalUrl = z.string().url().or(z.literal(""));

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  ALLOWED_ORIGINS: z.string().default("http://localhost:3000"),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  CREDENTIAL_ENCRYPTION_KEY: z.string().min(32),
  META_GRAPH_API_VERSION: z.string().default(""),
  META_APP_SECRET: z.string().default(""),
  META_VERIFY_TOKEN: z.string().default(""),
  META_ACCESS_TOKEN: z.string().default(""),
  META_WABA_ID: z.string().default(""),
  META_PHONE_NUMBER_ID: z.string().default(""),
  UAZAPI_BASE_URL: optionalUrl.default(""),
  UAZAPI_TOKEN: z.string().default(""),
  UAZAPI_WEBHOOK_SECRET: z.string().default(""),
  AUTOMATION_ENGINE: z.literal("N8N").default("N8N"),
  N8N_BASE_URL: optionalUrl.default(""),
  N8N_DRY_RUN: z.enum(["true", "false"]).default("true"),
  N8N_REDIS_URL: z.string().default("redis://n8n-redis:6379/0"),
  N8N_CRM_WORKSPACE_ID: z.string().uuid().optional(),
  N8N_INBOUND_WEBHOOK_URL: optionalUrl.default(""),
  N8N_WEBHOOK_SECRET: z.string().default(""),
  N8N_CALLBACK_SECRET: z.string().default(""),
  WORKER_CALLBACK_SECRET: z.string().default(""),
  PASSWORD_RESET_WEBHOOK_URL: optionalUrl.default(""),
  PASSWORD_RESET_WEBHOOK_SECRET: z.string().default(""),
  INBOUND_OWNER: z.enum(["N8N", "CRM", "LEGACY", "LEGACY_N8N"]).default("N8N"),
  OUTBOUND_ENABLED: z.enum(["true", "false"]).default("false"),
  CAMPAIGNS_ENABLED: z.enum(["true", "false"]).default("false"),
  CANARY_PHONE_NUMBERS: z.string().default(""),
  ORDERS_INTEGRATION_SECRET: z.string().default(""),
  S3_ACCESS_KEY: z.string().default(""),
  S3_SECRET_KEY: z.string().default(""),
  CAMPAIGN_REAL_SEND_ENABLED: z.enum(["true", "false"]).default("false"),
});

export type AppEnv = z.infer<typeof envSchema>;

const requiredProductionSecrets: Array<keyof AppEnv> = [
  "JWT_ACCESS_SECRET",
  "JWT_REFRESH_SECRET",
  "CREDENTIAL_ENCRYPTION_KEY",
  "N8N_WEBHOOK_SECRET",
  "N8N_CALLBACK_SECRET",
  "WORKER_CALLBACK_SECRET",
  "PASSWORD_RESET_WEBHOOK_SECRET",
  "ORDERS_INTEGRATION_SECRET",
  "S3_ACCESS_KEY",
  "S3_SECRET_KEY",
];

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const env = envSchema.parse(source);
  if (env.OUTBOUND_ENABLED === "true" && !env.CANARY_PHONE_NUMBERS.split(",").some((value) => value.trim())) {
    throw new Error("CANARY_PHONE_NUMBERS e obrigatorio quando OUTBOUND_ENABLED=true");
  }
  if (env.CAMPAIGNS_ENABLED === "true" && env.OUTBOUND_ENABLED !== "true") {
    throw new Error("OUTBOUND_ENABLED deve estar ativo antes de CAMPAIGNS_ENABLED");
  }
  if (env.NODE_ENV === "production") {
    for (const key of requiredProductionSecrets) {
      const value = String(env[key]);
      if (!value || /example|change-me|local-only/i.test(value)) {
        throw new Error(`Configuração insegura em produção: ${key}`);
      }
    }
    if (/example|change-me|local-only/i.test(env.DATABASE_URL)) {
      throw new Error("Configuração insegura em produção: DATABASE_URL");
    }
    if (!env.PASSWORD_RESET_WEBHOOK_URL) throw new Error("PASSWORD_RESET_WEBHOOK_URL é obrigatória em produção");
    const metaInboundConfigured = Boolean(env.META_APP_SECRET || env.META_VERIFY_TOKEN);
    if (metaInboundConfigured && (!env.META_APP_SECRET || !env.META_VERIFY_TOKEN)) {
      throw new Error("Configuração de webhook Meta incompleta para produção");
    }
    const metaOutboundConfigured = Boolean(env.META_ACCESS_TOKEN || env.META_WABA_ID || env.META_PHONE_NUMBER_ID);
    if ((metaOutboundConfigured || env.INBOUND_OWNER === "CRM" || env.CAMPAIGN_REAL_SEND_ENABLED === "true") &&
        (!/^v\d+\.\d+$/.test(env.META_GRAPH_API_VERSION) || !env.META_APP_SECRET || !env.META_VERIFY_TOKEN || !env.META_ACCESS_TOKEN || !env.META_WABA_ID || !env.META_PHONE_NUMBER_ID)) {
      throw new Error("Configuração Meta incompleta para produção");
    }
    const uazOutboundConfigured = Boolean(env.UAZAPI_BASE_URL || env.UAZAPI_TOKEN);
    if (uazOutboundConfigured && (!env.UAZAPI_BASE_URL || !env.UAZAPI_TOKEN || !env.UAZAPI_WEBHOOK_SECRET)) {
      throw new Error("Configuração UAZAPI incompleta para produção");
    }
    if (env.INBOUND_OWNER === "CRM" && (!env.META_APP_SECRET || !env.META_VERIFY_TOKEN)) {
      throw new Error("Meta deve estar configurada antes de ativar INBOUND_OWNER=CRM");
    }
  }
  return env;
}

function deriveKey(keyMaterial: string): Buffer {
  const decoded = Buffer.from(keyMaterial, "base64");
  if (decoded.length === 32) return decoded;
  return Buffer.from(keyMaterial.padEnd(32, "0").slice(0, 32), "utf8");
}

export function encryptCredential(plaintext: string, keyMaterial: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(keyMaterial), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptCredential(envelope: string, keyMaterial: string): string {
  const [version, iv, tag, ciphertext] = envelope.split(".");
  if (version !== "v1" || !iv || !tag || !ciphertext) throw new Error("Envelope de credencial inválido");
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(keyMaterial), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}

export function maskSecret(value: string): string {
  if (!value) return "";
  if (value.length <= 8) return "********";
  return `${value.slice(0, 3)}…${value.slice(-3)}`;
}
