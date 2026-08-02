# Cutover: workflow antigo → workflow integrado

O cutover troca workflows dentro do n8n; não transfere automação ao CRM.

```mermaid
flowchart LR
  O["Legado ativo"] --> D["Drenar execuções e waits"]
  D --> X["Desativar legado"]
  X --> N["Ativar 03 integrado"]
  N --> C["Canário único"]
  C --> E["Expansão gradual"]
```

Checklist:

1. backup do banco/volume n8n e inventário de credenciais;
2. rotação concluída e credenciais novas testadas;
3. `INBOUND_OWNER=N8N`, campanhas bloqueadas, dry run verde;
4. importar `03` inativo e validar hash do legado;
5. testar fixture e número interno;
6. drenar execuções/waits antigos;
7. desativar workflow antigo e ativar `03` sem mudar a arquitetura do webhook;
8. liberar outbound somente ao canário;
9. observar resposta única, HUMAN, opt-out, fila e status;
10. expandir apenas com aprovação operacional.
