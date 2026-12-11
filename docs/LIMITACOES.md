# Limitações conhecidas (V1.1)

1. **Concorrência real entre dois líderes** foi garantida por desenho (trava de linha + `UNIQUE` + `request_id`) e testada em sequência. Não foi possível disparar duas transações exatamente ao mesmo tempo a partir do ambiente de desenvolvimento.
2. **Testes de tela** usam uma API simulada para não gravar dados fictícios no banco. A lógica do banco é testada à parte pelo script SQL, que desfaz tudo ao final.
3. **Sem internet**, o que foi digitado fica guardado no próprio aparelho/navegador até reconectar. Se o navegador for limpo ou outro aparelho for usado antes de reconectar, esses dados não enviados se perdem. Não é possível iniciar nem finalizar lote sem internet.
4. **Recuperação de senha por e-mail** depende do serviço de e-mail padrão do Supabase, que tem limite baixo por hora. Recomenda-se SMTP próprio. O Administrador sempre pode gerar uma nova senha provisória.
5. **Sugestões** de produto e fabricante vêm dos registros já feitos; não há cadastro de fornecedores (fora do escopo).
6. **Cadastros vazios:** ingredientes, receitas e numeração inicial precisam ser preenchidos pelo Administrador antes do primeiro uso real. Nada foi importado do ERP.
7. **Ambiente:** o banco é o projeto de homologação indicado. Antes do uso definitivo, decidir se este mesmo projeto será o operacional.
8. **Desempenho** em campo (celulares da fábrica) não foi medido.
9. **Homologação autenticada ao vivo (V1.1)** não pôde ser feita pelo desenvolvimento: o ambiente não tem acesso de rede ao Supabase pelo navegador e senhas não são digitadas por automação. As regras foram testadas no banco real simulando usuários autenticados (49 verificações, desfeitas ao final) e as telas com API simulada (39 testes). O roteiro para a empresa executar está em [HOMOLOGACAO_V1_1_ROTEIRO.md](HOMOLOGACAO_V1_1_ROTEIRO.md).
10. **Rascunhos não enviados** ficam presos ao usuário que os digitou. Se outra pessoa entrar no mesmo aparelho antes do envio, os dados do primeiro usuário só são enviados quando ele entrar de novo nesse aparelho.
11. **Aguardente sem estoque:** o sistema não calcula saldo do tonel nem consumo acumulado (fora do escopo por decisão da empresa).
12. **Registros antigos** de ingredientes com dispensa (anteriores à V1.1) continuam exibindo "Não aplicável"; novos registros não aceitam dispensa.
