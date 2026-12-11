# Configurações necessárias

## Já feitas
- Tabelas, funções, RLS e Edge Function `rast-admin-users` aplicadas no projeto `vooyoomskkaivlluioeq`.
- Primeiro Administrador: conta criada no painel do Supabase (Authentication) e perfil `ADMIN` vinculado.
- URL de redirecionamento do Auth: `https://appsaborpurezza.github.io/rastreabilidade/`.
- Cadastro público desativado no aplicativo (não há tela de cadastro; contas só são criadas pelo Administrador via Edge Function).

## A fazer pelo Administrador (no aplicativo)
1. **Configurações:** definir prefixo (opcional), quantidade de dígitos e o **próximo número de lote** que deve ser usado (por exemplo, o número seguinte ao último lote do controle em papel). Hoje está em 1.
2. **Ingredientes:** cadastrar os ingredientes reais. Desde a V1.1 não há dispensas: todo ingrediente comum exige fabricante, lote e validade. Só a aguardente tem tipo próprio ("Aguardente: rastreada pelo lote interno do recebimento"). Ingredientes e receitas nunca usados podem ser excluídos; os já usados só podem ser inativados.
2b. **Aguardente (V1.1):** em **Configurações → Numeração dos recebimentos de aguardente**, definir o número inicial (padrão AG-000001). Cada recebimento registrado por um líder fica **pendente** até o Administrador abrir o recebimento e tocar em **Liberar para uso**. Bloquear exige motivo e impede finalizar lotes em aberto que usem aquele tonel.
2c. **Validar com a empresa:** o catálogo atual não tem farinha de trigo, e o Óleo de Soja está cadastrado em kg enquanto a receita usa 10 L. Nada foi alterado automaticamente.
3. **Receitas:** cadastrar as receitas reais com as quantidades de referência. Nenhuma receita ou ingrediente do ERP foi importado.
4. **Usuários:** criar os acessos dos líderes. A senha provisória aparece uma única vez para ser entregue pessoalmente; o líder troca no primeiro acesso.

## Recomendadas no painel do Supabase
- **Authentication → Attack Protection:** ativar a proteção contra senhas vazadas (Leaked password protection).
- **Authentication → SMTP:** o envio de e-mail padrão do Supabase tem limite baixo por hora. Para recuperação de senha em uso real, configurar um SMTP próprio. Enquanto isso, o Administrador pode gerar nova senha provisória em **Usuários**.
- **GitHub → Settings → Pages:** origem "GitHub Actions" (o workflow publica automaticamente).
