import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { io, type Socket } from "socket.io-client";

type Json = Record<string, any>;
type StepResult = { name: string; status: "passed" | "failed"; durationMs: number; detail?: string };

const root = resolve(process.cwd());
const artifactDir = resolve(root, "artifacts/homologation");
mkdirSync(artifactDir, { recursive: true });
const env = Object.fromEntries(readFileSync(resolve(root, ".env"), "utf8").split(/\r?\n/).map((line) => /^([A-Z0-9_]+)=(.*)$/.exec(line)).filter(Boolean).map((match) => [match![1], match![2]]));
const apiUrl = process.env.API_URL ?? env.API_URL ?? "http://127.0.0.1:3001";
const workspaceId = "10000000-0000-4000-8000-000000000001";
const phone = "+55999000000901";
const runId = `${Date.now()}-${randomUUID().slice(0, 8)}`;
const steps: StepResult[] = [];
const cookies = new Map<string, string>();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function hmac(body: string, secret: string, timestamp?: string) {
  return createHmac("sha256", secret).update(timestamp ? `${timestamp}.${body}` : body).digest("hex");
}

function storeCookies(response: Response) {
  const values = (response.headers as any).getSetCookie?.() ?? [response.headers.get("set-cookie")].filter(Boolean);
  for (const value of values) {
    const pair = String(value).split(";", 1)[0];
    const index = pair.indexOf("=");
    if (index > 0) cookies.set(pair.slice(0, index), pair.slice(index + 1));
  }
}

const cookieHeader = () => [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");

async function request(path: string, options: { method?: string; body?: unknown; rawBody?: string; headers?: Record<string, string>; expected?: number | number[]; auth?: boolean } = {}) {
  const body = options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  const response = await fetch(`${apiUrl}${path}`, {
    method: options.method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(options.auth === false || !cookieHeader() ? {} : { cookie: cookieHeader() }),
      ...options.headers,
    },
    body,
  });
  storeCookies(response);
  const text = await response.text();
  let data: any = text;
  try { data = text ? JSON.parse(text) : null; } catch {}
  const expected = Array.isArray(options.expected) ? options.expected : options.expected === undefined ? null : [options.expected];
  if (expected ? !expected.includes(response.status) : !response.ok) throw new Error(`${options.method ?? "GET"} ${path}: HTTP ${response.status} ${String(text).slice(0, 240)}`);
  return { response, data, text };
}

async function step<T>(name: string, action: () => Promise<T>): Promise<T> {
  const started = Date.now();
  try {
    const result = await action();
    steps.push({ name, status: "passed", durationMs: Date.now() - started });
    process.stdout.write(`PASS ${name}\n`);
    return result;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    steps.push({ name, status: "failed", durationMs: Date.now() - started, detail });
    throw error;
  }
}

function signedHeaders(secretName: string, body: string, eventId = randomUUID(), timestamp = String(Date.now())) {
  const secret = env[secretName];
  assert(secret, `${secretName} ausente`);
  return { "x-workspace-id": workspaceId, "x-event-id": eventId, "x-timestamp": timestamp, "x-signature": hmac(body, secret, timestamp) };
}

function signedN8nHeaders(body: string, eventId = randomUUID(), timestamp = String(Date.now())) {
  const secret = env.N8N_CALLBACK_SECRET;
  assert(secret, "N8N_CALLBACK_SECRET ausente");
  return { "x-workspace-id": workspaceId, "x-n8n-event-id": eventId, "x-n8n-timestamp": timestamp, "x-n8n-signature": hmac(body, secret, timestamp) };
}

function uazPayload(messageId: string, overrides: Json = {}) {
  return {
    instanceName: "sucupira-local",
    message: {
      chatid: "999000000901@s.whatsapp.net",
      messageid: messageId,
      messageType: "Conversation",
      senderName: "Contato Ficticio Homologacao",
      fromMe: false,
      wasSentByApi: false,
      isGroup: false,
      text: "Mensagem ficticia de homologacao",
      timestamp: Math.floor(Date.now() / 1000),
      ...overrides,
    },
    chat: { lead_name: "Contato Ficticio Homologacao", lead_tags: [], lead_isTicketOpen: false },
  };
}

function metaStatus(status: string, timestamp: string) {
  return { object: "whatsapp_business_account", entry: [{ id: "DEMO-WABA", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "999000000000", phone_number_id: "DEMO-PHONE-ID" }, statuses: [{ id: "DEMO-MSG-1", status, timestamp, recipient_id: "999000000101" }] } }] }] };
}

async function connectRealtime(): Promise<{ socket: Socket; event: Promise<Json> }> {
  const socket = io(`${apiUrl}/realtime`, { transports: ["websocket"], extraHeaders: { Cookie: cookieHeader() }, reconnection: false });
  await new Promise<void>((resolveConnected, reject) => {
    const timer = setTimeout(() => reject(new Error("Timeout ao conectar Socket.IO")), 5_000);
    socket.once("connect", () => { clearTimeout(timer); resolveConnected(); });
    socket.once("connect_error", (error) => { clearTimeout(timer); reject(error); });
  });
  const event = new Promise<Json>((resolveEvent, reject) => {
    const timer = setTimeout(() => reject(new Error("Evento message.created nao recebido")), 8_000);
    socket.once("message.created", (payload) => { clearTimeout(timer); resolveEvent(payload); });
  });
  return { socket, event };
}

async function main() {
  let socket: Socket | undefined;
  let contactId = "";
  let conversationId = "";
  let campaignId = "";
  try {
    await step("health PostgreSQL/Redis/MinIO", async () => {
      const { data } = await request("/health", { auth: false });
      assert(data.status === "ok" && data.postgres === "ok" && data.redis === "ok" && data.minio === "ok", "Health integrado degradado");
    });
    await step("autenticar administrador", async () => {
      const { data } = await request("/api/auth/login", { auth: false, body: { workspace: "sucupira-naturale", email: "admin@sucupira.demo", password: "SucupiraDemo!2026" } });
      assert(data.user?.email === "admin@sucupira.demo" && cookies.has("crm_access") && cookies.has("crm_refresh"), "Login/cookies invalidos");
    });
    await step("refresh token", async () => {
      const { data } = await request("/api/auth/refresh", { body: {} });
      assert(data.ok === true, "Refresh nao confirmado");
    });
    const realtime = await step("conectar tempo real", () => connectRealtime());
    socket = realtime.socket;
    const firstPayload = uazPayload(`UAZ-HOMO-${runId}`);
    const firstRaw = JSON.stringify(firstPayload);
    await step("webhook UAZAPI valido cria contato, conversa e mensagem", async () => {
      const { data } = await request("/webhooks/uazapi", { auth: false, rawBody: firstRaw, headers: { "x-uazapi-signature": hmac(firstRaw, env.UAZAPI_WEBHOOK_SECRET) } });
      assert(data.accepted === true && data.processed === 1, "Webhook UAZAPI nao processado");
      const event = await realtime.event;
      contactId = event.contact?.id;
      conversationId = event.conversation?.id;
      assert(contactId && conversationId && event.message?.providerMessageId === firstPayload.message.messageid, "Evento realtime incompleto");
    });
    await step("webhook e mensagem duplicados nao duplicam", async () => {
      const { data } = await request("/webhooks/uazapi", { auth: false, rawBody: firstRaw, headers: { "x-uazapi-signature": hmac(firstRaw, env.UAZAPI_WEBHOOK_SECRET) } });
      assert(data.duplicate === true && data.processed === 0, "Webhook duplicado nao identificado");
      const details = (await request(`/api/conversations/${conversationId}`)).data;
      assert(details.messages.filter((message: Json) => message.providerMessageId === firstPayload.message.messageid).length === 1, "Mensagem duplicada no banco");
    });
    await step("assinatura UAZAPI invalida", async () => {
      await request("/webhooks/uazapi", { auth: false, rawBody: JSON.stringify(uazPayload(`UAZ-BAD-${runId}`)), headers: { "x-uazapi-signature": "invalid" }, expected: 403 });
    });
    await step("payload desconhecido e midia ausente", async () => {
      const unknownRaw = JSON.stringify({ instanceName: "sucupira-local", unknown: true, runId });
      const unknown = await request("/webhooks/uazapi", { auth: false, rawBody: unknownRaw, headers: { "x-uazapi-signature": hmac(unknownRaw, env.UAZAPI_WEBHOOK_SECRET) } });
      assert(unknown.data.processed === 0, "Payload desconhecido deveria ser ignorado");
      const media = uazPayload(`UAZ-MEDIA-${runId}`, { messageType: "ImageMessage", text: "" });
      const mediaRaw = JSON.stringify(media);
      await request("/webhooks/uazapi", { auth: false, rawBody: mediaRaw, headers: { "x-uazapi-signature": hmac(mediaRaw, env.UAZAPI_WEBHOOK_SECRET) } });
      const details = (await request(`/api/conversations/${conversationId}`)).data;
      const stored = details.messages.find((message: Json) => message.providerMessageId === media.message.messageid);
      assert(stored?.type === "IMAGE" && stored.attachments.length === 0, "Midia ausente nao foi persistida de forma segura");
    });
    await step("webhook falho e retry contabilizado", async () => {
      const invalid = uazPayload(`UAZ-RETRY-${runId}`, { chatid: "invalid@s.whatsapp.net" });
      const raw = JSON.stringify(invalid);
      await request("/webhooks/uazapi", { auth: false, rawBody: raw, headers: { "x-uazapi-signature": hmac(raw, env.UAZAPI_WEBHOOK_SECRET) }, expected: 500 });
      const failures = (await request("/api/integrations/webhooks?state=FAILED")).data;
      const failed = failures.find((event: Json) => event.provider === "UAZAPI");
      assert(failed?.attempts === 1, "Evento falho nao registrado");
      await request(`/api/integrations/webhooks/${failed.id}/reprocess`, { method: "POST", body: {}, expected: 500 });
      const retried = (await request("/api/integrations/webhooks?state=FAILED")).data.find((event: Json) => event.id === failed.id);
      assert(retried?.attempts === 2, "Retry nao incrementou attempts");
    });
    await step("assumir, pausar, retomar e adicionar nota", async () => {
      await request(`/api/conversations/${conversationId}/assume`, { body: { reason: "Homologacao" } });
      await request(`/api/conversations/${conversationId}/pause`, { body: {} });
      await request(`/api/conversations/${conversationId}/resume`, { body: {} });
      await request(`/api/conversations/${conversationId}/notes`, { body: { body: "Nota ficticia de homologacao" } });
    });
    await step("outbound bloqueado no backend", async () => {
      await request(`/api/conversations/${conversationId}/assume`, { body: { reason: "Teste da trava" } });
      const blocked = await request(`/api/conversations/${conversationId}/messages`, { body: { text: "NAO ENVIAR" }, expected: 403 });
      assert(JSON.stringify(blocked.data).includes("OUTBOUND_ENABLED"), "Bloqueio nao veio da trava global");
    });
    await step("tag n8n assinada, timestamp e replay", async () => {
      const raw = JSON.stringify({ tags: ["homologacao"] });
      const eventId = `n8n-tag-${runId}`;
      const headers = signedHeaders("N8N_CALLBACK_SECRET", raw, eventId);
      await request(`/api/internal/n8n/contacts/${contactId}/tags`, { rawBody: raw, headers });
      const replay = await request(`/api/internal/n8n/contacts/${contactId}/tags`, { rawBody: raw, headers, expected: 403 });
      assert(JSON.stringify(replay.data).toLowerCase().includes("replay") || JSON.stringify(replay.data).toLowerCase().includes("repetido"), "Replay n8n nao bloqueado");
      const expired = String(Date.now() - 700_000);
      await request(`/api/internal/n8n/contacts/${contactId}/tags`, { rawBody: raw, headers: signedHeaders("N8N_CALLBACK_SECRET", raw, `n8n-old-${runId}`, expired), expected: 401 });
    });
    await step("opt-in e campanha de teste materializada sem envio", async () => {
      await request(`/api/contacts/${contactId}/consents`, { body: { purpose: "PROMOTIONS", status: "GRANTED", source: "HOMOLOGATION" } });
      const campaign = (await request("/api/campaigns", { body: { channelId: "10000000-0000-4000-8000-000000000021", providerAccountId: "10000000-0000-4000-8000-000000000020", templateId: "10000000-0000-4000-8000-000000000030", name: `Homologacao ${runId}`, isTest: true, segmentRules: [] } })).data;
      campaignId = campaign.id;
      await request(`/api/campaigns/${campaignId}/approve`, { body: {} });
      await request(`/api/campaigns/${campaignId}/start`, { body: {}, expected: 403 });
      const eventId = `campaign-start-${runId}`;
      const raw = JSON.stringify({ eventId });
      const started = (await request(`/api/internal/n8n/campaigns/${campaignId}/start`, { rawBody: raw, headers: signedN8nHeaders(raw, eventId) })).data;
      assert(started.status === "PAUSED", "Campanha deveria materializar pausada com CAMPAIGNS_ENABLED=false");
      const csv = (await request(`/api/campaigns/${campaignId}/recipients.csv`)).text;
      assert(csv.includes(contactId) && csv.includes("PENDING"), "Contato nao materializado como pendente");
    });
    await step("opt-out cancela destinatario pendente", async () => {
      await request(`/api/contacts/${contactId}/consents`, { body: { purpose: "PROMOTIONS", status: "REVOKED", reason: "Homologacao", source: "HOMOLOGATION" } });
      const csv = (await request(`/api/campaigns/${campaignId}/recipients.csv`)).text;
      assert(csv.includes("OPTED_OUT"), "Destinatario pendente nao foi cancelado por opt-out");
    });
    await step("criar e mover negocio", async () => {
      const stages = (await request("/api/pipeline/stages")).data;
      assert(stages.length >= 2, "Etapas do funil ausentes");
      const deal = (await request("/api/pipeline/deals", { body: { contactId, conversationId, stageId: stages[0].id, title: `Negocio ficticio ${runId}`, estimatedValue: 99.9 } })).data;
      const moved = (await request(`/api/pipeline/deals/${deal.id}/stage`, { method: "PATCH", body: { stageId: stages[1].id } })).data;
      assert(moved.stageId === stages[1].id, "Negocio nao movido");
    });
    await step("status Meta duplicado e fora de ordem", async () => {
      const readPayload = metaStatus("read", String(Math.floor(Date.now() / 1000)));
      const readRaw = JSON.stringify(readPayload);
      const metaHeaders = { "x-hub-signature-256": `sha256=${hmac(readRaw, env.META_APP_SECRET)}` };
      await request("/webhooks/meta", { auth: false, rawBody: readRaw, headers: metaHeaders });
      const duplicate = await request("/webhooks/meta", { auth: false, rawBody: readRaw, headers: metaHeaders });
      assert(duplicate.data.duplicate === true, "Status Meta duplicado nao identificado");
      const deliveredPayload = metaStatus("delivered", String(Math.floor(Date.now() / 1000) - 60));
      const deliveredRaw = JSON.stringify(deliveredPayload);
      await request("/webhooks/meta", { auth: false, rawBody: deliveredRaw, headers: { "x-hub-signature-256": `sha256=${hmac(deliveredRaw, env.META_APP_SECRET)}` } });
      const seeded = (await request("/api/conversations/10000000-0000-4000-8000-000000000301")).data.messages.find((message: Json) => message.providerMessageId === "DEMO-MSG-1");
      assert(seeded.status === "READ", `Status regrediu para ${seeded.status}`);
      await request("/webhooks/meta", { auth: false, rawBody: deliveredRaw.replace("delivered", "sent"), headers: { "x-hub-signature-256": "invalid" }, expected: 403 });
    });
    await step("verificacao Meta", async () => {
      const challenge = `challenge-${runId}`;
      const result = await request(`/webhooks/meta?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(env.META_VERIFY_TOKEN)}&hub.challenge=${challenge}`, { auth: false });
      assert(result.text === challenge, "Challenge Meta incorreto");
    });
    await step("worker assinado e campanhas bloqueadas", async () => {
      const raw = "{}";
      const path = `/api/internal/worker/campaigns/${randomUUID()}/recipients/${randomUUID()}/send`;
      await request(path, { rawBody: raw, headers: signedHeaders("WORKER_CALLBACK_SECRET", raw, `worker-${runId}`), expected: 403 });
      await request(path, { rawBody: raw, headers: { ...signedHeaders("WORKER_CALLBACK_SECRET", raw, `worker-bad-${runId}`), "x-signature": "invalid" }, expected: 401 });
    });
    await step("pedido externo assinado e idempotente", async () => {
      const order = { external_id: `ORDER-${runId}`, source: "HOMOLOGATION", contact_phone: phone, amount: 99.9, currency: "BRL", status: "PAID", items: [{ sku: "TEST", quantity: 1 }], metadata: { synthetic: true }, ordered_at: new Date().toISOString() };
      const raw = JSON.stringify(order);
      const first = await request("/api/integrations/orders", { rawBody: raw, headers: signedHeaders("ORDERS_INTEGRATION_SECRET", raw, `order-a-${runId}`) });
      const second = await request("/api/integrations/orders", { rawBody: raw, headers: signedHeaders("ORDERS_INTEGRATION_SECRET", raw, `order-b-${runId}`) });
      assert(first.data.duplicate === false && second.data.duplicate === true, "Idempotencia de pedido falhou");
    });
    await step("dashboards reais", async () => {
      const data = (await request("/api/dashboard")).data;
      assert(data.attendance && data.campaigns && data.commercial && data.commercial.confirmedOrders >= 1, "Dashboard nao refletiu dados integrados");
    });
    await step("n8n primario e travas confirmados", async () => {
      const data = (await request("/api/integrations/operational-mode")).data;
      assert(data.automationEngine === "N8N" && data.inboundOwner === "N8N" && data.webhookUazapiOwner === "N8N" && data.outboundEnabled === false && data.campaignsEnabled === false && data.dryRun === true, "Modo n8n primario inseguro");
    });
    await step("logout revoga sessao", async () => {
      await request("/api/auth/logout", { body: {} });
      cookies.clear();
      await request("/api/dashboard", { expected: 401 });
    });
  } finally {
    socket?.close();
  }
}

async function finish() {
  let exitCode = 0;
  let failure = "";
  try { await main(); } catch (error) { exitCode = 1; failure = error instanceof Error ? error.message : String(error); process.stderr.write(`FAIL ${failure}\n`); }
  const summary = {
    runId,
    generatedAt: new Date().toISOString(),
    result: exitCode === 0 ? "passed" : "failed",
    services: { api: apiUrl, web: "http://127.0.0.1:3000", n8n: "http://127.0.0.1:5678", postgres: "127.0.0.1:15432", redis: "127.0.0.1:6379", minio: "127.0.0.1:9000" },
    safeguards: { inboundOwner: "LEGACY", outboundEnabled: false, campaignsEnabled: false, syntheticDataOnly: true },
    counts: { passed: steps.filter((item) => item.status === "passed").length, failed: steps.filter((item) => item.status === "failed").length },
    steps,
    failure: failure || undefined,
  };
  writeFileSync(resolve(artifactDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  writeFileSync(resolve(artifactDir, "test-results.md"), `# Resultado da homologação integrada\n\n- Execução: ${runId}\n- Resultado: **${summary.result}**\n- Dados: exclusivamente sintéticos\n- Outbound: bloqueado\n- Campanhas: bloqueadas para entrega\n\n| Etapa | Resultado | Duração |\n|---|---|---:|\n${steps.map((item) => `| ${item.name} | ${item.status} | ${item.durationMs} ms |`).join("\n")}\n${failure ? `\nFalha: ${failure}\n` : ""}`);
  process.exit(exitCode);
}

void finish();
