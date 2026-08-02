# Configuração da Meta Cloud API

## Antes de começar

Crie/valide o Business Portfolio, o WABA, o app e o número no WhatsApp Manager. Use uma versão atual e suportada da Graph API em `META_GRAPH_API_VERSION`; nenhuma versão antiga está fixa no código.

Variáveis:

```env
META_GRAPH_API_VERSION=vXX.X
META_APP_ID=
META_APP_SECRET=
META_VERIFY_TOKEN=
META_ACCESS_TOKEN=
META_WABA_ID=
META_PHONE_NUMBER_ID=
```

## Webhook

1. Publique a API com HTTPS e certificado válido.
2. Configure callback `https://crm.seudominio.com/webhooks/meta`.
3. Use o mesmo valor forte de `META_VERIFY_TOKEN`.
4. Assine o campo `messages` no WABA.
5. A verificação GET devolve `hub.challenge` apenas com modo/token corretos.
6. O POST valida `X-Hub-Signature-256` sobre os bytes exatos do corpo usando `META_APP_SECRET`.

## Permissões e token

Conceda somente as permissões necessárias (`whatsapp_business_messaging` e, para sincronização, `whatsapp_business_management`). Use token de system user adequado ao ambiente e faça rotação. O access token fica apenas no backend/secret store.

## Templates e janela de atendimento

- Campanhas sempre usam template sincronizado e `APPROVED`.
- `REJECTED`, `PAUSED`, `DISABLED`, `PENDING` ou indisponível bloqueiam o envio.
- Mensagem livre só deve ser usada dentro da janela de atendimento aplicável. Fora dela, o sistema deve usar template aprovado e categoria apropriada.
- Marketing exige consentimento válido e observância das políticas de opt-in, frequência, qualidade e feedback.
- O worker respeita `Retry-After`, backoff e limites configurados; não há mecanismo de contorno.

As regras e limites podem mudar. Na ativação e em cada upgrade de versão, valide no [Cloud API oficial mantido pela Meta](https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api), na [referência oficial de webhooks da Meta](https://www.postman.com/meta/whatsapp-business-platform/folder/tduohwq/webhook-payload-reference) e nas [boas práticas oficiais de marketing do WhatsApp](https://whatsappbusiness.com/wp-content/uploads/2026/04/Best-Practices-for-Marketing-Messages-on-WhatsApp-.pdf).

## Teste de contrato

Envie texto, imagem, documento, áudio e interação a partir de números de teste. Confirme criação de contato/conversa/mensagem, download de mídia, status `sent`, `delivered`, `read`, falha/retry e atualização do painel. Sem credenciais, a cobertura permanece somente mock/contratual.
