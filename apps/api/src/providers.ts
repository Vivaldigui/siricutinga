import { BadGatewayException, ForbiddenException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import {
  type DownloadMediaInput,
  type DownloadedMedia,
  type MarkAsReadInput,
  type NormalizedWebhookEvent,
  normalizeE164,
  normalizedWebhookEventSchema,
  type Provider,
  type SendInteractiveInput,
  type SendMediaInput,
  type SendResult,
  type SendTemplateInput,
  type SendTextInput,
  type WhatsAppProvider,
} from "@sucupira/shared";

type JsonObject = Record<string, any>;

export function assertOutboundAllowed(phone: string) {
  if (process.env.OUTBOUND_ENABLED !== "true") {
    throw new ForbiddenException("Envio externo desabilitado por OUTBOUND_ENABLED");
  }
  const allowed = new Set(
    (process.env.CANARY_PHONE_NUMBERS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
      .map((value) => normalizeE164(value)),
  );
  if (!allowed.size) throw new ForbiddenException("Nenhum numero canario foi configurado");
  if (!allowed.has(normalizeE164(phone))) {
    throw new ForbiddenException("Destino bloqueado: numero ausente de CANARY_PHONE_NUMBERS");
  }
}

export class ProviderRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterSeconds?: number,
    readonly code?: string,
  ) { super(message); }
}

async function requestJson(url: string, init: RequestInit): Promise<any> {
  const response = await fetch(url, init);
  const text = await response.text();
  let body: any = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { message: "Resposta não JSON do provedor" }; }
  if (!response.ok) {
    const retryAfter = Number(response.headers.get("retry-after") ?? "") || undefined;
    throw new ProviderRequestError(
      body?.error?.error_data?.details ?? body?.error?.message ?? body?.message ?? "Falha no provedor de WhatsApp",
      response.status,
      retryAfter,
      String(body?.error?.code ?? body?.code ?? ""),
    );
  }
  return body;
}

@Injectable()
export class MetaCloudProvider implements WhatsAppProvider {
  private get version() {
    const version = process.env.META_GRAPH_API_VERSION;
    if (!version || !/^v\d+\.\d+$/.test(version)) throw new ServiceUnavailableException("META_GRAPH_API_VERSION não configurada");
    return version;
  }
  private get phoneId() {
    if (!process.env.META_PHONE_NUMBER_ID) throw new ServiceUnavailableException("META_PHONE_NUMBER_ID não configurado");
    return process.env.META_PHONE_NUMBER_ID;
  }
  private get token() {
    if (!process.env.META_ACCESS_TOKEN) throw new ServiceUnavailableException("META_ACCESS_TOKEN não configurado");
    return process.env.META_ACCESS_TOKEN;
  }
  private endpoint(path: string) { return `https://graph.facebook.com/${this.version}/${path}`; }
  private async postMessage(body: JsonObject): Promise<SendResult> {
    assertOutboundAllowed(String(body.to ?? ""));
    const raw = await requestJson(this.endpoint(`${this.phoneId}/messages`), {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...body }),
    });
    const providerMessageId = raw?.messages?.[0]?.id;
    if (!providerMessageId) throw new BadGatewayException("Meta não devolveu o identificador da mensagem");
    return { providerMessageId, raw };
  }
  sendText(input: SendTextInput) {
    return this.postMessage({ to: input.to.replace(/^\+/, ""), type: "text", text: { preview_url: false, body: input.text }, ...(input.replyToId ? { context: { message_id: input.replyToId } } : {}) });
  }
  sendMedia(input: SendMediaInput) {
    const payload = { link: input.mediaUrl, ...(input.fileName ? { filename: input.fileName } : {}), ...(input.text ? { caption: input.text } : {}) };
    return this.postMessage({ to: input.to.replace(/^\+/, ""), type: input.mediaType, [input.mediaType]: payload });
  }
  sendInteractive(input: SendInteractiveInput) {
    if (input.kind === "button") {
      return this.postMessage({
        to: input.to.replace(/^\+/, ""),
        type: "interactive",
        interactive: { type: "button", body: { text: input.body }, action: { buttons: input.choices.slice(0, 3).map((choice) => ({ type: "reply", reply: choice })) } },
      });
    }
    return this.postMessage({
      to: input.to.replace(/^\+/, ""),
      type: "interactive",
      interactive: {
        type: "list",
        body: { text: input.body },
        action: { button: "Ver opções", sections: [{ title: "Opções", rows: input.choices.slice(0, 10) }] },
      },
    });
  }
  sendTemplate(input: SendTemplateInput) {
    return this.postMessage({
      to: input.to.replace(/^\+/, ""),
      type: "template",
      template: { name: input.name, language: { code: input.language }, components: input.components },
    });
  }
  async markAsRead(input: MarkAsReadInput) {
    await requestJson(this.endpoint(`${this.phoneId}/messages`), {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: input.providerMessageId }),
    });
  }
  async downloadMedia(input: DownloadMediaInput): Promise<DownloadedMedia> {
    const metadata = await requestJson(this.endpoint(input.mediaId), { headers: { Authorization: `Bearer ${this.token}` } });
    const response = await fetch(metadata.url, { headers: { Authorization: `Bearer ${this.token}` } });
    if (!response.ok) throw new ProviderRequestError("Falha ao baixar mídia Meta", response.status);
    return { bytes: new Uint8Array(await response.arrayBuffer()), mimeType: response.headers.get("content-type") ?? metadata.mime_type ?? "application/octet-stream" };
  }
  async syncTemplates(): Promise<any[]> {
    if (!process.env.META_WABA_ID) throw new ServiceUnavailableException("META_WABA_ID não configurado");
    const fields = "id,name,language,status,category,components,rejected_reason,last_updated_time,quality_score";
    const result = await requestJson(this.endpoint(`${process.env.META_WABA_ID}/message_templates?fields=${encodeURIComponent(fields)}&limit=250`), { headers: { Authorization: `Bearer ${this.token}` } });
    return result.data ?? [];
  }
  async normalizeWebhook(payload: unknown): Promise<NormalizedWebhookEvent[]> {
    const root = payload as JsonObject;
    const events: NormalizedWebhookEvent[] = [];
    for (const entry of root?.entry ?? []) {
      for (const change of entry?.changes ?? []) {
        const value = change?.value ?? {};
        const accountExternalId = value?.metadata?.display_phone_number ?? entry?.id;
        const channelExternalId = value?.metadata?.phone_number_id;
        const contact = value?.contacts?.[0];
        for (const message of value?.messages ?? []) {
          const interactive = message?.interactive?.button_reply ?? message?.interactive?.list_reply;
          const media = message?.image ?? message?.document ?? message?.audio ?? message?.video;
          const typeMap: Record<string, any> = { text: "TEXT", image: "IMAGE", document: "DOCUMENT", audio: "AUDIO", video: "VIDEO", interactive: "INTERACTIVE", button: "INTERACTIVE" };
          const phoneOriginal = String(message?.from ?? contact?.wa_id ?? "");
          const event = {
            externalEventId: String(message.id),
            eventType: "MESSAGE" as const,
            provider: "META_CLOUD_API" as const,
            providerAccountExternalId: String(accountExternalId ?? ""),
            channelExternalId: String(channelExternalId ?? ""),
            chatExternalId: phoneOriginal,
            phoneOriginal,
            phoneE164: normalizeE164(phoneOriginal),
            contactName: contact?.profile?.name,
            message: {
              providerMessageId: String(message.id),
              direction: "INBOUND" as const,
              authorType: "CUSTOMER" as const,
              type: typeMap[message.type] ?? "UNKNOWN",
              text: message?.text?.body ?? message?.button?.text ?? interactive?.title ?? message?.document?.caption ?? message?.image?.caption ?? null,
              interactiveId: interactive?.id ?? message?.button?.payload ?? null,
              occurredAt: new Date(Number(message.timestamp ?? Date.now() / 1000) * 1000),
              attachments: media ? [{ externalId: String(media.id), mimeType: media.mime_type, fileName: media.filename }] : [],
              metadata: { context: message.context ?? null },
            },
            raw: { entryId: entry.id, change },
          };
          events.push(normalizedWebhookEventSchema.parse(event));
        }
        for (const status of value?.statuses ?? []) {
          const phoneOriginal = String(status?.recipient_id ?? "");
          events.push(normalizedWebhookEventSchema.parse({
            externalEventId: `${status.id}:${status.status}:${status.timestamp}`,
            eventType: "STATUS",
            provider: "META_CLOUD_API",
            providerAccountExternalId: String(accountExternalId ?? ""),
            channelExternalId: String(channelExternalId ?? ""),
            chatExternalId: phoneOriginal || "unknown",
            phoneOriginal: phoneOriginal || "unknown",
            phoneE164: phoneOriginal ? normalizeE164(phoneOriginal) : "+999000000000",
            status: String(status.status).toUpperCase(),
            statusMessageId: String(status.id),
            raw: status,
          }));
        }
      }
    }
    return events;
  }
}

@Injectable()
export class UazapiProvider implements WhatsAppProvider {
  private get baseUrl() {
    const value = process.env.UAZAPI_BASE_URL?.replace(/\/$/, "");
    if (!value) throw new ServiceUnavailableException("UAZAPI_BASE_URL não configurada");
    return value;
  }
  private get token() {
    if (!process.env.UAZAPI_TOKEN) throw new ServiceUnavailableException("UAZAPI_TOKEN não configurado");
    return process.env.UAZAPI_TOKEN;
  }
  private request(path: string, body: JsonObject) {
    return requestJson(`${this.baseUrl}${path}`, { method: "POST", headers: { token: this.token, Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }
  async sendText(input: SendTextInput): Promise<SendResult> {
    assertOutboundAllowed(input.to);
    const raw = await this.request("/send/text", { number: input.to, text: input.text, readchat: true, delay: 0 });
    return { providerMessageId: String(raw?.messageid ?? raw?.id ?? raw?.messageId ?? ""), raw };
  }
  async sendMedia(input: SendMediaInput): Promise<SendResult> {
    assertOutboundAllowed(input.to);
    const type = input.mediaType === "audio" ? "ptt" : input.mediaType;
    const raw = await this.request("/send/media", { number: input.to, type, file: input.mediaUrl, text: input.text, readchat: true, delay: 0 });
    return { providerMessageId: String(raw?.messageid ?? raw?.id ?? raw?.messageId ?? ""), raw };
  }
  async sendInteractive(input: SendInteractiveInput): Promise<SendResult> {
    assertOutboundAllowed(input.to);
    const raw = await this.request("/send/menu", { number: input.to, type: input.kind, text: input.body, choices: input.choices.map((choice) => choice.title), footerText: "", listButton: input.kind === "list" ? "Ver opções" : undefined, selectableCount: 1, readchat: true, delay: 0 });
    return { providerMessageId: String(raw?.messageid ?? raw?.id ?? raw?.messageId ?? ""), raw };
  }
  async sendTemplate(_input: SendTemplateInput): Promise<SendResult> {
    throw new ServiceUnavailableException("O workflow legado não comprova envio de template pela UAZAPI; use um canal Meta");
  }
  async markAsRead(_input: MarkAsReadInput): Promise<void> {
    throw new ServiceUnavailableException("O workflow legado não comprova endpoint isolado de leitura na UAZAPI");
  }
  async downloadMedia(input: DownloadMediaInput): Promise<DownloadedMedia> {
    const result = await this.request("/message/download", { id: input.mediaId, return_base64: false, generate_mp3: false, return_link: false, download_quoted: false });
    if (!result?.fileURL) throw new BadGatewayException("UAZAPI não retornou fileURL");
    const response = await fetch(result.fileURL);
    if (!response.ok) throw new ProviderRequestError("Falha ao baixar mídia UAZAPI", response.status);
    return { bytes: new Uint8Array(await response.arrayBuffer()), mimeType: response.headers.get("content-type") ?? "application/octet-stream" };
  }
  editLead(body: { id: string; lead_name?: string; lead_status?: string; lead_tags?: string[]; lead_notes?: string; lead_isTicketOpen?: boolean }) {
    return this.request("/chat/editLead", body);
  }
  async normalizeWebhook(payload: unknown): Promise<NormalizedWebhookEvent[]> {
    const body = (payload as JsonObject)?.body ?? payload as JsonObject;
    const message = body?.message ?? {};
    const chat = body?.chat ?? {};
    const chatId = String(message.chatid ?? "");
    const messageId = String(message.messageid ?? message.id ?? "");
    if (!chatId || !messageId || message.isGroup === true) return [];
    const phoneOriginal = chatId.replace(/@.+$/, "");
    const interactiveId = String(message.buttonOrListid ?? "");
    const fromMe = message.fromMe === true;
    const wasSentByApi = message.wasSentByApi === true;
    const rawTimestamp = Number(message.messageTimestamp ?? message.timestamp ?? Date.now());
    const typeMap: Record<string, any> = { Conversation: "TEXT", ExtendedTextMessage: "TEXT", AudioMessage: "AUDIO", ImageMessage: "IMAGE", DocumentMessage: "DOCUMENT", VideoMessage: "VIDEO" };
    return [normalizedWebhookEventSchema.parse({
      externalEventId: messageId,
      eventType: "MESSAGE",
      provider: "UAZAPI",
      providerAccountExternalId: String(body.instanceName ?? ""),
      channelExternalId: String(body.instanceName ?? ""),
      chatExternalId: chatId,
      phoneOriginal,
      phoneE164: normalizeE164(phoneOriginal),
      contactName: String(message.senderName ?? chat.lead_name ?? ""),
      message: {
        providerMessageId: messageId,
        direction: fromMe ? "OUTBOUND" : "INBOUND",
        authorType: fromMe ? (wasSentByApi ? "AUTOMATION" : "AGENT") : "CUSTOMER",
        type: interactiveId ? "INTERACTIVE" : (typeMap[String(message.messageType)] ?? (message.content || message.text ? "TEXT" : "UNKNOWN")),
        text: String(interactiveId || message.content || message.text || "") || null,
        interactiveId: interactiveId || null,
        occurredAt: new Date(rawTimestamp < 1_000_000_000_000 ? rawTimestamp * 1000 : rawTimestamp),
        attachments: [],
        metadata: { leadTags: chat.lead_tags ?? [], leadNotes: chat.lead_notes ?? "", leadTicketOpen: chat.lead_isTicketOpen ?? null, instanceName: body.instanceName },
      },
      raw: payload,
    })];
  }
}

@Injectable()
export class ProviderRegistry {
  private readonly adapters: Map<Provider, WhatsAppProvider>;
  constructor(meta: MetaCloudProvider, uazapi: UazapiProvider) {
    this.adapters = new Map<Provider, WhatsAppProvider>([["META_CLOUD_API", meta], ["UAZAPI", uazapi]]);
  }
  get(provider: Provider) {
    const adapter = this.adapters.get(provider);
    if (!adapter) throw new Error(`Provider não registrado: ${provider}`);
    return adapter;
  }
}
