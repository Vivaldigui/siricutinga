# Integração n8n → CRM

A URL interna no Compose é `http://api:3001/api`; portanto os contratos abaixo aparecem com o prefixo global `/api` na implantação local.

## Autenticação

Todas as rotas exigem `X-N8N-Timestamp`, `X-N8N-Signature` e `X-N8N-Event-Id`; rotas com escopo conhecido também exigem `X-Workspace-Id`. A assinatura é HMAC-SHA256 de `timestamp + "." + corpo JSON original`, validada em tempo constante. Timestamp expirado, assinatura inválida, evento ausente e replay são recusados.

Segredos vêm de variáveis/Credentials; nunca de nós exportados. O corpo de GET é representado por `{}` na assinatura.

## Endpoints

| Método | Rota | Função |
|---|---|---|
| POST | `/api/internal/n8n/events/inbound` | registra UAZAPI normalizada e devolve IDs internos |
| GET | `/api/internal/n8n/conversations/:id/context` | modo, geração, estado, consentimento, pipeline e histórico |
| PATCH | `/api/internal/n8n/conversations/:id/state` | persiste estado/quantidade/loja/link/pipeline |
| POST | `/api/internal/n8n/automation-events` | audita intenção e decisão |
| POST | `/api/internal/n8n/messages/send` | solicita resposta decidida pelo n8n |
| GET | `/api/internal/n8n/messages/:id/media` | proxy técnico assinado para transcrição; token fica no CRM |
| POST | `/api/internal/n8n/contacts/:id/consents` | persiste opt-in/opt-out e supressão |
| POST | `/api/internal/n8n/conversations/:id/pause` | pausa e incrementa geração |
| POST | `/api/internal/n8n/conversations/:id/resume` | retoma somente mensagens seguintes |
| POST | `/api/internal/n8n/conversations/:id/handoff` | entrega a humano e incrementa geração |
| GET | `/api/internal/n8n/campaigns/actionable` | lista campanhas aprovadas/agendadas |
| POST | `/api/internal/n8n/campaigns/:id/start` | materializa audiência por decisão do n8n |

## Códigos e repetição

- `200/202`: registrado, simulado ou aceito em fila.
- `403`: política; não contornar nem repetir.
- `409`: duplicado ou execução obsoleta; encerrar com o mesmo `responseId`.
- `422`: corrigir payload; não repetir indefinidamente.
- `429`: backoff e respeito a `Retry-After`.
- `500/503`: retry limitado com a mesma chave idempotente.

O `responseId` é SHA-256 de conversa, origem, versão do workflow e tipo de resposta. PostgreSQL e Redis impedem duas respostas automáticas principais para a mesma origem.
