# Sabor Purezza | Rastreabilidade

Aplicativo web simples para os líderes de produção registrarem quais lotes de matéria-prima foram usados em cada lote produzido, e para a empresa consultar essa rastreabilidade nos dois sentidos (lote produzido → matérias-primas e matéria-prima → lotes produzidos).

- **Endereço:** https://appsaborpurezza.github.io/rastreabilidade/
- **Banco:** Supabase, projeto `vooyoomskkaivlluioeq` (homologação). Tabelas independentes com prefixo `rast_` e esquema privado `rast_private`. O ERP anterior não é alterado.
- **Stack:** React 18, TypeScript, Vite, Supabase JS/Auth, TanStack Query, React Hook Form, Zod, Lucide, jsPDF + AutoTable (carregados só ao gerar o PDF), Vitest, Playwright, GitHub Actions e GitHub Pages.

## Funcionalidades

| Menu | Quem vê | O que faz |
|---|---|---|
| Início | Todos | Lotes em aberto ("Continue de onde parou") e indicadores simples |
| Novo lote | Todos | Gera o número no servidor, registra data/hora/responsável, escolhe a receita |
| Lotes registrados | Todos | Filtros, paginação no servidor, exportação CSV |
| Rastreabilidade | Todos | Pesquisa por lote produzido ou por matéria-prima (ingrediente, produto, fabricante, lote do fabricante, lote interno da aguardente, fornecedor, nota fiscal, período), sem acento e sem limite de resultados |
| Aguardente | Todos (liberação: Administrador) | Recebimento com lote interno AG-000001, etiqueta do tonel, liberação/bloqueio e lotes produzidos com cada tonel |
| Ingredientes | Administrador | Cadastro, edição, ativação/inativação, tipo aguardente, exclusão segura de itens nunca usados |
| Receitas | Administrador | Cadastro, duplicação, ativação/inativação, exclusão segura de receitas nunca usadas |
| Usuários | Administrador | Criação de acesso com senha provisória, perfil, ativação, nova senha provisória |
| Configurações | Administrador | Numeração dos lotes e dos recebimentos de aguardente (auditadas) |

## Rodar localmente

```bash
npm ci
npm run dev          # http://localhost:5173/rastreabilidade/
npm run typecheck
npm test             # testes unitários (Vitest)
npx playwright install chromium
npm run e2e          # testes de tela com API simulada (não toca no banco)
CAPTURAS=1 npm run e2e   # também atualiza docs/capturas/
```

O endereço do Supabase e a chave **publishable** já estão no código (`src/lib/supabase.ts`), pois são públicos por natureza. Podem ser trocados por `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (veja `.env.example`). Nenhuma chave secreta, `service_role` ou senha de banco está no repositório.

## Banco de dados

As migrations ficam em `supabase/migrations/` e já foram aplicadas no projeto de homologação:

1. `rast_000` – esquema privado e cópia de segurança (dentro do banco) das 56 tabelas existentes antes da intervenção.
2. `rast_001` – tabelas `rast_*`, índices, gatilhos de proteção, auditoria, RLS e permissões.
3. `rast_002` – funções de negócio (numeração, lote, registros, finalização, cancelamento, correções, receitas, perfis).
4. `rast_003` – consulta de usuário do Auth, executável apenas pela Edge Function.
5. `rast_004` – ativar/inativar receita.

A Edge Function `rast-admin-users` (em `supabase/functions/`) cria acessos e gera senhas provisórias usando a `service_role` que existe apenas no ambiente do Supabase.

Testes do banco: `supabase/tests/rast_backend_tests.sql`. O script cria dados temporários, executa os cenários e termina com `RAST_TESTES_OK`, desfazendo tudo (nada fica gravado).

## Publicação

O workflow `.github/workflows/ci-deploy.yml` roda tipos, testes unitários, testes de tela e build a cada push. Só publica no GitHub Pages, a partir da branch `main`, se tudo passar.

## Documentos

- [Manual do líder](docs/MANUAL_LIDER.md)
- [Configurações necessárias](docs/CONFIGURACOES.md)
- [Evidências de homologação](docs/HOMOLOGACAO.md)
- [Roteiro de homologação ao vivo V1.1](docs/HOMOLOGACAO_V1_1_ROTEIRO.md)
- [Segurança e desempenho](docs/SEGURANCA_DESEMPENHO.md)
- [Limitações conhecidas](docs/LIMITACOES.md)
- Capturas de tela: `docs/capturas/` (geradas com dados fictícios da API simulada dos testes)
