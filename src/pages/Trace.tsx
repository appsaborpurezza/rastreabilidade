import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Search } from 'lucide-react';
import { findLotsByNumber, getLot, lotHistory, TRACE_PAGE, traceSearch, traceSearchAll, type TraceFilters } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateBR, formatDateTimeBR, formatQuantity, parseDateBR } from '../lib/format';
import { downloadText, toCsv } from '../lib/csv';
import { STATUS_LABEL, type TraceRow } from '../lib/types';
import { Alert, DateInput, Field, Loading, StatusBadge, useToast } from '../components/ui';
import { HistoryList, LotComposition, PdfButtons } from '../components/LotView';

function ByLot() {
  const [term, setTerm] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const matches = useQuery({ queryKey: ['trace-lot-search', submitted], queryFn: () => findLotsByNumber(submitted), enabled: !!submitted });
  const exact = matches.data?.length === 1 ? matches.data[0].id : matches.data?.find((m) => m.lot_number.toLowerCase() === submitted.toLowerCase())?.id;
  const lotId = chosen ?? exact ?? null;
  const lot = useQuery({ queryKey: ['lot', lotId], queryFn: () => getLot(lotId!), enabled: !!lotId });
  const hist = useQuery({ queryKey: ['lot-history', lotId], queryFn: () => lotHistory(lotId!), enabled: !!lotId });

  return (
    <div className="stack">
      <form className="card row" onSubmit={(e) => { e.preventDefault(); setChosen(null); setSubmitted(term.trim()); }}>
        <div style={{ flex: '1 1 260px' }}>
          <Field label="Número do lote produzido pela Sabor Purezza" htmlFor="t-lot">
            <input id="t-lot" className="input" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Ex.: 000125" inputMode="search" />
          </Field>
        </div>
        <button className="btn btn-primary btn-lg" style={{ alignSelf: 'flex-end' }} disabled={!term.trim()}><Search size={20} /> Consultar</button>
      </form>
      {matches.error && <Alert kind="error">{errorMessage(matches.error)}</Alert>}
      {submitted && matches.data?.length === 0 && <Alert kind="warn">Nenhum lote encontrado com “{submitted}”.</Alert>}
      {matches.data && matches.data.length > 1 && !lotId && (
        <div className="card stack-sm">
          <p>Foram encontrados {matches.data.length} lotes. Escolha um:</p>
          {matches.data.map((m) => (
            <button key={m.id} className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => setChosen(m.id)}>
              <span className="lot-no">{m.lot_number}</span> · {m.recipe_name_snapshot ?? '—'} · {formatDateBR(m.production_date)} · {STATUS_LABEL[m.status]}
            </button>
          ))}
        </div>
      )}
      {lotId && lot.isLoading && <Loading />}
      {lot.data && (
        <div className="stack">
          <div className="card stack">
            <div className="row-between">
              <div>
                <div className="row" style={{ gap: 8 }}>
                  <h2 className="lot-no" style={{ fontSize: '1.4rem' }}>Lote {lot.data.lot_number}</h2>
                  <StatusBadge status={lot.data.status} />
                  {lot.data.correction_count > 0 && <span className="badge badge-warn">Com correções</span>}
                </div>
                <div className="lot-meta">
                  <span>Receita: <strong>{lot.data.recipe_name_snapshot ?? '—'}</strong></span>
                  <span>Produção: {formatDateTimeBR(lot.data.created_at)}</span>
                  <span>Responsável: {lot.data.created_by_name}</span>
                  {lot.data.produced_quantity && <span>Produzido: {formatQuantity(lot.data.produced_quantity)} {lot.data.produced_unit}</span>}
                </div>
              </div>
              <PdfButtons lot={lot.data} history={hist.data ?? []} />
            </div>
          </div>
          <LotComposition lot={lot.data} />
          <section className="stack-sm">
            <h3>Histórico de correções e eventos</h3>
            <HistoryList items={hist.data ?? []} />
          </section>
          <Link to={`/lotes/${lot.data.id}`}>Abrir página do lote</Link>
        </div>
      )}
    </div>
  );
}

const MATERIAL_EMPTY = { recipe: '', itemType: '' as '' | 'INGREDIENTE' | 'EMBALAGEM', ingredient: '', product: '', manufacturer: '', manufacturerLot: '', spiritLot: '', supplier: '', invoice: '', from: '', to: '' };

function traceCsv(rows: TraceRow[]) {
  return toCsv(
    ['Lote produzido', 'Data de produção', 'Status', 'Receita', 'Responsável', 'Massadas', 'Tipo', 'Ingrediente / embalagem', 'Produto', 'Fabricante', 'Lote do fabricante',
      'Fabricação', 'Validade', 'Quantidade', 'Unidade', 'Observação', 'Lote interno aguardente', 'Fornecedor', 'Nota fiscal', 'Tonel'],
    rows.map((r) => [r.lot_number, formatDateBR(r.production_date), STATUS_LABEL[r.status], r.recipe_name ?? '', r.created_by_name, String(r.batch_count ?? 1),
      r.is_packaging ? 'Embalagem' : 'Ingrediente', r.ingredient_name, r.product_name,
      r.manufacturer_name ?? 'Não informado', r.manufacturer_lot ?? 'Não informado', formatDateBR(r.manufacturing_date), formatDateBR(r.expiration_date),
      r.quantity == null ? '' : formatQuantity(r.quantity), r.unit ?? '', r.record_notes ?? '', r.internal_lot ?? '', r.supplier_name ?? '', r.invoice_number ?? '', r.barrel_id ?? '']),
  );
}

/** Lista de lotes afetados, agrupada por lote produzido. */
export function TraceResults({ filters, emptyText }: { filters: TraceFilters; emptyText: string }) {
  const toast = useToast();
  const [exporting, setExporting] = useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['trace-search', filters],
    queryFn: ({ pageParam }) => traceSearch(filters, TRACE_PAGE, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.rows.length, 0);
      return loaded < last.totalRows && last.rows.length > 0 ? loaded : undefined;
    },
  });
  const rows = useMemo(() => (q.data?.pages ?? []).flatMap((p) => p.rows), [q.data]);
  const totalRows = q.data?.pages[0]?.totalRows ?? 0;
  const totalLots = q.data?.pages[0]?.totalLots ?? 0;
  const grouped = useMemo(() => {
    const m = new Map<string, { head: TraceRow; rows: TraceRow[] }>();
    for (const r of rows) {
      if (!m.has(r.lot_id)) m.set(r.lot_id, { head: r, rows: [] });
      m.get(r.lot_id)!.rows.push(r);
    }
    return [...m.values()];
  }, [rows]);
  const complete = rows.length >= totalRows;

  const exportCsv = async () => {
    setExporting('Preparando…');
    try {
      const all = await traceSearchAll(filters, (n, t) => setExporting(`Exportando ${n} de ${t} registros…`));
      if (all.rows.length < all.totalRows) throw new Error('A exportação não trouxe todos os registros. Tente novamente.');
      downloadText(traceCsv(all.rows), 'RASTREABILIDADE_MATERIA_PRIMA.csv');
      toast(`CSV completo: ${all.totalLots} lote(s), ${all.rows.length} registro(s).`);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setExporting(null);
    }
  };

  if (q.isLoading) return <Loading label="Pesquisando…" />;
  if (q.error) return <Alert kind="error">{errorMessage(q.error)}</Alert>;
  if (totalRows === 0) return <Alert kind="info">{emptyText}</Alert>;
  return (
    <div className="stack">
      <div className="row-between">
        <Alert kind="warn">
          <strong>{totalLots} lote(s) produzido(s)</strong> usaram esta matéria-prima ({totalRows} registro(s)).
          {!complete && ` Mostrando ${rows.length} de ${totalRows} registros: carregue o restante ou exporte o CSV completo.`}
        </Alert>
        <button type="button" className="btn" onClick={exportCsv} disabled={!!exporting}>
          <FileSpreadsheet size={18} /> {exporting ?? 'Exportar CSV completo'}
        </button>
      </div>
      {grouped.map(({ head, rows: rs }) => (
        <div key={head.lot_id} className="card card-tight stack-sm">
          <div className="row-between">
            <div className="row" style={{ gap: 8 }}>
              <Link className="lot-no" to={`/lotes/${head.lot_id}`} style={{ fontSize: '1.15rem' }}>Lote {head.lot_number}</Link>
              <StatusBadge status={head.status} />
            </div>
            <span className="muted small">{formatDateBR(head.production_date)} · {head.recipe_name ?? '—'} · {head.batch_count ?? 1} massada(s) · {head.created_by_name}</span>
          </div>
          <div className="table-wrap">
            <table className="table table-cards">
              <thead><tr><th>Ingrediente / embalagem</th><th>Produto</th><th>Fabricante</th><th>Lote do fabricante</th><th>Lote interno / fornecedor / NF</th><th>Validade</th><th className="num">Quantidade</th></tr></thead>
              <tbody>
                {rs.map((r, i) => (
                  <tr key={i}>
                    <td data-label="Ingrediente">{r.ingredient_name}{r.is_packaging && <> <span className="badge pack-badge">Embalagem</span></>}</td>
                    <td data-label="Produto">{r.product_name}</td>
                    <td data-label="Fabricante">{r.manufacturer_name ?? <em className="muted">Não informado</em>}</td>
                    <td data-label="Lote do fabricante"><strong>{r.manufacturer_lot ?? <em className="muted">Não informado</em>}</strong></td>
                    <td data-label="Lote interno / fornecedor / NF">{r.internal_lot ? <><strong>{r.internal_lot}</strong> · {r.supplier_name} · NF {r.invoice_number}</> : '—'}</td>
                    <td data-label="Validade">{formatDateBR(r.expiration_date) || (r.internal_lot ? 'Não informada' : '—')}</td>
                    <td data-label="Quantidade" className="num nowrap">{r.quantity == null ? '—' : `${formatQuantity(r.quantity)} ${r.unit ?? ''}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      {!complete && (
        <button type="button" className="btn btn-lg" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
          {q.isFetchingNextPage ? 'Carregando…' : `Carregar mais (${totalRows - rows.length} restantes)`}
        </button>
      )}
    </div>
  );
}

function ByMaterial() {
  const [form, setForm] = useState(MATERIAL_EMPTY);
  const [filters, setFilters] = useState<TraceFilters | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (![form.recipe, form.itemType, form.ingredient, form.product, form.manufacturer, form.manufacturerLot, form.spiritLot, form.supplier, form.invoice].some((v) => v.trim())) {
      setFormError('Preencha pelo menos um campo além do período.');
      return;
    }
    const dFrom = form.from ? parseDateBR(form.from) : null;
    const dTo = form.to ? parseDateBR(form.to) : null;
    if ((form.from && !dFrom) || (form.to && !dTo)) {
      setFormError('Data inválida. Use DD/MM/AAAA.');
      return;
    }
    setFilters({
      recipe: form.recipe.trim(),
      itemType: form.itemType,
      ingredient: form.ingredient.trim(),
      product: form.product.trim(),
      manufacturer: form.manufacturer.trim(),
      manufacturerLot: form.manufacturerLot.trim(),
      spiritLot: form.spiritLot.trim(),
      supplier: form.supplier.trim(),
      invoice: form.invoice.trim(),
      dateFrom: dFrom ?? undefined,
      dateTo: dTo ?? undefined,
    });
  };

  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div className="stack">
      <form className="card stack" onSubmit={submit}>
        <p className="muted small">Encontre todos os lotes da Sabor Purezza que usaram uma matéria-prima ou embalagem. A pesquisa ignora acentos e maiúsculas. Combine fabricante e lote do fabricante para diferenciar lotes com o mesmo número.</p>
        <div className="grid grid-4">
          <Field label="Receita" htmlFor="m-rec"><input id="m-rec" className="input" value={form.recipe} onChange={(e) => set('recipe')(e.target.value)} /></Field>
          <Field label="Tipo de item" htmlFor="m-type">
            <select id="m-type" className="input" value={form.itemType} onChange={(e) => set('itemType')(e.target.value)}>
              <option value="">Ingredientes e embalagens</option>
              <option value="INGREDIENTE">Somente ingredientes</option>
              <option value="EMBALAGEM">Somente embalagens</option>
            </select>
          </Field>
          <Field label="Ingrediente ou embalagem" htmlFor="m-ing"><input id="m-ing" className="input" value={form.ingredient} onChange={(e) => set('ingredient')(e.target.value)} placeholder="Ex.: farinha" /></Field>
          <Field label="Produto" htmlFor="m-prod"><input id="m-prod" className="input" value={form.product} onChange={(e) => set('product')(e.target.value)} /></Field>
          <Field label="Fabricante" htmlFor="m-mfr"><input id="m-mfr" className="input" value={form.manufacturer} onChange={(e) => set('manufacturer')(e.target.value)} /></Field>
          <Field label="Lote do fabricante / da embalagem" htmlFor="m-lot"><input id="m-lot" className="input" value={form.manufacturerLot} onChange={(e) => set('manufacturerLot')(e.target.value)} /></Field>
          <Field label="Lote interno da aguardente" htmlFor="m-ag"><input id="m-ag" className="input" value={form.spiritLot} onChange={(e) => set('spiritLot')(e.target.value)} placeholder="Ex.: AG-000001" /></Field>
          <Field label="Fornecedor" htmlFor="m-sup"><input id="m-sup" className="input" value={form.supplier} onChange={(e) => set('supplier')(e.target.value)} /></Field>
          <Field label="Nota fiscal" htmlFor="m-nf"><input id="m-nf" className="input" value={form.invoice} onChange={(e) => set('invoice')(e.target.value)} /></Field>
          <Field label="Produção a partir de" htmlFor="m-from"><DateInput id="m-from" value={form.from} onChange={set('from')} /></Field>
          <Field label="Produção até" htmlFor="m-to"><DateInput id="m-to" value={form.to} onChange={set('to')} /></Field>
        </div>
        {formError && <Alert kind="error">{formError}</Alert>}
        <div className="row">
          <button className="btn btn-primary btn-lg"><Search size={20} /> Pesquisar lotes afetados</button>
          <button type="button" className="btn btn-ghost" onClick={() => { setForm(MATERIAL_EMPTY); setFilters(null); }}>Limpar</button>
        </div>
      </form>
      {filters && <TraceResults filters={filters} emptyText="Nenhum lote produzido usou matéria-prima com esses dados." />}
    </div>
  );
}

export default function TracePage() {
  const [tab, setTab] = useState<'lot' | 'material'>('lot');
  return (
    <div className="page">
      <div className="page-head"><h1>Rastreabilidade</h1></div>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'lot'} onClick={() => setTab('lot')}>Por lote produzido</button>
        <button role="tab" aria-selected={tab === 'material'} onClick={() => setTab('material')}>Por matéria-prima, embalagem, aguardente, fornecedor ou NF</button>
      </div>
      {tab === 'lot' ? <ByLot /> : <ByMaterial />}
    </div>
  );
}
