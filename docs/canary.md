# Canário controlado

Pré-condições: credenciais comprometidas rotacionadas, workflow importado inativo, smoke local verde, credenciais n8n novas ligadas, número interno autorizado e webhook UAZAPI sob controle operacional.

1. Mantenha campanhas desabilitadas e `N8N_DRY_RUN=true`.
2. Execute mensagens de texto, áudio, fragmentos, menus, quantidade/loja/link, opt-in/out e handoff no número interno.
3. Confirme uma resposta principal por origem, geração correta e ausência de resposta em HUMAN/PAUSED.
4. Defina apenas o número interno em `CANARY_PHONE_NUMBERS`.
5. Mude `OUTBOUND_ENABLED=true` e depois `N8N_DRY_RUN=false`; reinicie API/worker/n8n de forma controlada.
6. Ative o workflow novo após drenar o antigo e observe erros, latência, duplicidade, status e opt-out.
7. Amplie a lista gradualmente. Campanhas continuam bloqueadas até homologação separada.

Não há autorização para produção ampla baseada nos testes sintéticos. O estado atual é tecnicamente pronto para iniciar o canário somente depois da rotação e do vínculo das credenciais novas.
