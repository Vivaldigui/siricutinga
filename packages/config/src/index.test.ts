import { describe, expect, it } from "vitest";
import { decryptCredential, encryptCredential, loadEnv, maskSecret } from "./index.js";

const baseEnv = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://localhost/test",
  REDIS_URL: "redis://localhost",
  JWT_ACCESS_SECRET: "a".repeat(32),
  JWT_REFRESH_SECRET: "b".repeat(32),
  CREDENTIAL_ENCRYPTION_KEY: "c".repeat(32),
};

describe("configuração segura", () => {
  it("cifra e decifra credenciais", () => {
    const key = "chave-segura-com-trinta-e-dois!!";
    const encrypted = encryptCredential("token-secreto", key);
    expect(encrypted).not.toContain("token-secreto");
    expect(decryptCredential(encrypted, key)).toBe("token-secreto");
  });
  it("mascara tokens", () => expect(maskSecret("abcdefghijkl")).toBe("abc…jkl"));
  it("recusa valores de exemplo em produção", () =>
    expect(() => loadEnv({ ...baseEnv, NODE_ENV: "production", JWT_ACCESS_SECRET: "example-change-me-at-least-32-characters" })).toThrow());
  it("aceita produção segura com providers ainda desativados", () =>
    expect(loadEnv({
      ...baseEnv,
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://crm:senha-forte@postgres:5432/crm",
      N8N_WEBHOOK_SECRET: "n".repeat(32),
      N8N_CALLBACK_SECRET: "c".repeat(32),
      WORKER_CALLBACK_SECRET: "w".repeat(32),
      PASSWORD_RESET_WEBHOOK_URL: "https://hooks.example.org/password-reset",
      PASSWORD_RESET_WEBHOOK_SECRET: "p".repeat(32),
      ORDERS_INTEGRATION_SECRET: "o".repeat(32),
      S3_ACCESS_KEY: "sucupira-storage",
      S3_SECRET_KEY: "s".repeat(32),
    }).NODE_ENV).toBe("production"));
  it("recusa outbound sem numero canario", () =>
    expect(() => loadEnv({ ...baseEnv, OUTBOUND_ENABLED: "true", CANARY_PHONE_NUMBERS: "" })).toThrow(/CANARY_PHONE_NUMBERS/));
  it("recusa campanhas quando outbound esta desativado", () =>
    expect(() => loadEnv({ ...baseEnv, CAMPAIGNS_ENABLED: "true", OUTBOUND_ENABLED: "false" })).toThrow(/OUTBOUND_ENABLED/));
  it("usa N8N como dono e aceita aliases temporarios", () => {
    expect(loadEnv(baseEnv).INBOUND_OWNER).toBe("N8N");
    expect(loadEnv({ ...baseEnv, INBOUND_OWNER: "LEGACY" }).INBOUND_OWNER).toBe("LEGACY");
    expect(loadEnv({ ...baseEnv, INBOUND_OWNER: "LEGACY_N8N" }).INBOUND_OWNER).toBe("LEGACY_N8N");
  });
});
