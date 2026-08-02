import { PrismaClient, Prisma } from "@sucupira/database";
import { signHmac } from "@sucupira/shared";
import { Job, Worker } from "bullmq";
import dotenv from "dotenv";
import path from "node:path";

dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

const prisma = new PrismaClient();
const connection = { url: process.env.REDIS_URL ?? "redis://localhost:6379" };
const asJson = (value: unknown) => JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;

async function signedWorkerRequest(pathname: string, workspaceId: string, eventId: string, body: Record<string, unknown> = {}) {
  const bodyText = JSON.stringify(body);
  const timestamp = String(Date.now());
  const signature = signHmac(bodyText, process.env.WORKER_CALLBACK_SECRET ?? "", timestamp);
  const response = await fetch(`${process.env.API_INTERNAL_URL ?? "http://localhost:3001"}${pathname}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-workspace-id": workspaceId,
      "x-event-id": eventId,
      "x-timestamp": timestamp,
      "x-signature": signature,
    },
    body: bodyText,
  });
  const payload = await response.json().catch(() => ({}));
  return { response, payload };
}

async function deliverIntegration(job: Job) {
  const delivery = await prisma.integrationDelivery.findUnique({ where: { id: job.data.deliveryId } });
  if (!delivery || delivery.status === "DELIVERED") return { skipped: "missing-or-delivered" };
  if (!delivery.destination) return { skipped: "destination-not-configured" };
  const response = await fetch(delivery.destination, { method: "POST", headers: { "content-type": "application/json", ...(job.data.headers ?? {}) }, body: job.data.body });
  const responseBody = (await response.text()).slice(0, 4_000);
  await prisma.integrationDelivery.update({ where: { id: delivery.id }, data: { attempts: { increment: 1 }, responseStatus: response.status, responseBody, status: response.ok ? "DELIVERED" : "FAILED", deliveredAt: response.ok ? new Date() : null, lastError: response.ok ? null : `HTTP ${response.status}` } });
  if (!response.ok) throw new Error(`Entrega técnica falhou: HTTP ${response.status}`);
  return { delivered: true };
}

async function outboundTransport(job: Job) {
  const { workspaceId, messageId } = job.data as { workspaceId: string; messageId: string };
  const { response, payload } = await signedWorkerRequest(`/api/internal/worker/messages/${messageId}/send`, workspaceId, `transport:${job.id}:${job.attemptsMade}`);
  if (response.ok) return payload;
  const terminalPolicy = [403, 409, 422].includes(response.status);
  const finalAttempt = job.attemptsMade + 1 >= Number(job.opts.attempts ?? 1);
  if (terminalPolicy || finalAttempt) {
    await prisma.message.updateMany({ where: { id: messageId, workspaceId, status: "QUEUED" }, data: { status: "FAILED", failedAt: new Date(), metadata: asJson({ transportFailure: `HTTP ${response.status}`, terminalPolicy }) } });
    return { blocked: true, status: response.status };
  }
  const error = new Error(`Transporte outbound falhou: HTTP ${response.status}`) as Error & { retryAfter?: number };
  error.retryAfter = Number(response.headers.get("retry-after") ?? 0);
  throw error;
}

async function campaignTransport(job: Job) {
  if (process.env.CAMPAIGNS_ENABLED !== "true" || process.env.CAMPAIGN_REAL_SEND_ENABLED !== "true") return { skipped: "campaigns-blocked" };
  const { workspaceId, campaignId, recipientId } = job.data as { workspaceId: string; campaignId: string; recipientId: string };
  const recipient = await prisma.campaignRecipient.findFirst({ where: { id: recipientId, workspaceId, campaignId } });
  if (!recipient || recipient.status !== "PENDING") return { skipped: "recipient-not-pending" };
  const { response, payload } = await signedWorkerRequest(`/api/internal/worker/campaigns/${campaignId}/recipients/${recipientId}/send`, workspaceId, `campaign-transport:${job.id}:${job.attemptsMade}`);
  if (response.ok) {
    await prisma.campaignRecipient.update({ where: { id: recipient.id }, data: { status: "SENT", attempts: { increment: 1 }, providerMessageId: String((payload as { providerMessageId?: string }).providerMessageId ?? ""), sentAt: new Date() } });
    await prisma.campaignEvent.create({ data: { workspaceId, campaignId, recipientId, eventType: "SENT", status: "SENT", metadata: asJson(payload) } });
    return payload;
  }
  const attempts = recipient.attempts + 1;
  const terminalPolicy = [403, 409, 422].includes(response.status);
  const finalAttempt = terminalPolicy || job.attemptsMade + 1 >= Number(job.opts.attempts ?? 1);
  await prisma.campaignRecipient.update({ where: { id: recipient.id }, data: { status: finalAttempt ? (response.status === 403 ? "OPTED_OUT" : "FAILED") : "PENDING", attempts, lastErrorCode: `HTTP_${response.status}`, lastErrorMessage: "Falha no transporte técnico", nextAttemptAt: finalAttempt ? null : new Date(Date.now() + 30_000) } });
  if (finalAttempt) return { blocked: true, status: response.status };
  throw new Error(`Transporte de campanha falhou: HTTP ${response.status}`);
}

const workers = [
  new Worker("outbound-transport", outboundTransport, { connection, concurrency: 10 }),
  new Worker("campaign-transport", campaignTransport, { connection, concurrency: Number(process.env.CAMPAIGN_CONCURRENCY ?? 3), limiter: { max: 20, duration: 1_000 } }),
  new Worker("integration-deliveries", deliverIntegration, { connection, concurrency: 5 }),
];

for (const worker of workers) {
  worker.on("failed", (job, error) => process.stderr.write(`${JSON.stringify({ level: "error", queue: worker.name, jobId: job?.id, error: error.message })}\n`));
}

async function shutdown() {
  await Promise.all(workers.map((worker) => worker.close()));
  await prisma.$disconnect();
}
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());

process.stdout.write(`${JSON.stringify({ level: "info", message: "Sucupira transport worker iniciado", responsibility: "transport-and-security-only", queues: workers.map((worker) => worker.name) })}\n`);
