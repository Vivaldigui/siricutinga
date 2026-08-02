import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const providerSchema = z.enum(["META_CLOUD_API", "UAZAPI"]);
export type Provider = z.infer<typeof providerSchema>;

export const automationModeSchema = z.enum(["ACTIVE", "PAUSED", "HUMAN"]);
export const conversationStatusSchema = z.enum([
  "OPEN",
  "WAITING_AGENT",
  "WAITING_CUSTOMER",
  "RESOLVED",
]);
export const messageTypeSchema = z.enum([
  "TEXT",
  "IMAGE",
  "DOCUMENT",
  "AUDIO",
  "VIDEO",
  "INTERACTIVE",
  "TEMPLATE",
  "SYSTEM",
  "UNKNOWN",
]);

export const attachmentSchema = z.object({
  externalId: z.string().optional(),
  mimeType: z.string().optional(),
  fileName: z.string().optional(),
  size: z.number().int().nonnegative().optional(),
  url: z.string().optional(),
});

export const normalizedMessageSchema = z.object({
  providerMessageId: z.string().min(1),
  direction: z.enum(["INBOUND", "OUTBOUND"]),
  authorType: z.enum(["CUSTOMER", "AI", "AUTOMATION", "AGENT", "SYSTEM"]),
  type: messageTypeSchema,
  text: z.string().nullable().default(null),
  interactiveId: z.string().nullable().default(null),
  occurredAt: z.coerce.date(),
  attachments: z.array(attachmentSchema).default([]),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const normalizedWebhookEventSchema = z.object({
  externalEventId: z.string().min(1),
  eventType: z.enum(["MESSAGE", "STATUS", "TEMPLATE_STATUS", "UNKNOWN"]),
  provider: providerSchema,
  providerAccountExternalId: z.string().optional(),
  channelExternalId: z.string().optional(),
  chatExternalId: z.string().min(1),
  phoneOriginal: z.string().min(1),
  phoneE164: z.string().regex(/^\+[1-9]\d{7,14}$/),
  contactName: z.string().optional(),
  message: normalizedMessageSchema.optional(),
  status: z.enum(["QUEUED", "SENT", "DELIVERED", "READ", "FAILED"]).optional(),
  statusMessageId: z.string().optional(),
  raw: z.unknown(),
});

export type NormalizedWebhookEvent = z.infer<typeof normalizedWebhookEventSchema>;

export type SendTextInput = { channelId: string; to: string; text: string; replyToId?: string };
export type SendMediaInput = SendTextInput & {
  mediaType: "image" | "audio" | "document" | "video";
  mediaUrl: string;
  fileName?: string;
};
export type SendInteractiveInput = {
  channelId: string;
  to: string;
  body: string;
  kind: "button" | "list";
  choices: Array<{ id: string; title: string }>;
};
export type SendTemplateInput = {
  channelId: string;
  to: string;
  name: string;
  language: string;
  components: unknown[];
};
export type MarkAsReadInput = { channelId: string; providerMessageId: string };
export type DownloadMediaInput = { channelId: string; mediaId: string };
export type DownloadedMedia = { bytes: Uint8Array; mimeType: string; fileName?: string };
export type SendResult = { providerMessageId: string; raw: unknown };

export interface WhatsAppProvider {
  sendText(input: SendTextInput): Promise<SendResult>;
  sendMedia(input: SendMediaInput): Promise<SendResult>;
  sendInteractive(input: SendInteractiveInput): Promise<SendResult>;
  sendTemplate(input: SendTemplateInput): Promise<SendResult>;
  markAsRead(input: MarkAsReadInput): Promise<void>;
  downloadMedia(input: DownloadMediaInput): Promise<DownloadedMedia>;
  normalizeWebhook(payload: unknown): Promise<NormalizedWebhookEvent[]>;
}

export function normalizeE164(value: string, defaultCountryCode = "55"): string {
  const original = String(value ?? "").replace(/@.+$/, "");
  const digits = original.replace(/\D/g, "");
  const withCountry = digits.startsWith(defaultCountryCode) ? digits : `${defaultCountryCode}${digits}`;
  if (withCountry.length < 8 || withCountry.length > 15) {
    throw new Error("Telefone inválido para normalização E.164");
  }
  return `+${withCountry}`;
}

const optOutPattern = /\b(parar|pare|sair da lista|remover meu n[uú]mero|n[aã]o quero (mais )?receber|cancelar (as )?promo[cç][oõ]es|descadastrar|stop)\b/i;

export function isOptOutText(text: string): boolean {
  return optOutPattern.test(text.normalize("NFC"));
}

export function signHmac(body: string | Buffer, secret: string, timestamp?: string): string {
  const payload = timestamp ? `${timestamp}.${body.toString()}` : body;
  return createHmac("sha256", secret).update(payload).digest("hex");
}

export function verifyHmac(
  body: string | Buffer,
  signature: string | undefined,
  secret: string,
  timestamp?: string,
): boolean {
  if (!signature || !secret) return false;
  const normalized = signature.replace(/^sha256=/, "");
  const expected = signHmac(body, secret, timestamp);
  if (normalized.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(normalized), Buffer.from(expected));
}

export function assertFreshTimestamp(timestamp: string, now = Date.now(), toleranceMs = 300_000): void {
  const parsed = Number(timestamp);
  if (!Number.isFinite(parsed) || Math.abs(now - parsed) > toleranceMs) {
    throw new Error("Timestamp ausente, inválido ou fora da janela permitida");
  }
}

export function mayAutomateInbound(owner: string): boolean {
  return owner === "CRM";
}

export type CampaignEligibilityInput = {
  consentStatus?: string | null;
  purpose?: string | null;
  suppressed: boolean;
  templateStatus: string;
  administrativelyApproved: boolean;
  realSendEnabled: boolean;
};

export function evaluateCampaignEligibility(input: CampaignEligibilityInput): { eligible: boolean; reason?: string } {
  if (input.suppressed) return { eligible: false, reason: "Contato em lista de supressão" };
  if (input.consentStatus !== "GRANTED" || !["MARKETING", "PROMOTIONS"].includes(input.purpose ?? "")) {
    return { eligible: false, reason: "Sem consentimento promocional válido" };
  }
  if (input.templateStatus !== "APPROVED") return { eligible: false, reason: "Template indisponível" };
  if (!input.administrativelyApproved) return { eligible: false, reason: "Aprovação administrativa pendente" };
  if (!input.realSendEnabled) return { eligible: false, reason: "Envio real desabilitado" };
  return { eligible: true };
}

export const n8nEventSchema = z.object({
  eventId: z.uuid(),
  eventType: z.string().min(1),
  occurredAt: z.iso.datetime(),
  workspaceId: z.uuid(),
  provider: providerSchema,
  channelId: z.uuid(),
  contact: z.object({ id: z.uuid(), name: z.string().nullable(), phone: z.string() }),
  conversation: z.object({
    id: z.uuid(),
    status: conversationStatusSchema,
    automationMode: automationModeSchema,
  }),
  message: z.object({
    id: z.uuid(),
    providerMessageId: z.string(),
    type: messageTypeSchema,
    text: z.string().nullable(),
    interactiveId: z.string().nullable(),
    attachments: z.array(z.unknown()),
  }),
});
