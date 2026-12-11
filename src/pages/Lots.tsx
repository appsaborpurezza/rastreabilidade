import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Eraser, FileSpreadsheet, PlusCircle } from 'lucide-react';
import { listLots, listLotsForExport, listRecipes, listResponsibles, type LotFilters } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { addDaysISO, firstDayOfMonthISO, formatDateBR, formatDateTimeBR, formatQuantity, parseDateBR, todayISO } from '../lib/format';
import { toCsv, downloadText } from '../lib/csv';
import { STATUS_LABEL, type LotStatus } from '../lib/types';
import { Alert, DateInput, Field, StatusBadge, useDebounced, useToast } from '../components/ui';

const PAGE = 20;
type Period = 'today' | '7d' | 'month' | 'custom' | 'all';

export default function LotsPage() {
  const toast = useToast();
  const [lotNumber, setLotNumber] = useState('');
  const [recipeId, setRecipeId] = useState('');
  const [userId, setUserId] = useState('');
  const [status, setStatus] = useState<LotStatus | ''>('');
  const [period, setPeriod] = useState<Period>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const lotDeb = useDebounced(lotNumber, 400);

  const today = todayISO();
  let dateFrom: string | undefined;
  let dateTo: string | undefined;
  if (period === 'today') dateFrom = dateTo = today;
  if (period === '7d') { dateFrom = addDaysISO(today, -6); dateTo = today; }
  if (period === 'month') { dateFrom = firstDayOfMonthISO(today); dateTo = today; }
  if (period === 'custom') { dateFrom = parseDateBR(from) ?? undefined; dateTo = parseDateBR(to) ?? undefined; }
  const customInvalid = period === 'custom' && ((from && !parseDateBR(from)) || (to && !parseDateBR(to)));

  const filters: LotFilters = { lotNumber: lotDeb, recipeId, userId, status, dateFrom, dateTo };
  const recipes = useQuery({ queryKey: ['recipes'], queryFn: listRecipes, staleTime: 5 * 60_000 });
  const users = useQuery({ queryKey: ['responsibles'], queryFn: listResponsibles, staleTime: 5 * 60_000 });
  const q = useQuery({
    queryKey: ['lots', filters, page],
    queryFn: () => listLots(filters, page, PAGE),
    placeholderData: keepPreviousData,
    enabled: !customInvalid,
  });

  const setF = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(0); };
  const clear = () => { setLotNumber(''); setRecipeId(''); setUserId(''); setStatus(''); setPeriod('all'); setFrom(''); setTo(''); setPage(0); };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const rows = await listLotsForExport(filters);
      const csv = toCsv(
        ['Lote', 'Receita', 'Data de produção', 'Início', 'Responsável', 'Massadas', 'Produção prevista (kg)', 'Quantidade produzida', 'Unidade', 'Validade', 'Status', 'Finalizado em', 'Correções'],
        rows.map((r) => [r.lot_number, r.recipe_name_snapshot ?? '', formatDateBR(r.production_date), formatDateTimeBR(r.created_at), r.created_by_name, r.batch_count ?? 1,
          r.planned_production_kg ? formatQuantity(r.planned_production_kg) : '',
          r.produced_quantity ? formatQuantity(r.produced_quantity) : '', r.produced_unit ?? '', formatDateBR(r.expiration_date), STATUS_LABEL[r.status], formatDateTimeBR(r.finalized_at), r.correction_count]),
      );
      downloadText(csv, `LOTES_${today}.csv`);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setExporting(false);
    }
  };

  const total = q.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <div className="page stack">
      <div className="page-head">
        <h1>Lotes registrados</h1>
        <div className="row">
          <button className="btn" onClick={exportCsv} disabled={exporting || !total}><FileSpreadsheet size={18} /> {exporting ? 'Gerando…' : 'Exportar CSV (Excel)'}</button>
          <Link to="/novo-lote" className="btn btn-primary"><PlusCircle size={18} /> Novo lote</Link>
        </div>
      </div>

      <div className="card stack">
        <div className="grid grid-4">
          <Field label="Número do lote" htmlFor="f-lot">
            <input id="f-lot" className="input" inputMode="search" value={lotNumber} onChange={(e) => setF(setLotNumber)(e.target.value)} placeholder="Ex.: 125" />
          </Field>
          <Field label="Receita" htmlFor="f-rec">
            <select id="f-rec" className="select" value={recipeId} onChange={(e) => setF(setRecipeId)(e.target.value)}>
              <option value="">Todas</option>
              {recipes.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <Field label="Responsável" htmlFor="f-user">
            <select id="f-user" className="select" value={userId} onChange={(e) => setF(setUserId)(e.target.value)}>
              <option value="">Todos</option>
              {users.data?.map((u) => <option key={u.user_id} value={u.user_id}>{u.full_name}</option>)}
            </select>
          </Field>
          <Field label="Status" htmlFor="f-st">
            <select id="f-st" className="select" value={status} onChange={(e) => setF(setStatus)(e.target.value as LotStatus | '')}>
              <option value="">Todos</option>
              <option value="EM_ABERTO">Em aberto</option>
              <option value="CONCLUIDO">Concluído</option>
              <option value="CANCELADO">Cancelado</option>
            </select>
          </Field>
        </div>
        <div className="row-between">
          <div className="chips" role="group" aria-label="Período">
            {([['all', 'Todos'], ['today', 'Hoje'], ['7d', 'Últimos 7 dias'], ['month', 'Este mês'], ['custom', 'Período personalizado']] as [Period, string][]).map(([k, l]) => (
              <button key={k} type="button" className="chip" aria-pressed={period === k} onClick={() => setF(setPeriod)(k)}>{l}</button>
            ))}
          </div>
          <button type="button" className="btn btn-ghost" onClick={clear}><Eraser size={18} /> Limpar filtros</button>
        </div>
        {period === 'custom' && (
          <div className="grid grid-4">
            <Field label="Data inicial" htmlFor="f-from"><DateInput id="f-from" value={from} onChange={setF(setFrom)} invalid={!!from && !parseDateBR(from)} /></Field>
            <Field label="Data final" htmlFor="f-to"><DateInput id="f-to" value={to} onChange={setF(setTo)} invalid={!!to && !parseDateBR(to)} /></Field>
          </div>
        )}
      </div>

      {q.error && <Alert kind="error">{errorMessage(q.error)}</Alert>}
      <div className="table-wrap" aria-busy={q.isFetching}>
        <table className="table table-cards">
          <thead>
            <tr><th>Lote</th><th>Receita</th><th>Data da produção</th><th>Responsável</th><th className="num">Massadas</th><th className="num">Qtd. produzida</th><th>Validade</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {q.data?.rows.map((r) => (
              <tr key={r.id}>
                <td data-label="Lote"><Link className="lot-no" to={`/lotes/${r.id}`}>{r.lot_number}</Link></td>
                <td data-label="Receita">{r.recipe_name_snapshot ?? <span className="muted">a escolher</span>}</td>
                <td data-label="Data">{formatDateTimeBR(r.created_at)}</td>
                <td data-label="Responsável">{r.created_by_name}</td>
                <td data-label="Massadas" className="num">{r.batch_count ?? 1}</td>
                <td data-label="Qtd. produzida" className="num">{r.produced_quantity ? `${formatQuantity(r.produced_quantity)} ${r.produced_unit}` : '—'}</td>
                <td data-label="Validade">{formatDateBR(r.expiration_date) || '—'}</td>
                <td data-label="Status">
                  <StatusBadge status={r.status} />
                  {r.correction_count > 0 && <span className="badge badge-warn" style={{ marginLeft: 4 }}>Corrigido</span>}
                </td>
                <td className="actions"><Link className="btn" to={`/lotes/${r.id}`}>{r.status === 'EM_ABERTO' ? 'Abrir' : 'Detalhes'}</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
        {q.data && q.data.rows.length === 0 && <div className="empty">Nenhum lote encontrado com esses filtros.</div>}
        {q.isLoading && <div className="empty">Carregando…</div>}
      </div>
      <div className="pager">
        <span className="muted small">{total} lote(s) · página {page + 1} de {pages}</span>
        <div className="row">
          <button className="btn" disabled={page === 0} onClick={() => setPage((p) => p - 1)}><ChevronLeft size={18} /> Anterior</button>
          <button className="btn" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Próxima <ChevronRight size={18} /></button>
        </div>
      </div>
    </div>
  );
}
