# Roteiro de homologação ao vivo (V1.2)

Para a empresa executar no aplicativo publicado, com usuários reais, antes do uso definitivo. Use uma receita e um lote marcados como teste e cancele o lote no final (o número não é reutilizado).

## Preparação (Administrador)
1. **Ingredientes e embalagens:** cadastre uma embalagem (ex.: saco plástico) marcando **Embalagem em contato com o alimento**. Confira que a unidade some e que aparece a justificativa automática.
2. Em um ingrediente em litros (ex.: aguardente), informe a **densidade validada (kg/L)**.
3. **Receitas:** em uma receita, adicione a embalagem na seção de embalagens, informe **rendimento por massada (kg)** e **prazo de validade padrão (dias)**.
4. **Impressão de etiquetas** (no computador da produção): configure a impressora conforme [IMPRESSAO_ETIQUETAS.md](IMPRESSAO_ETIQUETAS.md) e imprima a **etiqueta de teste**.

## Lote (Líder)
5. Inicie um lote, escolha a receita. Confira as duas seções (ingredientes e embalagens) e **1 massada**.
6. Mude para **5 massadas**: o previsto de cada ingrediente deve multiplicar por 5, a produção prevista = rendimento × 5. Embalagens não mudam.
7. **Imprima a etiqueta de massa em processo** (uma por massada). Confira na etiqueta física: lote, receita, fabricação, responsável e MASSADA 01/05 a 05/05, sem cortes.
8. Mude para **4 massadas**: deve aparecer o aviso de etiquetas já impressas. Volte para 5.
9. Registre os ingredientes e a embalagem (produto, fabricante e lote; sem quantidade).
10. Tente finalizar sem a embalagem: deve bloquear.
11. Finalize: informe kg produzidos, confirme o prazo. Confira a **validade calculada** (fabricação + prazo). Teste um prazo diferente: deve pedir justificativa.
12. Baixe o **PDF**: confira cabeçalho (fabricação, validade, prazo, massadas, previsto, produzido), seções de ingredientes, embalagens e resumo da produção.

## Rastreabilidade
13. Pesquise pelo **lote da embalagem** com **Tipo de item: Somente embalagens**. O lote deve aparecer.
14. Exporte o CSV: confira as colunas Massadas, Tipo e Observação.

## Bloqueios
15. Reimprima a etiqueta de um lote concluído (permitido, com registro). Cancele o lote de teste e tente imprimir: deve bloquear.
16. Com dois aparelhos, altere as massadas em um e tente finalizar no outro sem recarregar: deve pedir para recarregar.

## Encerramento
17. Cancele o lote de teste com justificativa "homologação V1.2".
