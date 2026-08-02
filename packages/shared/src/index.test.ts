import { describe, expect, it } from "vitest";
import {
  assertFreshTimestamp,
  evaluateCampaignEligibility,
  isOptOutText,
  mayAutomateInbound,
  normalizeE164,
  signHmac,
  verifyHmac,
} from "./index.js";

describe("contratos compartilhados", () => {
  it("normaliza telefone brasileiro", () => expect(normalizeE164("(35) 99999-0000")).toBe("+5535999990000"));
  it("detecta opt-out em linguagem natural", () => expect(isOptOutText("Não quero mais receber promoções")).toBe(true));
  it("não classifica uma saudação como opt-out", () => expect(isOptOutText("bom dia")).toBe(false));
  it("assina e verifica HMAC", () => {
    const signature = signHmac("{}", "segredo");
    expect(verifyHmac("{}", signature, "segredo")).toBe(true);
    expect(verifyHmac("{x}", signature, "segredo")).toBe(false);
  });
  it("recusa replay fora da janela", () => expect(() => assertFreshTimestamp("1", 1_000_000)).toThrow());
  it("só permite automação quando o CRM é proprietário", () => {
    expect(mayAutomateInbound("LEGACY")).toBe(false);
    expect(mayAutomateInbound("LEGACY_N8N")).toBe(false);
    expect(mayAutomateInbound("CRM")).toBe(true);
  });
  it("exclui contato suprimido de campanha", () => {
    expect(
      evaluateCampaignEligibility({
        consentStatus: "GRANTED",
        purpose: "PROMOTIONS",
        suppressed: true,
        templateStatus: "APPROVED",
        administrativelyApproved: true,
        realSendEnabled: true,
      }),
    ).toEqual({ eligible: false, reason: "Contato em lista de supressão" });
  });
});
