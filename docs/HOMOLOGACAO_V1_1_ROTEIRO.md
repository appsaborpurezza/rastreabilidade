# Roteiro de homologação ao vivo (V1.1)

Para a empresa executar no aplicativo publicado, com usuários reais. Leva cerca de 30 minutos. Use **dois aparelhos** (por exemplo, um celular e um tablet) e **dois líderes** além do Administrador. Marque cada item.

> Os dados criados aqui ficam gravados (o banco é o definitivo). Use um tonel e uma nota fiscal reais, ou cancele o lote de teste no final com o motivo "Homologação V1.1".

## Preparação (Administrador)
- [ ] Em **Configurações → Numeração dos recebimentos de aguardente**, definir o número inicial (ex.: AG-000001) e salvar.
- [ ] Em **Ingredientes**, conferir que a aguardente aparece como tipo "Aguardente".
- [ ] Validar com a empresa: falta farinha de trigo no catálogo; Óleo de Soja está em kg e a receita usa 10 L.

## Aguardente
- [ ] **Líder 1** registra um recebimento sem validade, com justificativa. O sistema gera AG-000001 e o recebimento fica **Pendente**.
- [ ] Tocar duas vezes em **Registrar recebimento** não cria dois números.
- [ ] **Imprimir etiqueta do tonel**: conferir lote interno, tonel, NF, litros e "Não informado" na validade.
- [ ] Em um lote, o AG pendente **não aparece** para escolha.
- [ ] **Administrador** abre o recebimento e toca em **Liberar para uso**. O histórico mostra quem liberou.
- [ ] Registrar um segundo recebimento (outro tonel, AG-000002) e liberar.

## Lote (Líder 1 no celular)
- [ ] Iniciar lote, escolher a receita.
- [ ] Farinha (ou outro ingrediente): dois registros de **fabricantes diferentes**.
- [ ] Outro ingrediente: dois registros do **mesmo fabricante com lotes diferentes**.
- [ ] Aguardente: escolher AG-000001 e AG-000002 (dois registros), informar as quantidades.
- [ ] Ver **Salvo** no rodapé. Fechar o navegador, abrir de novo e retomar pelo **Continue de onde parou**.
- [ ] Finalizar e conferir o resumo.

## Lote (Líder 2 no tablet, ao mesmo tempo)
- [ ] Iniciar outro lote da mesma receita no mesmo minuto que o Líder 1: os números são diferentes e seguidos.
- [ ] Tocar em **Utilizar dados do último lote**: aparece o lote do Líder 1. Carregar; conferir que a quantidade fica em branco e que nada é gravado até informá-la.
- [ ] Tentar abrir o lote do Líder 1 e alterar: deve ser bloqueado.

## Rastreabilidade
- [ ] Pesquisar pelo número do lote produzido: aparece a composição completa, com lote interno, tonel, fornecedor e NF.
- [ ] Pesquisar por **AG-000001**, pelo **fornecedor** (sem acento) e pela **nota fiscal**: aparecem todos os lotes que usaram.
- [ ] Abrir o recebimento AG-000001: aparecem os lotes produzidos com ele.
- [ ] Baixar o **PDF** do lote e o **CSV** da pesquisa.

## Bloqueios
- [ ] Administrador **bloqueia** AG-000002 com motivo. Num lote em aberto que use esse AG, **Finalizar** é recusado.
- [ ] Líder não vê **Usuários**, **Ingredientes**, **Receitas** nem **Configurações**.
- [ ] Excluir um ingrediente já usado: o sistema recusa e oferece **Inativar**.
- [ ] Trocar de usuário no mesmo aparelho com um lote sem internet: o segundo usuário não vê os dados digitados pelo primeiro.

## Velocidade
- [ ] Anotar o tempo para abrir o app no celular da fábrica (do toque até a tela inicial) e para abrir um lote.
