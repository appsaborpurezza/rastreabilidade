import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  CloudOff,
  Copy,
  History,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  XCircle,
} from 'lucide-react';
import { finalizeLot, getLot, getSpiritReceiptsByIds, lastLotSources, listRecipes, setLotRecipe, type ReuseRecord } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateTimeBR, formatQuantity, formatTotals, parseDateBR, parseQuantity, sumByUnit, UNITS } from '../lib/format';
import type { Lot, LotIngredient, SpiritReceipt } from '../lib/types';
import { findDuplicateIds, isNearExpiry } from '../lib/validation';
import { useLotDrafts, type Entry, type ReuseSource } from '../lib/useLotDrafts';
import { useAuth } from '../auth/AuthProvider';
import { Alert, Field, Modal, StatusBadge, useOnline, useToast } from './ui';
import { RecordFields } from './RecordFields';
import { SpiritFields } from './SpiritFields';

// ---------------------------------------------------------------------------
// Seleção da receita
// ---------------------------------------------------------------------------
function RecipePicker({ lot, onDone }: { lot: Lot; onDone: () => void }) {
  const recipes = useQuery({ queryKey: ['recipes'], queryFn: listRecipes, staleTime: 5 * 60_000 });
  const [selected, setSelected] = useState<string | null>(lot.recipe_id);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = (recipes.data ?? []).filter((r) => r.active && (!filter || r.name.toLowerCase().includes(filter.toLowerCase()) || (r.code ?? '').toLowerCase().includes(filter.toLowerCase())));

  const confirm = async () => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      await setLotRecipe(lot.id, selected);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <div className="card stack">
      <div>
        <h2>Qual receita será produzida?</h2>
        <p className="muted small">Os ingredientes da receita serão carregados automaticamente.</p>
      </div>
      {(recipes.data?.length ?? 0) > 6 && (
        <input className="input" placeholder="Buscar receita" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Buscar receita" />
      )}
      {recipes.isLoading && <p className="muted">Carregando receitas…</p>}
      {recipes.error && <Alert kind="error">{errorMessage(recipes.error)}</Alert>}
      {recipes.data && active.length === 0 && <Alert kind="warn">Nenhuma receita ativa cadastrada. Peça ao Administrador para cadastrar as receitas.</Alert>}
      <div className="recipe-pick" role="group" aria-label="Receitas">
        {active.map((r) => (
          <button key={r.id} type="button" className="recipe-option" aria-pressed={selected === r.id} onClick={() => setSelected(r.id)}>
            <div style={{ fontWeight: 700 }}>{r.name}</div>
            <div className="muted small">
              {r.code ? `${r.code} · ` : ''}
              {r.rast_recipe_ingredients?.length ?? 0} ingredientes
            </div>
          </button>
        ))}
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      <button type="button" className="btn btn-primary btn-lg" disabled={!selected || busy} onClick={confirm}>
        <CheckCircle2 size={20} /> {busy ? 'Carregando ingredientes…' : 'Confirmar receita e carregar ingredientes'}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Indicador de salvamento
// ---------------------------------------------------------------------------
function SaveIndicator({ s, online }: { s: ReturnType<typeof useLotDrafts>['summary']; online: boolean }) {
  if (!online || s.offline)
    return <span className="save-state offline" role="status"><CloudOff size={18} /> Sem conexão</span>;
  if (s.error) return <span className="save-state error" role="status"><XCircle size={18} /> Erro ao salvar</span>;
  if (s.saving) return <span className="save-state saving" role="status"><Loader2 size={18} className="spin" /> Salvando…</span>;
  if (s.dirty) return <span className="save-state saving" role="status"><Save size={18} /> Alterações a salvar…</span>;
  if (s.invalid) return <span className="save-state pending" role="status"><AlertTriangle size={18} /> Registro incompleto (não salvo)</span>;
  return <span className="save-state ok" role="status"><CheckCircle2 size={18} /> Salvo</span>;
}

function EntryStatus({ e }: { e: Entry }) {
  if (e.status === 'new') return <span className="save-state small muted"><CircleDashed size={16} /> Não preenchido</span>;
  if (e.status === 'saved') return <span className="save-state ok small"><CheckCircle2 size={16} /> Salvo</span>;
  if (e.status === 'saving') return <span className="save-state saving small"><Loader2 size={16} /> Salvando…</span>;
  if (e.status === 'error') return <span className="save-state error small">{e.offline ? <CloudOff size={16} /> : <XCircle size={16} />} {e.offline ? 'Sem conexão' : 'Erro ao salvar'}</span>;
  if (e.status === 'invalid') return <span className="save-state pending small"><AlertTriangle size={16} /> Incompleto</span>;
  return <span className="save-state saving small"><CircleDashed size={16} /> Aguardando…</span>;
}

// ---------------------------------------------------------------------------
// Card de ingrediente
// ---------------------------------------------------------------------------
function IngredientCard({
  li,
  entries,
  expanded,
  toggle,
  drafts,
  productionDate,
  showAllErrors,
  onRemove,
  receipts,
  onPickReceipt,
}: {
  li: LotIngredient;
  entries: Entry[];
  expanded: boolean;
  toggle: () => void;
  drafts: ReturnType<typeof useLotDrafts>;
  productionDate: string;
  showAllErrors: boolean;
  onRemove: (id: string) => void;
  receipts: Map<string, SpiritReceipt>;
  onPickReceipt: (r: SpiritReceipt) => void;
}) {
  const isSpirit = li.ingredient_kind === 'AGUARDENTE';
  const saved = entries.filter((e) => e.status === 'saved');
  const complete = saved.length > 0;
  const filledEntries = entries.filter((e) => e.status !== 'new');
  const totals = sumByUnit(
    entries.map((e) => ({ quantity: parseQuantity(e.draft.quantity) ?? '', unit: e.draft.unit })).filter((x) => x.quantity),
  );
  const ref = li.reference_quantity !== null && li.reference_quantity !== undefined ? String(li.reference_quantity) : null;
  const refDiff = ref && totals[li.unit] !== undefined && parseQuantity(totals[li.unit]) !== parseQuantity(ref);
  const otherUnits = Object.keys(totals).some((u) => u !== li.unit);
  const dupIds = findDuplicateIds(
    entries.map((e) => ({
      id: e.id,
      product_name: e.draft.product_name,
      manufacturer_name: e.draft.manufacturer_name,
      manufacturer_lot: e.draft.manufacturer_lot,
      manufacturing_date: parseDateBR(e.draft.manufacturing_date),
      expiration_date: parseDateBR(e.draft.expiration_date),
      spirit_receipt_id: e.draft.spirit_receipt_id || null,
    })),
  );
  const cls = complete ? 'complete' : li.required ? 'pending' : 'optional';

  return (
    <section className={`ing-card ${cls}`} aria-label={li.ingredient_name_snapshot}>
      <button type="button" className="ing-head" onClick={toggle} aria-expanded={expanded}>
        {complete ? <CheckCircle2 size={26} color="var(--green)" /> : <CircleDashed size={26} color={li.required ? 'var(--orange)' : 'var(--muted)'} />}
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="ing-name">{li.ingredient_name_snapshot}</span>
          {!li.required && <span className="badge badge-info" style={{ marginLeft: 8 }}>Opcional</span>}
          {isSpirit && <span className="badge badge-info" style={{ marginLeft: 8 }}>Lote interno AG</span>}
          <span className="ing-sub" style={{ display: 'block' }}>
            {ref ? `Referência: ${formatQuantity(ref)} ${li.unit}` : `Unidade: ${li.unit}`} · {saved.length} registro(s) salvo(s)
            {filledEntries.length > 0 && ` · Total: ${formatTotals(totals)}`}
          </span>
        </span>
        {!complete && li.required && <span className="badge badge-open">Pendente</span>}
        {expanded ? <ChevronUp size={22} /> : <ChevronDown size={22} />}
      </button>
      {expanded && (
        <div className="ing-body">
          {isSpirit && (
            <Alert kind="info">Aguardente: escolha o lote interno do recebimento (AG) e informe a quantidade usada. Os demais dados vêm do recebimento.</Alert>
          )}
          {entries.length === 0 && <p className="muted">Nenhum registro ainda. Toque em <strong>Adicionar registro</strong>.</p>}
          {entries.map((e, i) => {
            const show = (f: string) => showAllErrors || e.touched.includes(f as never) || e.status === 'invalid';
            const exp = parseDateBR(e.draft.expiration_date);
            return (
              <div key={e.id} className={`record${e.status === 'error' || (e.status === 'invalid') ? ' has-error' : ''}`}>
                <div className="record-head">
                  <strong>Registro {i + 1}</strong>
                  <div className="row">
                    <EntryStatus e={e} />
                    <button type="button" className="btn btn-ghost btn-icon" aria-label={`Remover registro ${i + 1}`} onClick={() => onRemove(e.id)}>
                      <Trash2 size={18} />
                    </button>
                  </div>
                </div>
                {e.reusedFrom && (
                  <div style={{ marginBottom: 8 }}>
                    <Alert kind="warn">Dados trazidos do lote {e.reusedFrom}. Confira na embalagem e informe a quantidade usada neste lote.</Alert>
                  </div>
                )}
                {isSpirit ? (
                  <SpiritFields
                    idPrefix={`r-${e.id}`}
                    draft={e.draft}
                    errors={e.errors}
                    showErrorsFor={(f) => show(f)}
                    receipt={e.draft.spirit_receipt_id ? receipts.get(e.draft.spirit_receipt_id) : undefined}
                    productionDate={productionDate}
                    onChange={(f, v) => drafts.change(e.id, f, v)}
                    onPick={onPickReceipt}
                  />
                ) : (
                  <RecordFields
                    idPrefix={`r-${e.id}`}
                    ingredientId={li.ingredient_id}
                    draft={e.draft}
                    errors={e.errors}
                    showErrorsFor={(f) => show(f)}
                    onChange={(f, v) => drafts.change(e.id, f, v)}
                  />
                )}
                {e.serverError && (
                  <div style={{ marginTop: 8 }}>
                    <Alert kind="error">
                      {e.serverError}{' '}
                      {!e.conflict && (
                        <button type="button" className="btn btn-ghost" onClick={() => drafts.saveNow(e.id)}>
                          <RefreshCw size={16} /> Tentar novamente
                        </button>
                      )}
                    </Alert>
                  </div>
                )}
                {!isSpirit && exp && isNearExpiry(exp, productionDate) && !e.errors.expiration_date && (
                  <div style={{ marginTop: 8 }}><Alert kind="warn">Validade próxima: vence em até 7 dias.</Alert></div>
                )}
                {dupIds.has(e.id) && (
                  <div style={{ marginTop: 8 }}>
                    <Alert kind="warn">
                      <Copy size={14} /> Possível duplicidade: {isSpirit ? 'o mesmo lote interno foi escolhido em outro registro' : 'existe outro registro com o mesmo produto, fabricante, lote e datas'}. Corrija se foi digitado duas vezes.
                    </Alert>
                  </div>
                )}
              </div>
            );
          })}
          <div className="ing-total">
            <button type="button" className="btn" onClick={() => drafts.add(li)}>
              <Plus size={18} /> {entries.length ? 'Adicionar outro lote deste ingrediente' : 'Adicionar registro'}
            </button>
            {filledEntries.length > 0 && (
              <span>
                Total registrado: <strong>{formatTotals(totals)}</strong>
                {ref && <span className="muted"> · referência {formatQuantity(ref)} {li.unit}</span>}
              </span>
            )}
          </div>
          {(refDiff || otherUnits) && filledEntries.length > 0 && (
            <Alert kind="warn">
              {otherUnits
                ? `Há registros em unidade diferente de ${li.unit}. As somas são mostradas separadas por unidade.`
                : `O total registrado é diferente da quantidade de referência (${formatQuantity(ref)} ${li.unit}). Confira se está correto.`}
            </Alert>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Resumo e finalização
// ---------------------------------------------------------------------------
function FinalizeDialog({ lotId, onClose, onDone }: { lotId: string; onClose: () => void; onDone: () => void }) {
  const server = useQuery({ queryKey: ['lot-final-check', lotId], queryFn: () => getLot(lotId), staleTime: 0, gcTime: 0 });
  const [qty, setQty] = useState('');
  const [unit, setUnit] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dupOk, setDupOk] = useState(false);

  const lot = server.data;
  const lis = lot?.rast_production_lot_ingredients ?? [];
  const pending = lis.filter((li) => li.required && li.rast_ingredient_records.length === 0);
  const dupIngredients = lis.filter((li) => findDuplicateIds(li.rast_ingredient_records).size > 0);
  const qtyParsed = qty.trim() ? parseQuantity(qty) : null;
  const qtyInvalid = qty.trim() !== '' && (qtyParsed === null || Number(qtyParsed) <= 0);
  const unitMissing = (qty.trim() !== '') !== (unit !== '');

  const submit = async () => {
    if (!lot) return;
    setBusy(true);
    setError(null);
    try {
      await finalizeLot(lot.id, lot.version, qtyParsed, unit || null, notes.trim() || null);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
      server.refetch();
    }
  };

  return (
    <Modal
      title="Conferir e finalizar lote"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Voltar ao preenchimento</button>
          <button
            type="button"
            className="btn btn-success btn-lg"
            disabled={!lot || busy || pending.length > 0 || qtyInvalid || unitMissing || (dupIngredients.length > 0 && !dupOk)}
            onClick={submit}
          >
            <CheckCircle2 size={20} /> {busy ? 'Finalizando…' : 'Confirmar e finalizar'}
          </button>
        </>
      }
    >
      {server.isLoading && <p className="muted">Conferindo os registros no servidor…</p>}
      {server.error && <Alert kind="error">{errorMessage(server.error)}</Alert>}
      {lot && (
        <>
          <p>
            Lote <span className="lot-no">{lot.lot_number}</span> · {lot.recipe_name_snapshot} · iniciado em {formatDateTimeBR(lot.created_at)} por {lot.created_by_name}
          </p>
          {pending.length > 0 && (
            <Alert kind="error">Faltam registros dos ingredientes obrigatórios: <strong>{pending.map((p) => p.ingredient_name_snapshot).join(', ')}</strong>.</Alert>
          )}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Ingrediente</th><th>Registros (fabricante · lote · validade)</th><th className="num">Total</th></tr>
              </thead>
              <tbody>
                {lis.map((li) => (
                  <tr key={li.id}>
                    <td><strong>{li.ingredient_name_snapshot}</strong>{!li.required && <span className="muted small"> (opcional)</span>}</td>
                    <td className="small">
                      {li.rast_ingredient_records.length === 0
                        ? <span className="muted">—</span>
                        : li.rast_ingredient_records.map((r) => (
                            <div key={r.id}>
                              {r.internal_lot_snapshot && <strong>{r.internal_lot_snapshot} · Tonel {r.barrel_id_snapshot} · </strong>}
                              {r.product_name} · {r.manufacturer_name ?? 'Não informado'} · {r.manufacturer_lot ?? 'Não informado'} · {r.expiration_date ? r.expiration_date.split('-').reverse().join('/') : 'Não informada'} · {formatQuantity(r.quantity)} {r.unit}
                            </div>
                          ))}
                    </td>
                    <td className="num nowrap">{formatTotals(sumByUnit(li.rast_ingredient_records))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {dupIngredients.length > 0 && (
            <label className="check">
              <input type="checkbox" checked={dupOk} onChange={(e) => setDupOk(e.target.checked)} />
              Conferi os registros repetidos em {dupIngredients.map((d) => d.ingredient_name_snapshot).join(', ')} e estão corretos.
            </label>
          )}
          <div>
            <h3 style={{ marginBottom: 8 }}>Informações opcionais</h3>
            <div className="grid grid-3">
              <Field label="Quantidade produzida" htmlFor="pq" error={qtyInvalid ? 'Quantidade inválida.' : undefined}>
                <input id="pq" className="input" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d.,]/g, ''))} />
              </Field>
              <Field label="Unidade" htmlFor="pu" error={unitMissing ? 'Informe quantidade e unidade juntas.' : undefined}>
                <select id="pu" className="select" value={unit} onChange={(e) => setUnit(e.target.value)}>
                  <option value="">—</option>
                  {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </Field>
              <Field label="Observações" htmlFor="pn">
                <input id="pn" className="input" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
            </div>
          </div>
          <Alert kind="info">Depois de finalizado, o lote não pode mais ser editado pelo líder. Correções só pelo Administrador, com justificativa.</Alert>
          {error && <Alert kind="error">{error}</Alert>}
        </>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Reaproveitamento do último lote (nada é gravado até o líder informar a quantidade)
// ---------------------------------------------------------------------------
function reuseLine(r: ReuseRecord) {
  if (r.internal_lot) return `${r.internal_lot} · Tonel ${r.barrel_id} · ${r.manufacturer_name} · NF ${r.invoice_number}`;
  const exp = r.expiration_date ? r.expiration_date.split('-').reverse().join('/') : 'sem validade';
  return `${r.product_name} · ${r.manufacturer_name ?? '—'} · lote ${r.manufacturer_lot ?? '—'} · validade ${exp}`;
}

function ReuseDialog({
  lot,
  entries,
  onClose,
  onApply,
}: {
  lot: Lot;
  entries: Entry[];
  onClose: () => void;
  onApply: (sources: ReuseSource[], fromLot: string) => void;
}) {
  const q = useQuery({ queryKey: ['last-lot-sources', lot.id, lot.recipe_id], queryFn: () => lastLotSources(lot.id), staleTime: 0, gcTime: 0 });
  const items = q.data?.items ?? [];
  const filledLis = new Set(entries.filter((e) => e.status !== 'new').map((e) => e.liId));
  const usable = (r: ReuseRecord) => !r.block_reason;
  const [sel, setSel] = useState<Record<string, boolean> | null>(null);
  const selected = sel ?? Object.fromEntries(items.map((it) => [it.lot_ingredient_id, !filledLis.has(it.lot_ingredient_id) && it.records.some(usable)]));
  const count = items.filter((it) => selected[it.lot_ingredient_id] && it.records.some(usable)).length;

  const apply = () => {
    const sources: ReuseSource[] = items
      .filter((it) => selected[it.lot_ingredient_id])
      .map((it) => ({
        liId: it.lot_ingredient_id,
        drafts: it.records.filter(usable).map((r) => ({
          product_name: r.internal_lot ? '' : r.product_name,
          manufacturer_name: r.internal_lot ? '' : r.manufacturer_name ?? '',
          manufacturer_lot: r.internal_lot ? '' : r.manufacturer_lot ?? '',
          manufacturing_date: r.internal_lot || !r.manufacturing_date ? '' : r.manufacturing_date.split('-').reverse().join('/'),
          expiration_date: r.internal_lot || !r.expiration_date ? '' : r.expiration_date.split('-').reverse().join('/'),
          unit: r.unit,
          spirit_receipt_id: r.spirit_receipt_id ?? '',
        })),
      }))
      .filter((s) => s.drafts.length > 0);
    onApply(sources, q.data!.source!.lot_number);
  };

  return (
    <Modal
      title="Utilizar dados do último lote"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn btn-primary btn-lg" disabled={!q.data?.source || count === 0} onClick={apply}>
            <History size={18} /> Carregar {count} ingrediente(s)
          </button>
        </>
      }
    >
      {q.isLoading && <p className="muted">Buscando o último lote concluído desta receita…</p>}
      {q.error && <Alert kind="error">{errorMessage(q.error)}</Alert>}
      {q.data && !q.data.source && <Alert kind="info">Ainda não há lote concluído da receita {lot.recipe_name_snapshot}. Preencha os ingredientes normalmente.</Alert>}
      {q.data?.source && (
        <>
          <p>
            Último lote concluído desta receita: <span className="lot-no">{q.data.source.lot_number}</span> ({formatDateTimeBR(q.data.source.finalized_at)}).
            Escolha os ingredientes cujos dados de origem serão reaproveitados.
          </p>
          <Alert kind="warn">Nada é registrado automaticamente. Confira produto, fabricante, lote e validade na embalagem e informe a quantidade usada neste lote.</Alert>
          <div className="stack-sm">
            {items.map((it) => {
              const ok = it.records.filter(usable);
              const blocked = it.records.filter((r) => !usable(r));
              return (
                <label key={it.lot_ingredient_id} className={`reuse-item${ok.length === 0 ? ' disabled' : ''}`}>
                  <input
                    type="checkbox"
                    disabled={ok.length === 0}
                    checked={!!selected[it.lot_ingredient_id] && ok.length > 0}
                    onChange={(e) => setSel({ ...selected, [it.lot_ingredient_id]: e.target.checked })}
                  />
                  <span className="stack-sm" style={{ gap: 2 }}>
                    <strong>{it.ingredient_name}</strong>
                    {filledLis.has(it.lot_ingredient_id) && <span className="small muted">Já tem registros neste lote: os dados serão acrescentados.</span>}
                    {ok.map((r, i) => <span key={`o${i}`} className="small">{reuseLine(r)}</span>)}
                    {blocked.map((r, i) => (
                      <span key={`b${i}`} className="small field-error">{reuseLine(r)} — não pode ser usado: {r.block_reason}</span>
                    ))}
                  </span>
                </label>
              );
            })}
          </div>
        </>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Tela principal
// ---------------------------------------------------------------------------
export function LotEditor({ lot, reload }: { lot: Lot; reload: () => void }) {
  const online = useOnline();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [conflict, setConflict] = useState(false);
  const onConflict = useCallback(() => setConflict(true), []);
  const { session } = useAuth();
  const drafts = useLotDrafts(lot, session?.user.id ?? 'anon', onConflict);
  const [known, setKnown] = useState<Map<string, SpiritReceipt>>(new Map());
  const [reuseOpen, setReuseOpen] = useState(false);
  const lis = lot.rast_production_lot_ingredients ?? [];
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [finalizing, setFinalizing] = useState(false);
  const [showAllErrors, setShowAllErrors] = useState(false);
  const [changeRecipe, setChangeRecipe] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const byLi = useMemo(() => {
    const m = new Map<string, Entry[]>();
    lis.forEach((li) => m.set(li.id, []));
    drafts.entries.forEach((e) => m.get(e.liId)?.push(e));
    return m;
  }, [drafts.entries, lis]);

  const spiritIds = useMemo(
    () => [...new Set(drafts.entries.map((e) => e.draft.spirit_receipt_id).filter(Boolean))].sort(),
    [drafts.entries],
  );
  const spiritQ = useQuery({ queryKey: ['spirit-by-ids', spiritIds], queryFn: () => getSpiritReceiptsByIds(spiritIds), enabled: spiritIds.length > 0, staleTime: 30_000 });
  const receipts = useMemo(() => {
    const m = new Map(known);
    (spiritQ.data ?? []).forEach((r) => m.set(r.id, r));
    return m;
  }, [known, spiritQ.data]);
  const pickReceipt = useCallback((r: SpiritReceipt) => setKnown((m) => new Map(m).set(r.id, r)), []);

  const required = lis.filter((li) => li.required);
  const filled = required.filter((li) => (byLi.get(li.id) ?? []).some((e) => e.status === 'saved')).length;
  const pct = required.length ? Math.round((filled / required.length) * 100) : 0;
  const s = drafts.summary;
  const canFinalize = online && s.allSaved && filled === required.length && lis.length > 0;

  const tryFinalize = () => {
    if (!s.allSaved) {
      setShowAllErrors(true);
      drafts.flush();
      toast('Ainda há registros incompletos ou não salvos. Confira os campos destacados.', 'error');
      return;
    }
    if (filled < required.length) {
      setShowAllErrors(true);
      const firstPending = required.find((li) => !(byLi.get(li.id) ?? []).some((e) => e.status === 'saved'));
      if (firstPending) {
        setCollapsed((c) => ({ ...c, [firstPending.id]: false }));
        document.querySelector(`[aria-label="${CSS.escape(firstPending.ingredient_name_snapshot)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      toast(`Faltam ${required.length - filled} ingrediente(s) obrigatório(s).`, 'error');
      return;
    }
    setFinalizing(true);
  };

  const doRemove = async () => {
    if (!confirmRemove) return;
    setRemoveError(null);
    try {
      await drafts.remove(confirmRemove);
      setConfirmRemove(null);
    } catch (e) {
      setRemoveError(errorMessage(e));
    }
  };

  const hasRecords = drafts.entries.some((e) => e.status !== 'new');

  return (
    <>
      <div className="lot-header">
        <div className="row-between">
          <div>
            <div className="row" style={{ gap: 8 }}>
              <span className="muted small">Lote</span>
              <span className="lot-big">{lot.lot_number}</span>
              <StatusBadge status={lot.status} />
            </div>
            <div className="lot-meta">
              <span>{formatDateTimeBR(lot.created_at)}</span>
              <span>Responsável: {lot.created_by_name}</span>
              <span>Receita: <strong style={{ color: 'var(--text)' }}>{lot.recipe_name_snapshot ?? 'a escolher'}</strong></span>
            </div>
          </div>
          {lis.length > 0 && (
            <div className="stack-sm" style={{ minWidth: 200, flex: '0 1 280px' }}>
              <span className="small"><strong>{filled} de {required.length}</strong> ingredientes obrigatórios preenchidos</span>
              <div className="progress" aria-hidden><span style={{ width: `${pct}%` }} /></div>
            </div>
          )}
        </div>
      </div>

      <div className="page stack">
        {drafts.recovered > 0 && (
          <Alert kind="info">Recuperamos {drafts.recovered} registro(s) digitado(s) neste aparelho que ainda não tinham sido salvos. Eles serão enviados agora.</Alert>
        )}
        {conflict && (
          <Alert kind="error">
            Este lote foi alterado em outra tela ou por outra pessoa.{' '}
            <button type="button" className="btn" onClick={() => { setConflict(false); reload(); }}><RefreshCw size={16} /> Recarregar lote</button>
          </Alert>
        )}
        {!online && <Alert kind="warn">Sem conexão com a internet. Continue com a tela aberta: os dados ficam guardados neste aparelho e serão enviados quando a conexão voltar. Não é possível finalizar sem conexão.</Alert>}

        {(lis.length === 0 || changeRecipe) && (
          <RecipePicker
            lot={lot}
            onDone={() => {
              setChangeRecipe(false);
              reload();
            }}
          />
        )}

        {lis.length > 0 && !changeRecipe && (
          <>
            <div className="row-between">
              <div className="row">
                <button type="button" className="btn" onClick={() => setCollapsed(Object.fromEntries(lis.map((li) => [li.id, false])))}>Expandir todos</button>
                <button type="button" className="btn" onClick={() => setCollapsed(Object.fromEntries(lis.map((li) => [li.id, true])))}>Recolher todos</button>
              </div>
              <div className="row">
                <button type="button" className="btn btn-primary" onClick={() => setReuseOpen(true)}>
                  <History size={18} /> Utilizar dados do último lote
                </button>
                {!hasRecords && (
                  <button type="button" className="btn btn-ghost" onClick={() => setChangeRecipe(true)}>Trocar receita</button>
                )}
              </div>
            </div>
            {lis.map((li) => (
              <IngredientCard
                key={li.id}
                li={li}
                entries={byLi.get(li.id) ?? []}
                expanded={!collapsed[li.id]}
                toggle={() => setCollapsed((c) => ({ ...c, [li.id]: !c[li.id] }))}
                drafts={drafts}
                productionDate={lot.production_date}
                showAllErrors={showAllErrors}
                onRemove={(id) => setConfirmRemove(id)}
                receipts={receipts}
                onPickReceipt={pickReceipt}
              />
            ))}
          </>
        )}
        <p className="muted small">
          <Link to="/lotes">Voltar para Lotes registrados</Link> — o lote continua em aberto e pode ser retomado depois.
        </p>
      </div>

      {lis.length > 0 && (
        <div className="action-bar">
          <SaveIndicator s={s} online={online} />
          <div className="row">
            {(s.error > 0 || s.dirty > 0) && (
              <button type="button" className="btn" onClick={() => (s.error ? drafts.retryAll() : drafts.flush())} disabled={!online}>
                <Save size={18} /> Salvar agora
              </button>
            )}
            <button type="button" className={`btn btn-lg ${canFinalize ? "btn-success" : ""}`} onClick={tryFinalize} disabled={!online || s.saving > 0}>
              <CheckCircle2 size={20} /> Finalizar lote
            </button>
          </div>
        </div>
      )}

      {finalizing && (
        <FinalizeDialog
          lotId={lot.id}
          onClose={() => setFinalizing(false)}
          onDone={() => {
            drafts.clearLocal();
            setFinalizing(false);
            toast(`Lote ${lot.lot_number} finalizado.`);
            qc.invalidateQueries({ queryKey: ['dashboard'] });
            qc.invalidateQueries({ queryKey: ['lots'] });
            reload();
            nav(`/lotes/${lot.id}`, { replace: true });
          }}
        />
      )}
      {reuseOpen && (
        <ReuseDialog
          lot={lot}
          entries={drafts.entries}
          onClose={() => setReuseOpen(false)}
          onApply={(sources, from) => {
            drafts.applyReuse(sources, from);
            setShowAllErrors(true);
            setReuseOpen(false);
            toast('Dados carregados. Confira cada registro e informe a quantidade usada.');
          }}
        />
      )}
      {confirmRemove && (
        <Modal
          title="Remover registro?"
          onClose={() => setConfirmRemove(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setConfirmRemove(null)}>Manter</button>
              <button type="button" className="btn btn-danger" onClick={doRemove}><Trash2 size={18} /> Remover</button>
            </>
          }
        >
          <p>O registro será removido deste lote em aberto. A remoção fica registrada no histórico.</p>
          {removeError && <Alert kind="error">{removeError}</Alert>}
        </Modal>
      )}
    </>
  );
}
