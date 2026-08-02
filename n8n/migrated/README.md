# Workflows de migração

Estes arquivos são novos, não contêm credenciais e ficam desativados por padrão.

- `01-crm-normalized-ingress.json`: valida HMAC/timestamp e expõe o contexto normalizado. É um ponto de entrada seguro para receber os nós de IA, transcrição, menus, quantidade, loja, convite e handoff copiados manualmente do workflow legado.

Não é tecnicamente seguro gerar automaticamente uma versão ativa do workflow completo porque IDs de credencial, versão do n8n e configuração externa não estão disponíveis. Siga `docs/n8n-migration.md`, importe como workflow novo e valide nó a nó. Nunca sobrescreva o original.

O Code node usa o módulo `crypto`; na instância self-hosted permita somente esse builtin para Code nodes (`NODE_FUNCTION_ALLOW_BUILTIN=crypto`) ou substitua por um nó/serviço de validação equivalente.
