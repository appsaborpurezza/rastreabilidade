# Manual do líder de produção

O mesmo conteúdo está dentro do aplicativo, no menu **Manual do líder**.

## 1. Entrar
Abra https://appsaborpurezza.github.io/rastreabilidade/ e entre com seu e-mail e senha. No primeiro acesso o sistema pede para trocar a senha provisória. Esqueceu a senha? Toque em **Esqueci minha senha** ou peça ao Administrador uma nova senha provisória.

## 2. Iniciar o lote
Toque em **Novo lote** e depois em **Iniciar novo lote**. O número do lote, a data, a hora e o seu nome são registrados automaticamente pelo servidor. Tocar duas vezes não cria dois lotes.

## 3. Escolher a receita e as massadas
Toque na receita que será produzida e em **Confirmar receita**. Os itens aparecem em duas seções: **Ingredientes da massa** e **Embalagens em contato com o alimento**.

Logo abaixo do lote fica a **Quantidade de massadas** (começa em 1). Use **−** e **+** ou digite o número e toque em **Aplicar**. As quantidades previstas de cada ingrediente são multiplicadas pelas massadas (ex.: 100 kg × 5 = 500 kg); as embalagens não. O quadro ao lado mostra o **peso teórico** da formulação em kg e a **produção prevista** (rendimento por massada × massadas). Se faltar densidade ou peso unitário de algum ingrediente, o peso aparece como **Incompleto**: o sistema nunca considera 1 L = 1 kg.

Mudou o número de massadas depois de começar? Os registros já feitos são mantidos, as previsões são recalculadas e a mudança fica no histórico. Se já havia etiquetas impressas, o sistema avisa para conferir.

## 3b. Etiqueta de massa em processo
Toque em **Imprimir etiqueta de massa em processo**. Confira a prévia, escolha **etiquetas iguais** (sugestão: uma por massada) ou **uma por massada** (MASSADA: 01/05…), e toque em **Imprimir**. Na janela do navegador, escolha a impressora térmica, margens nenhuma e escala 100%. O aplicativo registra o pedido, mas não sabe se a impressora realmente imprimiu: confira as etiquetas. Sem impressora, use **Baixar PDF**. Detalhes em [IMPRESSAO_ETIQUETAS.md](IMPRESSAO_ETIQUETAS.md).

## 4. Preencher cada ingrediente
Em cada cartão, informe:
- **Produto:** nome comercial da embalagem;
- **Fabricante;**
- **Lote do fabricante:** exatamente como está na embalagem (zeros à esquerda e letras são mantidos);
- **Validade** (DD/MM/AAAA);
- **Quantidade usada** e **unidade**.

A data de fabricação é opcional.

Usou dois lotes do mesmo ingrediente? Toque em **Adicionar outro lote deste ingrediente**. A soma aparece embaixo do cartão, com aviso se for diferente da quantidade de referência da receita.

Todos os ingredientes comuns exigem produto, fabricante, lote do fabricante, validade e quantidade. Só a fabricação é opcional.

**Aguardente** é diferente: no cartão da aguardente, pesquise e toque no **lote interno** (AG-000001, por exemplo) do tonel que está usando. Produto, fabricante, fornecedor, nota fiscal, tonel, lote e datas aparecem sozinhos. Informe só a **quantidade usada**. Usou dois tonéis? Adicione outro registro e escolha o outro lote interno. Só aparecem recebimentos **liberados** e dentro da validade.

**Utilizar dados do último lote:** toque no botão no topo do lote. O sistema mostra o último lote concluído da mesma receita. Escolha os ingredientes que vieram das mesmas embalagens ou tonéis e toque em **Carregar**. Os dados de origem aparecem preenchidos, mas a **quantidade fica em branco** e nada é gravado até você informá-la. Confira sempre na embalagem: se mudou o lote, corrija. Itens vencidos ou de aguardente bloqueada não podem ser reaproveitados.

**Embalagens em contato com o alimento** (sacos, bandejas, filmes): informe **produto**, **fabricante** e **lote da embalagem**. Não há quantidade nem unidade, e a embalagem não entra no peso da massa. A validade só é preenchida se constar na embalagem. Usou dois lotes? Toque em **Adicionar outro lote desta embalagem**. As embalagens obrigatórias precisam estar registradas para finalizar.

O sistema não aceita: quantidade zero ou negativa, validade vencida, validade antes da fabricação, fabricação no futuro. Validade próxima (7 dias) gera aviso.

## 4b. Recebimento de aguardente
Chegou um tonel? Em **Aguardente → Registrar recebimento**, informe tonel, quantidade em litros, data de recebimento, nota fiscal, fornecedor, fabricante e produto. Lote do fabricante, fabricação e validade só se constarem no tonel ou na nota: **não invente datas**. Se faltar algum, explique na justificativa. O lote interno (AG-…) é gerado sozinho. Toque em **Imprimir etiqueta do tonel** e cole a etiqueta no tonel. O recebimento fica **pendente** até o Administrador liberar.

## 5. Salvamento
Os dados são salvos sozinhos poucos segundos depois de digitar. Veja o aviso no rodapé:
- **Salvo:** o servidor confirmou;
- **Salvando…** ou **Alterações a salvar…:** aguarde;
- **Erro ao salvar:** toque em **Salvar agora**;
- **Sem conexão:** não feche a tela. O que foi digitado fica guardado no aparelho e é enviado quando a internet voltar.

O que fica guardado no aparelho pertence a quem digitou: se outra pessoa entrar no mesmo celular ou tablet, ela não vê nem envia esses dados. Por isso, espere aparecer **Salvo** antes de sair.

## 6. Fechou a tela sem querer?
Abra o aplicativo de novo. Na tela inicial aparece **Continue de onde parou** com seu lote em aberto.

## 7. Finalizar
Toque em **Finalizar lote** e confira o resumo de ingredientes e embalagens. Depois informe:
- **Quantidade total fabricada (kg):** obrigatória;
- **Data de fabricação:** vem preenchida com a data do lote;
- **Prazo de validade (dias):** vem sugerido pela receita. Marque **Confirmo o prazo**. Se usar outro prazo, escreva a justificativa ou a autorização. Se a receita não tiver prazo, informe o prazo.

A **validade** é calculada pelo servidor: data de fabricação + prazo em dias corridos (ex.: 11/12/2026 + 30 = 10/01/2027). O resumo também mostra o rendimento por massada e a diferença entre previsto e realizado, que é só informativa (não é perda). Confirme. Só é possível finalizar com internet e com todos os ingredientes obrigatórios preenchidos e salvos. Depois de finalizado, o líder não altera mais o lote. Se houver erro, avise o Administrador: ele corrige com justificativa e tudo fica registrado no histórico.

## 8. Consultar e imprimir
Em **Rastreabilidade** pesquise pelo número do lote produzido ou pela matéria-prima ou embalagem: receita, tipo de item (ingrediente ou embalagem), ingrediente ou embalagem, produto, fabricante, lote do fabricante ou da embalagem, **lote interno da aguardente**, **fornecedor** ou **nota fiscal**. A pesquisa ignora acentos e maiúsculas e mostra todos os lotes afetados (botão **Carregar mais** quando houver muitos; o CSV exporta tudo). Na página do lote estão os botões para **ver**, **baixar** ou **imprimir** a Ficha de Rastreabilidade em PDF.
