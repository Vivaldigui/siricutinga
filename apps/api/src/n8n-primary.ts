import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { Prisma } from "@sucupira/database";
import { normalizeE164 } from "@sucupira/shared";
import { z } from "zod";
import { PrismaService, QueueService, RedisService, RealtimeGateway } from "./platform.js";
import { assertOutboundAllowed, ProviderRegistry } from "./providers.js";

const json = (value: unknown) => JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
const quantities = [1, 2, 3, 4, 5, 6, 9, 12] as const;
const stores = ["SITE", "MERCADO_LIVRE", "SHOPEE"] as const;

export const n8nInboundSchema = z.object({
  eventId: z.string().min(1).max(160),
  provider: z.literal("UAZAPI"),
  providerAccountId: z.string().min(1).max(160),
  providerMessageId: z.string().min(1).max(500),
  chatId: z.string().min(1).max(500),
  phone: z.string().min(8).max(40),
  contactName: z.string().max(200).optional().nullable(),
  messageType: z.enum(["TEXT", "IMAGE", "DOCUMENT", "AUDIO", "VIDEO", "INTERACTIVE", "UNKNOWN"]),
  text: z.string().max(20_000).optional().nullable(),
  interactiveId: z.string().max(500).optional().nullable(),
  fromMe: z.boolean().default(false),
  wasSentByApi: z.boolean().default(false),
  isGroup: z.boolean().default(false),
  occurredAt: z.iso.datetime(),
  rawPayload: z.unknown(),
});

export const n8nStateSchema = z.object({
  automationGeneration: z.number().int().nonnegative(),
  state: z.string().min(1).max(120).optional(),
  selectedQuantity: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(9), z.literal(12)]).nullable().optional(),
  selectedStore: z.enum(stores).nullable().optional(),
  lastPurchaseLink: z.string().url().max(2_000).nullable().optional(),
  pipelineStage: z.string().min(1).max(120).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const n8nAutomationEventSchema = z.object({
  eventId: z.string().min(1).max(160),
  conversationId: z.uuid(),
  sourceMessageId: z.uuid().optional(),
  workflowId: z.string().min(1).max(200),
  executionId: z.string().min(1).max(200),
  intent: z.string().max(120).optional(),
  decisionType: z.enum(["DETERMINISTIC", "AI", "SYSTEM"]),
  result: z.string().min(1).max(160),
  durationMs: z.number().int().nonnegative().max(86_400_000).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const n8nSendSchema = z.object({
  eventId: z.string().min(1).max(160),
  conversationId: z.uuid(),
  sourceMessageId: z.uuid(),
  responseId: z.string().min(16).max(160).regex(/^[A-Za-z0-9._:-]+$/),
  automationGeneration: z.number().int().nonnegative(),
  type: z.enum(["TEXT", "IMAGE", "DOCUMENT", "AUDIO", "VIDEO", "INTERACTIVE"]),
  text: z.string().max(20_000).optional().nullable(),
  interactive: z.unknown().optional().nullable(),
  attachments: z.array(z.object({ url: z.string().url(), fileName: z.string().max(255).optional(), mimeType: z.string().max(160).optional() })).max(10).default([]),
  primary: z.boolean().default(true),
  metadata: z.object({
    origin: z.literal("N8N"),
    workflowId: z.string().min(1).max(200),
    executionId: z.string().min(1).max(200),
    intent: z.string().max(120).optional(),
    promotional: z.boolean().default(false),
  }).passthrough(),
});

export const n8nConsentSchema = z.object({
  purpose: z.enum(["CUSTOMER_SERVICE", "MARKETING", "PROMOTIONS"]),
  status: z.enum(["GRANTED", "DENIED", "REVOKED"]),
  sourceMessageId: z.uuid(),
  responseText: z.string().max(4_000),
  occurredAt: z.iso.datetime(),
  evidence: z.record(z.string(), z.unknown()).default({}),
});

type InboundInput = z.infer<typeof n8nInboundSchema>;
type SendInput = z.infer<typeof n8nSendSchema>;

@Injectable()
export class N8nPrimaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly queues: QueueService,
    private readonly providers: ProviderRegistry,
    private readonly realtime: RealtimeGateway,
  ) {}

  private async resolveUazapiChannel(workspaceId: string, identifier: string, chatId: string) {
    const mapping = await this.prisma.uazapiChannelMapping.findFirst({ where: { workspaceId, instanceName: identifier, chatId } });
    if (mapping) {
      const channel = await this.prisma.channel.findFirst({ where: { id: mapping.channelId, workspaceId, provider: "UAZAPI", active: true } });
      const account = await this.prisma.providerAccount.findFirst({ where: { id: mapping.providerAccountId, workspaceId, provider: "UAZAPI" } });
      if (channel && account) return { channel, account };
    }
    const account = await this.prisma.providerAccount.findFirst({
      where: {
        workspaceId,
        provider: "UAZAPI",
        OR: [
          { externalId: identifier },
          ...(z.string().uuid().safeParse(identifier).success ? [{ id: identifier }] : []),
        ],
      },
    });
    if (!account) throw new UnprocessableEntityException("Instância UAZAPI não está mapeada no CRM");
    const channel = await this.prisma.channel.findFirst({ where: { workspaceId, providerAccountId: account.id, provider: "UAZAPI", active: true }, orderBy: { createdAt: "asc" } });
    if (!channel) throw new UnprocessableEntityException("Canal UAZAPI não está mapeado no CRM");
    return { channel, account };
  }

  async registerInbound(workspaceId: string, input: InboundInput) {
    if (input.isGroup) return { accepted: false, ignored: "group" };
    if (input.fromMe && input.wasSentByApi) return { accepted: false, ignored: "provider-api-echo" };
    if (!workspaceId) {
      const accounts = await this.prisma.providerAccount.findMany({ where: { provider: "UAZAPI", externalId: input.providerAccountId }, select: { workspaceId: true }, take: 2 });
      if (accounts.length !== 1) throw new UnprocessableEntityException("Não foi possível determinar unicamente o workspace da instância UAZAPI");
      workspaceId = accounts[0]!.workspaceId;
    }
    const phoneE164 = normalizeE164(input.phone);
    const { channel, account } = await this.resolveUazapiChannel(workspaceId, input.providerAccountId, input.chatId);
    const occurredAt = new Date(input.occurredAt);
    const result = await this.prisma.$transaction(async (tx) => {
      const contact = await tx.contact.upsert({
        where: { workspaceId_phoneE164: { workspaceId, phoneE164 } },
        update: { name: input.contactName || undefined, lastInteractionAt: occurredAt },
        create: { workspaceId, name: input.contactName || null, phoneE164, phoneOriginal: input.phone, source: "UAZAPI_N8N", firstInteractionAt: occurredAt, lastInteractionAt: occurredAt },
      });
      await tx.contactChannel.upsert({
        where: { channelId_externalId: { channelId: channel.id, externalId: input.chatId } },
        update: { contactId: contact.id, phoneE164 },
        create: { workspaceId, contactId: contact.id, channelId: channel.id, provider: "UAZAPI", providerAccountId: account.id, externalId: input.chatId, phoneE164 },
      });
      let conversation = await tx.conversation.findFirst({ where: { workspaceId, channelId: channel.id, contactId: contact.id, externalId: input.chatId }, orderBy: { createdAt: "desc" } });
      if (!conversation) {
        conversation = await tx.conversation.create({ data: { workspaceId, contactId: contact.id, channelId: channel.id, provider: "UAZAPI", providerAccountId: account.id, externalId: input.chatId, status: "OPEN", automationMode: "ACTIVE", automationState: "main_menu", lastMessageAt: occurredAt } });
      }
      const existing = await tx.message.findUnique({ where: { providerAccountId_providerMessageId: { providerAccountId: account.id, providerMessageId: input.providerMessageId } } });
      if (existing) return { contact, conversation, message: existing, created: false, duplicate: true };
      const manual = input.fromMe && !input.wasSentByApi;
      const message = await tx.message.create({ data: {
        workspaceId,
        conversationId: conversation.id,
        contactId: contact.id,
        channelId: channel.id,
        provider: "UAZAPI",
        providerAccountId: account.id,
        providerMessageId: input.providerMessageId,
        direction: manual ? "OUTBOUND" : "INBOUND",
        authorType: manual ? "AGENT" : "CUSTOMER",
        type: input.messageType,
        text: input.text ?? null,
        interactiveId: input.interactiveId ?? null,
        status: "DELIVERED",
        rawPayload: json(input.rawPayload),
        metadata: json({ source: "N8N_PRIMARY", manual, wasSentByApi: input.wasSentByApi }),
        createdAt: occurredAt,
      } });
      conversation = await tx.conversation.update({ where: { id: conversation.id }, data: { lastMessageAt: occurredAt, unreadCount: manual ? conversation.unreadCount : { increment: 1 } } });
      await tx.uazapiChannelMapping.upsert({
        where: { providerAccountId_instanceName_chatId: { providerAccountId: account.id, instanceName: input.providerAccountId, chatId: input.chatId } },
        update: { contactId: contact.id, conversationId: conversation.id, phoneE164 },
        create: { workspaceId, providerAccountId: account.id, channelId: channel.id, instanceName: input.providerAccountId, chatId: input.chatId, phoneE164, contactId: contact.id, conversationId: conversation.id },
      });
      await tx.automationEvent.create({ data: { workspaceId, conversationId: conversation.id, contactId: contact.id, sourceMessageId: message.id, externalId: input.eventId, eventType: manual ? "HUMAN_MESSAGE_REGISTERED" : "INBOUND_REGISTERED", source: "N8N", workflowId: "n8n-primary", executionId: input.eventId, decisionType: "SYSTEM", result: manual ? "NO_AUTOMATION" : "REGISTERED", payload: json(input), occurredAt } });
      return { contact, conversation, message, created: true, duplicate: false };
    });
    this.realtime.publish(workspaceId, "message.created", result.message);
    return {
      workspaceId,
      contactId: result.contact.id,
      conversationId: result.conversation.id,
      messageId: result.message.id,
      created: result.created,
      duplicate: result.duplicate,
      automationMode: result.conversation.automationMode,
      automationGeneration: result.conversation.automationGeneration,
      conversationStatus: result.conversation.status,
      automatable: result.message.direction === "INBOUND" && result.conversation.automationMode === "ACTIVE" && result.conversation.status !== "RESOLVED",
    };
  }

  async context(workspaceId: string, conversationId: string) {
    const conversation = await this.prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!conversation) throw new NotFoundException("Conversa não encontrada");
    const [contact, consent, suppressed, deal, recentMessages] = await Promise.all([
      this.prisma.contact.findFirst({ where: { id: conversation.contactId, workspaceId } }),
      this.prisma.consent.findFirst({ where: { workspaceId, contactId: conversation.contactId, purpose: { in: ["MARKETING", "PROMOTIONS"] } }, orderBy: { occurredAt: "desc" } }),
      this.prisma.suppressionEntry.findFirst({ where: { workspaceId, contactId: conversation.contactId, active: true } }),
      this.prisma.deal.findFirst({ where: { workspaceId, contactId: conversation.contactId }, orderBy: { updatedAt: "desc" } }),
      this.prisma.message.findMany({ where: { workspaceId, conversationId }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, direction: true, authorType: true, type: true, text: true, status: true, createdAt: true } }),
    ]);
    const stage = deal ? await this.prisma.pipelineStage.findFirst({ where: { id: deal.stageId, workspaceId } }) : null;
    return {
      conversationId: conversation.id,
      contactId: conversation.contactId,
      automationMode: conversation.automationMode,
      automationGeneration: conversation.automationGeneration,
      conversationStatus: conversation.status,
      assignedUserId: conversation.assignedUserId,
      state: conversation.automationState,
      selectedQuantity: conversation.selectedQuantity,
      selectedStore: conversation.selectedStore,
      lastPurchaseLink: conversation.lastPurchaseLink,
      marketingConsent: consent?.status ?? "PENDING",
      suppressed: Boolean(suppressed),
      pipelineStage: stage?.name ?? null,
      contact: contact ? { name: contact.name, phone: contact.phoneE164 } : null,
      recentMessages: recentMessages.reverse(),
      automatable: conversation.automationMode === "ACTIVE" && conversation.status !== "RESOLVED",
    };
  }

  async updateState(workspaceId: string, conversationId: string, eventId: string, input: z.infer<typeof n8nStateSchema>) {
    const conversation = await this.prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!conversation) throw new NotFoundException("Conversa não encontrada");
    if (conversation.automationGeneration !== input.automationGeneration) throw new ConflictException("Geração da automação mudou; execução obsoleta");
    if (input.selectedQuantity !== undefined && input.selectedQuantity !== null && !quantities.includes(input.selectedQuantity)) throw new BadRequestException("Quantidade inválida");
    const mergedMetadata = { ...((conversation.automationMetadata as Record<string, unknown> | null) ?? {}), ...input.metadata };
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.conversation.update({ where: { id: conversationId }, data: {
        automationState: input.state,
        selectedQuantity: input.selectedQuantity,
        selectedStore: input.selectedStore,
        lastPurchaseLink: input.lastPurchaseLink,
        automationMetadata: json(mergedMetadata),
      } });
      if (input.pipelineStage) {
        const stage = await tx.pipelineStage.findFirst({ where: { workspaceId, name: input.pipelineStage, active: true } });
        if (!stage) throw new BadRequestException("Etapa de pipeline inválida");
        const deal = await tx.deal.findFirst({ where: { workspaceId, contactId: conversation.contactId }, orderBy: { updatedAt: "desc" } });
        if (deal && deal.stageId !== stage.id) {
          await tx.deal.update({ where: { id: deal.id }, data: { stageId: stage.id, selectedStore: input.selectedStore ?? deal.selectedStore } });
          await tx.dealStageHistory.create({ data: { workspaceId, dealId: deal.id, fromStageId: deal.stageId, toStageId: stage.id } });
        }
      }
      await tx.automationEvent.create({ data: { workspaceId, conversationId, contactId: conversation.contactId, externalId: eventId, eventType: "STATE_UPDATED", source: "N8N", workflowId: "n8n-primary", executionId: eventId, decisionType: "SYSTEM", result: "PERSISTED", payload: json(input), metadata: json(input.metadata), occurredAt: new Date() } });
      return current;
    });
    this.realtime.publish(workspaceId, "conversation.updated", updated);
    return updated;
  }

  async changeAutomationMode(workspaceId: string, conversationId: string, eventId: string, mode: "ACTIVE" | "PAUSED" | "HUMAN", automationGeneration: number, reason?: string) {
    const conversation = await this.prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!conversation) throw new NotFoundException("Conversa não encontrada");
    if (conversation.automationGeneration !== automationGeneration) throw new ConflictException("Geração da automação mudou; execução obsoleta");
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.conversation.update({ where: { id: conversationId }, data: {
        automationMode: mode,
        automationGeneration: { increment: 1 },
        automationState: mode === "HUMAN" ? "human_handoff" : conversation.automationState,
        humanHandoffAt: mode === "HUMAN" ? new Date() : mode === "ACTIVE" ? null : conversation.humanHandoffAt,
        humanHandoffReason: mode === "HUMAN" ? (reason ?? "Solicitado pelo n8n") : mode === "ACTIVE" ? null : conversation.humanHandoffReason,
        assignedUserId: mode === "ACTIVE" ? null : conversation.assignedUserId,
      } });
      await tx.automationEvent.create({ data: { workspaceId, conversationId, contactId: conversation.contactId, externalId: eventId, eventType: `AUTOMATION_${mode}`, source: "N8N", workflowId: "n8n-primary", executionId: eventId, decisionType: "DETERMINISTIC", result: mode, payload: json({ mode, automationGeneration, reason }), occurredAt: new Date() } });
      await tx.auditLog.create({ data: { workspaceId, action: mode === "HUMAN" ? "N8N_HANDOFF_REQUESTED" : `N8N_AUTOMATION_${mode}`, entityType: "conversation", entityId: conversationId, before: json({ automationMode: conversation.automationMode, automationGeneration: conversation.automationGeneration }), after: json({ automationMode: mode, automationGeneration: current.automationGeneration, reason }) } });
      return current;
    });
    await this.redis.ensureConnected().then(async () => {
      if (mode === "ACTIVE") await this.redis.client.del(`crm:conversation:${conversationId}:block`);
      else await this.redis.client.set(`crm:conversation:${conversationId}:block`, mode.toLowerCase(), "EX", 86_400);
    }).catch(() => undefined);
    this.realtime.publish(workspaceId, "conversation.updated", updated);
    return updated;
  }

  async recordAutomationEvent(workspaceId: string, input: z.infer<typeof n8nAutomationEventSchema>) {
    const conversation = await this.prisma.conversation.findFirst({ where: { id: input.conversationId, workspaceId } });
    if (!conversation) throw new NotFoundException("Conversa não encontrada");
    try {
      const event = await this.prisma.automationEvent.create({ data: {
        workspaceId,
        conversationId: input.conversationId,
        contactId: conversation.contactId,
        sourceMessageId: input.sourceMessageId,
        externalId: input.eventId,
        eventType: "AUTOMATION_DECISION",
        source: "N8N",
        workflowId: input.workflowId,
        executionId: input.executionId,
        intent: input.intent,
        decisionType: input.decisionType,
        result: input.result,
        durationMs: input.durationMs,
        payload: json(input),
        metadata: json(input.metadata),
        occurredAt: new Date(),
      } });
      return { accepted: true, duplicate: false, id: event.id };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { accepted: true, duplicate: true };
      throw error;
    }
  }

  async recordConsent(workspaceId: string, contactId: string, eventId: string, input: z.infer<typeof n8nConsentSchema>) {
    const [contact, sourceMessage] = await Promise.all([
      this.prisma.contact.findFirst({ where: { id: contactId, workspaceId } }),
      this.prisma.message.findFirst({ where: { id: input.sourceMessageId, workspaceId, contactId } }),
    ]);
    if (!contact || !sourceMessage) throw new NotFoundException("Contato ou mensagem de origem não encontrado");
    const occurredAt = new Date(input.occurredAt);
    return this.prisma.$transaction(async (tx) => {
      const consent = await tx.consent.create({ data: { workspaceId, contactId, purpose: input.purpose, status: input.status, occurredAt, source: "N8N", receivedResponse: input.responseText, provider: sourceMessage.provider, originatingMessageId: sourceMessage.id, evidence: json(input.evidence), revokedAt: input.status === "REVOKED" || input.status === "DENIED" ? occurredAt : null, revocationReason: input.status === "GRANTED" ? null : "Decisão interpretada pelo n8n" } });
      if (input.status === "GRANTED") {
        await tx.suppressionEntry.updateMany({ where: { workspaceId, contactId, purpose: input.purpose }, data: { active: false, source: "N8N" } });
      } else {
        await tx.suppressionEntry.upsert({ where: { workspaceId_contactId_purpose: { workspaceId, contactId, purpose: input.purpose } }, update: { active: true, reason: "Opt-out registrado pelo n8n", source: "N8N", evidence: json(input.evidence) }, create: { workspaceId, contactId, purpose: input.purpose, reason: "Opt-out registrado pelo n8n", source: "N8N", active: true, evidence: json(input.evidence) } });
        await tx.campaignRecipient.updateMany({ where: { workspaceId, contactId, status: { in: ["PENDING", "QUEUED"] } }, data: { status: "OPTED_OUT" } });
      }
      await tx.automationEvent.create({ data: { workspaceId, contactId, conversationId: sourceMessage.conversationId, sourceMessageId: sourceMessage.id, externalId: eventId, eventType: "CONSENT_RECORDED", source: "N8N", workflowId: "n8n-primary", executionId: eventId, decisionType: "DETERMINISTIC", result: input.status, payload: json(input), metadata: json(input.evidence), occurredAt } });
      await tx.auditLog.create({ data: { workspaceId, action: `CONSENT_${input.status}`, entityType: "contact", entityId: contactId, after: json({ purpose: input.purpose, status: input.status, sourceMessageId: input.sourceMessageId }) } });
      return { accepted: true, consentId: consent.id, suppressed: input.status !== "GRANTED" };
    });
  }

  private async recordBlocked(workspaceId: string, conversationId: string, responseId: string, reason: string) {
    await this.prisma.auditLog.create({ data: { workspaceId, action: "N8N_SEND_BLOCKED", entityType: "conversation", entityId: conversationId, after: json({ responseId, reason }) } }).catch(() => undefined);
  }

  async requestSend(workspaceId: string, input: SendInput) {
    if (input.type === "TEXT" && !input.text?.trim()) throw new BadRequestException("Texto é obrigatório para resposta TEXT");
    const existingByResponse = await this.prisma.message.findUnique({ where: { responseId: input.responseId } });
    if (existingByResponse) return { accepted: true, duplicate: true, messageId: existingByResponse.id, status: existingByResponse.status };
    const [conversation, sourceMessage] = await Promise.all([
      this.prisma.conversation.findFirst({ where: { id: input.conversationId, workspaceId } }),
      this.prisma.message.findFirst({ where: { id: input.sourceMessageId, conversationId: input.conversationId, workspaceId, direction: "INBOUND" } }),
    ]);
    if (!conversation || !sourceMessage) throw new NotFoundException("Conversa ou mensagem de origem não encontrada");
    const blockReason = conversation.status === "RESOLVED" ? "conversation-resolved"
      : conversation.automationMode !== "ACTIVE" ? `automation-${conversation.automationMode.toLowerCase()}`
      : conversation.automationGeneration !== input.automationGeneration ? "automation-generation-changed"
      : null;
    if (blockReason) {
      await this.recordBlocked(workspaceId, conversation.id, input.responseId, blockReason);
      throw new ConflictException(blockReason);
    }
    if (input.primary) {
      const prior = await this.prisma.message.findFirst({ where: { workspaceId, conversationId: conversation.id, sourceMessageId: sourceMessage.id, isPrimaryResponse: true } });
      if (prior) {
        await this.recordBlocked(workspaceId, conversation.id, input.responseId, "primary-response-already-exists");
        throw new ConflictException("A mensagem de origem já possui resposta automática principal");
      }
    }
    if (input.metadata.promotional) {
      const suppressed = await this.prisma.suppressionEntry.findFirst({ where: { workspaceId, contactId: conversation.contactId, active: true } });
      if (suppressed) {
        await this.recordBlocked(workspaceId, conversation.id, input.responseId, "contact-suppressed");
        throw new ForbiddenException("Contato suprimido para envio promocional");
      }
    }
    await this.redis.ensureConnected();
    const locked = await this.redis.client.set(`crm:response:${input.responseId}`, "1", "EX", 600, "NX");
    if (locked !== "OK") {
      const duplicate = await this.prisma.message.findUnique({ where: { responseId: input.responseId } });
      if (duplicate) return { accepted: true, duplicate: true, messageId: duplicate.id, status: duplicate.status };
      throw new ConflictException("Resposta já está sendo processada");
    }
    const dryRun = process.env.N8N_DRY_RUN !== "false";
    const contact = await this.prisma.contact.findFirst({ where: { id: conversation.contactId, workspaceId } });
    if (!contact) throw new NotFoundException("Contato não encontrado");
    if (!dryRun) {
      try { assertOutboundAllowed(contact.phoneE164); }
      catch (error) {
        await this.recordBlocked(workspaceId, conversation.id, input.responseId, error instanceof Error ? error.message : "outbound-blocked");
        throw error;
      }
    }
    try {
      const message = await this.prisma.$transaction(async (tx) => {
        const created = await tx.message.create({ data: {
          workspaceId,
          conversationId: conversation.id,
          contactId: conversation.contactId,
          channelId: conversation.channelId,
          provider: conversation.provider,
          providerAccountId: conversation.providerAccountId,
          providerMessageId: `${dryRun ? "simulated" : "queued"}:${input.responseId}`,
          sourceMessageId: sourceMessage.id,
          responseId: input.responseId,
          automationGeneration: input.automationGeneration,
          isPrimaryResponse: input.primary,
          direction: "OUTBOUND",
          authorType: input.metadata.intent ? "AI" : "AUTOMATION",
          type: input.type,
          text: input.text?.trim() || null,
          status: dryRun ? "SIMULATED" : "QUEUED",
          simulatedAt: dryRun ? new Date() : null,
          metadata: json({ ...input.metadata, interactive: input.interactive, attachments: input.attachments, dryRun }),
        } });
        await tx.automationEvent.create({ data: { workspaceId, conversationId: conversation.id, contactId: conversation.contactId, sourceMessageId: sourceMessage.id, externalId: `${input.eventId}:send`, eventType: dryRun ? "SEND_SIMULATED" : "SEND_REQUESTED", source: "N8N", workflowId: input.metadata.workflowId, executionId: input.metadata.executionId, intent: input.metadata.intent, decisionType: input.metadata.intent ? "AI" : "DETERMINISTIC", result: dryRun ? "SIMULATED" : "QUEUED", payload: json(input), metadata: json(input.metadata), occurredAt: new Date() } });
        await tx.auditLog.create({ data: { workspaceId, action: dryRun ? "N8N_RESPONSE_SIMULATED" : "N8N_SEND_REQUESTED", entityType: "message", entityId: created.id, after: json({ responseId: input.responseId, sourceMessageId: input.sourceMessageId, automationGeneration: input.automationGeneration }) } });
        return created;
      });
      if (!dryRun) await this.queues.outbound.add("outbound.send", { workspaceId, messageId: message.id }, { jobId: input.responseId, attempts: 5, backoff: { type: "exponential", delay: 2_000 } });
      if (!dryRun) this.realtime.publish(workspaceId, "message.created", message);
      return { accepted: true, duplicate: false, simulated: dryRun, messageId: message.id, status: message.status };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const duplicate = await this.prisma.message.findUnique({ where: { responseId: input.responseId } });
        if (duplicate) return { accepted: true, duplicate: true, messageId: duplicate.id, status: duplicate.status };
        throw new ConflictException("A mensagem de origem já possui resposta automática principal");
      }
      throw error;
    }
  }

  async downloadInboundMedia(workspaceId: string, messageId: string) {
    const message = await this.prisma.message.findFirst({
      where: { id: messageId, workspaceId, direction: "INBOUND" },
      select: { provider: true, providerMessageId: true, channelId: true, type: true },
    });
    if (!message) throw new NotFoundException("Mensagem de origem não encontrada");
    if (!message.providerMessageId || !["AUDIO", "IMAGE", "DOCUMENT", "VIDEO"].includes(message.type)) {
      throw new BadRequestException("Mensagem não contém mídia baixável");
    }
    return this.providers.get(message.provider).downloadMedia({ mediaId: message.providerMessageId, channelId: message.channelId });
  }

  async executeTransport(workspaceId: string, messageId: string) {
    const message = await this.prisma.message.findFirst({ where: { id: messageId, workspaceId } });
    if (!message) throw new NotFoundException("Mensagem de transporte não encontrada");
    if (message.status === "SENT") return { duplicate: true, providerMessageId: message.providerMessageId };
    if (message.status !== "QUEUED" || !message.responseId || !message.sourceMessageId) throw new ConflictException("Mensagem não está disponível para transporte");
    const [conversation, contact] = await Promise.all([
      this.prisma.conversation.findFirst({ where: { id: message.conversationId, workspaceId } }),
      this.prisma.contact.findFirst({ where: { id: message.contactId, workspaceId } }),
    ]);
    if (!conversation || !contact) throw new NotFoundException("Contexto de transporte não encontrado");
    if (conversation.status === "RESOLVED" || conversation.automationMode !== "ACTIVE" || conversation.automationGeneration !== message.automationGeneration) {
      await this.recordBlocked(workspaceId, conversation.id, message.responseId, "state-changed-before-transport");
      throw new ConflictException("Estado da conversa mudou antes do transporte");
    }
    assertOutboundAllowed(contact.phoneE164);
    const metadata = (message.metadata ?? {}) as { interactive?: any; attachments?: Array<{ url: string; fileName?: string; mimeType?: string }> };
    const provider = this.providers.get(message.provider);
    const result = message.type === "TEXT"
      ? await provider.sendText({ channelId: message.channelId, to: contact.phoneE164, text: message.text ?? "" })
      : message.type === "INTERACTIVE"
        ? await provider.sendInteractive({ channelId: message.channelId, to: contact.phoneE164, body: message.text ?? "", kind: metadata.interactive?.kind ?? "button", choices: metadata.interactive?.choices ?? [] })
        : await provider.sendMedia({ channelId: message.channelId, to: contact.phoneE164, text: message.text ?? "", mediaType: message.type.toLowerCase() as "image" | "audio" | "document" | "video", mediaUrl: metadata.attachments?.[0]?.url ?? "", fileName: metadata.attachments?.[0]?.fileName });
    const updated = await this.prisma.message.update({ where: { id: message.id }, data: { providerMessageId: result.providerMessageId, status: "SENT", sentAt: new Date(), rawPayload: json(result.raw) } });
    this.realtime.publish(workspaceId, "message.updated", updated);
    return { duplicate: false, providerMessageId: result.providerMessageId };
  }

  async actionableCampaigns(workspaceId: string) {
    if (!workspaceId) throw new BadRequestException("x-workspace-id é obrigatório");
    const campaigns = await this.prisma.campaign.findMany({
      where: { workspaceId, approvedAt: { not: null }, status: { in: ["DRAFT", "SCHEDULED"] }, OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] },
      orderBy: [{ scheduledAt: "asc" }, { createdAt: "asc" }],
      take: 50,
      select: { id: true, status: true, scheduledAt: true, approvedAt: true, isTest: true },
    });
    return { campaigns };
  }
}
