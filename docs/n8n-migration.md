# Migração segura do n8n legado

## Estado homologado localmente em 2026-08-01

O n8n 2.31.7 foi incluído no Compose. O arquivo `01-crm-normalized-ingress.json` recebeu o ID estável `4a235fe2-596b-4b70-a83b-b011326a782a`, foi importado com sucesso e exportado novamente para conferência: oito nós e `active=false`.

```powershell
docker compose exec n8n n8n import:workflow --input=/files/migrated/01-crm-normalized-ingress.json
docker compose exec n8n n8n export:workflow --id=4a235fe2-596b-4b70-a83b-b011326a782a --output=/tmp/sucupira-export.json
```

O agente de IA, memória, transcrição, menus, produto, preços, modo de uso, quantidade, loja, links, opt-in, opt-out e handoff ainda não foram copiados para esse workflow. Não o ative até concluir essa ligação e substituir todo envio direto por `POST /api/internal/n8n/messages/send` com HMAC, timestamp e ID idempotente.

No modo `LEGACY`, a API e o worker agora também suprimem eventos administrativos destinados ao novo n8n. O alias anterior `LEGACY_N8N` continua aceito para compatibilidade. Isso evita retries/404 enquanto o workflow permanece inativo.

O original e o backup têm SHA-256 `530684D0ED01F0330C191882A33E0B791AF2A9B3240D590828EFC3ACD51BD6BE`. Nunca edite `n8n/original/` nem o JSON na raiz.

## Fase A — observação

1. Importe `n8n/migrated/01-crm-normalized-ingress.json` como workflow novo e mantenha desativado.
2. Configure os segredos via credenciais/env; não cole tokens em nós.
3. Mantenha `INBOUND_OWNER=LEGACY`.
4. Aponte um espelho de webhooks para o CRM, sem remover o webhook legado.
5. Confirme que o CRM persiste payload, contato, conversa e mensagem, mas não cria job de resposta.
6. Compare por pelo menos um ciclo operacional: mensagens, mídia, origem cliente/API/manual, estados e opt-outs.

## Fase B — adaptar automação

No workflow novo:

1. troque a entrada UAZAPI pelo evento normalizado do CRM;
2. preserve os nós do agente, transcrição, menus, quantidade, loja e convite;
3. substitua todos `/send/*` por `POST /api/internal/n8n/messages/send` ou método equivalente no backend;
4. substitua Redis permanente por campos PostgreSQL do CRM; mantenha apenas buffer/locks efêmeros;
5. preserve estados `main_menu`, `waiting_quantity`, `waiting_store`, `human_handoff`;
6. faça handoff/pause/resume pelos callbacks do CRM;
7. não copie credenciais do JSON legado.

## Fase C — troca do proprietário

1. Pause campanhas e mudanças de workflow.
2. Aguarde filas de entrada do legado esvaziarem.
3. Desative o gatilho bruto antigo ou remova sua capacidade de responder.
4. Verifique por leitura que somente o endpoint do CRM recebe a entrada oficial.
5. Altere `INBOUND_OWNER=CRM` e reinicie API/worker.
6. Envie uma mensagem canário de número autorizado.
7. Confirme exatamente uma mensagem recebida, um job n8n e uma resposta.
8. Teste botão, áudio, opt-out, assumir e devolver para IA.
9. Monitore duplicidade, falha e latência por 60 minutos.

Nunca deixe webhook antigo e CRM aptos a responder ao mesmo tempo.

## Rollback rápido

Siga [rollback.md](rollback.md): mude primeiro `INBOUND_OWNER=LEGACY`, drene/cancele jobs do CRM e só então reative a entrada legada.
