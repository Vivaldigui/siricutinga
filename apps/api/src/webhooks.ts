import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Injectable,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Prisma, type Provider as DbProvider } from "@sucupira/database";
import { type NormalizedWebhookEvent, verifyHmac } from "@sucupira/shared";
import { createHash, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { ProviderRegistry } from "./providers.js";
import { AppLogger, PrismaService, RealtimeGateway, RedisService } from "./platform.js";

type RawRequest = Request & { rawBody?: Buffer };

function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

function deliveryStatus(value?: string) {
  const map: Record<string, "QUEUED" | "SENT" | "DELIVERED" | "READ" | "FAILED"> = {
    QUEUED: "QUEUED", SENT: "SENT", DELIVERED: "DELIVERED", READ: "READ", FAILED: "FAILED",
  };
  return map[value ?? ""];
}

@Injectable()
export class WebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly providers: ProviderRegistry,
    private readonly redis: RedisService,
    private readonly realtime: RealtimeGateway,
    private readonly logger: AppLogger,
  ) {}

  private async resolveChannel(provider: DbProvider, payload: any) {
    const externalId = provider === "META_CLOUD_API"
      ? payload?.entry?.[0]?.changes?.[0]?.value?.metadata?.phone_number_id
      : payload?.body?.instanceName ?? payload?.instanceName;
    const channel = await this.prisma.channel.findFirst({
      where: { provider, active: true, ...(externalId ? { externalId: String(externalId) } : {}) },
      orderBy: { createdAt: "asc" },
    });
    if (!channel) throw new ServiceUnavailableException(`Canal ${provider} ativo não configurado`);
    return channel;
  }

  async receive(provider: DbProvider, payload: unknown, rawBody: Buffer) {
    const channel = await this.resolveChannel(provider, payload);
    const rawHash = createHash("sha256").update(rawBody).digest("hex");
    let rawEvent;
    try {
      rawEvent = await this.prisma.webhookEvent.create({
        data: {
          workspaceId: channel.workspaceId,
          provider,
          providerAccountId: channel.providerAccountId,
          externalId: rawHash,
          eventType: "RAW",
          rawPayload: json(payload),
          metadata: { channelId: channel.id, sha256: rawHash },
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return { accepted: true, duplicate: true, processed: 0 };
      }
      throw error;
    }

    try {
      const events = await this.providers.get(provider).normalizeWebhook(payload);
      let processed = 0;
      for (const event of events) processed += await this.processEvent(channel, event);
      await this.prisma.webhookEvent.update({ where: { id: rawEvent.id }, data: { state: "PROCESSED", attempts: 1, processedAt: new Date(), metadata: { channelId: channel.id, sha256: rawHash, normalizedEvents: events.length } } });
      return { accepted: true, duplicate: false, processed };
    } catch (error) {
      await this.prisma.webhookEvent.update({ where: { id: rawEvent.id }, data: { state: "FAILED", attempts: 1, errorCode: error instanceof Error ? error.name : "UNKNOWN", errorMessage: error instanceof Error ? error.message.slice(0, 500) : "Erro desconhecido" } });
      throw error;
    }
  }

  list(workspaceId: string, state?: string) {
    return this.prisma.webhookEvent.findMany({
      where: { workspaceId, ...(state ? { state: state as any } : {}) },
      select: { id: true, provider: true, externalId: true, eventType: true, state: true, attempts: true, errorCode: true, errorMessage: true, createdAt: true, processedAt: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }

  private async processEvent(channel: Awaited<ReturnType<WebhookService["resolveChannel"]>>, event: NormalizedWebhookEvent) {
    if (event.eventType === "STATUS" && event.statusMessageId && event.status) {
      const status = deliveryStatus(event.status);
      if (!status) return 0;
      const message = await this.prisma.message.findUnique({ where: { providerAccountId_providerMessageId: { providerAccountId: channel.providerAccountId, providerMessageId: event.statusMessageId } } });
      const occurredAt = new Date();
      if (!message) {
        const recipient = await this.prisma.campaignRecipient.findFirst({ where: { workspaceId: channel.workspaceId, providerAccountId: channel.providerAccountId, providerMessageId: event.statusMessageId } });
        if (!recipient) return 0;
        const campaignStatus = status as "SENT" | "DELIVERED" | "READ" | "FAILED";
        const rank: Record<string, number> = { PENDING: 0, QUEUED: 1, SENT: 2, DELIVERED: 3, READ: 4, REPLIED: 5, FAILED: 6 };
        const shouldAdvance = status === "FAILED" || (rank[campaignStatus] ?? 0) >= (rank[recipient.status] ?? 0);
        await this.prisma.$transaction([
          this.prisma.campaignEvent.create({ data: { workspaceId: channel.workspaceId, campaignId: recipient.campaignId, recipientId: recipient.id, eventType: campaignStatus, status: campaignStatus, occurredAt, metadata: json(event.raw) } }),
          ...(shouldAdvance ? [this.prisma.campaignRecipient.update({ where: { id: recipient.id }, data: { status: campaignStatus, ...(status === "DELIVERED" ? { deliveredAt: occurredAt } : {}), ...(status === "READ" ? { readAt: occurredAt } : {}), ...(status === "FAILED" ? { lastErrorMessage: "Falha informada pelo provider" } : {}) } })] : []),
        ]);
        this.realtime.publish(channel.workspaceId, "campaign.recipient.status", { campaignId: recipient.campaignId, recipientId: recipient.id, status: campaignStatus });
        return 1;
      }
      const rank: Record<string, number> = { QUEUED: 0, SENT: 1, DELIVERED: 2, READ: 3, FAILED: 4 };
      const shouldAdvance = status === "FAILED" || (rank[status] ?? 0) >= (rank[message.status] ?? 0);
      await this.prisma.$transaction([
        this.prisma.messageStatusEvent.upsert({
          where: { providerAccountId_externalId: { providerAccountId: channel.providerAccountId, externalId: event.externalEventId } },
          update: {},
          create: { workspaceId: channel.workspaceId, messageId: message.id, provider: event.provider, providerAccountId: channel.providerAccountId, externalId: event.externalEventId, status, occurredAt, rawPayload: json(event.raw) },
        }),
        ...(shouldAdvance ? [this.prisma.message.update({
          where: { id: message.id },
          data: { status, ...(status === "SENT" ? { sentAt: occurredAt } : {}), ...(status === "DELIVERED" ? { deliveredAt: occurredAt } : {}), ...(status === "READ" ? { readAt: occurredAt } : {}), ...(status === "FAILED" ? { failedAt: occurredAt } : {}) },
        })] : []),
      ]);
      if (shouldAdvance) this.realtime.publish(channel.workspaceId, "message.status", { messageId: message.id, status });
      return 1;
    }
    if (!event.message) return 0;

    const dedupeKey = `wa:${channel.provider}:${channel.providerAccountId}:dedup:${event.message.providerMessageId}`;
    try {
      await this.redis.ensureConnected();
      const first = await this.redis.client.set(dedupeKey, "1", "EX", 86_400, "NX");
      if (first !== "OK") return 0;
    } catch {
      this.logger.warn("Redis indisponível durante deduplicação; restrição do PostgreSQL será usada", "WebhookService");
    }

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const contact = await tx.contact.upsert({
          where: { workspaceId_phoneE164: { workspaceId: channel.workspaceId, phoneE164: event.phoneE164 } },
          update: { name: event.contactName || undefined, phoneOriginal: event.phoneOriginal, lastInteractionAt: event.message!.occurredAt },
          create: { workspaceId: channel.workspaceId, name: event.contactName, phoneE164: event.phoneE164, phoneOriginal: event.phoneOriginal, source: event.provider, firstInteractionAt: event.message!.occurredAt, lastInteractionAt: event.message!.occurredAt },
        });
        await tx.contactChannel.upsert({
          where: { channelId_externalId: { channelId: channel.id, externalId: event.chatExternalId } },
          update: { contactId: contact.id, phoneE164: event.phoneE164, metadata: json({ providerAccountExternalId: event.providerAccountExternalId }) },
          create: { workspaceId: channel.workspaceId, contactId: contact.id, channelId: channel.id, provider: event.provider, providerAccountId: channel.providerAccountId, externalId: event.chatExternalId, phoneE164: event.phoneE164, metadata: json({ providerAccountExternalId: event.providerAccountExternalId }) },
        });
        let conversation = await tx.conversation.findFirst({
          where: { workspaceId: channel.workspaceId, channelId: channel.id, contactId: contact.id, status: { not: "RESOLVED" } },
          orderBy: { createdAt: "desc" },
        });
        if (!conversation) {
          conversation = await tx.conversation.create({ data: { workspaceId: channel.workspaceId, contactId: contact.id, channelId: channel.id, provider: event.provider, providerAccountId: channel.providerAccountId, externalId: event.chatExternalId, status: "OPEN", automationMode: "ACTIVE" } });
        }
        const message = await tx.message.create({
          data: {
            workspaceId: channel.workspaceId,
            conversationId: conversation.id,
            contactId: contact.id,
            channelId: channel.id,
            provider: event.provider,
            providerAccountId: channel.providerAccountId,
            providerMessageId: event.message!.providerMessageId,
            externalId: event.externalEventId,
            direction: event.message!.direction,
            authorType: event.message!.authorType,
            type: event.message!.type,
            text: event.message!.text,
            interactiveId: event.message!.interactiveId,
            status: event.message!.direction === "INBOUND" ? "DELIVERED" : "SENT",
            rawPayload: json(event.raw),
            metadata: json(event.message!.metadata),
            createdAt: event.message!.occurredAt,
          },
        });
        for (const attachment of event.message!.attachments) {
          await tx.messageAttachment.create({ data: { workspaceId: channel.workspaceId, messageId: message.id, provider: event.provider, providerAccountId: channel.providerAccountId, externalId: attachment.externalId, mimeType: attachment.mimeType ?? "application/octet-stream", fileName: attachment.fileName, sizeBytes: attachment.size, metadata: json({ sourceUrl: attachment.url }) } });
        }
        await tx.conversation.update({
          where: { id: conversation.id },
          data: { lastMessageAt: event.message!.occurredAt, unreadCount: event.message!.direction === "INBOUND" ? { increment: 1 } : undefined },
        });

        if (event.message!.direction === "INBOUND") {
          const recipient = await tx.campaignRecipient.findFirst({ where: { workspaceId: channel.workspaceId, contactId: contact.id, status: { in: ["SENT", "DELIVERED", "READ"] }, sentAt: { gte: new Date(event.message!.occurredAt.getTime() - 30 * 86_400_000), lte: event.message!.occurredAt } }, orderBy: { sentAt: "desc" } });
          if (recipient) {
            await tx.campaignRecipient.update({ where: { id: recipient.id }, data: { status: "REPLIED", repliedAt: event.message!.occurredAt } });
            await tx.campaignEvent.create({ data: { workspaceId: channel.workspaceId, campaignId: recipient.campaignId, recipientId: recipient.id, eventType: "REPLIED", status: "REPLIED", occurredAt: event.message!.occurredAt, metadata: json({ messageId: message.id }) } });
          }
        }

        return { contact, conversation, message };
      });

      this.realtime.publish(channel.workspaceId, "message.created", result);
      return 1;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return 0;
      throw error;
    }
  }

  async reprocess(workspaceId: string, webhookEventId: string) {
    const stored = await this.prisma.webhookEvent.findFirst({ where: { id: webhookEventId, workspaceId } });
    if (!stored) throw new BadRequestException("Evento de webhook não encontrado");
    const channelId = (stored.metadata as { channelId?: string } | null)?.channelId;
    const channel = channelId ? await this.prisma.channel.findFirst({ where: { id: channelId, workspaceId } }) : null;
    if (!channel) throw new BadRequestException("Canal original do webhook não encontrado");
    let processed = 0;
    try {
      const events = await this.providers.get(stored.provider).normalizeWebhook(stored.rawPayload);
      for (const event of events) processed += await this.processEvent(channel, event);
      await this.prisma.webhookEvent.update({ where: { id: stored.id }, data: { state: "PROCESSED", attempts: { increment: 1 }, processedAt: new Date(), errorCode: null, errorMessage: null } });
      return { accepted: true, processed, idempotent: true };
    } catch (error) {
      await this.prisma.webhookEvent.update({ where: { id: stored.id }, data: { state: "FAILED", attempts: { increment: 1 }, errorCode: error instanceof Error ? error.name : "UNKNOWN", errorMessage: error instanceof Error ? error.message.slice(0, 500) : "Erro desconhecido" } });
      throw error;
    }
  }
}

@ApiTags("Webhooks")
@Controller("webhooks")
export class WebhooksController {
  constructor(private readonly service: WebhookService) {}

  @Get("meta")
  verifyMeta(
    @Query("hub.mode") mode: string,
    @Query("hub.verify_token") verifyToken: string,
    @Query("hub.challenge") challenge: string,
    @Res() response: Response,
  ) {
    if (!process.env.META_VERIFY_TOKEN) throw new ServiceUnavailableException("Webhook Meta ainda não configurado");
    if (mode !== "subscribe" || verifyToken !== process.env.META_VERIFY_TOKEN) throw new ForbiddenException("Verificação Meta inválida");
    return response.status(200).send(challenge);
  }

  @Post("meta")
  @HttpCode(200)
  async meta(@Req() request: RawRequest, @Headers("x-hub-signature-256") signature: string, @Body() payload: unknown) {
    if (!process.env.META_APP_SECRET) throw new ServiceUnavailableException("META_APP_SECRET não configurado");
    const raw = request.rawBody ?? Buffer.from(JSON.stringify(payload));
    if (!verifyHmac(raw, signature, process.env.META_APP_SECRET)) throw new ForbiddenException("Assinatura Meta inválida");
    return this.service.receive("META_CLOUD_API", payload, raw);
  }

  @Post("uazapi")
  @HttpCode(200)
  async uazapi(
    @Req() request: RawRequest,
    @Headers("x-uazapi-signature") signature: string | undefined,
    @Headers("x-webhook-secret") plainSecret: string | undefined,
    @Body() payload: unknown,
  ) {
    const secret = process.env.UAZAPI_WEBHOOK_SECRET;
    if (!secret) throw new ServiceUnavailableException("UAZAPI_WEBHOOK_SECRET não configurado");
    const raw = request.rawBody ?? Buffer.from(JSON.stringify(payload));
    const plainValid = plainSecret && plainSecret.length === secret.length && timingSafeEqual(Buffer.from(plainSecret), Buffer.from(secret));
    if (!plainValid && !verifyHmac(raw, signature, secret)) throw new ForbiddenException("Assinatura UAZAPI inválida");
    if (!payload || typeof payload !== "object") throw new BadRequestException("Payload inválido");
    return this.service.receive("UAZAPI", payload, raw);
  }
}
