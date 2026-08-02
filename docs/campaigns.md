# Campanhas

```mermaid
sequenceDiagram
  participant U as Usuário CRM
  participant C as CRM
  participant N as n8n
  participant W as Worker técnico
  U->>C: criar e aprovar DRAFT
  N->>C: GET campaigns/actionable
  N->>C: POST campaigns/:id/start (HMAC)
  C->>C: materializar e aplicar consentimento/supressão
  C->>W: campaign-transport (somente flags liberadas)
  W->>C: transporte/status
```

A rota pública `POST /api/campaigns/:id/start` é recusada: o CRM não inicia campanha. Pausar/cancelar são operações administrativas; agenda, waits, recorrência e decisão de início pertencem ao n8n.

Mesmo após decisão do n8n, o backend exige aprovação, template aprovado, consentimento válido, ausência de supressão e as duas flags `CAMPAIGNS_ENABLED=true` e `CAMPAIGN_REAL_SEND_ENABLED=true`. Com os valores iniciais `false`, a audiência pode ser materializada para inspeção, a campanha fica `PAUSED` e nenhum job de transporte é criado.
