# Resultado da homologação integrada

- Execução: 1785625689359-4275f0c9
- Resultado: **passed**
- Dados: exclusivamente sintéticos
- Outbound: bloqueado
- Campanhas: bloqueadas para entrega

| Etapa | Resultado | Duração |
|---|---|---:|
| health PostgreSQL/Redis/MinIO | passed | 36 ms |
| autenticar administrador | passed | 84 ms |
| refresh token | passed | 20 ms |
| conectar tempo real | passed | 13 ms |
| webhook UAZAPI valido cria contato, conversa e mensagem | passed | 43 ms |
| webhook e mensagem duplicados nao duplicam | passed | 51 ms |
| assinatura UAZAPI invalida | passed | 9 ms |
| payload desconhecido e midia ausente | passed | 90 ms |
| webhook falho e retry contabilizado | passed | 79 ms |
| assumir, pausar, retomar e adicionar nota | passed | 81 ms |
| outbound bloqueado no backend | passed | 31 ms |
| tag n8n assinada, timestamp e replay | passed | 30 ms |
| opt-in e campanha de teste materializada sem envio | passed | 136 ms |
| opt-out cancela destinatario pendente | passed | 35 ms |
| criar e mover negocio | passed | 61 ms |
| status Meta duplicado e fora de ordem | passed | 92 ms |
| verificacao Meta | passed | 12 ms |
| worker assinado e campanhas bloqueadas | passed | 14 ms |
| pedido externo assinado e idempotente | passed | 32 ms |
| dashboards reais | passed | 40 ms |
| n8n primario e travas confirmados | passed | 25 ms |
| logout revoga sessao | passed | 31 ms |
