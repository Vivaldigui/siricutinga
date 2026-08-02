import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { n8nInboundSchema, n8nSendSchema, n8nStateSchema } from "../src/n8n-primary.js";

const root = resolve(process.cwd(), "../..");
const workflowPath = resolve(root, "n8n/migrated/03-n8n-primary-automation.json");
const originalPath = resolve(root, "n8n/original/Workflow Sucupira 60+ - corrigido v2.json");
const workflow = JSON.parse(readFileSync(workflowPath, "utf8")) as {
  active: boolean;
  nodes: Array<{ name: string; type: string; parameters: unknown; credentials?: unknown }>;
  connections: Record<string, unknown>;
};
const serialized = JSON.stringify(workflow);
const node = (name: string) => workflow.nodes.find((candidate) => candidate.name === name);

const inbound = {
  eventId: "uaz:synthetic:message-1",
  provider: "UAZAPI",
  providerAccountId: "synthetic-instance",
  providerMessageId: "message-1",
  chatId: "999000000101@s.whatsapp.net",
  phone: "+999000000101",
  contactName: "Contato sintético",
  messageType: "TEXT",
  text: "preço",
  interactiveId: null,
  fromMe: false,
  wasSentByApi: false,
  isGroup: false,
  occurredAt: "2026-08-01T12:00:00.000Z",
  rawPayload: {},
} as const;

describe("contrato da automação primária do n8n", () => {
  it("mantém o workflow novo inativo", () => expect(workflow.active).toBe(false));
  it("preserva o workflow original byte a byte", () => {
    expect(createHash("sha256").update(readFileSync(originalPath)).digest("hex").toUpperCase()).toBe("530684D0ED01F0330C191882A33E0B791AF2A9B3240D590828EFC3ACD51BD6BE");
  });
  it("recebe UAZAPI diretamente no n8n", () => expect(node("Webhook UAZAPI primário")?.type).toBe("n8n-nodes-base.webhook"));
  it("registra inbound no CRM", () => expect(node("Registrar inbound no CRM")?.type).toBe("n8n-nodes-base.httpRequest"));
  it("consulta contexto permanente", () => expect(node("Consultar contexto CRM")).toBeTruthy());
  it("bloqueia HUMAN, PAUSED e resolvida pelo campo automatable", () => expect(node("ACTIVE e conversa aberta?")).toBeTruthy());
  it("reconsulta a geração imediatamente antes do envio", () => expect(node("Ainda pode responder?")).toBeTruthy());
  it("mantém deduplicação temporária no Redis isolado", () => expect(node("Redis n8n - deduplicar messageId")?.credentials).toBeTruthy());
  it("mantém buffer fragmentado e agregação no n8n", () => {
    expect(node("Buffer de aproximadamente 9 segundos")).toBeTruthy();
    expect(node("Agregar fragmentos do buffer")).toBeTruthy();
  });
  it("transcreve áudio após download técnico pelo CRM", () => {
    expect(node("Baixar mídia via CRM")).toBeTruthy();
    expect(node("Transcrever áudio com OpenAI")).toBeTruthy();
  });
  it("mantém classificador determinístico e agente de IA", () => {
    expect(node("Classificador determinístico")).toBeTruthy();
    expect(node("Agente de IA")).toBeTruthy();
  });
  it("preserva quantidades e lojas do fluxo de compra", () => {
    const classifier = JSON.stringify(node("Classificador determinístico")?.parameters);
    for (const value of [1, 2, 3, 4, 5, 6, 9, 12]) expect(classifier).toContain(String(value));
    for (const value of ["SITE", "MERCADO_LIVRE", "SHOPEE"]) expect(classifier).toContain(value);
  });
  it("persiste estado, opt-in, opt-out e handoff via CRM", () => {
    expect(node("Persistir quantidade loja link e pipeline")).toBeTruthy();
    expect(node("Persistir opt-in opt-out e supressão")).toBeTruthy();
    expect(node("Registrar handoff no CRM")).toBeTruthy();
  });
  it("mantém follow-up e campanhas sob orquestração do n8n", () => {
    expect(node("Aguardar follow-up no n8n")?.type).toBe("n8n-nodes-base.wait");
    expect(node("Agendamento de campanhas pelo n8n")?.type).toBe("n8n-nodes-base.scheduleTrigger");
  });
  it("não contém token ou credencial UAZAPI", () => {
    expect(serialized).not.toMatch(/UAZAPI_TOKEN|N8N_PRIMARY_UAZAPI_CREDENTIAL|httpHeaderAuth/);
  });
  it("não contém segredo literal de callback", () => expect(serialized).not.toMatch(/N8N_CALLBACK_SECRET\s*[:=]\s*[A-Za-z0-9_-]{24,}/));
  it("valida payload inbound e rejeita provider diferente", () => {
    expect(n8nInboundSchema.parse(inbound).provider).toBe("UAZAPI");
    expect(n8nInboundSchema.safeParse({ ...inbound, provider: "META_CLOUD_API" }).success).toBe(false);
  });
  it("valida versão da conversa no estado", () => expect(n8nStateSchema.safeParse({ automationGeneration: 3, state: "waiting_quantity", selectedQuantity: 3, selectedStore: "SITE", metadata: {} }).success).toBe(true));
  it("rejeita quantidade fora do catálogo", () => expect(n8nStateSchema.safeParse({ automationGeneration: 0, selectedQuantity: 7, metadata: {} }).success).toBe(false));
  it("exige responseId estável e metadados N8N", () => {
    const result = n8nSendSchema.safeParse({ eventId: "send:stable-response-id", conversationId: "10000000-0000-4000-8000-000000000001", sourceMessageId: "20000000-0000-4000-8000-000000000001", responseId: "stable-response-id", automationGeneration: 0, type: "TEXT", text: "simulação", metadata: { origin: "N8N", workflowId: "03", executionId: "1" } });
    expect(result.success).toBe(true);
  });
  it("workflow possui saídas para conflito e estado alterado", () => expect(node("Registrar conflito ou estado alterado")).toBeTruthy());
  it("workflow possui exatamente um conjunto de nomes únicos", () => expect(new Set(workflow.nodes.map(({ name }) => name)).size).toBe(workflow.nodes.length));
});

describe("separação de responsabilidades no código", () => {
  const worker = readFileSync(resolve(root, "apps/worker/src/main.ts"), "utf8");
  const migration = readFileSync(resolve(root, "packages/database/prisma/migrations/202608010002_n8n_primary_automation/migration.sql"), "utf8");
  it("worker usa filas técnicas explicitamente nomeadas", () => {
    expect(worker).toContain("outbound-transport");
    expect(worker).toContain("campaign-transport");
  });
  it("worker não contém agente, intenção, menu ou fluxo de compra", () => expect(worker).not.toMatch(/OpenAI|classif.*inten|waiting_quantity|selectedStore|follow-up/i));
  it("PostgreSQL garante uma resposta principal por mensagem de origem", () => {
    expect(migration).toContain("messages_one_primary_response_per_source_key");
    expect(migration).toContain('ON "messages"("workspace_id", "conversation_id", "source_message_id")');
  });
  it("PostgreSQL registra SIMULATED", () => expect(migration).toContain("SIMULATED"));
});
