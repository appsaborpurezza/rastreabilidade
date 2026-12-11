# Evidências de homologação

Data: 11/12/2026. Banco: projeto de homologação `vooyoomskkaivlluioeq`.

## 1. Testes do banco (`supabase/tests/rast_backend_tests.sql`)
Executados no banco de homologação dentro de uma transação que é desfeita ao final. Resultado: **34 verificações aprovadas**, mensagem final `RAST_TESTES_OK`. Contagem após a execução: 0 lotes, 0 ingredientes, 0 registros de auditoria, próximo número 1, ou seja, nada ficou gravado.

| Cenário | Verificação |
|---|---|
| 03 | Cadastro de usuário (perfil) |
| 04 | Usuário inativo sem acesso |
| 05 | Usuário do Auth sem perfil de rastreabilidade bloqueado |
| 06 | Ingrediente: cadastro, edição, duplicidade e dispensa |
| 07 / 08 | Cadastro e duplicação de receita |
| 09 / 10 | Numeração inicial configurada; primeiro lote = 000125 |
| 11 | Dois líderes: números distintos e sequenciais |
| 12 | Duplo clique não duplica o lote |
| 13 | Receita carregada no lote (cópia histórica) |
| 14 / 14b / 15 / 16 | Um fabricante, dois fabricantes, lotes diferentes do mesmo fabricante, ingrediente dispensado |
| 15b | Fabricação futura, validade antes da fabricação, fabricante obrigatório |
| 17 | Soma correta |
| 18 | Registro sem data de fabricação |
| 19 / 20 / 21 | Bloqueio de validade ausente, vencido e quantidade inválida |
| 22 | Salvamento com controle de versão (conflito detectado) |
| 23 | Retomada do lote em aberto |
| 25 / 26 | Finalização incompleta bloqueada; finalização correta e idempotente |
| 27 | Receita histórica preservada após editar o cadastro |
| 28 | Lote concluído não pode ser editado diretamente |
| 29 | Correção administrativa auditada |
| 30 | Cancelamento com justificativa, número não reutilizado |
| 31 / 32 / 33 | Pesquisa por lote produzido, por lote de matéria-prima e todos os lotes afetados |
| 37 | Acesso anônimo à API negado |
| 38 | Dados do ERP intactos (impressão digital antes = depois) |

## 1b. Testes do banco da V1.1 (`supabase/tests/rast_v11_tests.sql`)
Executados em 11/12/2026 no mesmo banco, simulando usuários autenticados pelo token (Administrador e dois líderes), dentro de transação desfeita ao final. Resultado: **15 grupos aprovados**, mensagem `RAST_V11_OK`. A suíte da V1.0 foi reexecutada após a migration: **34 aprovadas**. Depois das duas execuções: 1 lote, 10 ingredientes, 1 receita, 0 recebimentos, próximo lote 2, próximo AG 1. Nada ficou gravado.

| Grupo | Verificação |
|---|---|
| B01 | Dispensas genéricas bloqueadas; só a aguardente é diferenciada |
| B02 | Numeração AG personalizável e auditada |
| B03 | Recebimento: obrigatórios, justificativa de ausência, data futura bloqueada, sem datas inventadas, duplo clique |
| B04 | Dois líderes: números AG distintos; um não altera o recebimento do outro |
| B05 | Liberação só pelo Administrador; bloqueio exige motivo; auditoria |
| B06 | Seleção do lote interno: pendente bloqueado, dados carregados do recebimento, dois lotes internos na mesma massada |
| B07 | Dois fabricantes e dois lotes do mesmo fabricante |
| B08 | Exclusão x salvamento automático: registro excluído não é recriado |
| B09 | Líder não edita lote de outro líder |
| B10 | Recebimento bloqueado depois do uso impede finalizar |
| B11 | Reaproveitamento do último lote sem registrar consumo, com revalidação |
| B12 | Rastreabilidade por lote interno, fornecedor e NF, sem acento, paginada com total |
| B13 | Exclusão segura de ingredientes e receitas |
| B14 | Sem escrita direta; inativo e anônimo bloqueados |
| B15 | Dados do ERP intactos |

## 2. Testes unitários (Vitest)
**V1.1: 28 testes aprovados.** Novos: aguardente exige lote interno; ingrediente comum sem dispensa; duplicidade pelo lote interno; validação do recebimento (obrigatórios, justificativa, datas, litros); etiqueta do tonel com "Não informado"; ficha PDF com lote interno, tonel e NF; chave do rascunho ligada a usuário e lote.

V1.0: 18 testes aprovados: datas e máscara, horário de Brasília, números com vírgula, soma sem erro de arredondamento (17), validações (18 a 21), duplicidade, validade próxima, CSV, PDF de uma página com nome `RASTREABILIDADE_LOTE_000125.pdf` (34) e PDF de várias páginas com cabeçalho repetido (35).

## 3. Testes de tela (Playwright)
**V1.1: 39 testes aprovados (13 cenários × 3 tamanhos de tela).** Novos ou alterados:
- fluxo completo com aguardente: só o recebimento liberado aparece, escolha do lote interno, dados carregados, pesquisa por lote interno e por NF;
- recebimento de aguardente pelo líder (pendente), justificativa exigida sem datas, duplo clique gera um só AG, etiqueta `ETIQUETA_AG-000001.pdf`, liberação pelo Administrador e histórico;
- utilizar dados do último lote: item vencido bloqueado, quantidade em branco, nada gravado até informar a quantidade;
- troca de usuário no mesmo aparelho: rascunho do líder não aparece nem é enviado pelo Administrador;
- remover registro durante o salvamento automático: não é recriado;
- exclusão segura de ingrediente: usado bloqueado com opção de inativar; nunca usado excluído;
- numeração independente de lotes e de aguardente.

V1.0: 24 testes aprovados (8 cenários × computador 1366×768, tablet 800×1280 e celular Pixel 7), com API simulada:
- 01 login válido; 02 login inválido com mensagem em português; 04 inativo; 05 usuário do ERP sem perfil; líder sem menus administrativos;
- fluxo completo: duplo clique, receita, dois fabricantes, soma, aviso de diferença, bloqueio de vencido, finalização incompleta bloqueada, retomada após recarregar, água com "Não aplicável", finalização, lote somente leitura, download do PDF, pesquisa pela matéria-prima;
- 24 perda de conexão: formulário mantido, aviso "Sem conexão", finalização impedida, envio ao reconectar;
- 09 Administrador configura a numeração.

Capturas em `docs/capturas/` (aguardente: recebimento, detalhe e lista; reaproveitamento; login, início, lote preenchido, finalizar, lote concluído, rastreabilidade e configurações, nos três tamanhos de tela).

## 4. Segurança
Supabase Security Advisor sem alertas novos (ver [relatório](SEGURANCA_DESEMPENHO.md)).
