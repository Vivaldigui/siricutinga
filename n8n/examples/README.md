# Exemplos n8n

`crm-callback-signature.js` prepara corpo e cabeçalhos para um HTTP Request direcionado a `POST {CRM_API_URL}/api/internal/n8n/messages/send`.

Configure `CRM_API_URL` e segredos no ambiente/credential store do n8n. Não cole segredos no JSON exportado. O HTTP Request deve enviar exatamente `JSON.stringify($json.body)`; qualquer alteração após a assinatura invalida o HMAC.
