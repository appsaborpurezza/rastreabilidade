# Limitações conhecidas (V1.2)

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

## V1.2

13. **Impressão física não testada:** o modelo da impressora térmica não foi informado e o desenvolvimento não tem impressora. A etiqueta foi validada na prévia, no PDF e nos testes; o alinhamento real precisa ser ajustado na tela **Impressão de etiquetas** de cada computador.
14. **Sem impressão silenciosa:** a impressão abre a janela do navegador. O QZ Tray não foi ativado (exige programa local e certificado com chave privada guardada em serviço próprio, nunca no aplicativo). Comandos ZPL/TSPL/EPL só depois de definir o modelo.
15. **O aplicativo não confirma a impressão física:** registra o pedido (lote, usuário, data e hora, quantidade, modo e método) antes de abrir a janela de impressão. Se a pessoa cancelar a janela, o pedido continua registrado.
16. **Validade em dias corridos:** calculada como data de fabricação + prazo, no fuso de Brasília. A empresa deve confirmar que essa é a regra desejada (e não meses ou último dia do mês).
17. **Peso teórico depende de fatores cadastrados:** L e mL só convertem com densidade validada; unidades só com peso unitário validado. Sem o fator, o peso aparece como incompleto. Os fatores precisam ser cadastrados pelo Administrador com base em dados confiáveis.
18. **Rendimento e prazo das receitas** começam vazios (não foi presumido nenhum valor, como 135 kg). Precisam ser cadastrados pelo Administrador.
19. **Lotes anteriores à V1.2** continuam válidos sem prazo de validade, massadas (consideradas 1) nem previsão em kg. O lote 000001, que estava em aberto, passou às regras novas e exigirá quantidade em kg e prazo ao finalizar.
20. **Identificação por massada** é só um auxílio físico: a rastreabilidade é do lote inteiro.
21. **Configuração da impressora por aparelho:** fica no navegador. Limpar os dados do navegador apaga a configuração (basta refazer).
