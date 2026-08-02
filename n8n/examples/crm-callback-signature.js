// Exemplo para Code node. Não contém segredo real.
const crypto = require("crypto");
const body = {
  conversationId: $json.conversation.id,
  text: $json.replyText,
};
const timestamp = String(Date.now());
const eventId = crypto.randomUUID();
const canonical = JSON.stringify(body);
const signature = crypto
  .createHmac("sha256", String($env.N8N_CALLBACK_SECRET))
  .update(`${timestamp}.${canonical}`)
  .digest("hex");

return [{
  json: {
    body,
    headers: {
      "content-type": "application/json",
      "x-workspace-id": $json.workspaceId,
      "x-event-id": eventId,
      "x-timestamp": timestamp,
      "x-signature": signature,
    },
  },
}];
