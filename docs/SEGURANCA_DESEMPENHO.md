# Relatório de segurança e desempenho

## Segurança

**Isolamento do ERP**
- Projeto usado: somente `vooyoomskkaivlluioeq`. O projeto `kyawevmitvmwmjxgyxan` não foi acessado.
- Antes de qualquer alteração foram mapeadas 56 tabelas, 55 migrations, 3 usuários do Auth (todos de teste, domínio `saborpurezza.test`) e a Edge Function `admin-users`. Não havia dados reais de produção; as receitas existentes eram apenas de teste.
- Cópia de segurança das 56 tabelas gravada em `rast_private.erp_backups` (rótulo `antes_rastreabilidade_v1`, com contagem de linhas e MD5 por tabela). Fica só no banco, fora do repositório público.
- Nenhum DROP, TRUNCATE, reset ou exclusão em massa. Nenhum usuário excluído. Nenhuma tabela, função ou política do ERP alterada. O teste 38 compara uma impressão digital do ERP antes e depois dos testes: sem diferença.

**Acesso**
- Sem cadastro público. Contas criadas apenas pela Edge Function `rast-admin-users`, que confere se quem chama é Administrador ativo da rastreabilidade. A `service_role` existe apenas no ambiente da função.
- O perfil do ERP **não** dá acesso: é preciso ter linha ativa em `rast_profiles` (teste 05).
- Senhas ficam só no Supabase Auth. Nenhuma tabela própria guarda senha. Senha provisória exige troca no primeiro acesso.
- Frontend usa apenas a chave publishable. Sessão com PKCE.

**Banco**
- RLS ligado em todas as tabelas `rast_`. Usuário anônimo não lê nem grava nada (teste 37).
- Leitura: apenas membros ativos. Gravação de lotes e registros: apenas por funções que validam o perfil no servidor.
- Funções públicas são `SECURITY INVOKER`. As que precisam de privilégio ficam no esquema `rast_private`, não exposto pela API, e verificam o perfil antes de agir.
- Validações repetidas no banco (quantidade > 0, validade ≥ fabricação, fabricação não futura, vencido bloqueado, cadastro inativo bloqueado, dispensas).
- Gatilhos impedem alterar número, data, responsável e identificador do lote; impedem excluir lotes; congelam lotes concluídos e cancelados; tornam o log de auditoria imutável.
- Numeração: linha de configuração travada (`FOR UPDATE`) dentro da transação, `UNIQUE` em número e sequência, `request_id` único para o duplo clique. O próximo número só pode avançar.
- Correções do Administrador gravam valor anterior, valor novo, usuário, data e motivo.

**Repositório público**
- Sem chaves secretas, senhas, receitas reais, dados de produção ou backups. Os dados usados nos testes de tela são fictícios e ficam apenas na API simulada dentro do teste.
- CSV protegido contra injeção de fórmula (células iniciadas por `= + - @`).

**Supabase Security Advisor** (após a aplicação): nenhum alerta novo das tabelas `rast_`. Restam dois avisos anteriores: tabela `operation_requests` do ERP sem política (não alterada, por ser do ERP) e proteção contra senhas vazadas desligada (recomendado ligar).

**V1.1**
- Backup `antes_rastreabilidade_v1_1` das 9 tabelas `rast_` gravado em `rast_private.erp_backups` antes da migration `rast_005_aguardente` (incremental, sem DROP nem exclusão de dados).
- Recebimentos de aguardente: leitura só para membros ativos (RLS), sem gravação direta; criação, edição e liberação apenas por funções que conferem o perfil. Gatilho impede excluir recebimentos e alterar número AG. Liberação e bloqueio só pelo Administrador, com auditoria.
- Exclusão de ingredientes e receitas só por função que confere uso; permissão DELETE direta retirada.
- Rascunhos locais gravados por usuário e lote; a chave antiga (só por lote) é apagada sem ser lida. Cache de telas limpo na troca de usuário.
- Registro removido não é recriado por um envio atrasado (o servidor recusa o mesmo identificador).

## Desempenho

**Medido**
- Build de produção: pacote principal 590 KB (173 KB gzip). A geração de PDF (jsPDF + AutoTable, ~560 KB) fica em pedaços separados carregados só ao tocar em PDF. Telas administrativas carregadas sob demanda.
- Fonte Inter servida pelo próprio app (sem dependência de CDN externa).
- Sem Realtime e sem consulta periódica. Listas paginadas no servidor. V1.1: a pesquisa de matéria-prima não tem mais limite de 1000; vem em páginas de 200 com o total informado, e o CSV busca todas as páginas e confere se o total bate antes de gerar o arquivo.
- Índices em número do lote, status, data, receita, responsável, ingrediente, fabricante e lote do fabricante (normalizados).
- Salvamento automático com espera de 1,2 s, enviando apenas o registro alterado, com controle de versão.

**Medido na V1.1 (11/12/2026, banco de homologação com poucos dados, usuário Administrador simulado, primeira chamada):** pesquisa de rastreabilidade 32,6 ms; pesquisa de recebimentos 16,1 ms; dados do último lote 3,6 ms; uso dos cadastros 4,4 ms; sugestões 0,8 ms. Pacote principal 584 KB sem compressão; telas de aguardente e PDF da etiqueta carregados sob demanda.

**Não medido ainda:** tempo de carregamento real no celular da fábrica e na rede de lá. Recomenda-se medir após a publicação, no aparelho que será usado.
