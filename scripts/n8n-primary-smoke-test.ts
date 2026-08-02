import { createHmac, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

type Json = Record<string, any>;

const root = resolve(process.cwd());
const workflowId = "39ec0c2d-6dbe-4b20-91ec-37d330ac9a03";
const workspaceId = "10000000-0000-4000-8000-000000000001";
const env = Object.fromEntries(readFileSync(resolve(root, ".env"), "utf8").split(/\r?\n/).map((line) => /^([A-Z0-9_]+)=(.*)$/.exec(line)).filter(Boolean).map((match) => [match![1], match![2]]));
const apiUrl = process.env.API_URL ?? "http://127.0.0.1:3001";
const n8nUrl = process.env.N8N_BASE_URL ?? "http://127.0.0.1:5678";
const docker = "C:\\Users\\Users\\AppData\\Local\\Programs\\DockerDesktop\\resources\\bin\\docker.exe";
const run = `${Date.now()}-${randomUUID().slice(0, 8)}`;
const phoneDigits = `999${String(Date.now()).slice(-9)}`;
const phone = `+${phoneDigits}`;
const chatId = `${phoneDigits}@s.whatsapp.net`;
const cookies = new Map<string, string>();
let prisma: any;
let workflowWasPublished = false;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function dockerCompose(...args: string[]) {
  return execFileSync(docker, ["compose", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function storeCookies(response: Response) {
  const values = (response.headers as any).getSetCookie?.() ?? [response.headers.get("set-cookie")].filter(Boolean);
  for (const value of values) {
    const pair = String(value).split(";", 1)[0]!;
    const index = pair.indexOf("=");
    if (index > 0) cookies.set(pair.slice(0, index), pair.slice(index + 1));
  }
}

async function request(base: string, path: string, options: { method?: string; body?: unknown; headers?: Record<string, string>; expected?: number[]; auth?: boolean } = {}) {
  const raw = options.body === undefined ? undefined : JSON.stringify(options.body);
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? (raw === undefined ? "GET" : "POST"),
    headers: {
      ...(raw === undefined ? {} : { "content-type": "application/json" }),
      ...(options.auth === false || !cookies.size ? {} : { cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; ") }),
      ...options.headers,
    },
    body: raw,
  });
  storeCookies(response);
  const text = await response.text();
  let data: any = text;
  try { data = text ? JSON.parse(text) : null; } catch {}
  const expected = options.expected ?? [];
  if (expected.length ? !expected.includes(response.status) : !response.ok) throw new Error(`${options.method ?? "GET"} ${path}: HTTP ${response.status} ${text.slice(0, 400)}`);
  return { status: response.status, data };
}

function signed(body: unknown, eventId: string) {
  const raw = JSON.stringify(body);
  const timestamp = String(Date.now());
  const secret = env.N8N_CALLBACK_SECRET;
  assert(secret, "N8N_CALLBACK_SECRET não configurado no ambiente local");
  const signature = createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex");
  return { "x-workspace-id": workspaceId, "x-n8n-timestamp": timestamp, "x-n8n-signature": signature, "x-n8n-event-id": eventId };
}

function fixture(messageId: string, text: string, overrides: Json = {}) {
  return { body: {
    instanceName: "sucupira-local",
    message: { chatid: chatId, messageid: messageId, messageType: "Conversation", senderName: "Contato sintético n8n", fromMe: false, wasSentByApi: false, isGroup: false, text, timestamp: Math.floor(Date.now() / 1000), ...overrides },
    chat: { lead_name: "Contato sintético n8n", lead_tags: [], lead_isTicketOpen: false },
  } };
}

async function waitFor(predicate: () => Promise<boolean>, label: string, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 400));
  }
  throw new Error(`Timeout: ${label}`);
}

async function webhook(payload: Json) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const result = await request(n8nUrl, "/webhook/sucupira-uazapi-primary", { body: payload, auth: false, expected: [200, 202, 404] });
    if (result.status !== 404) return result;
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  throw new Error("Webhook do workflow publicado não foi registrado a tempo");
}

async function main() {
  assert(env.N8N_DRY_RUN !== "false", "Smoke exige N8N_DRY_RUN=true");
  assert(env.OUTBOUND_ENABLED !== "true", "Smoke exige OUTBOUND_ENABLED=false");
  process.env.DATABASE_URL = env.DATABASE_URL;
  ({ prisma } = await import("../packages/database/src/index.ts"));

  process.stdout.write("Preparando workflow temporariamente para o smoke...\n");
  dockerCompose("exec", "-T", "n8n", "n8n", "import:workflow", "--input=/files/migrated/03-n8n-primary-automation.json");
  dockerCompose("exec", "-T", "n8n", "n8n", "publish:workflow", `--id=${workflowId}`);
  workflowWasPublished = true;
  dockerCompose("restart", "n8n");
  await waitFor(async () => (await fetch(`${n8nUrl}/healthz`).catch(() => null))?.ok === true, "n8n saudável após publicação", 30_000);
  await new Promise((resolveWait) => setTimeout(resolveWait, 1_500));

  await request(apiUrl, "/api/auth/login", { auth: false, body: { workspace: "sucupira-naturale", email: "admin@sucupira.demo", password: "SucupiraDemo!2026" } });

  const firstId = `N8N-SMOKE-${run}-1`;
  await webhook(fixture(firstId, "preço"));
  let conversation: any;
  let firstInbound: any;
  await waitFor(async () => {
    firstInbound = await prisma.message.findFirst({ where: { providerMessageId: firstId } });
    if (!firstInbound) return false;
    conversation = await prisma.conversation.findUnique({ where: { id: firstInbound.conversationId } });
    return Boolean(conversation?.id);
  }, "contato e conversa persistidos");
  await waitFor(async () => await prisma.message.count({ where: { sourceMessageId: firstInbound.id, status: "SIMULATED" } }) === 1, "resposta simulada persistida");
  let details = (await request(apiUrl, `/api/conversations/${conversation.id}`)).data;
  const inbound = details.messages.find((message: Json) => message.providerMessageId === firstId);
  assert(inbound?.direction === "INBOUND", "Mensagem inbound não foi registrada pelo n8n");
  const simulated = details.messages.find((message: Json) => message.sourceMessageId === inbound.id && message.status === "SIMULATED");
  assert(simulated?.isPrimaryResponse === true, "Resposta principal simulada não foi registrada");
  assert(String(details.contact?.phoneE164).endsWith(phoneDigits), "Contato sintético não foi criado corretamente");
  assert(details.conversation?.automationMode === "ACTIVE", "Conversa deveria iniciar ACTIVE");
  assert(await prisma.automationEvent.count({ where: { sourceMessageId: inbound.id } }) >= 2, "Eventos de automação não foram auditados");
  process.stdout.write("PASS inbound, contato, conversa, decisão e SIMULATED\n");

  await webhook(fixture(firstId, "preço"));
  assert(await prisma.message.count({ where: { providerMessageId: firstId } }) === 1, "Fixture repetida duplicou a mensagem");
  assert(await prisma.message.count({ where: { sourceMessageId: inbound.id, isPrimaryResponse: true } }) === 1, "Fixture repetida duplicou a resposta principal");
  process.stdout.write("PASS idempotência do evento e resposta única\n");

  const generationBeforeHuman = details.conversation.automationGeneration;
  await request(apiUrl, `/api/conversations/${conversation.id}/assume`, { body: { reason: "Smoke n8n HUMAN" } });
  const humanId = `N8N-SMOKE-${run}-2`;
  await webhook(fixture(humanId, "oi"));
  let humanInbound: any;
  await waitFor(async () => Boolean(humanInbound = await prisma.message.findFirst({ where: { providerMessageId: humanId } })), "inbound durante HUMAN");
  assert(humanInbound, "Mensagem recebida durante HUMAN não foi registrada");
  assert(await prisma.message.count({ where: { sourceMessageId: humanInbound.id, direction: "OUTBOUND" } }) === 0, "n8n respondeu durante atendimento HUMAN");
  details = (await request(apiUrl, `/api/conversations/${conversation.id}`)).data;
  assert(details.conversation.automationGeneration > generationBeforeHuman, "Handoff não incrementou automationGeneration");
  process.stdout.write("PASS HUMAN bloqueia resposta e incrementa geração\n");

  const obsoleteGeneration = details.conversation.automationGeneration;
  await request(apiUrl, `/api/conversations/${conversation.id}/resume`, { body: {} });
  const activeId = `N8N-SMOKE-${run}-3`;
  await webhook(fixture(activeId, "3"));
  let activeInbound: any;
  await waitFor(async () => Boolean(activeInbound = await prisma.message.findFirst({ where: { providerMessageId: activeId } })), "inbound após retomada");
  assert(activeInbound, "Mensagem após retomada não foi registrada");
  await waitFor(async () => await prisma.message.count({ where: { sourceMessageId: activeInbound.id, status: "SIMULATED" } }) === 1, "automação retomada na mensagem seguinte");

  const staleBody = { eventId: `stale:${run}`, conversationId: conversation.id, sourceMessageId: activeInbound.id, responseId: `stale-response-${run}`, automationGeneration: obsoleteGeneration, type: "TEXT", text: "não enviar", attachments: [], metadata: { origin: "N8N", workflowId: "smoke", executionId: run, intent: "STALE", promotional: false } };
  const stale = await request(apiUrl, "/api/internal/n8n/messages/send", { body: staleBody, headers: signed(staleBody, staleBody.eventId), auth: false, expected: [409] });
  assert(stale.status === 409, "Resposta de geração antiga não foi rejeitada");
  process.stdout.write("PASS retomada somente na mensagem seguinte e geração obsoleta bloqueada\n");

  const concurrentInboundEvent = `concurrent-inbound:${run}`;
  const concurrentInboundBody = { eventId: concurrentInboundEvent, provider: "UAZAPI", providerAccountId: "sucupira-local", providerMessageId: `N8N-SMOKE-${run}-concurrent`, chatId, phone, contactName: "Contato sintético n8n", messageType: "TEXT", text: "concorrência", interactiveId: null, fromMe: false, wasSentByApi: false, isGroup: false, occurredAt: new Date().toISOString(), rawPayload: { synthetic: true } };
  const registered = (await request(apiUrl, "/api/internal/n8n/events/inbound", { body: concurrentInboundBody, headers: signed(concurrentInboundBody, concurrentInboundEvent), auth: false })).data;
  const currentConversation = await prisma.conversation.findUnique({ where: { id: conversation.id } });
  const raceBody = (suffix: string) => ({ eventId: `race:${run}:${suffix}`, conversationId: conversation.id, sourceMessageId: registered.messageId, responseId: `race-response-${run}-${suffix}`, automationGeneration: currentConversation.automationGeneration, type: "TEXT", text: `simulação concorrente ${suffix}`, attachments: [], metadata: { origin: "N8N", workflowId: "smoke-race", executionId: run, intent: "RACE", promotional: false } });
  const bodyA = raceBody("a");
  const bodyB = raceBody("b");
  const race = await Promise.all([
    request(apiUrl, "/api/internal/n8n/messages/send", { body: bodyA, headers: signed(bodyA, bodyA.eventId), auth: false, expected: [200, 201, 409] }),
    request(apiUrl, "/api/internal/n8n/messages/send", { body: bodyB, headers: signed(bodyB, bodyB.eventId), auth: false, expected: [200, 201, 409] }),
  ]);
  assert(race.some((result) => result.status < 300), "Nenhum concorrente criou a resposta");
  assert(await prisma.message.count({ where: { sourceMessageId: registered.messageId, isPrimaryResponse: true } }) === 1, "Concorrência criou mais de uma resposta principal");
  const winner = await prisma.message.findFirst({ where: { sourceMessageId: registered.messageId, isPrimaryResponse: true } });
  const winnerBody = winner.responseId === bodyA.responseId ? { ...bodyA, eventId: `retry:${run}:a` } : { ...bodyB, eventId: `retry:${run}:b` };
  const retry = await request(apiUrl, "/api/internal/n8n/messages/send", { body: winnerBody, headers: signed(winnerBody, winnerBody.eventId), auth: false });
  assert(retry.data.duplicate === true && retry.data.messageId === winner.id, "Retry com o mesmo responseId não foi idempotente");
  process.stdout.write("PASS dois concorrentes, restrição de resposta principal e retry estável\n");

  const runMessages = await prisma.message.findMany({ where: { OR: [{ providerMessageId: { startsWith: `N8N-SMOKE-${run}` } }, { responseId: { contains: run } }] } });
  assert(runMessages.filter((message: Json) => message.direction === "OUTBOUND").every((message: Json) => message.status === "SIMULATED"), "Uma resposta sintética saiu do estado SIMULATED");
  assert(runMessages.every((message: Json) => message.status !== "SENT" && message.status !== "DELIVERED" || message.direction === "INBOUND"), "Houve transporte externo no smoke");
  process.stdout.write("PASS outbound bloqueado; nenhum provider externo foi chamado\n");
}

main().then(() => {
  process.stdout.write("N8N PRIMARY SMOKE: PASS\n");
}).catch((error) => {
  process.stderr.write(`N8N PRIMARY SMOKE: FAIL - ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}).finally(async () => {
  try {
    if (workflowWasPublished) dockerCompose("exec", "-T", "n8n", "n8n", "update:workflow", `--id=${workflowId}`, "--active=false");
    dockerCompose("restart", "n8n");
  } catch (error) {
    process.stderr.write(`Falha ao restaurar workflow inativo: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
  await prisma?.$disconnect?.();
});
