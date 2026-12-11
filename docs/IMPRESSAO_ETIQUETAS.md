# Etiqueta de massa em processo: modelo, impressora e procedimento (V1.2)

## 1. Modelo da etiqueta

- **Tamanho:** 40 × 25 mm, paisagem, monocromática (preto).
- **Resolução prevista:** 203 DPI (cerca de 320 × 200 pontos) ou 300 DPI (cerca de 472 × 295 pontos).
- **Conteúdo, de cima para baixo:**

```
SABOR PUREZZA              MASSA EM PROCESSO
───────────────────────────────────────────
LOTE
000125                     MASSADA: 01/05   ← só no modo "uma por massada"
RECEITA
Massa embalada (nome completo, em até 2 linhas)
FABRICAÇÃO: 11/12/2026
RESPONSÁVEL: Nome Sobrenome
```

- O número do lote é o maior texto da etiqueta.
- O nome da receita quebra em linhas e a fonte diminui até um mínimo legível. Se mesmo assim não couber, **a impressão é bloqueada** com aviso: o texto nunca é cortado sem avisar.
- O responsável aparece abreviado (primeiro e último nome) quando o nome completo não cabe.
- A etiqueta usa os dados já gravados do lote. A reimpressão não gera número novo e não muda nada no lote.
- A identificação **MASSADA: 01/05** é só um auxílio físico na produção. A rastreabilidade continua sendo do **lote inteiro**.

Prévia da etiqueta: [capturas/etiqueta-desktop.png](capturas/etiqueta-desktop.png).

## 2. Instalação da impressora térmica (computador da produção)

O modelo da impressora ainda não foi informado. As instruções valem para impressoras térmicas comuns de etiqueta (Elgin, Argox, Zebra, TSC e similares) ligadas por USB a um computador Windows.

1. Ligue a impressora e conecte o cabo USB.
2. Instale o **driver oficial do fabricante**, baixado do site do próprio fabricante. Não use drivers de sites de terceiros.
3. Em **Configurações → Impressoras e scanners**, abra a impressora → **Preferências de impressão** e configure:
   - **Tamanho do papel (estoque):** personalizado, **40 mm de largura × 25 mm de altura**.
   - **Orientação:** paisagem (largura maior que a altura).
   - **Tipo de mídia:** etiqueta com **espaço (gap)**, normalmente 2 a 3 mm. Use o mesmo valor na tela **Impressão de etiquetas** do aplicativo.
   - **Método:** térmico direto (sem ribbon) ou transferência térmica (com ribbon), conforme o rolo usado.
   - **Escuridão (darkness/densidade):** comece no meio da escala e ajuste até o texto ficar nítido sem borrar.
   - **Velocidade:** baixa ou média para melhor nitidez.
   - **Resolução:** a da impressora (203 ou 300 DPI).
4. Faça a **calibração do sensor de gap** pelo botão da impressora ou pelo utilitário do fabricante (normalmente segurando o botão FEED até avançar algumas etiquetas).
5. Imprima a página de teste do Windows para conferir a comunicação.

## 3. Configuração no aplicativo (uma vez por computador)

1. Menu **Impressão de etiquetas**.
2. **Método de impressão:** *Navegador* (recomendado) ou *PDF*. O método *QZ Tray* aparece como futuro e, se escolhido, o aplicativo usa o navegador e avisa.
3. Informe a resolução (203 ou 300 DPI), o tamanho (40 × 25 mm), o gap e, se precisar, os deslocamentos horizontal e vertical (−5 a +5 mm) e a margem.
4. Toque em **Salvar neste computador**. A configuração fica gravada só neste navegador; cada computador ou tablet tem a sua.
5. Toque em **Imprimir etiqueta de teste** e confira o alinhamento. Se o texto sair deslocado, ajuste os deslocamentos e teste de novo.

## 4. Procedimento de impressão na produção

1. Abra o lote em aberto e confirme a **quantidade de massadas**.
2. Toque em **Imprimir etiqueta de massa em processo**.
3. Confira a prévia e escolha:
   - **Etiquetas iguais:** informe a quantidade (sugestão: uma por massada; limite de 100 por vez); ou
   - **Uma por massada:** marque as massadas (01/05, 02/05…). Para reimprimir só uma, deixe marcada apenas ela.
4. Toque em **Imprimir N etiqueta(s)**. O pedido é registrado no histórico do lote **antes** de abrir a janela de impressão.
5. Na janela do navegador, escolha a impressora térmica e confira:
   - **Tamanho do papel:** 40 × 25 mm;
   - **Margens:** nenhuma;
   - **Escala:** 100% (sem "ajustar à página");
   - **Cabeçalhos e rodapés:** desligados.
6. Confira as etiquetas impressas. **O aplicativo não sabe se a impressora realmente imprimiu**: ele só registra que o pedido foi enviado.
7. Sem impressora ou com problema no navegador, use **Baixar PDF** e imprima o arquivo pelo leitor de PDF, com escala 100%.

Bloqueios: lote **cancelado** não imprime etiqueta; lote sem receita também não.

## 5. Problemas comuns

| Sintoma | O que fazer |
|---|---|
| Sai uma etiqueta em branco entre cada uma | Calibre o sensor de gap e confira o tamanho 40 × 25 mm no driver |
| Texto cortado na borda | Margens "nenhuma", escala 100%, ajuste os deslocamentos no aplicativo |
| Texto apagado | Aumente a escuridão ou reduza a velocidade no driver |
| Etiqueta em pé (retrato) | Orientação paisagem no driver |
| Impressora não aparece | Reinstale o driver oficial e confira o cabo USB |

## 6. Impressão direta (futuro)

A impressão silenciosa (sem a janela do navegador) exige um programa local como o **QZ Tray** e um certificado de assinatura. A chave privada desse certificado **nunca** pode ficar no aplicativo nem no GitHub público: ela precisa de um serviço próprio de assinatura. Comandos nativos (ZPL, TSPL ou EPL) só serão feitos depois que o modelo da impressora for definido e testado. Hoje a impressão é pelo navegador ou por PDF.
