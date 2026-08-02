import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, type Provider } from "@sucupira/database";
import { evaluateCampaignEligibility, normalizeE164 } from "@sucupira/shared";
import argon2 from "argon2";
import { ProviderRegistry, MetaCloudProvider } from "./providers.js";
import { MediaService, PrismaService, QueueService, RealtimeGateway, RedisService } from "./platform.js";

const asJson = (value: unknown) => JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;

@Injectable()
export class CrmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly providers: ProviderRegistry,
    private readonly meta: MetaCloudProvider,
    private readonly redis: RedisService,
    private readonly queues: QueueService,
    private readonly media: MediaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async listConversations(workspaceId: string, query: Record<string, string | undefined>) {
    const scopes: Prisma.ConversationWhereInput[] = [];
    if (query.search) {
      const contacts = await this.prisma.contact.findMany({ where: { workspaceId, OR: [{ name: { contains: query.search, mode: "insensitive" } }, { phoneE164: { contains: query.search } }] }, select: { id: true } });
      scopes.push({ contactId: { in: contacts.map((item) => item.id) } });
    }
    if (query.tagId || query.tag) {
      const tag = query.tagId
        ? await this.prisma.tag.findFirst({ where: { id: query.tagId, workspaceId } })
        : await this.prisma.tag.findUnique({ where: { workspaceId_name: { workspaceId, name: query.tag! } } });
      if (!tag) return [];
      const [conversationTags, contactTags] = await Promise.all([
        this.prisma.conversationTag.findMany({ where: { workspaceId, tagId: tag.id }, select: { conversationId: true } }),
        this.prisma.contactTag.findMany({ where: { workspaceId, tagId: tag.id }, select: { contactId: true } }),
      ]);
      scopes.push({ OR: [{ id: { in: conversationTags.map((item) => item.conversationId) } }, { contactId: { in: contactTags.map((item) => item.contactId) } }] });
    }
    const conversations = await this.prisma.conversation.findMany({
      where: {
        workspaceId,
        ...(query.status ? { status: query.status as any } : {}),
        ...(query.provider ? { provider: query.provider as Provider } : {}),
        ...(query.channelId ? { channelId: query.channelId } : {}),
        ...(query.assignedUserId ? { assignedUserId: query.assignedUserId } : {}),
        ...(query.unread === "true" ? { unreadCount: { gt: 0 } } : {}),
        ...(scopes.length ? { AND: scopes } : {}),
      },
      orderBy: [{ lastMessageAt: "desc" }, { createdAt: "desc" }],
      take: Math.min(Number(query.limit ?? 50), 100),
    });
    const contacts = await this.prisma.contact.findMany({ where: { id: { in: conversations.map((item) => item.contactId) }, workspaceId } });
    const users = await this.prisma.user.findMany({ where: { id: { in: conversations.flatMap((item) => item.assignedUserId ? [item.assignedUserId] : []) }, workspaceId } });
    const contactMap = new Map(contacts.map((item) => [item.id, item]));
    const userMap = new Map(users.map((item) => [item.id, { id: item.id, name: item.name }]));
    return conversations.map((item) => ({ ...item, contact: contactMap.get(item.contactId), assignedUser: item.assignedUserId ? userMap.get(item.assignedUserId) : null }));
  }

  async conversationDetails(workspaceId: string, conversationId: string, includeSimulated = false) {
    const conversation = await this.prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!conversation) throw new NotFoundException("Conversa não encontrada");
    const [contact, messages, notes, deal, consents, orders, conversationTags, contactTags] = await Promise.all([
      this.prisma.contact.findUnique({ where: { id: conversation.contactId } }),
      this.prisma.message.findMany({ where: { conversationId, workspaceId, ...(includeSimulated ? {} : { status: { not: "SIMULATED" as const } }) }, orderBy: { createdAt: "asc" }, take: 500 }),
      this.prisma.internalNote.findMany({ where: { conversationId, workspaceId }, orderBy: { createdAt: "desc" } }),
      this.prisma.deal.findFirst({ where: { conversationId, workspaceId }, orderBy: { updatedAt: "desc" } }),
      this.prisma.consent.findMany({ where: { contactId: conversation.contactId, workspaceId }, orderBy: { occurredAt: "desc" } }),
      this.prisma.order.findMany({ where: { contactId: conversation.contactId, workspaceId }, orderBy: { orderedAt: "desc" }, take: 10 }),
      this.prisma.conversationTag.findMany({ where: { conversationId, workspaceId } }),
      this.prisma.contactTag.findMany({ where: { contactId: conversation.contactId, workspaceId } }),
    ]);
    const attachments = await this.prisma.messageAttachment.findMany({ where: { workspaceId, messageId: { in: messages.map((item) => item.id) } } });
    const tagIds = [...new Set([...conversationTags, ...contactTags].map((item) => item.tagId))];
    const tags = await this.prisma.tag.findMany({ where: { workspaceId, id: { in: tagIds } } });
    const byMessage = new Map<string, typeof attachments>();
    for (const attachment of attachments) byMessage.set(attachment.messageId, [...(byMessage.get(attachment.messageId) ?? []), attachment]);
    return { conversation, contact, messages: messages.map((message) => ({ ...message, attachments: byMessage.get(message.id) ?? [] })), notes, tags, deal, consents, orders, links: messages.filter((message) => /https?:\/\//i.test(message.text ?? "")).map((message) => ({ messageId: message.id, text: message.text, sentAt: message.sentAt ?? message.createdAt })) };
  }

  async sendText(workspaceId: string, userId: string, conversationId: string, text: string) {
    if (!text.trim()) throw new BadRequestException("Digite uma mensagem");
    const conversation = await this.prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!conversation) throw new NotFoundException("Conversa não encontrada");
    if (conversation.automationMode === "ACTIVE" && conversation.assignedUserId !== userId) throw new ConflictException("Assuma ou pause a IA antes de responder");
    const contact = await this.prisma.contact.findUnique({ where: { id: conversation.contactId } });
    if (!contact) throw new NotFoundException("Contato não encontrado");
    const result = await this.providers.get(conversation.provider).sendText({ channelId: conversation.channelId, to: contact.phoneE164, text: text.trim() });
    const message = await this.prisma.message.create({ data: { workspaceId, conversationId, contactId: contact.id, channelId: conversation.channelId, provider: conversation.provider, providerAccountId: conversation.providerAccountId, providerMessageId: result.providerMessageId, direction: "OUTBOUND", authorType: "AGENT", type: "TEXT", text: text.trim(), status: "SENT", sentAt: new Date(), rawPayload: asJson(result.raw), createdBy: userId } });
    await this.prisma.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: new Date(), status: "WAITING_CUSTOMER" } });
    this.realtime.publish(workspaceId, "message.created", message);
    return message;
  }

  async sendMedia(workspaceId: string, userId: string, conversationId: string, file: Express.Multer.File, caption = "") {
    const conversation = await this.prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!conversation) throw new NotFoundException("Conversa não encontrada");
    if (conversation.automationMode === "ACTIVE" && conversation.assignedUserId !== userId) throw new ConflictException("Assuma ou pause a IA antes de enviar mídia");
    const contact = await this.prisma.contact.findUnique({ where: { id: conversation.contactId } });
    if (!contact) throw new NotFoundException("Contato não encontrado");
    const stored = await this.media.upload(workspaceId, file);
    const mediaType = file.mimetype.startsWith("image/") ? "image" : file.mimetype.startsWith("audio/") ? "audio" : file.mimetype.startsWith("video/") ? "video" : "document";
    const sent = await this.providers.get(conversation.provider).sendMedia({ channelId: conversation.channelId, to: contact.phoneE164, text: caption, mediaType, mediaUrl: stored.url, fileName: stored.fileName });
    const message = await this.prisma.$transaction(async (tx) => {
      const created = await tx.message.create({ data: { workspaceId, conversationId, contactId: contact.id, channelId: conversation.channelId, provider: conversation.provider, providerAccountId: conversation.providerAccountId, providerMessageId: sent.providerMessageId, direction: "OUTBOUND", authorType: "AGENT", type: mediaType.toUpperCase() as any, text: caption || null, status: "SENT", sentAt: new Date(), rawPayload: asJson(sent.raw), createdBy: userId } });
      await tx.messageAttachment.create({ data: { workspaceId, messageId: created.id, provider: conversation.provider, providerAccountId: conversation.providerAccountId, storageKey: stored.key, mimeType: stored.mimeType, fileName: stored.fileName, sizeBytes: stored.size, createdBy: userId } });
      return created;
    });
    this.realtime.publish(workspaceId, "message.created", message);
    return message;
  }

  async downloadAttachment(workspaceId: string, conversationId: string, attachmentId: string) {
    const conversation = await this.prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!conversation) throw new NotFoundException("Conversa não encontrada");
    const attachment = await this.prisma.messageAttachment.findFirst({ where: { id: attachmentId, workspaceId } });
    if (!attachment) throw new NotFoundException("Anexo não encontrado");
    const message = await this.prisma.message.findFirst({ where: { id: attachment.messageId, conversationId, workspaceId } });
    if (!message) throw new NotFoundException("Anexo não pertence a esta conversa");
    const downloaded = attachment.storageKey
      ? await this.media.download(attachment.storageKey)
      : attachment.externalId
        ? await this.providers.get(attachment.provider).downloadMedia({ channelId: conversation.channelId, mediaId: attachment.externalId })
        : null;
    if (!downloaded) throw new NotFoundException("Anexo sem origem disponível");
    return { ...downloaded, mimeType: attachment.mimeType || downloaded.mimeType, fileName: (attachment.fileName ?? "anexo").replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 120) };
  }

  private async cancelConversationJobs(conversationId: string) {
    const jobs = await this.queues.inbound.getJobs(["waiting", "delayed", "prioritized"]);
    await Promise.all(jobs.filter((job) => job.data?.conversationId === conversationId).map((job) => job.remove().catch(() => undefined)));
  }

  async assume(workspaceId: string, userId: string, conversationId: string, reason = "Assumido pelo atendente") {
    const conversation = await this.prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!conversation) throw new NotFoundException("Conversa não encontrada");
    if (conversation.assignedUserId && conversation.assignedUserId !== userId) throw new ConflictException("Conversa já atribuída a outro atendente");
    await this.cancelConversationJobs(conversationId);
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.conversation.update({ where: { id: conversationId }, data: { assignedUserId: userId, automationMode: "HUMAN", automationGeneration: { increment: 1 }, automationState: "human_handoff", legacyState: "human_handoff", humanHandoffAt: new Date(), humanHandoffReason: reason, status: "OPEN", updatedBy: userId } });
      await tx.conversationAssignment.create({ data: { workspaceId, conversationId, userId, createdBy: userId } });
      await tx.auditLog.create({ data: { workspaceId, actorUserId: userId, action: "CONVERSATION_ASSUMED", entityType: "conversation", entityId: conversationId, before: asJson({ automationMode: conversation.automationMode, assignedUserId: conversation.assignedUserId }), after: asJson({ automationMode: "HUMAN", assignedUserId: userId }) } });
      return current;
    });
    await this.redis.ensureConnected().then(() => this.redis.client.set(`crm:conversation:${conversationId}:block`, "human", "EX", 86_400)).catch(() => undefined);
    if (process.env.INBOUND_OWNER === "CRM") await this.queues.integrations.add("n8n.conversation.handoff", { workspaceId, conversationId, userId, reason }, { jobId: `handoff:${conversationId}:${updated.updatedAt.getTime()}` });
    this.realtime.publish(workspaceId, "conversation.updated", updated);
    return updated;
  }

  async setAutomation(workspaceId: string, userId: string, conversationId: string, mode: "ACTIVE" | "PAUSED") {
    const before = await this.prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!before) throw new NotFoundException("Conversa não encontrada");
    if (mode === "PAUSED") await this.cancelConversationJobs(conversationId);
    const after = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.conversation.update({ where: { id: conversationId }, data: { automationMode: mode, automationGeneration: { increment: 1 }, assignedUserId: mode === "ACTIVE" ? null : before.assignedUserId, humanHandoffAt: mode === "ACTIVE" ? null : before.humanHandoffAt, humanHandoffReason: mode === "ACTIVE" ? null : before.humanHandoffReason, metadata: asJson({ ...(before.metadata as object ?? {}), automationEpoch: Date.now() }), updatedBy: userId } });
      await tx.auditLog.create({ data: { workspaceId, actorUserId: userId, action: mode === "ACTIVE" ? "AUTOMATION_RESUMED" : "AUTOMATION_PAUSED", entityType: "conversation", entityId: conversationId, before: asJson({ automationMode: before.automationMode }), after: asJson({ automationMode: mode }) } });
      return updated;
    });
    await this.redis.ensureConnected().then(async () => {
      const keys = [`crm:conversation:${conversationId}:block`, `crm:conversation:${conversationId}:buffer`, `crm:conversation:${conversationId}:buffer_last`, `crm:conversation:${conversationId}:buffer_lock`];
      if (mode === "ACTIVE") await this.redis.client.del(...keys);
      else await this.redis.client.set(keys[0]!, "paused", "EX", 86_400);
    }).catch(() => undefined);
    if (process.env.INBOUND_OWNER === "CRM") await this.queues.integrations.add(`n8n.conversation.${mode === "ACTIVE" ? "resume" : "pause"}`, { workspaceId, conversationId, automationEpoch: Date.now() });
    this.realtime.publish(workspaceId, "conversation.updated", after);
    return after;
  }

  async transfer(workspaceId: string, userId: string, conversationId: string, targetUserId: string) {
    const target = await this.prisma.user.findFirst({ where: { id: targetUserId, workspaceId, active: true } });
    if (!target) throw new BadRequestException("Atendente de destino inválido");
    const before = await this.prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!before) throw new NotFoundException("Conversa não encontrada");
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.conversationAssignment.updateMany({ where: { conversationId, unassignedAt: null }, data: { unassignedAt: new Date(), updatedBy: userId } });
      await tx.conversationAssignment.create({ data: { workspaceId, conversationId, userId: targetUserId, createdBy: userId } });
      await tx.auditLog.create({ data: { workspaceId, actorUserId: userId, action: "CONVERSATION_TRANSFERRED", entityType: "conversation", entityId: conversationId, before: asJson({ assignedUserId: before.assignedUserId }), after: asJson({ assignedUserId: targetUserId }) } });
      return tx.conversation.update({ where: { id: conversationId }, data: { assignedUserId: targetUserId, automationMode: "HUMAN", automationGeneration: { increment: 1 }, automationState: "human_handoff", updatedBy: userId } });
    });
    this.realtime.publish(workspaceId, "conversation.updated", updated);
    return updated;
  }

  async setConversationStatus(workspaceId: string, userId: string, conversationId: string, action: "resolve" | "reopen" | "unread") {
    const conversation = await this.prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!conversation) throw new NotFoundException("Conversa não encontrada");
    const data = action === "resolve" ? { status: "RESOLVED" as const, resolvedAt: new Date() } : action === "reopen" ? { status: "OPEN" as const, resolvedAt: null } : { unreadCount: Math.max(1, conversation.unreadCount) };
    const updated = await this.prisma.conversation.update({ where: { id: conversationId }, data: { ...data, ...(action === "unread" ? {} : { automationGeneration: { increment: 1 } }), updatedBy: userId } });
    await this.prisma.auditLog.create({ data: { workspaceId, actorUserId: userId, action: `CONVERSATION_${action.toUpperCase()}`, entityType: "conversation", entityId: conversationId, after: asJson(data) } });
    this.realtime.publish(workspaceId, "conversation.updated", updated);
    return updated;
  }

  async addNote(workspaceId: string, userId: string, conversationId: string, body: string) {
    if (!body.trim()) throw new BadRequestException("A nota não pode estar vazia");
    const conversation = await this.prisma.conversation.findFirst({ where: { id: conversationId, workspaceId } });
    if (!conversation) throw new NotFoundException("Conversa não encontrada");
    const note = await this.prisma.internalNote.create({ data: { workspaceId, conversationId, contactId: conversation.contactId, authorUserId: userId, body: body.trim(), createdBy: userId } });
    this.realtime.publish(workspaceId, "note.created", note);
    return note;
  }

  async listContacts(workspaceId: string, query: Record<string, string | undefined>) {
    const contacts = await this.prisma.contact.findMany({ where: { workspaceId, ...(query.search ? { OR: [{ name: { contains: query.search, mode: "insensitive" } }, { phoneE164: { contains: query.search } }] } : {}) }, orderBy: { lastInteractionAt: "desc" }, take: Math.min(Number(query.limit ?? 100), 200) });
    const ids = contacts.map((item) => item.id);
    const [consents, suppressions, deals] = await Promise.all([
      this.prisma.consent.findMany({ where: { workspaceId, contactId: { in: ids } }, orderBy: { occurredAt: "desc" } }),
      this.prisma.suppressionEntry.findMany({ where: { workspaceId, contactId: { in: ids }, active: true } }),
      this.prisma.deal.findMany({ where: { workspaceId, contactId: { in: ids } } }),
    ]);
    return contacts.map((contact) => ({ ...contact, latestConsent: consents.find((item) => item.contactId === contact.id), optedOut: suppressions.some((item) => item.contactId === contact.id), deal: deals.find((item) => item.contactId === contact.id) }));
  }

  async updateConsent(workspaceId: string, userId: string, contactId: string, input: any) {
    const contact = await this.prisma.contact.findFirst({ where: { id: contactId, workspaceId } });
    if (!contact) throw new NotFoundException("Contato não encontrado");
    const occurredAt = new Date();
    return this.prisma.$transaction(async (tx) => {
      const consent = await tx.consent.create({ data: { workspaceId, contactId, purpose: input.purpose, status: input.status, occurredAt, source: input.source ?? "CRM_MANUAL", presentedText: input.presentedText, receivedResponse: input.receivedResponse, evidence: asJson({ manual: true }), revokedAt: input.status === "REVOKED" || input.status === "DENIED" ? occurredAt : null, revocationReason: input.reason, createdBy: userId } });
      if (input.status === "REVOKED" || input.status === "DENIED") {
        await tx.suppressionEntry.upsert({ where: { workspaceId_contactId_purpose: { workspaceId, contactId, purpose: input.purpose } }, update: { active: true, reason: input.reason ?? "MANUAL", source: "CRM_MANUAL" }, create: { workspaceId, contactId, purpose: input.purpose, reason: input.reason ?? "MANUAL", source: "CRM_MANUAL", createdBy: userId } });
        await tx.campaignRecipient.updateMany({ where: { workspaceId, contactId, status: { in: ["PENDING", "QUEUED"] } }, data: { status: "OPTED_OUT", updatedBy: userId } });
      } else if (input.status === "GRANTED") {
        await tx.suppressionEntry.updateMany({ where: { workspaceId, contactId, purpose: input.purpose }, data: { active: false, updatedBy: userId } });
      }
      await tx.auditLog.create({ data: { workspaceId, actorUserId: userId, action: "CONSENT_CHANGED", entityType: "contact", entityId: contactId, after: asJson(input) } });
      return consent;
    });
  }

  async exportContact(workspaceId: string, contactId: string) {
    const contact = await this.prisma.contact.findFirst({ where: { id: contactId, workspaceId } });
    if (!contact) throw new NotFoundException("Contato não encontrado");
    const [messages, conversations, consents, orders, notes] = await Promise.all([
      this.prisma.message.findMany({ where: { contactId, workspaceId } }), this.prisma.conversation.findMany({ where: { contactId, workspaceId } }), this.prisma.consent.findMany({ where: { contactId, workspaceId } }), this.prisma.order.findMany({ where: { contactId, workspaceId } }), this.prisma.internalNote.findMany({ where: { contactId, workspaceId } }),
    ]);
    return { exportedAt: new Date().toISOString(), contact, conversations, messages, consents, orders, notes };
  }

  async anonymizeContact(workspaceId: string, userId: string, contactId: string) {
    const suffix = contactId.slice(-8);
    const result = await this.prisma.$transaction(async (tx) => {
      const contact = await tx.contact.update({ where: { id: contactId }, data: { name: "Titular anonimizado", phoneE164: `+999${suffix.replace(/\D/g, "").padStart(8, "0")}`, phoneOriginal: "ANONIMIZADO", city: null, state: null, metadata: { anonymized: true }, anonymizedAt: new Date(), updatedBy: userId } });
      await tx.message.updateMany({ where: { workspaceId, contactId }, data: { text: "[conteúdo anonimizado]", rawPayload: Prisma.JsonNull, metadata: { anonymized: true } } });
      await tx.auditLog.create({ data: { workspaceId, actorUserId: userId, action: "CONTACT_ANONYMIZED", entityType: "contact", entityId: contactId } });
      return contact;
    });
    return result;
  }

  stages(workspaceId: string) { return this.prisma.pipelineStage.findMany({ where: { workspaceId, active: true }, orderBy: { position: "asc" } }); }
  deals(workspaceId: string) { return this.prisma.deal.findMany({ where: { workspaceId }, orderBy: { updatedAt: "desc" } }); }
  async createDeal(workspaceId: string, userId: string, input: { contactId: string; conversationId?: string; stageId: string; title: string; estimatedValue?: number }) {
    const [contact, conversation, stage] = await Promise.all([
      this.prisma.contact.findFirst({ where: { id: input.contactId, workspaceId } }),
      input.conversationId ? this.prisma.conversation.findFirst({ where: { id: input.conversationId, workspaceId, contactId: input.contactId } }) : null,
      this.prisma.pipelineStage.findFirst({ where: { id: input.stageId, workspaceId, active: true } }),
    ]);
    if (!contact || !stage || (input.conversationId && !conversation)) throw new NotFoundException("Contato, conversa ou etapa nao encontrado");
    return this.prisma.$transaction(async (tx) => {
      const deal = await tx.deal.create({ data: { workspaceId, contactId: input.contactId, conversationId: input.conversationId, stageId: input.stageId, title: input.title.trim(), estimatedValue: input.estimatedValue, createdBy: userId } });
      await tx.dealStageHistory.create({ data: { workspaceId, dealId: deal.id, toStageId: input.stageId, createdBy: userId } });
      await tx.auditLog.create({ data: { workspaceId, actorUserId: userId, action: "DEAL_CREATED", entityType: "deal", entityId: deal.id, after: asJson({ stageId: input.stageId, contactId: input.contactId }) } });
      return deal;
    });
  }
  async moveDeal(workspaceId: string, userId: string, dealId: string, stageId: string) {
    const [deal, stage] = await Promise.all([this.prisma.deal.findFirst({ where: { id: dealId, workspaceId } }), this.prisma.pipelineStage.findFirst({ where: { id: stageId, workspaceId } })]);
    if (!deal || !stage) throw new NotFoundException("Negócio ou etapa não encontrado");
    return this.prisma.$transaction(async (tx) => {
      await tx.dealStageHistory.create({ data: { workspaceId, dealId, fromStageId: deal.stageId, toStageId: stageId, createdBy: userId } });
      await tx.auditLog.create({ data: { workspaceId, actorUserId: userId, action: "DEAL_STAGE_CHANGED", entityType: "deal", entityId: dealId, before: asJson({ stageId: deal.stageId }), after: asJson({ stageId }) } });
      return tx.deal.update({ where: { id: dealId }, data: { stageId, updatedBy: userId } });
    });
  }

  campaigns(workspaceId: string) { return this.prisma.campaign.findMany({ where: { workspaceId }, orderBy: { createdAt: "desc" } }); }
  async createCampaign(workspaceId: string, userId: string, input: any) {
    if (input.provider && input.provider !== "META_CLOUD_API") throw new BadRequestException("Campanhas promocionais devem usar prioritariamente um canal Meta");
    const [channel, account, template] = await Promise.all([
      this.prisma.channel.findFirst({ where: { id: input.channelId, workspaceId, provider: "META_CLOUD_API", active: true } }),
      this.prisma.providerAccount.findFirst({ where: { id: input.providerAccountId, workspaceId, provider: "META_CLOUD_API", active: true } }),
      this.prisma.messageTemplate.findFirst({ where: { id: input.templateId, workspaceId, provider: "META_CLOUD_API" } }),
    ]);
    if (!channel || !account || !template || channel.providerAccountId !== account.id || template.providerAccountId !== account.id) throw new BadRequestException("Canal, conta Meta ou template não pertencem à mesma configuração ativa");
    if (template.status !== "APPROVED") throw new BadRequestException("Somente template aprovado pode ser selecionado");
    return this.prisma.$transaction(async (tx) => {
      const campaign = await tx.campaign.create({ data: { workspaceId, channelId: input.channelId, provider: "META_CLOUD_API", providerAccountId: input.providerAccountId, templateId: input.templateId, name: input.name, objective: input.objective, language: input.language ?? "pt_BR", parameters: asJson(input.parameters ?? []), scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null, isTest: Boolean(input.isTest), sendWindowStart: input.sendWindowStart ?? process.env.CAMPAIGN_WINDOW_START ?? "08:00", sendWindowEnd: input.sendWindowEnd ?? process.env.CAMPAIGN_WINDOW_END ?? "20:00", timezone: input.timezone ?? process.env.CAMPAIGN_TIMEZONE ?? "America/Sao_Paulo", batchSize: input.batchSize ?? Number(process.env.CAMPAIGN_BATCH_SIZE ?? 50), concurrency: input.concurrency ?? Number(process.env.CAMPAIGN_CONCURRENCY ?? 3), createdBy: userId } });
      await tx.campaignSegment.create({ data: { workspaceId, campaignId: campaign.id, name: input.segmentName ?? "Público da campanha", rules: asJson(input.segmentRules ?? {}) } });
      await tx.auditLog.create({ data: { workspaceId, actorUserId: userId, action: "CAMPAIGN_CREATED", entityType: "campaign", entityId: campaign.id, after: asJson({ name: campaign.name, isTest: campaign.isTest }) } });
      return campaign;
    });
  }

  async approveCampaign(workspaceId: string, userId: string, campaignId: string) {
    const campaign = await this.prisma.campaign.findFirst({ where: { id: campaignId, workspaceId } });
    if (!campaign) throw new NotFoundException("Campanha não encontrada");
    if (campaign.status !== "DRAFT") throw new ConflictException("Somente campanha em rascunho pode ser aprovada");
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.campaign.update({ where: { id: campaignId }, data: { approvedAt: new Date(), approvedBy: userId, updatedBy: userId } });
      await tx.auditLog.create({ data: { workspaceId, actorUserId: userId, action: "CAMPAIGN_APPROVED", entityType: "campaign", entityId: campaignId, after: asJson({ approvedAt: updated.approvedAt }) } });
      return updated;
    });
  }

  async previewCampaign(workspaceId: string, campaignId: string) {
    const campaign = await this.prisma.campaign.findFirst({ where: { id: campaignId, workspaceId } });
    if (!campaign) throw new NotFoundException("Campanha não encontrada");
    const { contacts, total } = await this.eligibleCampaignContacts(campaign);
    return { total, eligible: contacts.length, excluded: total - contacts.length, sample: contacts.slice(0, 10).map(({ id, name, phoneE164 }) => ({ id, name, phone: `${phoneE164.slice(0, 4)}*****${phoneE164.slice(-4)}` })) };
  }

  async campaignRecipientReport(workspaceId: string, campaignId: string) {
    const campaign = await this.prisma.campaign.findFirst({ where: { id: campaignId, workspaceId } });
    if (!campaign) throw new NotFoundException("Campanha não encontrada");
    const recipients = await this.prisma.campaignRecipient.findMany({ where: { workspaceId, campaignId }, orderBy: { createdAt: "asc" } });
    return recipients.map((recipient) => {
      const snapshot = recipient.snapshot as { name?: string; phoneE164?: string };
      return { contactId: recipient.contactId, name: snapshot.name ?? "", phoneE164: snapshot.phoneE164 ?? "", status: recipient.status, attempts: recipient.attempts, providerMessageId: recipient.providerMessageId ?? "", errorCode: recipient.lastErrorCode ?? "", errorMessage: recipient.lastErrorMessage ?? "", sentAt: recipient.sentAt?.toISOString() ?? "", deliveredAt: recipient.deliveredAt?.toISOString() ?? "", readAt: recipient.readAt?.toISOString() ?? "", repliedAt: recipient.repliedAt?.toISOString() ?? "" };
    });
  }

  private async eligibleCampaignContacts(campaign: { id: string; workspaceId: string; isTest: boolean }) {
    let contacts = await this.prisma.contact.findMany({ where: { workspaceId: campaign.workspaceId, anonymizedAt: null } });
    const total = contacts.length;
    const contactIds = contacts.map((item) => item.id);
    const [consents, suppressions, segment, deals, orders, contactTags, recipients, tags] = await Promise.all([
      this.prisma.consent.findMany({ where: { workspaceId: campaign.workspaceId, contactId: { in: contactIds }, purpose: { in: ["MARKETING", "PROMOTIONS"] }, status: "GRANTED" }, orderBy: { occurredAt: "desc" } }),
      this.prisma.suppressionEntry.findMany({ where: { workspaceId: campaign.workspaceId, contactId: { in: contactIds }, active: true } }),
      this.prisma.campaignSegment.findFirst({ where: { campaignId: campaign.id }, orderBy: { createdAt: "asc" } }),
      this.prisma.deal.findMany({ where: { workspaceId: campaign.workspaceId, contactId: { in: contactIds } } }),
      this.prisma.order.findMany({ where: { workspaceId: campaign.workspaceId, contactId: { in: contactIds }, status: { in: ["PAID", "FULFILLED"] } } }),
      this.prisma.contactTag.findMany({ where: { workspaceId: campaign.workspaceId, contactId: { in: contactIds } } }),
      this.prisma.campaignRecipient.findMany({ where: { workspaceId: campaign.workspaceId, contactId: { in: contactIds } } }),
      this.prisma.tag.findMany({ where: { workspaceId: campaign.workspaceId } }),
    ]);
    const testNumbers = new Set((process.env.CAMPAIGN_TEST_NUMBERS ?? "").split(",").map((item) => item.trim()).filter(Boolean));
    const rulesEnvelope = (segment?.rules ?? {}) as { combinator?: "AND" | "OR"; rules?: Array<{ field: string; operator?: string; value?: unknown }> };
    const rules = Array.isArray(rulesEnvelope) ? rulesEnvelope : (rulesEnvelope.rules ?? []);
    const match = (contact: typeof contacts[number]) => {
      const values: Record<string, unknown> = {
        source: contact.source,
        state: contact.state,
        city: contact.city,
        pipeline_stage: deals.find((item) => item.contactId === contact.id)?.stageId,
        interest_kit: contact.interestKit,
        store: contact.interestStore,
        last_interaction_at: contact.lastInteractionAt?.toISOString(),
        consent_at: consents.find((item) => item.contactId === contact.id)?.occurredAt.toISOString(),
        received_campaign: recipients.some((item) => item.contactId === contact.id),
        replied_campaign: recipients.some((item) => item.contactId === contact.id && item.status === "REPLIED"),
        bought: orders.some((item) => item.contactId === contact.id),
        tag: contactTags.filter((item) => item.contactId === contact.id).map((item) => tags.find((tag) => tag.id === item.tagId)?.name).filter(Boolean),
      };
      const results = rules.map((rule) => {
        const current = values[rule.field]; const expected = rule.value; const operator = rule.operator ?? "equals";
        if (operator === "exists") return Boolean(current) === Boolean(expected ?? true);
        if (operator === "in") return Array.isArray(expected) && (Array.isArray(current) ? current.some((value) => expected.includes(value)) : expected.includes(current));
        if (operator === "not_in") return Array.isArray(expected) && (Array.isArray(current) ? current.every((value) => !expected.includes(value)) : !expected.includes(current));
        if (operator === "before" || operator === "after") { const a = new Date(String(current)).getTime(); const b = new Date(String(expected)).getTime(); return Number.isFinite(a) && Number.isFinite(b) && (operator === "before" ? a < b : a > b); }
        if (operator === "not_equals") return current !== expected;
        return current === expected;
      });
      return rulesEnvelope.combinator === "OR" ? (results.length === 0 || results.some(Boolean)) : results.every(Boolean);
    };
    contacts = contacts.filter((contact) => consents.some((item) => item.contactId === contact.id) && !suppressions.some((item) => item.contactId === contact.id) && match(contact) && (!campaign.isTest || testNumbers.has(contact.phoneE164)));
    return { contacts, total, consents, segment };
  }

  async startCampaign(workspaceId: string, userId: string, campaignId: string) {
    void workspaceId; void userId; void campaignId;
    throw new ForbiddenException("O CRM não inicia campanhas; use a ação assinada do n8n");
  }

  async startCampaignFromN8n(workspaceId: string, campaignId: string, eventId: string) {
    const campaign = await this.prisma.campaign.findFirst({ where: { id: campaignId, workspaceId } });
    if (!campaign) throw new NotFoundException("Campanha não encontrada");
    if (!["DRAFT", "SCHEDULED"].includes(campaign.status)) throw new ConflictException("Campanha não pode ser iniciada neste estado");
    const template = await this.prisma.messageTemplate.findFirst({ where: { id: campaign.templateId, workspaceId } });
    const check = evaluateCampaignEligibility({ consentStatus: "GRANTED", purpose: "PROMOTIONS", suppressed: false, templateStatus: template?.status ?? "UNAVAILABLE", administrativelyApproved: Boolean(campaign.approvedAt), realSendEnabled: true });
    if (!check.eligible) throw new ForbiddenException(check.reason);
    const eligible = await this.eligibleCampaignContacts(campaign);
    if (!eligible.contacts.length) throw new BadRequestException("Nenhum destinatário elegível");
    await this.prisma.campaignRecipient.createMany({ data: eligible.contacts.map((contact) => ({ workspaceId, campaignId, contactId: contact.id, channelId: campaign.channelId, provider: campaign.provider, providerAccountId: campaign.providerAccountId, snapshot: asJson({ name: contact.name, phoneE164: contact.phoneE164, consentId: eligible.consents.find((item) => item.contactId === contact.id)?.id, materializedAt: new Date().toISOString() }) })), skipDuplicates: true });
    if (eligible.segment) await this.prisma.campaignSegment.update({ where: { id: eligible.segment.id }, data: { previewCount: eligible.contacts.length, materializedAt: new Date() } });
    const transportEnabled = process.env.CAMPAIGNS_ENABLED === "true" && process.env.CAMPAIGN_REAL_SEND_ENABLED === "true";
    const updated = await this.prisma.campaign.update({ where: { id: campaignId }, data: { status: transportEnabled ? "PROCESSING" : "PAUSED", startedAt: transportEnabled ? new Date() : null, metadata: asJson({ ...(campaign.metadata as object ?? {}), orchestratedBy: "N8N", orchestrationEventId: eventId }) } });
    const recipients = await this.prisma.campaignRecipient.findMany({ where: { workspaceId, campaignId, status: "PENDING" }, select: { id: true } });
    if (transportEnabled) {
      await Promise.all(recipients.map((recipient) => this.queues.campaigns.add("campaign-recipient.send", { workspaceId, campaignId, recipientId: recipient.id }, { jobId: `${campaignId}:${recipient.id}`, attempts: 5, backoff: { type: "exponential", delay: 5_000 } })));
    }
    await this.prisma.auditLog.create({ data: { workspaceId, action: transportEnabled ? "N8N_CAMPAIGN_STARTED" : "N8N_CAMPAIGN_BLOCKED", entityType: "campaign", entityId: campaignId, after: asJson({ eventId, recipients: recipients.length, transportEnabled }) } });
    return { ...updated, materializedRecipients: recipients.length, queuedRecipients: transportEnabled ? recipients.length : 0 };
  }

  async sendCampaignRecipient(workspaceId: string, campaignId: string, recipientId: string) {
    if (process.env.CAMPAIGNS_ENABLED !== "true") throw new ForbiddenException("Campanhas desabilitadas por CAMPAIGNS_ENABLED");
    const recipient = await this.prisma.campaignRecipient.findFirst({ where: { id: recipientId, campaignId, workspaceId } });
    if (!recipient) throw new NotFoundException("Destinatário da campanha não encontrado");
    if (recipient.status !== "PENDING") throw new ConflictException("Destinatário não está pendente");
    const [campaign, contact, suppressed, consent] = await Promise.all([
      this.prisma.campaign.findFirst({ where: { id: campaignId, workspaceId } }),
      this.prisma.contact.findFirst({ where: { id: recipient.contactId, workspaceId, anonymizedAt: null } }),
      this.prisma.suppressionEntry.findFirst({ where: { workspaceId, contactId: recipient.contactId, active: true } }),
      this.prisma.consent.findFirst({ where: { workspaceId, contactId: recipient.contactId, purpose: { in: ["MARKETING", "PROMOTIONS"] }, status: "GRANTED" }, orderBy: { occurredAt: "desc" } }),
    ]);
    if (!campaign || !contact) throw new NotFoundException("Campanha ou contato não encontrado");
    if (suppressed || !consent) throw new ForbiddenException("Consentimento promocional não está válido");
    if (process.env.CAMPAIGN_REAL_SEND_ENABLED !== "true" && !campaign.isTest) throw new ForbiddenException("Envio real de campanhas está desabilitado");
    const template = await this.prisma.messageTemplate.findFirst({ where: { id: campaign.templateId, workspaceId, providerAccountId: campaign.providerAccountId, status: "APPROVED" } });
    if (!template) throw new ForbiddenException("Template aprovado não está disponível");
    return this.providers.get(campaign.provider).sendTemplate({
      channelId: campaign.channelId,
      to: contact.phoneE164,
      name: template.name,
      language: campaign.language,
      components: Array.isArray(campaign.parameters) ? campaign.parameters : [],
    });
  }

  async setCampaignStatus(workspaceId: string, campaignId: string, status: "PAUSED" | "CANCELLED" | "SCHEDULED") {
    const campaign = await this.prisma.campaign.findFirst({ where: { id: campaignId, workspaceId } });
    if (!campaign) throw new NotFoundException("Campanha não encontrada");
    if (status === "PAUSED" && !["SCHEDULED", "PROCESSING"].includes(campaign.status)) throw new ConflictException("Somente campanha agendada ou em processamento pode ser pausada");
    if (status === "SCHEDULED" && campaign.status !== "PAUSED") throw new ConflictException("Somente campanha pausada pode ser retomada");
    if (status === "CANCELLED" && ["COMPLETED", "CANCELLED"].includes(campaign.status)) throw new ConflictException("Campanha já está encerrada");
    const updated = await this.prisma.campaign.update({ where: { id: campaignId }, data: { status } });
    if (status === "CANCELLED") await this.prisma.campaignRecipient.updateMany({ where: { campaignId, status: { in: ["PENDING", "QUEUED"] } }, data: { status: "CANCELLED" } });
    return updated;
  }

  async syncTemplates(workspaceId: string, userId: string, providerAccountId: string) {
    const account = await this.prisma.providerAccount.findFirst({ where: { id: providerAccountId, workspaceId, provider: "META_CLOUD_API" } });
    if (!account) throw new NotFoundException("Conta Meta não encontrada");
    const templates = await this.meta.syncTemplates();
    for (const item of templates) {
      await this.prisma.messageTemplate.upsert({
        where: { providerAccountId_externalId: { providerAccountId, externalId: String(item.id) } },
        update: { name: item.name, language: item.language, category: item.category, status: item.status, components: asJson(item.components ?? []), body: item.components?.find((part: any) => part.type === "BODY")?.text, buttons: asJson(item.components?.find((part: any) => part.type === "BUTTONS") ?? null), lastSyncedAt: new Date(), rawPayload: asJson(item), updatedBy: userId },
        create: { workspaceId, provider: "META_CLOUD_API", providerAccountId, externalId: String(item.id), name: item.name, language: item.language, category: item.category, status: item.status, components: asJson(item.components ?? []), body: item.components?.find((part: any) => part.type === "BODY")?.text, buttons: asJson(item.components?.find((part: any) => part.type === "BUTTONS") ?? null), lastSyncedAt: new Date(), rawPayload: asJson(item), createdBy: userId },
      });
    }
    return { synchronized: templates.length };
  }
  templates(workspaceId: string) { return this.prisma.messageTemplate.findMany({ where: { workspaceId }, orderBy: [{ status: "asc" }, { name: "asc" }] }); }

  async dashboard(workspaceId: string, query: Record<string, string | undefined> = {}) {
    const parseDate = (value?: string) => {
      if (!value) return undefined;
      const parsed = new Date(value);
      if (Number.isNaN(parsed.getTime())) throw new BadRequestException(`Data inválida: ${value}`);
      return parsed;
    };
    const from = parseDate(query.from);
    const to = parseDate(query.to);
    if (query.provider && !["META_CLOUD_API", "UAZAPI"].includes(query.provider)) throw new BadRequestException("Provider inválido");
    const createdAt = from || to ? { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } : undefined;
    const origin = query.origin ?? query.source;
    const sourceContacts = origin
      ? await this.prisma.contact.findMany({ where: { workspaceId, source: origin }, select: { id: true } })
      : undefined;
    const contactIds = sourceContacts?.map((item) => item.id);
    const conversationWhere: Prisma.ConversationWhereInput = {
      workspaceId,
      ...(query.provider ? { provider: query.provider as Provider } : {}),
      ...(query.channelId ? { channelId: query.channelId } : {}),
      ...(query.assignedUserId ? { assignedUserId: query.assignedUserId } : {}),
      ...(contactIds ? { contactId: { in: contactIds } } : {}),
      ...(createdAt ? { lastMessageAt: createdAt } : {}),
    };
    const conversations = await this.prisma.conversation.findMany({ where: conversationWhere, select: { id: true, status: true, automationMode: true, assignedUserId: true, createdAt: true, resolvedAt: true } });
    const conversationIds = conversations.map((item) => item.id);
    const messageWhere: Prisma.MessageWhereInput = {
      workspaceId,
      ...(query.provider ? { provider: query.provider as Provider } : {}),
      ...(query.channelId ? { channelId: query.channelId } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...(query.assignedUserId || contactIds ? { conversationId: { in: conversationIds } } : {}),
    };
    const campaignWhere: Prisma.CampaignWhereInput = {
      workspaceId,
      ...(query.campaignId ? { id: query.campaignId } : {}),
      ...(query.provider ? { provider: query.provider as Provider } : {}),
      ...(query.channelId ? { channelId: query.channelId } : {}),
      ...(createdAt ? { createdAt } : {}),
    };
    const campaigns = await this.prisma.campaign.findMany({ where: campaignWhere });
    const campaignIds = campaigns.map((item) => item.id);
    const dealWhere: Prisma.DealWhereInput = { workspaceId, ...(query.assignedUserId ? { assignedUserId: query.assignedUserId } : {}), ...(contactIds ? { contactId: { in: contactIds } } : {}) };
    const orderWhere: Prisma.OrderWhereInput = { workspaceId, status: { in: ["PAID", "FULFILLED"] }, ...(createdAt ? { orderedAt: createdAt } : {}), ...(contactIds ? { contactId: { in: contactIds } } : {}) };
    const contactWhere: Prisma.ContactWhereInput = { workspaceId, anonymizedAt: null, ...(origin ? { source: origin } : {}), ...(createdAt ? { createdAt } : {}) };
    const [messages, recipients, deals, orders, contactsTotal, leadsBySource, kits, stores, stages, users, transfers, templates] = await Promise.all([
      this.prisma.message.findMany({ where: messageWhere, select: { conversationId: true, direction: true, authorType: true, status: true, createdAt: true }, orderBy: { createdAt: "asc" }, take: 50_000 }),
      this.prisma.campaignRecipient.findMany({ where: { workspaceId, campaignId: { in: campaignIds }, ...(contactIds ? { contactId: { in: contactIds } } : {}) }, select: { campaignId: true, status: true, sentAt: true, deliveredAt: true, readAt: true, repliedAt: true, lastErrorCode: true }, take: 50_000 }),
      this.prisma.deal.groupBy({ by: ["stageId"], where: dealWhere, _count: true }),
      this.prisma.order.aggregate({ where: orderWhere, _count: true, _sum: { amount: true } }),
      this.prisma.contact.count({ where: contactWhere }),
      this.prisma.contact.groupBy({ by: ["source"], where: contactWhere, _count: true }),
      this.prisma.contact.groupBy({ by: ["interestKit"], where: contactWhere, _count: true }),
      this.prisma.contact.groupBy({ by: ["interestStore"], where: contactWhere, _count: true }),
      this.prisma.pipelineStage.findMany({ where: { workspaceId }, select: { id: true, name: true, position: true }, orderBy: { position: "asc" } }),
      this.prisma.user.findMany({ where: { workspaceId, active: true }, select: { id: true, name: true } }),
      this.prisma.conversationAssignment.count({ where: { workspaceId, conversationId: { in: conversationIds } } }),
      this.prisma.messageTemplate.findMany({ where: { workspaceId, id: { in: campaigns.map((item) => item.templateId) } }, select: { id: true, name: true } }),
    ]);
    const messageCounts = (direction?: "INBOUND" | "OUTBOUND", status?: string) => messages.filter((item) => (!direction || item.direction === direction) && (!status || item.status === status)).length;
    const firstResponses: number[] = [];
    const groupedMessages = new Map<string, typeof messages>();
    for (const message of messages) groupedMessages.set(message.conversationId, [...(groupedMessages.get(message.conversationId) ?? []), message]);
    for (const items of groupedMessages.values()) {
      const inbound = items.find((item) => item.direction === "INBOUND");
      const outbound = inbound && items.find((item) => item.direction === "OUTBOUND" && item.createdAt >= inbound.createdAt);
      if (inbound && outbound) firstResponses.push(outbound.createdAt.getTime() - inbound.createdAt.getTime());
    }
    const resolutionTimes = conversations.filter((item) => item.resolvedAt).map((item) => item.resolvedAt!.getTime() - item.createdAt.getTime()).filter((value) => value >= 0);
    const mean = (items: number[]) => items.length ? Math.round(items.reduce((sum, value) => sum + value, 0) / items.length) : null;
    const userMap = new Map(users.map((item) => [item.id, item.name]));
    const performance = [...conversations.filter((item) => item.status === "RESOLVED" && item.assignedUserId).reduce((map, item) => map.set(item.assignedUserId!, (map.get(item.assignedUserId!) ?? 0) + 1), new Map<string, number>())].map(([userId, resolved]) => ({ userId, name: userMap.get(userId) ?? "Usuário removido", resolved }));
    const recipientCount = (statuses: string[]) => recipients.filter((item) => statuses.includes(item.status)).length;
    const sent = recipientCount(["SENT", "DELIVERED", "READ", "REPLIED"]);
    const delivered = recipientCount(["DELIVERED", "READ", "REPLIED"]);
    const read = recipientCount(["READ", "REPLIED"]);
    const replied = recipientCount(["REPLIED"]);
    const evolution = new Map<string, { sent: number; delivered: number; read: number; replied: number }>();
    for (const recipient of recipients) {
      for (const [field, date] of [["sent", recipient.sentAt], ["delivered", recipient.deliveredAt], ["read", recipient.readAt], ["replied", recipient.repliedAt]] as const) {
        if (!date) continue;
        const key = date.toISOString().slice(0, 13);
        const point = evolution.get(key) ?? { sent: 0, delivered: 0, read: 0, replied: 0 };
        point[field] += 1;
        evolution.set(key, point);
      }
    }
    const errors = [...recipients.filter((item) => item.lastErrorCode).reduce((map, item) => map.set(item.lastErrorCode!, (map.get(item.lastErrorCode!) ?? 0) + 1), new Map<string, number>())].map(([code, total]) => ({ code, total }));
    const attendanceEvolution = new Map<string, { received: number; resolved: number }>();
    for (const message of messages.filter((item) => item.direction === "INBOUND")) {
      const period = message.createdAt.toISOString().slice(0, 10);
      const point = attendanceEvolution.get(period) ?? { received: 0, resolved: 0 };
      point.received += 1; attendanceEvolution.set(period, point);
    }
    for (const conversation of conversations.filter((item) => item.resolvedAt)) {
      const period = conversation.resolvedAt!.toISOString().slice(0, 10);
      const point = attendanceEvolution.get(period) ?? { received: 0, resolved: 0 };
      point.resolved += 1; attendanceEvolution.set(period, point);
    }
    const templateMap = new Map(templates.map((item) => [item.id, item.name]));
    const campaignPerformance = campaigns.map((campaign) => { const audience = recipients.filter((item) => item.campaignId === campaign.id); return { campaignId: campaign.id, campaign: campaign.name, template: templateMap.get(campaign.templateId), recipients: audience.length, delivered: audience.filter((item) => ["DELIVERED", "READ", "REPLIED"].includes(item.status)).length, read: audience.filter((item) => ["READ", "REPLIED"].includes(item.status)).length }; });
    const stageMap = new Map(stages.map((item) => [item.id, item.name]));
    const confirmedOrders = typeof orders._count === "number" ? orders._count : 0;
    const open = conversations.filter((item) => item.status !== "RESOLVED").length;
    const waitingAgent = conversations.filter((item) => item.status === "WAITING_AGENT").length;
    const waitingCustomer = conversations.filter((item) => item.status === "WAITING_CUSTOMER").length;
    const resolved = conversations.filter((item) => item.status === "RESOLVED").length;
    const newConversations = conversations.filter((item) => (!from || item.createdAt >= from) && (!to || item.createdAt <= to)).length;
    return {
      filters: { from: from?.toISOString(), to: to?.toISOString(), provider: query.provider, channelId: query.channelId, assignedUserId: query.assignedUserId, campaignId: query.campaignId, origin },
      attendance: { open, newConversations, waitingAgent, waitingCustomer, resolved, firstResponseAverageMs: mean(firstResponses), resolutionAverageMs: mean(resolutionTimes), aiConversations: new Set(messages.filter((item) => item.authorType === "AI").map((item) => item.conversationId)).size, transferred: transfers, performance, evolution: [...attendanceEvolution].sort(([a], [b]) => a.localeCompare(b)).map(([period, values]) => ({ period, ...values })), inbound: messageCounts("INBOUND"), outbound: messageCounts("OUTBOUND"), failed: messageCounts(undefined, "FAILED") },
      campaigns: { total: campaigns.length, processing: campaigns.filter((item) => item.status === "PROCESSING").length, recipients: recipients.length, sent, delivered, read, replied, failed: recipientCount(["FAILED"]), optOuts: recipientCount(["OPTED_OUT"]), deliveryRate: sent ? delivered / sent : 0, readRate: sent ? read / sent : 0, replyRate: sent ? replied / sent : 0, evolution: [...evolution].sort(([a], [b]) => a.localeCompare(b)).map(([period, values]) => ({ period, ...values })), errors, performance: campaignPerformance },
      commercial: { newLeads: contactsTotal, leadsBySource: leadsBySource.map((item) => ({ source: item.source ?? "Não informada", total: item._count })), kits: kits.filter((item) => item.interestKit).map((item) => ({ kit: item.interestKit, total: item._count })), stores: stores.filter((item) => item.interestStore).map((item) => ({ store: item.interestStore, total: item._count })), linksSent: deals.find((item) => stageMap.get(item.stageId) === "Link enviado")?._count ?? 0, deals: deals.map((item) => ({ stageId: item.stageId, stage: stageMap.get(item.stageId), total: item._count })), confirmedOrders, conversionRate: contactsTotal ? confirmedOrders / contactsTotal : 0, confirmedRevenue: orders._sum.amount ?? 0 },
    };
  }

  async users(workspaceId: string) {
    const [users, members, roles] = await Promise.all([
      this.prisma.user.findMany({ where: { workspaceId }, select: { id: true, name: true, email: true, active: true, lastLoginAt: true, createdAt: true }, orderBy: { name: "asc" } }),
      this.prisma.workspaceMember.findMany({ where: { workspaceId } }),
      this.prisma.role.findMany({ where: { workspaceId }, select: { id: true, code: true, name: true, permissions: true } }),
    ]);
    const memberMap = new Map(members.map((item) => [item.userId, item.roleId]));
    const roleMap = new Map(roles.map((item) => [item.id, item]));
    return users.map((user) => ({ ...user, role: roleMap.get(memberMap.get(user.id) ?? "") ?? null }));
  }
  async createUser(workspaceId: string, actorUserId: string, input: { name: string; email: string; password: string; role: "ADMIN" | "SUPERVISOR" | "AGENT" | "VIEWER" }) {
    const role = await this.prisma.role.findUnique({ where: { workspaceId_code: { workspaceId, code: input.role } } });
    if (!role) throw new BadRequestException("Papel não configurado no workspace");
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({ data: { workspaceId, name: input.name.trim(), email: input.email.trim().toLowerCase(), passwordHash, createdBy: actorUserId } });
        await tx.workspaceMember.create({ data: { workspaceId, userId: user.id, roleId: role.id, createdBy: actorUserId } });
        await tx.auditLog.create({ data: { workspaceId, actorUserId, action: "USER_CREATED", entityType: "user", entityId: user.id, after: asJson({ name: user.name, email: user.email, role: input.role }) } });
        return { id: user.id, name: user.name, email: user.email, active: user.active, role: { code: role.code, name: role.name } };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ConflictException("E-mail já cadastrado neste workspace");
      throw error;
    }
  }
  async updateUser(workspaceId: string, actorUserId: string, userId: string, input: { name?: string; active?: boolean; role?: "ADMIN" | "SUPERVISOR" | "AGENT" | "VIEWER" }) {
    const before = await this.prisma.user.findFirst({ where: { id: userId, workspaceId } });
    if (!before) throw new NotFoundException("Usuário não encontrado");
    const role = input.role ? await this.prisma.role.findUnique({ where: { workspaceId_code: { workspaceId, code: input.role } } }) : null;
    if (input.role && !role) throw new BadRequestException("Papel não configurado no workspace");
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id: userId }, data: { ...(input.name ? { name: input.name.trim() } : {}), ...(input.active !== undefined ? { active: input.active } : {}), updatedBy: actorUserId }, select: { id: true, name: true, email: true, active: true, updatedAt: true } });
      if (role) await tx.workspaceMember.update({ where: { workspaceId_userId: { workspaceId, userId } }, data: { roleId: role.id, updatedBy: actorUserId } });
      await tx.auditLog.create({ data: { workspaceId, actorUserId, action: "USER_UPDATED", entityType: "user", entityId: userId, before: asJson({ name: before.name, active: before.active }), after: asJson(input) } });
      return { ...user, role: role ? { code: role.code, name: role.name } : undefined };
    });
  }
  auditLogs(workspaceId: string, query: Record<string, string | undefined>) { return this.prisma.auditLog.findMany({ where: { workspaceId, ...(query.action ? { action: query.action } : {}), ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}) }, orderBy: { createdAt: "desc" }, take: Math.min(Math.max(Number(query.limit ?? 100), 1), 500) }); }
  integrations(workspaceId: string) { return this.prisma.providerAccount.findMany({ where: { workspaceId }, select: { id: true, name: true, provider: true, externalId: true, active: true, metadata: true, createdAt: true, updatedAt: true } }); }
  async operationalMode(workspaceId: string) {
    const configuredOwner = process.env.INBOUND_OWNER ?? "N8N";
    const inboundOwner = ["LEGACY", "LEGACY_N8N"].includes(configuredOwner) ? "N8N" : configuredOwner;
    const [latestExecution, latestEvent, latestSend, latestBlocked] = await Promise.all([
      this.prisma.automationEvent.findFirst({ where: { workspaceId, source: "N8N", eventType: "AUTOMATION_DECISION" }, orderBy: { occurredAt: "desc" }, select: { occurredAt: true, workflowId: true, executionId: true, result: true } }),
      this.prisma.automationEvent.findFirst({ where: { workspaceId, source: "N8N" }, orderBy: { occurredAt: "desc" }, select: { occurredAt: true, eventType: true, externalId: true } }),
      this.prisma.message.findFirst({ where: { workspaceId, responseId: { not: null } }, orderBy: { createdAt: "desc" }, select: { createdAt: true, status: true, responseId: true } }),
      this.prisma.auditLog.findFirst({ where: { workspaceId, action: "N8N_SEND_BLOCKED" }, orderBy: { createdAt: "desc" }, select: { createdAt: true, after: true } }),
    ]);
    return {
      automationEngine: "N8N",
      inboundOwner,
      label: `Inbound: ${inboundOwner}`,
      legacyAliasDeprecated: ["LEGACY", "LEGACY_N8N"].includes(configuredOwner),
      outboundEnabled: process.env.OUTBOUND_ENABLED === "true",
      campaignsEnabled: process.env.CAMPAIGNS_ENABLED === "true",
      campaignRealSendEnabled: process.env.CAMPAIGN_REAL_SEND_ENABLED === "true",
      dryRun: process.env.N8N_DRY_RUN !== "false",
      canaryCount: (process.env.CANARY_PHONE_NUMBERS ?? "").split(",").filter((value) => value.trim()).length,
      webhookUazapiOwner: "N8N",
      n8nConfigured: Boolean(process.env.N8N_BASE_URL && process.env.N8N_CALLBACK_SECRET),
      metaConfigured: Boolean(process.env.META_ACCESS_TOKEN && process.env.META_PHONE_NUMBER_ID),
      uazapiConfigured: Boolean(process.env.UAZAPI_BASE_URL && process.env.UAZAPI_TOKEN),
      latestN8nExecution: latestExecution,
      latestEventRegistered: latestEvent,
      latestSendRequested: latestSend,
      latestSendBlocked: latestBlocked,
    };
  }
}
