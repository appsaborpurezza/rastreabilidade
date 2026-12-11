# Limitações conhecidas (V1.0)

1. **Concorrência real entre dois líderes** foi garantida por desenho (trava de linha + `UNIQUE` + `request_id`) e testada em sequência. Não foi possível disparar duas transações exatamente ao mesmo tempo a partir do ambiente de desenvolvimento.
2. **Testes de tela** usam uma API simulada para não gravar dados fictícios no banco. A lógica do banco é testada à parte pelo script SQL, que desfaz tudo ao final.
3. **Sem internet**, o que foi digitado fica guardado no próprio aparelho/navegador até reconectar. Se o navegador for limpo ou outro aparelho for usado antes de reconectar, esses dados não enviados se perdem. Não é possível iniciar nem finalizar lote sem internet.
4. **Recuperação de senha por e-mail** depende do serviço de e-mail padrão do Supabase, que tem limite baixo por hora. Recomenda-se SMTP próprio. O Administrador sempre pode gerar uma nova senha provisória.
5. **Sugestões** de produto e fabricante vêm dos registros já feitos; não há cadastro de fornecedores (fora do escopo).
6. **Cadastros vazios:** ingredientes, receitas e numeração inicial precisam ser preenchidos pelo Administrador antes do primeiro uso real. Nada foi importado do ERP.
7. **Ambiente:** o banco é o projeto de homologação indicado. Antes do uso definitivo, decidir se este mesmo projeto será o operacional.
8. **Desempenho** em campo (celulares da fábrica) não foi medido.
