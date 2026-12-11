// Recebimento de aguardente: lista, cadastro/edição, detalhe, liberação e etiqueta do tonel.
// Sem estoque, saldo ou movimentação: apenas a identificação de cada recebimento para a rastreabilidade.
import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CheckCircle2, ChevronLeft, ChevronRight, Pencil, PlusCircle, Printer, Search, Tag } from 'lucide-react';
import {
  getSettings,
  getSpiritReceipt,
  searchSpiritReceipts,
  setSpiritRelease,
  spiritHistory,
  suggestions,
  createSpiritReceipt,
  updateSpiritReceipt,
  type SuggestField,
} from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateBR, formatDateTimeBR, formatLotNumber, formatQuantity } from '../lib/format';
import { RELEASE_LABEL, type ReleaseStatus, type SpiritReceipt } from '../lib/types';
import { fromReceipt, validateSpiritForm, type FormErrors, type FormState } from '../lib/spiritValidation';
import { useAuth } from '../auth/AuthProvider';
import { Alert, DateInput, Field, Loading, Modal, SuggestInput, useDebounced, useToast } from '../components/ui';
import { ReleaseBadge, SpiritInfo } from '../components/SpiritFields';
import { HistoryList } from '../components/LotView';
import { TraceResults } from './Trace';

const PAGE = 30;
const SPIRIT_ACTIONS: Record<string, string> = {
  CRIADO: 'Recebimento registrado',
  ALTERADO: 'Recebimento alterado',
  SITUACAO_LIBERADO: 'Recebimento liberado',
  SITUACAO_BLOQUEADO: 'Recebimento bloqueado',
  SITUACAO_PENDENTE: 'Recebimento voltou para pendente',
};

async function printLabel(r: SpiritReceipt, toast: ReturnType<typeof useToast>) {
  try {
    const { spiritLabelAction } = await import('../lib/labelPdf');
    await spiritLabelAction(r, 'print');
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}

// ---------------- Lista ----------------
export default function SpiritsPage() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ReleaseStatus | ''>('');
  const [page, setPage] = useState(0);
  const dq = useDebounced(q, 300);
  const list = useQuery({
    queryKey: ['spirits', dq, status, page],
    queryFn: () => searchSpiritReceipts(dq, status, false, PAGE, page * PAGE),
    placeholderData: keepPreviousData,
  });
  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <div className="page stack">
      <div className="page-head">
        <h1>Aguardente</h1>
        <Link to="/aguardente/novo" className="btn btn-primary btn-lg"><PlusCircle size={20} /> Registrar recebimento</Link>
      </div>
      <div className="card stack">
        <div className="input-icon">
          <Search size={18} aria-hidden />
          <input
            className="input"
            aria-label="Pesquisar recebimentos"
            value={q}
            autoComplete="off"
            placeholder="Pesquisar por AG, tonel, fabricante, fornecedor ou nota fiscal"
            onChange={(e) => { setQ(e.target.value); setPage(0); }}
          />
        </div>
        <div className="chips" role="group" aria-label="Situação">
          {([['', 'Todos'], ['PENDENTE', 'Pendentes'], ['LIBERADO', 'Liberados'], ['BLOQUEADO', 'Bloqueados']] as [ReleaseStatus | '', string][]).map(([k, l]) => (
            <button key={k || 'all'} type="button" className="chip" aria-pressed={status === k} onClick={() => { setStatus(k); setPage(0); }}>{l}</button>
          ))}
        </div>
      </div>
      {list.error && <Alert kind="error">{errorMessage(list.error)}</Alert>}
      {list.isLoading && <Loading />}
      {list.data && list.data.rows.length === 0 && (
        <div className="card empty">Nenhum recebimento encontrado{dq ? ` para “${dq}”` : ''}.</div>
      )}
      <div className="stack-sm">
        {list.data?.rows.map(({ receipt: r, used_in_lots }) => (
          <Link key={r.id} to={`/aguardente/${r.id}`} className="card card-tight spirit-row">
            <div className="row-between">
              <span className="lot-no" style={{ fontSize: '1.25rem' }}>{r.internal_lot}</span>
              <ReleaseBadge status={r.release_status} />
            </div>
            <div><strong>Tonel {r.barrel_id}</strong> · {r.product_name} · {formatQuantity(r.quantity_liters)} L</div>
            <div className="muted small">
              {r.manufacturer_name} · {r.supplier_name} · NF {r.invoice_number} · recebido em {formatDateBR(r.received_date)}
              {r.expiration_date ? ` · validade ${formatDateBR(r.expiration_date)}` : ''} · usado em {used_in_lots} lote(s)
            </div>
          </Link>
        ))}
      </div>
      {total > PAGE && (
        <div className="pager">
          <button className="btn" disabled={page === 0} onClick={() => setPage((p) => p - 1)}><ChevronLeft size={18} /> Anterior</button>
          <span>Página {page + 1} de {pages} · {total} recebimento(s)</span>
          <button className="btn" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Próxima <ChevronRight size={18} /></button>
        </div>
      )}
    </div>
  );
}

// ---------------- Formulário ----------------
function useSuggest(field: SuggestField, enabled: boolean) {
  return useQuery({ queryKey: ['suggest', field], queryFn: () => suggestions(field, null, ''), enabled, staleTime: 5 * 60_000 }).data ?? [];
}

const REQ_KEY = 'sp-rast-ag-request';

export function SpiritFormPage() {
  const { id } = useParams();
  const editing = !!id;
  const existing = useQuery({ queryKey: ['spirit', id], queryFn: () => getSpiritReceipt(id!), enabled: editing });
  if (editing && existing.isLoading) return <Loading />;
  if (editing && existing.error) return <div className="page"><Alert kind="error">{errorMessage(existing.error)}</Alert></div>;
  return <SpiritForm key={id ?? 'novo'} receipt={existing.data ?? null} />;
}

function SpiritForm({ receipt }: { receipt: SpiritReceipt | null }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const [f, setF] = useState<FormState>(() => fromReceipt(receipt));
  const [errors, setErrors] = useState<FormErrors>({});
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const settings = useQuery({ queryKey: ['settings'], queryFn: getSettings, enabled: !receipt });
  const prod = useSuggest('spirit_product', true);
  const mfr = useSuggest('spirit_manufacturer', true);
  const sup = useSuggest('spirit_supplier', true);
  const set = (k: keyof FormState) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const missing = !f.manufacturer_lot.trim() || !f.manufacturing_date.trim() || !f.expiration_date.trim();

  const submit = async () => {
    if (inFlight.current) return;
    const { errors: errs, payload } = validateSpiritForm(f);
    setErrors(errs);
    if (!payload) {
      setError('Confira os campos destacados.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      let saved: SpiritReceipt;
      if (receipt) {
        const { release_status: _ignored, ...data } = payload;
        void _ignored;
        saved = await updateSpiritReceipt(receipt.id, receipt.version, data, reason.trim() || null);
        toast(`Recebimento ${saved.internal_lot} atualizado.`);
      } else {
        // O identificador da requisição evita duplicar o recebimento em duplo clique ou nova tentativa.
        let requestId = sessionStorage.getItem(REQ_KEY);
        if (!requestId) {
          requestId = crypto.randomUUID();
          sessionStorage.setItem(REQ_KEY, requestId);
        }
        saved = await createSpiritReceipt(requestId, isAdmin ? payload : { ...payload, release_status: 'PENDENTE' });
        sessionStorage.removeItem(REQ_KEY);
        toast(`Recebimento registrado: lote interno ${saved.internal_lot}.`);
      }
      qc.invalidateQueries({ queryKey: ['spirits'] });
      qc.invalidateQueries({ queryKey: ['spirit-selectable'] });
      qc.invalidateQueries({ queryKey: ['spirit', saved.id] });
      nav(`/aguardente/${saved.id}`, { replace: true });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
      inFlight.current = false;
    }
  };

  const err = (k: keyof FormState) => errors[k];
  const s = settings.data;
  return (
    <div className="page stack" style={{ maxWidth: 860 }}>
      <div className="page-head">
        <h1>{receipt ? `Editar recebimento ${receipt.internal_lot}` : 'Registrar recebimento de aguardente'}</h1>
        <Link to={receipt ? `/aguardente/${receipt.id}` : '/aguardente'} className="btn btn-ghost"><ChevronLeft size={18} /> Voltar</Link>
      </div>
      {!receipt && s && (
        <Alert kind="info">
          O lote interno será gerado automaticamente ao salvar (próximo: <strong>{formatLotNumber(s.spirit_prefix, s.spirit_next_number, s.spirit_padding)}</strong>).
        </Alert>
      )}
      <form className="card stack" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h2>Recebimento</h2>
        <div className="grid grid-2">
          <Field label="Tonel" required htmlFor="ag-barrel" error={err('barrel_id')} hint="Identificação escrita no tonel.">
            <input id="ag-barrel" className="input" maxLength={60} value={f.barrel_id} onChange={(e) => set('barrel_id')(e.target.value)} aria-invalid={!!err('barrel_id') || undefined} />
          </Field>
          <Field label="Quantidade recebida (litros)" required htmlFor="ag-qty" error={err('quantity_liters')}>
            <input id="ag-qty" className="input" inputMode="decimal" placeholder="0,000" value={f.quantity_liters} onChange={(e) => set('quantity_liters')(e.target.value.replace(/[^\d.,]/g, ''))} aria-invalid={!!err('quantity_liters') || undefined} />
          </Field>
          <Field label="Data de recebimento" required htmlFor="ag-received" error={err('received_date')}>
            <DateInput id="ag-received" value={f.received_date} onChange={set('received_date')} invalid={!!err('received_date')} />
          </Field>
          <Field label="Nota fiscal" required htmlFor="ag-nf" error={err('invoice_number')}>
            <input id="ag-nf" className="input" maxLength={60} value={f.invoice_number} onChange={(e) => set('invoice_number')(e.target.value)} aria-invalid={!!err('invoice_number') || undefined} />
          </Field>
          <Field label="Fornecedor" required htmlFor="ag-sup" error={err('supplier_name')}>
            <SuggestInput id="ag-sup" value={f.supplier_name} onChange={set('supplier_name')} options={sup} invalid={!!err('supplier_name')} />
          </Field>
          <Field label="Fabricante" required htmlFor="ag-mfr" error={err('manufacturer_name')}>
            <SuggestInput id="ag-mfr" value={f.manufacturer_name} onChange={set('manufacturer_name')} options={mfr} invalid={!!err('manufacturer_name')} />
          </Field>
          <Field label="Produto" required htmlFor="ag-prod" error={err('product_name')}>
            <SuggestInput id="ag-prod" value={f.product_name} onChange={set('product_name')} options={prod} invalid={!!err('product_name')} />
          </Field>
        </div>

        <h2>Dados do fabricante (quando constarem no tonel ou na nota)</h2>
        <p className="muted small">Não invente datas. Se algum dado não existir, deixe em branco e explique abaixo.</p>
        <div className="grid grid-3">
          <Field label="Lote do fabricante" htmlFor="ag-lot">
            <input id="ag-lot" className="input" maxLength={80} value={f.manufacturer_lot} onChange={(e) => set('manufacturer_lot')(e.target.value)} />
          </Field>
          <Field label="Fabricação" htmlFor="ag-mfg" error={err('manufacturing_date')}>
            <DateInput id="ag-mfg" value={f.manufacturing_date} onChange={set('manufacturing_date')} invalid={!!err('manufacturing_date')} />
          </Field>
          <Field label="Validade" htmlFor="ag-exp" error={err('expiration_date')}>
            <DateInput id="ag-exp" value={f.expiration_date} onChange={set('expiration_date')} invalid={!!err('expiration_date')} />
          </Field>
        </div>
        {missing && (
          <Field label="Justificativa da ausência de informação" required htmlFor="ag-just" error={err('missing_info_justification')}>
            <textarea id="ag-just" className="textarea" maxLength={500} value={f.missing_info_justification} placeholder="Ex.: o fabricante não informa validade no tonel nem na nota." onChange={(e) => set('missing_info_justification')(e.target.value)} aria-invalid={!!err('missing_info_justification') || undefined} />
          </Field>
        )}
        <Field label="Observações (opcional)" htmlFor="ag-notes">
          <textarea id="ag-notes" className="textarea" maxLength={500} value={f.notes} onChange={(e) => set('notes')(e.target.value)} />
        </Field>

        {!receipt && isAdmin && (
          <Field label="Situação de liberação" htmlFor="ag-status">
            <select id="ag-status" className="select" value={f.release_status} onChange={(e) => set('release_status')(e.target.value)}>
              <option value="PENDENTE">Pendente (liberar depois)</option>
              <option value="LIBERADO">Liberado para uso</option>
            </select>
          </Field>
        )}
        {!receipt && !isAdmin && <Alert kind="info">O recebimento fica <strong>pendente</strong> até o Administrador liberar. Só lotes internos liberados aparecem na produção.</Alert>}
        {receipt && isAdmin && (
          <Field label="Justificativa da alteração" htmlFor="ag-reason" hint="Obrigatória quando o recebimento já foi usado em lotes.">
            <textarea id="ag-reason" className="textarea" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
          <CheckCircle2 size={20} /> {busy ? 'Salvando…' : receipt ? 'Salvar alterações' : 'Registrar recebimento'}
        </button>
      </form>
    </div>
  );
}

// ---------------- Detalhe ----------------
function ReleaseDialog({ r, to, onClose, onDone }: { r: SpiritReceipt; to: ReleaseStatus; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needs = to === 'BLOQUEADO';
  const go = async () => {
    if (needs && reason.trim().length < 5) return setError('Informe o motivo do bloqueio (mínimo de 5 caracteres).');
    setBusy(true);
    setError(null);
    try {
      await setSpiritRelease(r.id, to, reason.trim() || null);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      title={to === 'LIBERADO' ? `Liberar ${r.internal_lot}` : to === 'BLOQUEADO' ? `Bloquear ${r.internal_lot}` : `Voltar ${r.internal_lot} para pendente`}
      onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className={`btn ${to === 'BLOQUEADO' ? 'btn-danger' : 'btn-primary'}`} disabled={busy} onClick={go}>{busy ? 'Salvando…' : 'Confirmar'}</button></>}
    >
      <div className="stack">
        {to === 'LIBERADO' && <p>Depois de liberado, o lote interno aparece para os líderes na produção.</p>}
        {to === 'BLOQUEADO' && <p>Bloqueado, o lote interno não pode ser escolhido na produção e os lotes em aberto que o usam não podem ser finalizados.</p>}
        <Field label={needs ? 'Motivo' : 'Observação (opcional)'} required={needs} htmlFor="rel-reason">
          <textarea id="rel-reason" className="textarea" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

export function SpiritDetailPage() {
  const { id } = useParams();
  const toast = useToast();
  const qc = useQueryClient();
  const { isAdmin, session } = useAuth();
  const [release, setRelease] = useState<ReleaseStatus | null>(null);
  const q = useQuery({ queryKey: ['spirit', id], queryFn: () => getSpiritReceipt(id!) });
  const hist = useQuery({ queryKey: ['spirit-history', id], queryFn: () => spiritHistory(id!), enabled: isAdmin });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <div className="page"><Alert kind="error">{errorMessage(q.error)}</Alert></div>;
  const r = q.data;
  const canEdit = isAdmin || (r.created_by === session?.user.id && r.release_status === 'PENDENTE');

  const done = () => {
    setRelease(null);
    qc.invalidateQueries({ queryKey: ['spirit', id] });
    qc.invalidateQueries({ queryKey: ['spirit-history', id] });
    qc.invalidateQueries({ queryKey: ['spirits'] });
    qc.invalidateQueries({ queryKey: ['spirit-selectable'] });
    toast('Situação atualizada.');
  };

  return (
    <div className="page stack">
      <div className="page-head">
        <h1>Aguardente {r.internal_lot}</h1>
        <Link to="/aguardente" className="btn btn-ghost"><ChevronLeft size={18} /> Recebimentos</Link>
      </div>
      <div className="card stack">
        <SpiritInfo r={r} />
        <div className="muted small">
          Fornecedor {r.supplier_name} · registrado por {r.created_by_name} em {formatDateTimeBR(r.created_at)}
          {r.released_at ? ` · situação definida por ${r.released_by_name ?? '—'} em ${formatDateTimeBR(r.released_at)}` : ''}
        </div>
        {r.missing_info_justification && <Alert kind="info">Ausência de informação: {r.missing_info_justification}</Alert>}
        {r.release_reason && <Alert kind={r.release_status === 'BLOQUEADO' ? 'error' : 'info'}>Motivo ({RELEASE_LABEL[r.release_status]}): {r.release_reason}</Alert>}
        {r.notes && <p><strong>Observações:</strong> {r.notes}</p>}
        {r.release_status === 'PENDENTE' && !isAdmin && <Alert kind="warn">Aguardando liberação do Administrador. Enquanto isso, este lote interno não aparece na produção.</Alert>}
        <div className="row">
          <button className="btn btn-primary btn-lg" onClick={() => printLabel(r, toast)}><Printer size={20} /> Imprimir etiqueta do tonel</button>
          <button className="btn" onClick={async () => { const { spiritLabelAction } = await import('../lib/labelPdf'); spiritLabelAction(r, 'download'); }}><Tag size={18} /> Baixar etiqueta (PDF)</button>
          {canEdit && <Link className="btn" to={`/aguardente/${r.id}/editar`}><Pencil size={18} /> Editar</Link>}
        </div>
        {isAdmin && (
          <div className="row">
            {r.release_status !== 'LIBERADO' && <button className="btn btn-success" onClick={() => setRelease('LIBERADO')}><CheckCircle2 size={18} /> Liberar para uso</button>}
            {r.release_status !== 'BLOQUEADO' && <button className="btn btn-danger" onClick={() => setRelease('BLOQUEADO')}><Ban size={18} /> Bloquear</button>}
            {r.release_status !== 'PENDENTE' && <button className="btn btn-ghost" onClick={() => setRelease('PENDENTE')}>Voltar para pendente</button>}
          </div>
        )}
      </div>

      <div className="card stack">
        <h2>Lotes produzidos com {r.internal_lot}</h2>
        <TraceResults filters={{ spiritReceiptId: r.id }} emptyText="Este lote interno ainda não foi usado em nenhum lote produzido." />
      </div>

      {isAdmin && (
        <div className="card stack">
          <h2>Histórico</h2>
          {hist.data ? <HistoryList items={hist.data} actionLabels={SPIRIT_ACTIONS} /> : <p className="muted">Carregando…</p>}
        </div>
      )}
      {release && <ReleaseDialog r={r} to={release} onClose={() => setRelease(null)} onDone={done} />}
    </div>
  );
}
