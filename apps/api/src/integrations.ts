import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Headers,
  Injectable,
  Param,
  Patch,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Prisma } from "@sucupira/database";
import { assertFreshTimestamp, normalizeE164, signHmac, verifyHmac } from "@sucupira/shared";
import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import { CrmService } from "./crm.service.js";
import {
  N8nPrimaryService,
  n8nAutomationEventSchema,
  n8nConsentSchema,
  n8nInboundSchema,
  n8nSendSchema,
  n8nStateSchema,
} from "./n8n-primary.js";
import { PrismaService, QueueService, RedisService } from "./platform.js";
import { ProviderRequestError } from "./providers.js";

type RawRequest = Request & { rawBody?: Buffer };
const asJson = (value: unknown) => JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
const parseInput = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException({ message: "Dados inválidos", fields: result.error.flatten().fieldErrors });
  return result.data;
};
const consentInput = z.object({ purpose: z.enum(["CUSTOMER_SERVICE", "MARKETING", "PROMOTIONS"]), status: z.enum(["PENDING", "GRANTED", "DENIED", "REVOKED"]), presentedText: z.string().max(4_000).optional(), receivedResponse: z.string().max(4_000).optional(), reason: z.string().max(500).optional(), source: z.string().max(80).optional() });
const orderInput = z.object({ external_id: z.string().min(1).max(160), source: z.string().min(1).max(80), contact_phone: z.string().min(8).max(40), contact_id: z.uuid().optional(), amount: z.number().nonnegative(), currency: z.string().length(3).default("BRL"), status: z.enum(["PENDING", "PAID", "FULFILLED", "CANCELLED", "REFUNDED"]), items: z.array(z.unknown()).default([]), utm_source: z.string().max(200).optional(), utm_medium: z.string().max(200).optional(), utm_campaign: z.string().max(200).optional(), metadata: z.record(z.string(), z.unknown()).default({}), ordered_at: z.iso.datetime() });

@Injectable()
export class SignedRequestGuard implements CanActivate {
  constructor(private readonly redis: RedisService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<RawRequest>();
    const isN8n = request.path.includes("/internal/n8n");
    const timestamp = String((isN8n ? request.headers["x-n8n-timestamp"] : undefined) ?? request.headers["x-timestamp"] ?? "");
    const eventId = String((isN8n ? request.headers["x-n8n-event-id"] : undefined) ?? request.headers["x-event-id"] ?? "");
    const signature = String((isN8n ? request.headers["x-n8n-signature"] : undefined) ?? request.headers["x-signature"] ?? "");
    const isOrders = request.path.includes("/orders");
    const isWorker = request.path.includes("/internal/worker");
    const secret = isOrders ? process.env.ORDERS_INTEGRATION_SECRET : isWorker ? process.env.WORKER_CALLBACK_SECRET : process.env.N8N_CALLBACK_SECRET;
    if (!secret) throw new UnauthorizedException("Segredo da integração não configurado");
    try { assertFreshTimestamp(timestamp); } catch { throw new UnauthorizedException("Timestamp inválido ou expirado"); }
    if (!eventId) throw new BadRequestException(isN8n ? "X-N8N-Event-Id é obrigatório" : "x-event-id é obrigatório");
    const raw = request.rawBody ?? Buffer.from(JSON.stringify(request.body ?? {}));
    if (!verifyHmac(raw, signature, secret, timestamp)) throw new UnauthorizedException("Assinatura HMAC inválida");
    try {
      await this.redis.ensureConnected();
      const scope = isOrders ? "orders" : isWorker ? "worker" : "n8n";
      const accepted = await this.redis.client.set(`replay:${scope}:${eventId}`, "1", "EX", 600, "NX");
      if (accepted !== "OK") throw new ForbiddenException("Evento repetido ou replay detectado");
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      throw new UnauthorizedException("Proteção de replay indisponível");
    }
    return true;
  }
}

@Injectable()
export class N8nService {
  constructor(private readonly prisma: PrismaService, private readonly queues: QueueService) {}

  async publish(workspaceId: string, eventType: string, payload: unknown) {
    const eventId = randomUUID();
    const occurredAt = new Date().toISOString();
    const body = JSON.stringify({ eventId, eventType, occurredAt, workspaceId, ...(payload as object) });
    const timestamp = String(Date.now());
    const signature = signHmac(body, process.env.N8N_WEBHOOK_SECRET ?? "", timestamp);
    const delivery = await this.prisma.integrationDelivery.create({ data: { workspaceId, integration: "N8N", destination: process.env.N8N_INBOUND_WEBHOOK_URL ?? "", externalId: eventId, eventType, payload: asJson(JSON.parse(body)), signature, status: "PENDING" } });
    await this.queues.integrations.add("n8n.deliver", { deliveryId: delivery.id, body, headers: { "x-event-id": eventId, "x-timestamp": timestamp, "x-signature": signature } }, { jobId: delivery.id, attempts: 8, backoff: { type: "exponential", delay: 2_000 } });
    return delivery;
  }
}

@ApiTags("n8n interno")
@UseGuards(SignedRequestGuard)
@Controller("internal/n8n")
export class InternalN8nController {
  constructor(private readonly crm: CrmService, private readonly prisma: PrismaService, private readonly primary: N8nPrimaryService) {}

  private assertEventId(header: string, bodyEventId: string) {
    if (!header || header !== bodyEventId) throw new BadRequestException("X-N8N-Event-Id deve corresponder ao eventId do payload");
  }

  @Post("events/inbound")
  inbound(@Headers("x-workspace-id") workspaceId: string, @Headers("x-n8n-event-id") eventId: string, @Body() raw: unknown) {
    const body = parseInput(n8nInboundSchema, raw);
    this.assertEventId(eventId, body.eventId);
    return this.primary.registerInbound(workspaceId, body);
  }

  @Get("conversations/:id/context")
  context(@Headers("x-workspace-id") workspaceId: string, @Param("id") id: string) {
    return this.primary.context(workspaceId, id);
  }

  @Patch("conversations/:id/state")
  state(@Headers("x-workspace-id") workspaceId: string, @Headers("x-n8n-event-id") eventId: string, @Param("id") id: string, @Body() raw: unknown) {
    return this.primary.updateState(workspaceId, id, eventId, parseInput(n8nStateSchema, raw));
  }

  @Post("messages/send")
  send(@Headers("x-workspace-id") workspaceId: string, @Headers("x-n8n-event-id") eventId: string, @Body() raw: unknown) {
    const body = parseInput(n8nSendSchema, raw);
    this.assertEventId(eventId, body.eventId);
    return this.primary.requestSend(workspaceId, body);
  }
  @Get("messages/:messageId/media")
  async media(@Headers("x-workspace-id") workspaceId: string, @Param("messageId") messageId: string, @Res() response: Response) {
    if (!workspaceId) throw new BadRequestException("x-workspace-id é obrigatório");
    const media = await this.primary.downloadInboundMedia(workspaceId, messageId);
    response.setHeader("Content-Type", media.mimeType || "application/octet-stream");
    response.setHeader("Content-Length", String(media.bytes.byteLength));
    response.send(Buffer.from(media.bytes));
  }
  @Post("conversations/:id/pause") pause(@Headers("x-workspace-id") workspaceId: string, @Headers("x-n8n-event-id") eventId: string, @Param("id") id: string, @Body() raw: unknown) { const body = parseInput(z.object({ automationGeneration: z.number().int().nonnegative(), reason: z.string().max(500).optional() }), raw); return this.primary.changeAutomationMode(workspaceId, id, eventId, "PAUSED", body.automationGeneration, body.reason); }
  @Post("conversations/:id/resume") resume(@Headers("x-workspace-id") workspaceId: string, @Headers("x-n8n-event-id") eventId: string, @Param("id") id: string, @Body() raw: unknown) { const body = parseInput(z.object({ automationGeneration: z.number().int().nonnegative(), reason: z.string().max(500).optional() }), raw); return this.primary.changeAutomationMode(workspaceId, id, eventId, "ACTIVE", body.automationGeneration, body.reason); }
  @Post("conversations/:id/handoff") handoff(@Headers("x-workspace-id") workspaceId: string, @Headers("x-n8n-event-id") eventId: string, @Param("id") id: string, @Body() raw: unknown) { const body = parseInput(z.object({ automationGeneration: z.number().int().nonnegative(), reason: z.string().max(500).optional() }), raw); return this.primary.changeAutomationMode(workspaceId, id, eventId, "HUMAN", body.automationGeneration, body.reason); }
  @Post("contacts/:id/tags")
  async tags(@Headers("x-workspace-id") workspaceId: string, @Param("id") contactId: string, @Body() raw: unknown) {
    const body = parseInput(z.object({ tags: z.array(z.string().trim().min(1).max(80)).max(50) }), raw);
    for (const name of body.tags ?? []) {
      const tag = await this.prisma.tag.upsert({ where: { workspaceId_name: { workspaceId, name } }, update: {}, create: { workspaceId, name } });
      await this.prisma.contactTag.upsert({ where: { contactId_tagId: { contactId, tagId: tag.id } }, update: {}, create: { workspaceId, contactId, tagId: tag.id } });
    }
    return { updated: body.tags?.length ?? 0 };
  }
  @Post("contacts/:id/consents") consents(@Headers("x-workspace-id") workspaceId: string, @Headers("x-n8n-event-id") eventId: string, @Param("id") id: string, @Body() raw: unknown) { return this.primary.recordConsent(workspaceId, id, eventId, parseInput(n8nConsentSchema, raw)); }
  @Post("automation-events")
  automation(@Headers("x-workspace-id") workspaceId: string, @Headers("x-n8n-event-id") eventId: string, @Body() raw: unknown) {
    const body = parseInput(n8nAutomationEventSchema, raw);
    this.assertEventId(eventId, body.eventId);
    return this.primary.recordAutomationEvent(workspaceId, body);
  }

  @Post("campaigns/:id/start")
  campaignStart(@Headers("x-workspace-id") workspaceId: string, @Headers("x-n8n-event-id") eventId: string, @Param("id") id: string, @Body() raw: unknown) {
    const body = parseInput(z.object({ eventId: z.string().min(1).max(160) }), raw);
    this.assertEventId(eventId, body.eventId);
    return this.crm.startCampaignFromN8n(workspaceId, id, eventId);
  }

  @Get("campaigns/actionable")
  campaigns(@Headers("x-workspace-id") workspaceId: string) {
    return this.primary.actionableCampaigns(workspaceId);
  }
}

@ApiTags("Worker interno")
@UseGuards(SignedRequestGuard)
@Controller("internal/worker")
export class InternalWorkerController {
  constructor(private readonly crm: CrmService, private readonly primary: N8nPrimaryService) {}

  @Post("messages/:messageId/send")
  sendQueuedMessage(@Headers("x-workspace-id") workspaceId: string, @Param("messageId") messageId: string) {
    if (!workspaceId) throw new BadRequestException("x-workspace-id é obrigatório");
    return this.primary.executeTransport(workspaceId, messageId);
  }

  @Post("campaigns/:campaignId/recipients/:recipientId/send")
  async sendCampaignRecipient(
    @Headers("x-workspace-id") workspaceId: string,
    @Param("campaignId") campaignId: string,
    @Param("recipientId") recipientId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!workspaceId) throw new BadRequestException("x-workspace-id é obrigatório");
    try {
      return await this.crm.sendCampaignRecipient(workspaceId, campaignId, recipientId);
    } catch (error) {
      if (error instanceof ProviderRequestError && error.retryAfterSeconds) response.setHeader("Retry-After", String(error.retryAfterSeconds));
      if (error instanceof ProviderRequestError) throw new ServiceUnavailableException({ message: error.message, providerCode: error.code });
      throw error;
    }
  }
}

@ApiTags("Pedidos")
@UseGuards(SignedRequestGuard)
@Controller("integrations/orders")
export class OrdersController {
  constructor(private readonly prisma: PrismaService) {}
  @Post()
  async create(@Headers("x-workspace-id") workspaceId: string, @Body() raw: unknown) {
    if (!workspaceId) throw new BadRequestException("x-workspace-id é obrigatório");
    const body = parseInput(orderInput, raw);
    const phoneE164 = normalizeE164(body.contact_phone);
    const contact = body.contact_id
      ? await this.prisma.contact.findFirst({ where: { id: body.contact_id, workspaceId } })
      : await this.prisma.contact.upsert({ where: { workspaceId_phoneE164: { workspaceId, phoneE164 } }, update: { lastInteractionAt: new Date() }, create: { workspaceId, phoneE164, phoneOriginal: body.contact_phone, source: body.source } });
    if (!contact) throw new BadRequestException("Contato não encontrado");
    try {
      const order = await this.prisma.order.create({ data: { workspaceId, externalId: body.external_id, source: body.source, contactPhone: phoneE164, contactId: contact.id, amount: body.amount, currency: body.currency ?? "BRL", status: body.status, items: asJson(body.items ?? []), utmSource: body.utm_source, utmMedium: body.utm_medium, utmCampaign: body.utm_campaign, metadata: asJson(body.metadata ?? {}), orderedAt: new Date(body.ordered_at), rawPayload: asJson(body) } });
      await this.prisma.auditLog.create({ data: { workspaceId, action: "ORDER_IMPORTED", entityType: "order", entityId: order.id, after: asJson({ source: order.source, externalId: order.externalId, status: order.status }) } });
      return { accepted: true, duplicate: false, id: order.id };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { accepted: true, duplicate: true };
      throw error;
    }
  }
}
