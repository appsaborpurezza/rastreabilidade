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
  Minus,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Trash2,
  XCircle,
} from 'lucide-react';
import { finalizeLot, getLot, getLotHead, getSpiritReceiptsByIds, lastLotSources, listRecipes, setBatchCount, setLotRecipe, type ReuseRecord } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateBR, formatDateTimeBR, formatQuantity, formatTotals, parseDateBR, parseQuantity, sumByUnit, todayISO } from '../lib/format';
import { calcLot, expectedQuantity, expirationDate, indicators, toScaled } from '../lib/lotCalc';
import { LabelPrintDialog } from './LabelPrintDialog';
import type { Lot, LotIngredient, SpiritReceipt } from '../lib/types';
import { findDuplicateIds, isNearExpiry } from '../lib/validation';
import { useLotDrafts, type Entry, type ReuseSource } from '../lib/useLotDrafts';
import { useAuth } from '../auth/AuthProvider';
import { Alert, DateInput, Field, Modal, StatusBadge, useOnline, useToast } from './ui';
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
  batchCount,
}: {
  batchCount: number;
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
  const isPack = !!li.is_packaging;
  const saved = entries.filter((e) => e.status === 'saved');
  const complete = saved.length > 0;
  const filledEntries = entries.filter((e) => e.status !== 'new');
  const totals = sumByUnit(
    entries.map((e) => ({ quantity: parseQuantity(e.draft.quantity) ?? '', unit: e.draft.unit })).filter((x) => x.quantity),
  );
  const ref = !isPack && li.reference_quantity !== null && li.reference_quantity !== undefined ? String(li.reference_quantity) : null;
  // Previsto = referência × massadas, na unidade da receita (sem conversão).
  const expected = ref ? expectedQuantity(ref, batchCount) : null;
  const unit = li.unit ?? '';
  const registered = totals[unit];
  const diff = expected && registered !== undefined ? (toScaled(registered)! - toScaled(expected)!) : null;
  const refDiff = !!expected && registered !== undefined && parseQuantity(registered) !== parseQuantity(expected);
  const otherUnits = !isPack && Object.keys(totals).some((u) => u !== unit);
  const fillPct = expected && registered !== undefined && Number(expected) > 0 ? Math.round((Number(registered) / Number(expected)) * 100) : null;
  const signed = (v: bigint) => {
    const abs = v < 0n ? -v : v;
    const int = abs / 10n ** 10n;
    const dec = ((abs % 10n ** 10n) / 10n ** 7n).toString().padStart(3, '0').replace(/0+$/, '');
    return `${v < 0n ? '−' : '+'}${formatQuantity(int.toString() + (dec ? `.${dec}` : ''))}`;
  };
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
          {isPack && <span className="badge pack-badge" style={{ marginLeft: 8 }}>Embalagem</span>}
          <span className="ing-sub" style={{ display: 'block' }}>
            {isPack
              ? 'Fabricante e lote obrigatórios · sem quantidade'
              : expected
                ? `Previsto: ${formatQuantity(expected)} ${unit}${batchCount > 1 ? ` (${formatQuantity(ref)} ${unit} × ${batchCount} massadas)` : ''}`
                : `Unidade: ${unit}`}{' '}
            · {saved.length} registro(s) salvo(s)
            {!isPack && filledEntries.length > 0 && ` · Registrado: ${formatTotals(totals)}`}
          </span>
          {fillPct !== null && (
            <span className={`fill-bar${fillPct > 100 ? ' over' : ''}`} style={{ display: 'block', marginTop: 6, maxWidth: 260 }} aria-label={`${fillPct}% do previsto`}>
              <span style={{ width: `${Math.min(100, fillPct)}%` }} />
            </span>
          )}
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
                    <Alert kind="warn">
                      {isPack
                        ? `Dados trazidos do lote ${e.reusedFrom}. Confira o fabricante e o lote na embalagem em uso.`
                        : `Dados trazidos do lote ${e.reusedFrom}. Confira na embalagem e informe a quantidade usada neste lote.`}
                    </Alert>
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
                    packaging={isPack}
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
              <Plus size={18} /> {entries.length ? (isPack ? 'Adicionar outro lote desta embalagem' : 'Adicionar outro lote deste ingrediente') : 'Adicionar registro'}
            </button>
            {!isPack && filledEntries.length > 0 && (
              <span>
                Registrado: <strong>{formatTotals(totals)}</strong>
                {expected && <span className="muted"> · previsto {formatQuantity(expected)} {unit}</span>}
                {diff !== null && diff !== 0n && <span className="muted"> · diferença {signed(diff)} {unit}</span>}
              </span>
            )}
          </div>
          {(refDiff || otherUnits) && filledEntries.length > 0 && (
            <Alert kind="warn">
              {otherUnits
                ? `Há registros em unidade diferente de ${unit}. As somas são mostradas separadas por unidade.`
                : `O total registrado é diferente do previsto para ${batchCount} massada(s) (${formatQuantity(expected)} ${unit}). Confira se está correto. Não é obrigatório ser igual.`}
            </Alert>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Massadas, previsões e etiqueta
// ---------------------------------------------------------------------------
const kg = (v: string | null | undefined) => (v === null || v === undefined ? '—' : `${formatQuantity(v)} kg`);

function CalcSummary({ lot }: { lot: Lot }) {
  const lis = lot.rast_production_lot_ingredients ?? [];
  const batches = lot.batch_count ?? 1;
  const c = calcLot(
    lis.map((li) => ({ ...li, name: li.ingredient_name_snapshot })),
    batches,
    lot.yield_kg_per_batch_snapshot,
  );
  return (
    <div className="stack-sm">
      <div className="calc-grid">
        <div className="calc-item"><span className="k">Massadas</span><span className="v">{batches}</span></div>
        <div className={`calc-item${c.complete ? '' : ' warn'}`}>
          <span className="k">Peso teórico da formulação</span>
          <span className="v">{c.complete ? kg(c.theoreticalWeightKg) : 'Incompleto'}</span>
        </div>
        <div className="calc-item">
          <span className="k">Produção prevista</span>
          <span className="v">{c.plannedProductionKg ? kg(c.plannedProductionKg) : 'Rendimento não cadastrado'}</span>
        </div>
      </div>
      {!c.complete && c.missingConversion.length > 0 && (
        <span className="small muted">
          Peso teórico incompleto: falta densidade ou peso unitário validado para {c.missingConversion.join(', ')}. Soma parcial dos demais: {kg(c.partialWeightKg)} (não é o total).
        </span>
      )}
      <span className="small muted">
        Peso teórico = soma dos ingredientes da massa convertidos para kg (embalagens fora). Produção prevista = rendimento por massada ×
        massadas. Produção realizada é informada na finalização.
      </span>
    </div>
  );
}

function BatchPanel({ lot, reload, onPrint, canEdit }: { lot: Lot; reload: () => void; onPrint: () => void; canEdit: boolean }) {
  const toast = useToast();
  const current = lot.batch_count ?? 1;
  const [value, setValue] = useState(String(current));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const [lastSeen, setLastSeen] = useState(current);
  if (lastSeen !== current) {
    setLastSeen(current);
    setValue(String(current));
  }
  const n = Number(value);
  const valid = /^\d+$/.test(value) && n >= 1 && n <= 999;
  const changed = valid && n !== current;

  const apply = async (next: number) => {
    setBusy(true);
    setError(null);
    setWarn(null);
    try {
      const head = await getLotHead(lot.id);
      if (head.batch_count !== current) {
        setError(`As massadas deste lote foram alteradas em outra tela para ${head.batch_count}. Recarregando.`);
        reload();
        return;
      }
      const r = await setBatchCount(lot.id, head.version, next);
      if (r.labels_printed) {
        setWarn(`Etiquetas deste lote já foram impressas com ${current} massada(s). Se necessário, reimprima as etiquetas com ${next} massada(s).`);
      }
      toast(`Massadas alteradas de ${current} para ${next}. Os registros feitos foram mantidos.`);
      reload();
    } catch (e) {
      setError(errorMessage(e));
      setValue(String(current));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card stack" aria-label="Massadas">
      <div className="batch-panel">
        <div className="field">
          <label htmlFor="batches" style={{ fontWeight: 700 }}>Quantidade de massadas</label>
          <div className="stepper">
            <button type="button" className="btn btn-icon" aria-label="Diminuir massadas" disabled={!canEdit || busy || current <= 1} onClick={() => apply(current - 1)}>
              <Minus size={22} />
            </button>
            <input
              id="batches"
              className="input"
              inputMode="numeric"
              value={value}
              disabled={!canEdit || busy}
              aria-invalid={!valid || undefined}
              onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 3))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && changed) apply(n);
              }}
            />
            <button type="button" className="btn btn-icon" aria-label="Aumentar massadas" disabled={!canEdit || busy || current >= 999} onClick={() => apply(current + 1)}>
              <Plus size={22} />
            </button>
            {changed && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => apply(n)}>
                Aplicar
              </button>
            )}
          </div>
          {!valid && <span className="field-error">Informe um número inteiro de 1 a 999.</span>}
          <span className="muted small">Um lote pode ter uma ou mais massadas da mesma receita. As quantidades previstas são multiplicadas; as embalagens não.</span>
        </div>
        <CalcSummary lot={lot} />
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      {warn && <Alert kind="warn">{warn}</Alert>}
      <div className="row">
        <button type="button" className="btn btn-lg btn-wrap" onClick={onPrint} disabled={!lot.recipe_id}>
          <Printer size={20} /> Imprimir etiqueta de massa em processo
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Resumo e finalização
// ---------------------------------------------------------------------------
function FinalizeDialog({ lotId, onClose, onDone }: { lotId: string; onClose: () => void; onDone: () => void }) {
  const server = useQuery({ queryKey: ['lot-final-check', lotId], queryFn: () => getLot(lotId), staleTime: 0, gcTime: 0 });
  const lot = server.data;
  const [qty, setQty] = useState('');
  const [days, setDays] = useState<string | null>(null);
  const [daysConfirmed, setDaysConfirmed] = useState(false);
  const [reason, setReason] = useState('');
  const [mfg, setMfg] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dupOk, setDupOk] = useState(false);

  const lis = lot?.rast_production_lot_ingredients ?? [];
  const mass = lis.filter((li) => !li.is_packaging);
  const packs = lis.filter((li) => li.is_packaging);
  const pending = lis.filter((li) => li.required && li.rast_ingredient_records.length === 0);
  const dupIngredients = lis.filter((li) => findDuplicateIds(li.rast_ingredient_records).size > 0);
  const batches = lot?.batch_count ?? 1;
  const c = lot ? calcLot(lis.map((li) => ({ ...li, name: li.ingredient_name_snapshot })), batches, lot.yield_kg_per_batch_snapshot) : null;

  const defDays = lot?.shelf_life_days_default_snapshot ?? null;
  const daysText = days ?? (defDays ? String(defDays) : '');
  const daysN = /^\d+$/.test(daysText) ? Number(daysText) : NaN;
  const daysValid = Number.isInteger(daysN) && daysN >= 1 && daysN <= 3650;
  const diverges = defDays !== null && daysValid && daysN !== defDays;
  const mfgText = mfg ?? (lot ? formatDateBR(lot.production_date) : '');
  const mfgISO = parseDateBR(mfgText);
  const today = todayISO();
  const mfgError = !mfgISO ? 'Data inválida. Use DD/MM/AAAA.' : lot && mfgISO < lot.production_date ? 'Não pode ser antes do início do lote.' : mfgISO > today ? 'Não pode ser no futuro.' : null;
  const exp = daysValid && mfgISO ? expirationDate(mfgISO, daysN) : null;
  const qtyParsed = qty.trim() ? parseQuantity(qty) : null;
  const qtyError = !qty.trim() ? 'Informe a quantidade total fabricada.' : qtyParsed === null || !(Number(qtyParsed) > 0) ? 'Quantidade inválida.' : (qtyParsed.split('.')[1]?.length ?? 0) > 3 ? 'Use no máximo 3 casas decimais.' : null;
  const ind = indicators(qtyError ? null : qtyParsed, c?.plannedProductionKg ?? null, batches);
  const reasonError = diverges && reason.trim().length < 10 ? 'Informe a justificativa ou a autorização (mínimo de 10 caracteres).' : null;
  const needsConfirm = defDays !== null && !diverges;
  const ready =
    !!lot && !busy && pending.length === 0 && !qtyError && daysValid && !mfgError && !reasonError &&
    (!needsConfirm || daysConfirmed) && (dupIngredients.length === 0 || dupOk);

  const submit = async () => {
    if (!lot || !ready || !mfgISO) return;
    setBusy(true);
    setError(null);
    try {
      await finalizeLot(lot.id, lot.version, {
        produced_quantity_kg: qtyParsed!,
        shelf_life_days: String(daysN),
        manufacturing_date: mfgISO,
        batch_count: batches,
        shelf_life_reason: diverges ? reason.trim() : null,
        notes: notes.trim() || null,
      });
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
      server.refetch();
    }
  };

  const recordLine = (r: Lot['rast_production_lot_ingredients'] extends (infer L)[] | undefined ? (L extends { rast_ingredient_records: (infer R)[] } ? R : never) : never, pack: boolean) => (
    <div key={r.id}>
      {r.internal_lot_snapshot && <strong>{r.internal_lot_snapshot} · Tonel {r.barrel_id_snapshot} · </strong>}
      {r.product_name} · {r.manufacturer_name ?? 'Não informado'} · lote {r.manufacturer_lot ?? 'Não informado'} · validade{' '}
      {r.expiration_date ? formatDateBR(r.expiration_date) : pack ? 'não informada' : 'Não informada'}
      {!pack && ` · ${formatQuantity(r.quantity)} ${r.unit}`}
      {r.notes && <span className="muted"> · {r.notes}</span>}
    </div>
  );

  return (
    <Modal
      title="Conferir e finalizar lote"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Voltar ao preenchimento</button>
          <button type="button" className="btn btn-success btn-lg" disabled={!ready} onClick={submit}>
            <CheckCircle2 size={20} /> {busy ? 'Finalizando…' : 'Confirmar e finalizar'}
          </button>
        </>
      }
    >
      {server.isLoading && <p className="muted">Conferindo os registros no servidor…</p>}
      {server.error && <Alert kind="error">{errorMessage(server.error)}</Alert>}
      {lot && c && (
        <>
          <p>
            Lote <span className="lot-no">{lot.lot_number}</span> · {lot.recipe_name_snapshot} · {batches} massada(s) · iniciado em {formatDateTimeBR(lot.created_at)} por {lot.created_by_name}
          </p>
          {pending.length > 0 && (
            <Alert kind="error">Faltam registros dos itens obrigatórios: <strong>{pending.map((p) => p.ingredient_name_snapshot).join(', ')}</strong>.</Alert>
          )}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Ingrediente da massa</th><th>Registros (fabricante · lote · validade · quantidade)</th><th className="num">Previsto</th><th className="num">Registrado</th></tr>
              </thead>
              <tbody>
                {mass.map((li) => {
                  const exp1 = expectedQuantity(li.reference_quantity, batches);
                  return (
                    <tr key={li.id}>
                      <td><strong>{li.ingredient_name_snapshot}</strong>{!li.required && <span className="muted small"> (opcional)</span>}</td>
                      <td className="small">{li.rast_ingredient_records.length === 0 ? <span className="muted">—</span> : li.rast_ingredient_records.map((r) => recordLine(r, false))}</td>
                      <td className="num nowrap">{exp1 ? `${formatQuantity(exp1)} ${li.unit}` : '—'}</td>
                      <td className="num nowrap">{formatTotals(sumByUnit(li.rast_ingredient_records))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {packs.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Embalagem em contato com o alimento</th><th>Registros (fabricante · lote · validade)</th></tr></thead>
                <tbody>
                  {packs.map((li) => (
                    <tr key={li.id}>
                      <td><strong>{li.ingredient_name_snapshot}</strong>{!li.required && <span className="muted small"> (opcional)</span>}</td>
                      <td className="small">{li.rast_ingredient_records.length === 0 ? <span className="muted">—</span> : li.rast_ingredient_records.map((r) => recordLine(r, true))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {dupIngredients.length > 0 && (
            <label className="check">
              <input type="checkbox" checked={dupOk} onChange={(e) => setDupOk(e.target.checked)} />
              Conferi os registros repetidos em {dupIngredients.map((d) => d.ingredient_name_snapshot).join(', ')} e estão corretos.
            </label>
          )}

          <h3 style={{ margin: '4px 0 0' }}>Produção e validade</h3>
          <div className="calc-grid">
            <div className="calc-item"><span className="k">Massadas</span><span className="v">{batches}</span></div>
            <div className="calc-item"><span className="k">Produção prevista</span><span className="v">{c.plannedProductionKg ? kg(c.plannedProductionKg) : 'Sem rendimento cadastrado'}</span></div>
            <div className={`calc-item${c.complete ? '' : ' warn'}`}><span className="k">Peso teórico</span><span className="v">{c.complete ? kg(c.theoreticalWeightKg) : 'Incompleto'}</span></div>
          </div>
          <div className="grid grid-3">
            <Field label="Quantidade total fabricada (kg) *" htmlFor="pq" error={qty ? qtyError ?? undefined : undefined}>
              <input id="pq" className="input" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d.,]/g, ''))} />
            </Field>
            <Field label="Data de fabricação *" htmlFor="pmfg" error={mfgError ?? undefined}>
              <DateInput id="pmfg" value={mfgText} onChange={setMfg} invalid={!!mfgError} />
            </Field>
            <Field
              label="Prazo de validade (dias) *"
              htmlFor="pdays"
              error={daysText && !daysValid ? 'Informe de 1 a 3650 dias.' : undefined}
              hint={defDays ? `Padrão da receita: ${defDays} dias` : 'A receita não tem prazo padrão: informe o prazo.'}
            >
              <input
                id="pdays"
                className="input"
                inputMode="numeric"
                value={daysText}
                onChange={(e) => {
                  setDays(e.target.value.replace(/\D/g, '').slice(0, 4));
                  setDaysConfirmed(false);
                }}
              />
            </Field>
          </div>
          {needsConfirm && daysValid && (
            <label className="check">
              <input type="checkbox" checked={daysConfirmed} onChange={(e) => setDaysConfirmed(e.target.checked)} />
              Confirmo o prazo de validade de {daysN} dias para este lote.
            </label>
          )}
          {diverges && (
            <Field label={`Justificativa ou autorização (prazo diferente do padrão de ${defDays} dias) *`} htmlFor="preason" error={reason ? reasonError ?? undefined : undefined}>
              <input id="preason" className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          )}
          <div className="calc-grid">
            <div className="calc-item"><span className="k">Validade calculada</span><span className="v">{exp ? formatDateBR(exp) : '—'}</span></div>
            {ind.yieldPerBatchKg && <div className="calc-item"><span className="k">Rendimento por massada</span><span className="v">{kg(ind.yieldPerBatchKg)}</span></div>}
            {ind.differenceKg && (
              <div className="calc-item"><span className="k">Diferença (realizado − previsto)</span><span className="v">{Number(ind.differenceKg) > 0 ? '+' : ''}{kg(ind.differenceKg)}</span></div>
            )}
            {ind.percentOfPlanned && <div className="calc-item"><span className="k">Realizado / previsto</span><span className="v">{formatQuantity(ind.percentOfPlanned)}%</span></div>}
          </div>
          <span className="small muted">
            Validade = data de fabricação + prazo em dias corridos (calculada e gravada pelo servidor). A diferença entre previsto e realizado é informativa e não representa perda.
          </span>
          <Field label="Observações" htmlFor="pn">
            <input id="pn" className="input" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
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
          unit: r.unit ?? '',
          spirit_receipt_id: r.spirit_receipt_id ?? '',
          notes: r.notes ?? '',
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
                    <strong>{it.ingredient_name}{it.is_packaging && <span className="badge pack-badge" style={{ marginLeft: 8 }}>Embalagem</span>}</strong>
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
  const [printing, setPrinting] = useState(false);
  const { profile } = useAuth();
  const canEdit = lot.status === 'EM_ABERTO' && (profile?.role === 'ADMIN' || lot.created_by === session?.user.id);
  const massLis = lis.filter((li) => !li.is_packaging);
  const packLis = lis.filter((li) => li.is_packaging);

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
              <span className="small"><strong>{filled} de {required.length}</strong> itens obrigatórios preenchidos</span>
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
            <BatchPanel lot={lot} reload={reload} onPrint={() => setPrinting(true)} canEdit={canEdit} />
            <h2 className="section-title">Ingredientes da massa</h2>
            {massLis.map((li) => (
              <IngredientCard
                key={li.id}
                batchCount={lot.batch_count ?? 1}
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
            {packLis.length > 0 && (
              <>
                <h2 className="section-title"><Package size={16} /> Embalagens em contato com o alimento</h2>
                <p className="muted small" style={{ margin: 0 }}>
                  Registre produto, fabricante e lote de cada embalagem usada (sem quantidade). Pode haver mais de um lote ou fabricante.
                </p>
                {packLis.map((li) => (
                  <IngredientCard
                    key={li.id}
                    batchCount={lot.batch_count ?? 1}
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
      {printing && <LabelPrintDialog lot={lot} onClose={() => setPrinting(false)} />}
      {reuseOpen && (
        <ReuseDialog
          lot={lot}
          entries={drafts.entries}
          onClose={() => setReuseOpen(false)}
          onApply={(sources, from) => {
            drafts.applyReuse(sources, from);
            setShowAllErrors(true);
            setReuseOpen(false);
            toast('Dados carregados. Confira cada registro e informe a quantidade usada dos ingredientes.');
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
