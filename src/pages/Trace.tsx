import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Search } from 'lucide-react';
import { findLotsByNumber, getLot, lotHistory, traceMaterial, type TraceFilters } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateBR, formatDateTimeBR, formatQuantity, parseDateBR } from '../lib/format';
import { downloadText, toCsv } from '../lib/csv';
import { STATUS_LABEL, type TraceRow } from '../lib/types';
import { Alert, DateInput, Field, Loading, StatusBadge } from '../components/ui';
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

function ByMaterial() {
  const [form, setForm] = useState({ ingredient: '', product: '', manufacturer: '', manufacturerLot: '', from: '', to: '' });
  const [filters, setFilters] = useState<TraceFilters | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['trace-material', filters], queryFn: () => traceMaterial(filters!), enabled: !!filters });

  const grouped = useMemo(() => {
    const m = new Map<string, { head: TraceRow; rows: TraceRow[] }>();
    for (const r of q.data ?? []) {
      if (!m.has(r.lot_id)) m.set(r.lot_id, { head: r, rows: [] });
      m.get(r.lot_id)!.rows.push(r);
    }
    return [...m.values()];
  }, [q.data]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (![form.ingredient, form.product, form.manufacturer, form.manufacturerLot].some((v) => v.trim())) {
      setFormError('Preencha pelo menos um campo: ingrediente, produto, fabricante ou lote do fabricante.');
      return;
    }
    const dFrom = form.from ? parseDateBR(form.from) : null;
    const dTo = form.to ? parseDateBR(form.to) : null;
    if ((form.from && !dFrom) || (form.to && !dTo)) {
      setFormError('Data inválida. Use DD/MM/AAAA.');
      return;
    }
    setFilters({
      ingredient: form.ingredient.trim(),
      product: form.product.trim(),
      manufacturer: form.manufacturer.trim(),
      manufacturerLot: form.manufacturerLot.trim(),
      dateFrom: dFrom ?? undefined,
      dateTo: dTo ?? undefined,
    });
  };

  const exportCsv = () => {
    const csv = toCsv(
      ['Lote produzido', 'Data de produção', 'Status', 'Receita', 'Responsável', 'Ingrediente', 'Produto', 'Fabricante', 'Lote do fabricante', 'Fabricação', 'Validade', 'Quantidade', 'Unidade'],
      (q.data ?? []).map((r) => [r.lot_number, formatDateBR(r.production_date), STATUS_LABEL[r.status], r.recipe_name ?? '', r.created_by_name, r.ingredient_name, r.product_name,
        r.manufacturer_name ?? 'Não aplicável', r.manufacturer_lot ?? 'Não aplicável', formatDateBR(r.manufacturing_date), formatDateBR(r.expiration_date), formatQuantity(r.quantity), r.unit]),
    );
    downloadText(csv, 'RASTREABILIDADE_MATERIA_PRIMA.csv');
  };

  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div className="stack">
      <form className="card stack" onSubmit={submit}>
        <p className="muted small">Encontre todos os lotes da Sabor Purezza que usaram uma matéria-prima. Combine fabricante e lote do fabricante para diferenciar lotes com o mesmo número.</p>
        <div className="grid grid-4">
          <Field label="Ingrediente" htmlFor="m-ing"><input id="m-ing" className="input" value={form.ingredient} onChange={(e) => set('ingredient')(e.target.value)} placeholder="Ex.: farinha" /></Field>
          <Field label="Produto" htmlFor="m-prod"><input id="m-prod" className="input" value={form.product} onChange={(e) => set('product')(e.target.value)} /></Field>
          <Field label="Fabricante" htmlFor="m-mfr"><input id="m-mfr" className="input" value={form.manufacturer} onChange={(e) => set('manufacturer')(e.target.value)} /></Field>
          <Field label="Lote do fabricante" htmlFor="m-lot"><input id="m-lot" className="input" value={form.manufacturerLot} onChange={(e) => set('manufacturerLot')(e.target.value)} /></Field>
          <Field label="Produção a partir de" htmlFor="m-from"><DateInput id="m-from" value={form.from} onChange={set('from')} /></Field>
          <Field label="Produção até" htmlFor="m-to"><DateInput id="m-to" value={form.to} onChange={set('to')} /></Field>
        </div>
        {formError && <Alert kind="error">{formError}</Alert>}
        <div className="row">
          <button className="btn btn-primary btn-lg"><Search size={20} /> Pesquisar lotes afetados</button>
          {q.data && q.data.length > 0 && <button type="button" className="btn" onClick={exportCsv}><FileSpreadsheet size={18} /> Exportar CSV</button>}
        </div>
      </form>
      {q.isFetching && <Loading label="Pesquisando…" />}
      {q.error && <Alert kind="error">{errorMessage(q.error)}</Alert>}
      {q.data && !q.isFetching && (
        grouped.length === 0 ? (
          <Alert kind="info">Nenhum lote produzido usou matéria-prima com esses dados.</Alert>
        ) : (
          <div className="stack">
            <Alert kind="warn"><strong>{grouped.length} lote(s) produzido(s)</strong> usaram esta matéria-prima.{q.data.length >= 1000 && ' A lista mostra os primeiros 1.000 registros; refine os filtros.'}</Alert>
            {grouped.map(({ head, rows }) => (
              <div key={head.lot_id} className="card card-tight stack-sm">
                <div className="row-between">
                  <div className="row" style={{ gap: 8 }}>
                    <Link className="lot-no" to={`/lotes/${head.lot_id}`} style={{ fontSize: '1.15rem' }}>Lote {head.lot_number}</Link>
                    <StatusBadge status={head.status} />
                  </div>
                  <span className="muted small">{formatDateBR(head.production_date)} · {head.recipe_name ?? '—'} · {head.created_by_name}</span>
                </div>
                <div className="table-wrap">
                  <table className="table table-cards">
                    <thead><tr><th>Ingrediente</th><th>Produto</th><th>Fabricante</th><th>Lote do fabricante</th><th>Fabricação</th><th>Validade</th><th className="num">Quantidade</th></tr></thead>
                    <tbody>
                      {rows.map((r, i) => (
                        <tr key={i}>
                          <td data-label="Ingrediente">{r.ingredient_name}</td>
                          <td data-label="Produto">{r.product_name}</td>
                          <td data-label="Fabricante">{r.manufacturer_name ?? <em className="muted">Não aplicável</em>}</td>
                          <td data-label="Lote do fabricante"><strong>{r.manufacturer_lot ?? <em className="muted">Não aplicável</em>}</strong></td>
                          <td data-label="Fabricação">{formatDateBR(r.manufacturing_date) || '—'}</td>
                          <td data-label="Validade">{formatDateBR(r.expiration_date) || '—'}</td>
                          <td data-label="Quantidade" className="num nowrap">{formatQuantity(r.quantity)} {r.unit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )
      )}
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
        <button role="tab" aria-selected={tab === 'material'} onClick={() => setTab('material')}>Por matéria-prima / lote do fabricante</button>
      </div>
      {tab === 'lot' ? <ByLot /> : <ByMaterial />}
    </div>
  );
}
