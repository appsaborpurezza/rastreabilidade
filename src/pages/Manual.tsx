export default function ManualPage() {
  return (
    <div className="page stack" style={{ maxWidth: 820 }}>
      <h1>Manual do líder</h1>
      <div className="card stack">
        <h2>1. Iniciar o lote</h2>
        <p>Toque em <strong>Novo lote</strong> e depois em <strong>Iniciar novo lote</strong>. O número do lote, a data, a hora e o seu nome são registrados automaticamente.</p>
        <h2>2. Escolher a receita</h2>
        <p>Toque na receita que será produzida e em <strong>Confirmar receita</strong>. Todos os ingredientes aparecem na tela.</p>
        <h2>3. Preencher cada ingrediente</h2>
        <p>Em cada cartão, informe o <strong>produto</strong> (nome comercial da embalagem), o <strong>fabricante</strong>, o <strong>lote do fabricante</strong> exatamente como está na embalagem, a <strong>validade</strong> e a <strong>quantidade usada</strong>. A data de fabricação é opcional.</p>
        <p>Usou dois lotes diferentes do mesmo ingrediente? Toque em <strong>Adicionar outro lote deste ingrediente</strong> e preencha o segundo registro. A soma aparece embaixo do cartão.</p>
        <p>Os dados são salvos sozinhos alguns segundos depois de digitar. Confira o aviso no rodapé: <strong>Salvo</strong>, <strong>Salvando…</strong>, <strong>Erro ao salvar</strong> ou <strong>Sem conexão</strong>.</p>
        <h2>4. Sem internet?</h2>
        <p>Não feche a tela. O que foi digitado fica guardado no aparelho e é enviado quando a internet voltar. Só é possível finalizar com tudo salvo.</p>
        <h2>5. Fechou a tela sem querer?</h2>
        <p>Abra a Rastreabilidade de novo. Na tela inicial aparece <strong>Continue de onde parou</strong> com o seu lote em aberto.</p>
        <h2>6. Finalizar</h2>
        <p>Toque em <strong>Finalizar lote</strong>, confira o resumo e confirme. Depois de finalizado, o lote não pode ser alterado pelo líder. Se houver erro, avise o Administrador: ele corrige com justificativa e tudo fica no histórico.</p>
        <h2>7. Consultar e imprimir</h2>
        <p>Em <strong>Rastreabilidade</strong> você pesquisa por número do lote produzido ou por lote do fabricante. Na página do lote há os botões para ver, baixar ou imprimir a ficha em PDF.</p>
      </div>
    </div>
  );
}
