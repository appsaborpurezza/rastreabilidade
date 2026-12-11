export default function ManualPage() {
  return (
    <div className="page stack" style={{ maxWidth: 820 }}>
      <h1>Manual do líder</h1>
      <div className="card stack">
        <h2>1. Iniciar o lote</h2>
        <p>Toque em <strong>Novo lote</strong> e depois em <strong>Iniciar novo lote</strong>. O número do lote, a data, a hora e o seu nome são registrados automaticamente.</p>
        <h2>2. Escolher a receita</h2>
        <p>Toque na receita que será produzida e em <strong>Confirmar receita</strong>. Os itens aparecem em duas seções: <strong>Ingredientes da massa</strong> e <strong>Embalagens em contato com o alimento</strong>.</p>
        <h2>Massadas</h2>
        <p>Informe a <strong>quantidade de massadas</strong> (começa em 1) com <strong>−</strong> e <strong>+</strong>. As quantidades previstas são multiplicadas pelas massadas; as embalagens não. O quadro mostra o peso teórico em kg e a produção prevista. Mudou depois de começar? Os registros são mantidos e a mudança fica no histórico.</p>
        <h2>Etiqueta de massa em processo</h2>
        <p>Toque em <strong>Imprimir etiqueta de massa em processo</strong>, confira a prévia, escolha etiquetas iguais ou uma por massada e toque em <strong>Imprimir</strong>. Na janela do navegador escolha a impressora térmica, margens nenhuma e escala 100%. O aplicativo não sabe se a impressora imprimiu: confira as etiquetas. Sem impressora, use <strong>Baixar PDF</strong>.</p>
        <h2>3. Preencher cada ingrediente</h2>
        <p>Em cada cartão, informe o <strong>produto</strong> (nome comercial da embalagem), o <strong>fabricante</strong>, o <strong>lote do fabricante</strong> exatamente como está na embalagem, a <strong>validade</strong> e a <strong>quantidade usada</strong>. A data de fabricação é opcional.</p>
        <p><strong>Embalagens:</strong> informe produto, fabricante e lote da embalagem. Não há quantidade. A validade só se constar na embalagem.</p>
        <p>Usou dois lotes diferentes do mesmo ingrediente? Toque em <strong>Adicionar outro lote deste ingrediente</strong> e preencha o segundo registro. A soma aparece embaixo do cartão.</p>
        <p>Os dados são salvos sozinhos alguns segundos depois de digitar. Confira o aviso no rodapé: <strong>Salvo</strong>, <strong>Salvando…</strong>, <strong>Erro ao salvar</strong> ou <strong>Sem conexão</strong>.</p>
        <h2>Aguardente</h2>
        <p>No cartão da aguardente, pesquise e toque no <strong>lote interno</strong> (AG-…) do tonel que está usando. Os dados do recebimento aparecem sozinhos: informe só a <strong>quantidade usada</strong>. Só aparecem recebimentos liberados e dentro da validade. Dois tonéis? Adicione outro registro.</p>
        <p>Chegou um tonel? Em <strong>Aguardente → Registrar recebimento</strong>, preencha os dados da nota e do tonel. Não invente datas: se faltarem, explique na justificativa. Imprima a <strong>etiqueta do tonel</strong>. O recebimento fica pendente até o Administrador liberar.</p>
        <h2>Utilizar dados do último lote</h2>
        <p>Toque em <strong>Utilizar dados do último lote</strong>, escolha os ingredientes que vieram das mesmas embalagens e toque em <strong>Carregar</strong>. A quantidade fica em branco e nada é gravado até você informá-la. Confira sempre na embalagem.</p>
        <h2>4. Sem internet?</h2>
        <p>Não feche a tela. O que foi digitado fica guardado no aparelho e é enviado quando a internet voltar. Só é possível finalizar com tudo salvo. Os dados guardados pertencem a quem digitou: espere aparecer <strong>Salvo</strong> antes de sair, porque outra pessoa no mesmo aparelho não envia o que você digitou.</p>
        <h2>5. Fechou a tela sem querer?</h2>
        <p>Abra a Rastreabilidade de novo. Na tela inicial aparece <strong>Continue de onde parou</strong> com o seu lote em aberto.</p>
        <h2>6. Finalizar</h2>
        <p>Toque em <strong>Finalizar lote</strong> e confira o resumo. Informe a <strong>quantidade total fabricada em kg</strong>, confira a data de fabricação e confirme o <strong>prazo de validade em dias</strong> (outro prazo exige justificativa). A validade é calculada pelo servidor: fabricação + prazo em dias corridos. Confirme. Depois de finalizado, o lote não pode ser alterado pelo líder. Se houver erro, avise o Administrador: ele corrige com justificativa e tudo fica no histórico.</p>
        <h2>7. Consultar e imprimir</h2>
        <p>Em <strong>Rastreabilidade</strong> você pesquisa por número do lote produzido ou por receita, ingrediente, embalagem, fabricante, lote do fabricante ou da embalagem, lote interno da aguardente, fornecedor ou nota fiscal, sem se preocupar com acentos. Na página do lote há os botões para ver, baixar ou imprimir a ficha em PDF.</p>
      </div>
    </div>
  );
}
