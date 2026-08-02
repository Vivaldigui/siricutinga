# n8n como motor primário

```mermaid
flowchart TD
  WH["Webhook UAZAPI"] --> V["Validar, ignorar grupo/eco e normalizar"]
  V --> D["Dedupe temporário"]
  D --> IN["Registrar inbound no CRM"]
  IN --> CTX["Consultar contexto e geração"]
  CTX -->|"HUMAN, PAUSED ou RESOLVED"| STOP["Encerrar sem resposta"]
  CTX --> BUF["Buffer e debounce"]
  BUF --> DET["Classificador determinístico"]
  BUF --> AI["Transcrição e agente"]
  DET --> STATE["Estado, consentimento ou handoff"]
  AI --> STATE
  STATE --> EVT["Registrar decisão"]
  EVT --> PRE["Reconsultar contexto"]
  PRE --> SEND["Solicitar envio seguro ao CRM"]
```

O arquivo `n8n/migrated/03-n8n-primary-automation.json` contém 68 nós e é exportado com `active=false`. Ele preserva as decisões essenciais do legado sem copiar credenciais ou modificar o original.

O Redis do n8n é o serviço `n8n-redis`, volume `n8n_redis_data`, rede interna e sem porta publicada. O Redis CRM continua separado. Estado comercial permanente sempre volta ao PostgreSQL do CRM.

Em `N8N_DRY_RUN=true`, Redis/OpenAI externos são desviados para ramos sintéticos controlados; toda a cadeia CRM ainda é exercitada e termina em `SIMULATED`.
