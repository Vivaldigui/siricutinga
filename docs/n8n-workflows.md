# Workflows n8n

## Arquivos

- `n8n/original/Workflow Sucupira 60+ - corrigido v2.json`: legado imutável, SHA-256 `530684D0ED01F0330C191882A33E0B791AF2A9B3240D590828EFC3ACD51BD6BE`.
- `n8n/migrated/01-crm-normalized-ingress.json`: ingresso intermediário desativado.
- `n8n/migrated/03-n8n-primary-automation.json`: sucessor primário integrado ao CRM, inativo.

O novo fluxo contém webhook, filtros de grupo/eco, dedupe, buffer de aproximadamente nove segundos, transcrição via proxy CRM, classificador, agente/memória, menus, quantidades `1,2,3,4,5,6,9,12`, lojas `SITE`, `MERCADO_LIVRE`, `SHOPEE`, estado, consentimento, handoff, decisão, envio, follow-up e agendamento de campanhas.

## Importação segura

```powershell
docker compose exec -T n8n n8n import:workflow --input=/files/migrated/03-n8n-primary-automation.json
docker compose exec -T n8n n8n update:workflow --id=39ec0c2d-6dbe-4b20-91ec-37d330ac9a03 --active=false
```

Antes de publicar, recadastre credenciais novas somente para OpenAI, Redis n8n e memória PostgreSQL. Não cadastre UAZAPI no n8n. O workflow chama o CRM para obter mídia e transportar respostas.
