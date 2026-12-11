import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Download, Eye, FileText, History, Pencil, Plus, Printer } from 'lucide-react';
import { cancelLot, correctLot, correctRecord, getSpiritReceipt, lotHistory } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateBR, formatDateTimeBR, formatQuantity, formatTotals, parseQuantity, sumByUnit, UNITS } from '../lib/format';
import type { AuditLog, IngredientRecord, Lot, LotIngredient, SpiritReceipt } from '../lib/types';
import { emptyDraft, validateDraft, type RecordDraft, type RecordField } from '../lib/validation';
import { lotPdfAction, type PdfAction } from '../lib/pdf';
import { useAuth } from '../auth/AuthProvider';
import { Alert, Field, Modal, StatusBadge, useToast } from './ui';
import { RecordFields } from './RecordFields';
import { SpiritFields } from './SpiritFields';
import { draftFromRecord } from '../lib/useLotDrafts';

const ACTION_LABEL: Record<string, string> = {
  CRIADO: 'Lote criado',
  RECEITA_DEFINIDA: 'Receita definida',
  CONCLUIDO: 'Lote finalizado',
  CANCELADO: 'Lote cancelado',
  CORRECAO: 'Correção administrativa',
  CORRECAO_INCLUSAO: 'Correção: registro incluído',
  REMOVIDO_EM_ABERTO: 'Registro removido (lote em aberto)',
};

const FIELD_LABEL: Record<string, string> = {
  product_name: 'Produto',
  manufacturer_name: 'Fabricante',
  manufacturer_lot: 'Lote do fabricante',
  manufacturing_date: 'Fabricação',
  expiration_date: 'Validade',
  quantity: 'Quantidade',
  unit: 'Unidade',
  internal_lot_snapshot: 'Lote interno da aguardente',
  produced_quantity: 'Quantidade produzida',
  produced_unit: 'Unidade produzida',
  notes: 'Observações',
  status: 'Status',
  supplier_name: 'Fornecedor',
  invoice_number: 'Nota fiscal',
  received_date: 'Recebimento',
  quantity_liters: 'Quantidade (L)',
  barrel_id: 'Tonel',
  missing_info_justification: 'Justificativa',
  release_status: 'Situação',
  release_reason: 'Motivo da situação',
};

function showVal(k: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (k.endsWith('_date')) return formatDateBR(String(v));
  if (k.includes('quantity')) return formatQuantity(String(v));
  return String(v);
}

export function HistoryList({ items, actionLabels }: { items: AuditLog[]; actionLabels?: Record<string, string> }) {
  if (!items.length) return <p className="muted">Sem registros no histórico.</p>;
  return (
    <div className="stack-sm">
      {items.map((h) => {
        const keys = Object.keys(FIELD_LABEL).filter(
          (k) => h.previous_data && h.new_data && k in (h.new_data ?? {}) && JSON.stringify(h.previous_data?.[k]) !== JSON.stringify(h.new_data?.[k]),
        );
        return (
          <div key={h.id} className="history-item">
            <div className="row-between">
              <strong>{actionLabels?.[h.action] ?? ACTION_LABEL[h.action] ?? h.action}</strong>
              <span className="muted small">{formatDateTimeBR(h.performed_at)} · {h.performed_by_name ?? '—'}</span>
            </div>
            {h.reason && <div className="small">Motivo: {h.reason}</div>}
            {keys.length > 0 && (
              <div className="diff">
                {keys.map((k) => (
                  <div key={k}>
                    {FIELD_LABEL[k]}: <del>{showVal(k, h.previous_data?.[k])}</del> → <ins>{showVal(k, h.new_data?.[k])}</ins>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function na(li: LotIngredient, field: 'manufacturer' | 'manufacturer_lot' | 'expiration_date', v: string | null, r?: IngredientRecord) {
  if (v) return v;
  if (r?.spirit_receipt_id) return <span className="muted"><em>Não informado</em></span>;
  return li.tracking_requirements_snapshot?.exempt?.includes(field) ? <span className="muted"><em>Não aplicável</em></span> : '—';
}

/** Composição do lote: todos os ingredientes e registros. Usado também na consulta de rastreabilidade. */
export function LotComposition({ lot, onCorrect }: { lot: Lot; onCorrect?: (li: LotIngredient, r: IngredientRecord | null) => void }) {
  const lis = lot.rast_production_lot_ingredients ?? [];
  if (!lis.length) return <p className="muted">Receita ainda não escolhida.</p>;
  return (
    <div className="table-wrap">
      <table className="table table-cards">
        <thead>
          <tr>
            <th>Ingrediente</th><th>Produto</th><th>Fabricante</th><th>Lote do fabricante</th><th>Fabricação</th><th>Validade</th><th className="num">Quantidade</th>
            {onCorrect && <th></th>}
          </tr>
        </thead>
        <tbody>
          {lis.map((li) => {
            const rows = li.rast_ingredient_records;
            const total = formatTotals(sumByUnit(rows));
            if (!rows.length)
              return (
                <tr key={li.id}>
                  <td data-label="Ingrediente"><strong>{li.ingredient_name_snapshot}</strong></td>
                  <td data-label="Registro" colSpan={6} className="muted">{li.required ? 'Sem registro' : 'Não utilizado (opcional)'}</td>
                  {onCorrect && <td className="actions"><button className="btn btn-ghost" onClick={() => onCorrect(li, null)}><Plus size={16} /> Incluir</button></td>}
                </tr>
              );
            return rows.map((r, i) => (
              <tr key={r.id}>
                <td data-label="Ingrediente">
                  {i === 0 ? <strong>{li.ingredient_name_snapshot}</strong> : <span className="muted small">↳</span>}
                  {i === 0 && rows.length > 1 && <div className="muted small">Total: {total}</div>}
                </td>
                <td data-label="Produto">
                  {r.product_name}
                  {r.internal_lot_snapshot && (
                    <div className="small">
                      <strong className="lot-no">{r.internal_lot_snapshot}</strong> · Tonel {r.barrel_id_snapshot} · {r.supplier_name_snapshot} · NF {r.invoice_number_snapshot}
                    </div>
                  )}
                </td>
                <td data-label="Fabricante">{na(li, 'manufacturer', r.manufacturer_name, r)}</td>
                <td data-label="Lote do fabricante">{na(li, 'manufacturer_lot', r.manufacturer_lot, r)}</td>
                <td data-label="Fabricação">{formatDateBR(r.manufacturing_date) || (r.spirit_receipt_id ? <span className="muted"><em>Não informada</em></span> : '—')}</td>
                <td data-label="Validade">{r.expiration_date ? formatDateBR(r.expiration_date) : na(li, 'expiration_date', null, r)}</td>
                <td data-label="Quantidade" className="num nowrap">{formatQuantity(r.quantity)} {r.unit}</td>
                {onCorrect && (
                  <td className="actions nowrap">
                    <button className="btn btn-ghost" onClick={() => onCorrect(li, r)} aria-label={`Corrigir registro de ${li.ingredient_name_snapshot}`}><Pencil size={16} /> Corrigir</button>
                    {i === rows.length - 1 && <button className="btn btn-ghost" onClick={() => onCorrect(li, null)} aria-label={`Incluir registro em ${li.ingredient_name_snapshot}`}><Plus size={16} /></button>}
                  </td>
                )}
              </tr>
            ));
          })}
        </tbody>
      </table>
    </div>
  );
}

export function PdfButtons({ lot, history }: { lot: Lot; history: AuditLog[] }) {
  const [busy, setBusy] = useState<PdfAction | null>(null);
  const toast = useToast();
  const run = async (a: PdfAction) => {
    setBusy(a);
    try {
      await lotPdfAction(lot, history, a);
    } catch (e) {
      toast(`Não foi possível gerar o PDF: ${errorMessage(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="row">
      <button className="btn" onClick={() => run('view')} disabled={!!busy}><Eye size={18} /> {busy === 'view' ? 'Gerando…' : 'Visualizar ficha'}</button>
      <button className="btn btn-primary" onClick={() => run('download')} disabled={!!busy}><Download size={18} /> {busy === 'download' ? 'Gerando…' : 'Baixar PDF'}</button>
      <button className="btn" onClick={() => run('print')} disabled={!!busy}><Printer size={18} /> Imprimir</button>
    </div>
  );
}

function CorrectRecordDialog({ lot, li, record, onClose, onDone }: { lot: Lot; li: LotIngredient; record: IngredientRecord | null; onClose: () => void; onDone: () => void }) {
  const isSpirit = li.ingredient_kind === 'AGUARDENTE';
  const [draft, setDraft] = useState<RecordDraft>(
    record ? draftFromRecord(record) : emptyDraft(isSpirit ? '' : li.ingredient_name_snapshot, li.unit),
  );
  const [picked, setPicked] = useState<SpiritReceipt | null>(null);
  const rq = useQuery({
    queryKey: ['spirit', draft.spirit_receipt_id],
    queryFn: () => getSpiritReceipt(draft.spirit_receipt_id),
    enabled: isSpirit && !!draft.spirit_receipt_id && picked?.id !== draft.spirit_receipt_id,
  });
  const receipt = picked?.id === draft.spirit_receipt_id ? picked : rq.data;
  const [touched, setTouched] = useState<RecordField[]>([]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { errors, payload } = validateDraft(draft, li.ingredient_kind, lot.production_date);

  const submit = async () => {
    setTouched(Object.keys(draft) as RecordField[]);
    if (!payload || reason.trim().length < 10) return;
    setBusy(true);
    setError(null);
    try {
      await correctRecord(record?.id ?? null, li.id, payload, reason.trim());
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      wide
      title={`${record ? 'Corrigir registro' : 'Incluir registro'} — ${li.ingredient_name_snapshot}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Salvando…' : 'Salvar correção'}</button>
        </>
      }
    >
      <Alert kind="warn">Correção em lote concluído. O valor anterior, o novo valor, o seu usuário, a data e o motivo ficam registrados no histórico e na ficha do lote.</Alert>
      {isSpirit ? (
        <SpiritFields
          idPrefix="corr"
          draft={draft}
          errors={errors}
          showErrorsFor={(f) => touched.includes(f)}
          receipt={receipt}
          productionDate={lot.production_date}
          onPick={setPicked}
          onChange={(f, v) => {
            setDraft((d) => ({ ...d, [f]: v }));
            setTouched((t) => (t.includes(f) ? t : [...t, f]));
          }}
        />
      ) : (
        <RecordFields
          idPrefix="corr"
          ingredientId={li.ingredient_id}
          draft={draft}
          errors={errors}
          showErrorsFor={(f) => touched.includes(f)}
          onChange={(f, v) => {
            setDraft((d) => ({ ...d, [f]: v }));
            setTouched((t) => (t.includes(f) ? t : [...t, f]));
          }}
        />
      )}
      <Field label="Justificativa da correção" required htmlFor="reason" error={touched.length && reason.trim().length < 10 ? 'Descreva o motivo (mínimo de 10 caracteres).' : undefined}>
        <textarea id="reason" className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
      </Field>
      {error && <Alert kind="error">{error}</Alert>}
    </Modal>
  );
}

function CorrectLotDialog({ lot, onClose, onDone }: { lot: Lot; onClose: () => void; onDone: () => void }) {
  const [qty, setQty] = useState(lot.produced_quantity ? formatQuantity(lot.produced_quantity).replace(/\./g, '') : '');
  const [unit, setUnit] = useState(lot.produced_unit ?? '');
  const [notes, setNotes] = useState(lot.notes ?? '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError(null);
    const q = qty.trim() ? parseQuantity(qty) : null;
    if (qty.trim() && (!q || Number(q) <= 0)) return setError('Quantidade inválida.');
    if (!!q !== !!unit) return setError('Informe quantidade e unidade juntas, ou deixe as duas em branco.');
    if (reason.trim().length < 10) return setError('Descreva o motivo (mínimo de 10 caracteres).');
    setBusy(true);
    try {
      await correctLot(lot.id, q, unit || null, notes.trim() || null, reason.trim());
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal title="Corrigir informações do lote" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn btn-primary" onClick={submit} disabled={busy}>Salvar correção</button></>}>
      <div className="grid grid-2">
        <Field label="Quantidade produzida" htmlFor="cq"><input id="cq" className="input" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d.,]/g, ''))} /></Field>
        <Field label="Unidade" htmlFor="cu">
          <select id="cu" className="select" value={unit} onChange={(e) => setUnit(e.target.value)}><option value="">—</option>{UNITS.map((u) => <option key={u}>{u}</option>)}</select>
        </Field>
      </div>
      <Field label="Observações" htmlFor="cn"><textarea id="cn" className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} /></Field>
      <Field label="Justificativa da correção" required htmlFor="cr"><textarea id="cr" className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></Field>
      {error && <Alert kind="error">{error}</Alert>}
    </Modal>
  );
}

function CancelDialog({ lot, onClose, onDone }: { lot: Lot; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (reason.trim().length < 10) return setError('Descreva o motivo do cancelamento (mínimo de 10 caracteres).');
    setBusy(true);
    setError(null);
    try {
      await cancelLot(lot.id, reason.trim());
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal title={`Cancelar lote ${lot.lot_number}?`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Voltar</button><button className="btn btn-danger" onClick={submit} disabled={busy}><Ban size={18} /> Cancelar lote</button></>}>
      <p>O lote não será excluído: ele fica registrado como <strong>Cancelado</strong> e o número {lot.lot_number} não será reutilizado.</p>
      <Field label="Justificativa" required htmlFor="cj"><textarea id="cj" className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></Field>
      {error && <Alert kind="error">{error}</Alert>}
    </Modal>
  );
}

export function LotView({ lot, reload }: { lot: Lot; reload: () => void }) {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const hist = useQuery({ queryKey: ['lot-history', lot.id, lot.version], queryFn: () => lotHistory(lot.id) });
  const [correcting, setCorrecting] = useState<{ li: LotIngredient; r: IngredientRecord | null } | null>(null);
  const [correctingLot, setCorrectingLot] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const corrections = (hist.data ?? []).filter((h) => h.action.startsWith('CORRECAO'));

  const after = (msg: string) => {
    toast(msg);
    qc.invalidateQueries({ queryKey: ['lots'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    reload();
  };

  return (
    <div className="page stack">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <div className="row" style={{ gap: 8 }}>
            <span className="muted">Lote</span>
            <h1 className="lot-no" style={{ fontSize: '1.7rem' }}>{lot.lot_number}</h1>
            <StatusBadge status={lot.status} />
            {lot.correction_count > 0 && <span className="badge badge-warn">Com correções ({lot.correction_count})</span>}
          </div>
          <div className="lot-meta">
            <span>Receita: <strong>{lot.recipe_name_snapshot ?? '—'}</strong></span>
            <span>Produção: {formatDateTimeBR(lot.created_at)}</span>
            <span>Responsável: {lot.created_by_name}</span>
          </div>
        </div>
        <PdfButtons lot={lot} history={hist.data ?? []} />
      </div>

      {lot.status === 'EM_ABERTO' && (
        <Alert kind="info">Lote em aberto, sendo preenchido por {lot.created_by_name}. Somente o responsável ou o Administrador pode editar.</Alert>
      )}
      {lot.status === 'CANCELADO' && (
        <Alert kind="error">
          Cancelado em {formatDateTimeBR(lot.cancelled_at)} por {lot.cancelled_by_name}. Motivo: {lot.cancellation_reason}
        </Alert>
      )}

      <div className="card stack">
        <div className="grid grid-4">
          <div><div className="muted small">Finalizado em</div><div>{lot.finalized_at ? formatDateTimeBR(lot.finalized_at) : '—'}</div></div>
          <div><div className="muted small">Finalizado por</div><div>{lot.finalized_by_name ?? '—'}</div></div>
          <div><div className="muted small">Quantidade produzida</div><div>{lot.produced_quantity ? `${formatQuantity(lot.produced_quantity)} ${lot.produced_unit}` : '—'}</div></div>
          <div><div className="muted small">Observações</div><div>{lot.notes ?? '—'}</div></div>
        </div>
        {isAdmin && lot.status !== 'CANCELADO' && (
          <div className="row no-print">
            {lot.status === 'CONCLUIDO' && (
              <button className="btn" onClick={() => setCorrectingLot(true)}><Pencil size={18} /> Corrigir informações do lote</button>
            )}
            <button className="btn btn-danger" onClick={() => setCancelling(true)}><Ban size={18} /> Cancelar lote</button>
          </div>
        )}
      </div>

      <section className="stack-sm">
        <h2><FileText size={18} style={{ verticalAlign: -3 }} /> Composição do lote</h2>
        <LotComposition lot={lot} onCorrect={isAdmin && lot.status === 'CONCLUIDO' ? (li, r) => setCorrecting({ li, r }) : undefined} />
      </section>

      <section className="stack-sm">
        <h2><History size={18} style={{ verticalAlign: -3 }} /> Histórico {corrections.length > 0 && <span className="badge badge-warn">{corrections.length} correção(ões)</span>}</h2>
        {hist.isLoading ? <p className="muted">Carregando…</p> : hist.error ? <Alert kind="error">{errorMessage(hist.error)}</Alert> : <HistoryList items={hist.data ?? []} />}
      </section>

      <p><Link to="/lotes">← Voltar para Lotes registrados</Link></p>

      {correcting && (
        <CorrectRecordDialog lot={lot} li={correcting.li} record={correcting.r} onClose={() => setCorrecting(null)} onDone={() => { setCorrecting(null); after('Correção registrada.'); }} />
      )}
      {correctingLot && <CorrectLotDialog lot={lot} onClose={() => setCorrectingLot(false)} onDone={() => { setCorrectingLot(false); after('Correção registrada.'); }} />}
      {cancelling && <CancelDialog lot={lot} onClose={() => setCancelling(false)} onDone={() => { setCancelling(false); after(`Lote ${lot.lot_number} cancelado.`); }} />}
    </div>
  );
}
