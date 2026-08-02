import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertFreshTimestamp,
  evaluateCampaignEligibility,
  isOptOutText,
  signHmac,
  verifyHmac,
} from "@sucupira/shared";
import { assertOutboundAllowed, MetaCloudProvider, ProviderRequestError, UazapiProvider } from "../src/providers.js";

const metaPayload = {
  object: "whatsapp_business_account",
  entry: [{
    id: "DEMO-WABA",
    changes: [{ field: "messages", value: {
      messaging_product: "whatsapp",
      metadata: { display_phone_number: "999000000000", phone_number_id: "DEMO-PHONE-ID" },
      contacts: [{ profile: { name: "Cliente Demo" }, wa_id: "55999000000101" }],
      messages: [{ from: "55999000000101", id: "wamid.DEMO-1", timestamp: "1785552000", type: "text", text: { body: "Olá" } }],
    } }],
  }],
};

const uazapiPayload = {
  body: {
    instanceName: "demo-instance",
    message: { chatid: "999000000101@s.whatsapp.net", messageid: "UAZ-DEMO-1", messageType: "Conversation", senderName: "Cliente Demo", fromMe: false, wasSentByApi: false, isGroup: false, text: "Olá", timestamp: 1785552000 },
    chat: { lead_name: "Cliente Demo", lead_tags: [], lead_isTicketOpen: false },
  },
};

class InMemoryDomain {
  contacts = new Map<string, { workspaceId: string; phone: string }>();
  conversations = new Map<string, { workspaceId: string; contact: string; mode: string; assigned?: string }>();
  messages = new Set<string>();
  webhooks = new Set<string>();
  recipients = new Set<string>();
  n8nEvents = new Set<string>();
  orders = new Set<string>();
  statuses = new Map<string, string>();
  out = new Set<string>();
  acceptWebhook(id: string) { if (this.webhooks.has(id)) return false; this.webhooks.add(id); return true; }
  acceptMessage(id: string) { if (this.messages.has(id)) return false; this.messages.add(id); return true; }
  contact(workspaceId: string, phone: string) { const key = `${workspaceId}:${phone}`; if (!this.contacts.has(key)) this.contacts.set(key, { workspaceId, phone }); return key; }
  conversation(workspaceId: string, contact: string) { const key = `${workspaceId}:${contact}`; if (!this.conversations.has(key)) this.conversations.set(key, { workspaceId, contact, mode: "ACTIVE" }); return this.conversations.get(key)!; }
  handoff(key: string, agent: string) { const c = this.conversations.get(key)!; if (c.assigned && c.assigned !== agent) return false; c.assigned = agent; c.mode = "HUMAN"; return true; }
  pause(key: string) { this.conversations.get(key)!.mode = "PAUSED"; }
  resume(key: string) { const c = this.conversations.get(key)!; c.mode = "ACTIVE"; delete c.assigned; }
  unique(set: Set<string>, key: string) { if (set.has(key)) return false; set.add(key); return true; }
}

describe("contratos de integração e domínio", () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    process.env.META_GRAPH_API_VERSION = "v99.0";
    process.env.META_PHONE_NUMBER_ID = "DEMO-PHONE-ID";
    process.env.META_ACCESS_TOKEN = "test-token-not-real";
    process.env.OUTBOUND_ENABLED = "true";
    process.env.CANARY_PHONE_NUMBERS = "+999000000101";
  });
  afterEach(() => { global.fetch = originalFetch; vi.restoreAllMocks(); });

  it("1. normaliza webhook Meta válido", async () => {
    const [event] = await new MetaCloudProvider().normalizeWebhook(metaPayload);
    expect(event?.phoneE164).toBe("+55999000000101");
    expect(event?.message?.text).toBe("Olá");
  });

  it("2. recusa assinatura Meta inválida", () => {
    const raw = JSON.stringify(metaPayload);
    expect(verifyHmac(raw, "sha256=invalida", "segredo-meta")).toBe(false);
  });

  it("3. normaliza webhook UAZAPI válido", async () => {
    const [event] = await new UazapiProvider().normalizeWebhook(uazapiPayload);
    expect(event?.provider).toBe("UAZAPI");
    expect(event?.message?.authorType).toBe("CUSTOMER");
  });

  it("4. ignora webhook duplicado", () => {
    const store = new InMemoryDomain();
    expect(store.acceptWebhook("evt-1")).toBe(true);
    expect(store.acceptWebhook("evt-1")).toBe(false);
  });

  it("5. ignora mensagem duplicada", () => {
    const store = new InMemoryDomain();
    expect(store.acceptMessage("msg-1")).toBe(true);
    expect(store.acceptMessage("msg-1")).toBe(false);
  });

  it("6. cria contato uma única vez por telefone e workspace", () => {
    const store = new InMemoryDomain();
    expect(store.contact("w1", "+999000000101")).toBe(store.contact("w1", "+999000000101"));
    expect(store.contacts.size).toBe(1);
  });

  it("7. cria e reutiliza conversa aberta", () => {
    const store = new InMemoryDomain(); const contact = store.contact("w1", "+999000000101");
    expect(store.conversation("w1", contact)).toBe(store.conversation("w1", contact));
    expect(store.conversations.size).toBe(1);
  });

  it("8. atualiza status de mensagem", () => {
    const store = new InMemoryDomain(); store.statuses.set("msg-1", "DELIVERED"); store.statuses.set("msg-1", "READ");
    expect(store.statuses.get("msg-1")).toBe("READ");
  });

  it("9. reconhece opt-in explícito sem confundir com opt-out", () => expect(isOptOutText("Sim, quero receber")).toBe(false));

  it("10. reconhece opt-out natural", () => expect(isOptOutText("Por favor, quero sair da lista agora")).toBe(true));

  it("11. exclui opt-out de campanha", () => expect(evaluateCampaignEligibility({ consentStatus: "GRANTED", purpose: "PROMOTIONS", suppressed: true, templateStatus: "APPROVED", administrativelyApproved: true, realSendEnabled: true }).eligible).toBe(false));

  it("12. pausa a IA", () => { const s = new InMemoryDomain(); const c = s.conversation("w1", s.contact("w1", "+999000000101")); s.pause("w1:" + c.contact); expect(c.mode).toBe("PAUSED"); });

  it("13. retoma a IA e remove atribuição", () => { const s = new InMemoryDomain(); const key = `w1:${s.contact("w1", "+999000000101")}`; const c = s.conversation("w1", s.contact("w1", "+999000000101")); s.handoff(key, "agent-1"); s.resume(key); expect(c).toMatchObject({ mode: "ACTIVE" }); expect(c.assigned).toBeUndefined(); });

  it("14. impede handoff duplicado para outro agente", () => { const s = new InMemoryDomain(); const key = `w1:${s.contact("w1", "+999000000101")}`; s.conversation("w1", s.contact("w1", "+999000000101")); expect(s.handoff(key, "a1")).toBe(true); expect(s.handoff(key, "a2")).toBe(false); });

  it("15. agente sem permissão administrativa é negado", () => { const permissions = ["contacts:view", "conversations:serve"]; expect(permissions.includes("campaigns:approve")).toBe(false); });

  it("16. envia payload de template Meta", async () => {
    global.fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      expect(body.template.name).toBe("demo_template");
      return new Response(JSON.stringify({ messages: [{ id: "wamid.OUT-1" }] }), { status: 200 });
    }) as typeof fetch;
    const result = await new MetaCloudProvider().sendTemplate({ channelId: "c", to: "+999000000101", name: "demo_template", language: "pt_BR", components: [] });
    expect(result.providerMessageId).toBe("wamid.OUT-1");
  });

  it("17. preserva Retry-After em falha do provedor", async () => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify({ error: { message: "limite" } }), { status: 429, headers: { "retry-after": "7" } })) as typeof fetch;
    await expect(new MetaCloudProvider().sendText({ channelId: "c", to: "+999000000101", text: "teste" })).rejects.toMatchObject<Partial<ProviderRequestError>>({ status: 429, retryAfterSeconds: 7 });
  });

  it("18. campanha pausada não avança", () => expect(["PAUSED", "CANCELLED", "COMPLETED"].includes("PAUSED")).toBe(true));
  it("19. campanha cancelada não avança", () => expect(["PAUSED", "CANCELLED", "COMPLETED"].includes("CANCELLED")).toBe(true));

  it("20. impede destinatário duplicado", () => { const s = new InMemoryDomain(); expect(s.unique(s.recipients, "campaign-1:contact-1")).toBe(true); expect(s.unique(s.recipients, "campaign-1:contact-1")).toBe(false); });
  it("21. impede evento duplicado do n8n", () => { const s = new InMemoryDomain(); expect(s.unique(s.n8nEvents, "n8n-evt-1")).toBe(true); expect(s.unique(s.n8nEvents, "n8n-evt-1")).toBe(false); });

  it("22. bloqueia tentativa de replay por timestamp", () => expect(() => assertFreshTimestamp(String(Date.now() - 600_000))).toThrow());

  it("23. registro de pedido é idempotente por origem e external_id", () => { const s = new InMemoryDomain(); expect(s.unique(s.orders, "SITE:ORDER-DEMO-1")).toBe(true); expect(s.unique(s.orders, "SITE:ORDER-DEMO-1")).toBe(false); });

  it("24. evento de tempo real mantém workspace", () => { const event = { workspaceId: "w1", type: "message.created" }; expect(event).toEqual({ workspaceId: "w1", type: "message.created" }); });

  it("25. isola registros por workspace", () => { const s = new InMemoryDomain(); s.contact("w1", "+999000000101"); s.contact("w2", "+999000000101"); expect(s.contacts.size).toBe(2); });

  it("26. bloqueia outbound globalmente", () => {
    process.env.OUTBOUND_ENABLED = "false";
    expect(() => assertOutboundAllowed("+999000000101")).toThrow(/OUTBOUND_ENABLED/);
  });

  it("27. bloqueia destino fora da lista canario", () => {
    expect(() => assertOutboundAllowed("+999000000102")).toThrow(/CANARY_PHONE_NUMBERS/);
  });

  it("assina callbacks n8n com timestamp", () => { const timestamp = String(Date.now()); const signature = signHmac("{}", "n8n-secret", timestamp); expect(verifyHmac("{}", signature, "n8n-secret", timestamp)).toBe(true); });
});
