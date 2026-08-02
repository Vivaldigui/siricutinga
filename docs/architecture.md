# Arquitetura

## Fluxo canônico UAZAPI

```mermaid
flowchart LR
  C["Cliente WhatsApp"] --> U["UAZAPI"]
  U -->|"webhook direto"| N["n8n: automação de negócio"]
  N -->|"HMAC: registrar, consultar e decidir"| A["API CRM"]
  A --> P[("PostgreSQL permanente")]
  A --> R[("Redis CRM: locks e filas")]
  A --> W["Worker de transporte"]
  W -->|"envio físico"| U
  A --> I["Inbox e dashboards"]
```

`AUTOMATION_ENGINE=N8N` e `INBOUND_OWNER=N8N` são o modo desta implementação. `LEGACY` e `LEGACY_N8N` são aliases temporários de `N8N` e geram aviso de depreciação. O modo `CRM` permanece apenas como possibilidade futura e não está ativado.

## Fronteiras

| Componente | Responsabilidade |
|---|---|
| n8n | webhook UAZAPI, normalização, dedupe temporário, buffer, transcrição, IA, intenção, menus, compra, consentimento, handoff, follow-ups e agenda de campanhas |
| API CRM | HMAC/replay, persistência, RBAC, contexto permanente, invariantes, auditoria, supressão, canário e gateway de provider |
| Worker CRM | transporte, rate limit, retry/backoff, `Retry-After`, status e telemetria técnica |
| PostgreSQL CRM | fonte permanente de contatos, conversas, mensagens, consentimentos, negócio, estado e auditoria |
| Redis n8n | buffer, debounce, locks e dedupe temporários do workflow |
| Redis CRM | BullMQ, lock de `responseId`, replay, cache e Socket.IO |

O CRM não classifica texto, não escolhe resposta/menu, não chama agente, não avança compra e não agenda follow-up comercial. O n8n não possui o token UAZAPI: para áudio, solicita a mídia por uma rota interna assinada do CRM.

## Resposta única e atendimento humano

```mermaid
sequenceDiagram
  participant N as n8n
  participant A as API CRM
  participant R as Redis CRM
  participant P as PostgreSQL
  N->>A: GET contexto (geração G)
  N->>N: decide resposta e responseId estável
  N->>A: POST messages/send (G, sourceMessageId, responseId)
  A->>A: revalida ACTIVE, OPEN e geração G
  A->>R: SET NX crm:response:{responseId}
  A->>P: unique responseId + unique resposta principal/origem
  A-->>N: SIMULATED ou QUEUED
```

`automationGeneration` é incrementada em assumir, pausar, retomar, transferir, resolver e reabrir. Assim, uma execução iniciada antes de `HUMAN`, `PAUSED` ou outra transição recebe `409` e não pode ser transportada. A validação é repetida pelo worker antes do provider.

## Meta futura

Meta pode exigir validação técnica no backend: `Meta → CRM (validação) → n8n → CRM → Meta`. Mesmo nesse caso, o CRM continua sem automação de negócio. A integração Meta real não foi alterada nesta etapa.
