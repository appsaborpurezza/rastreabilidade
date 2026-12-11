// Salvamento progressivo dos registros de ingredientes de um lote em aberto.
// - Cada alteração é guardada localmente (rascunho) e enviada ao servidor após uma pausa na digitação (debounce).
// - O rascunho local é vinculado ao usuário autenticado E ao lote: em aparelho compartilhado, o que um
//   usuário digitou nunca é carregado nem enviado pela sessão de outro.
// - O status "Salvo" só aparece depois da confirmação do servidor.
// - Controle de versão por registro evita sobrescrever alterações feitas em outra tela.
// - Exclusão x salvamento em andamento: o registro excluído é marcado na hora; envios atrasados são
//   descartados aqui e recusados pelo servidor (que não recria um registro excluído).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { deleteRecord, saveRecord } from './api';
import { toAppError } from './errors';
import { formatDateBR, formatQuantity } from './format';
import type { IngredientRecord, Lot, LotIngredient } from './types';
import { emptyDraft, validateDraft, type RecordDraft, type RecordErrors, type RecordField } from './validation';

export type EntryStatus = 'new' | 'saved' | 'dirty' | 'saving' | 'error' | 'invalid';

export interface Entry {
  id: string;
  liId: string;
  draft: RecordDraft;
  version: number; // 0 = ainda não existe no servidor
  status: EntryStatus;
  errors: RecordErrors;
  touched: RecordField[];
  serverError?: string;
  offline?: boolean;
  conflict?: boolean;
  rev: number;
  createdAt: number;
  /** Dados trazidos do último lote: exigem conferência e nova quantidade. */
  reusedFrom?: string;
}

export const SAVE_DEBOUNCE_MS = 1200;

export function draftFromRecord(r: IngredientRecord): RecordDraft {
  return {
    product_name: r.product_name ?? '',
    manufacturer_name: r.manufacturer_name ?? '',
    manufacturer_lot: r.manufacturer_lot ?? '',
    manufacturing_date: formatDateBR(r.manufacturing_date),
    expiration_date: formatDateBR(r.expiration_date),
    quantity: r.quantity === null ? '' : formatQuantity(r.quantity).replace(/\./g, ''),
    unit: r.unit ?? '',
    spirit_receipt_id: r.spirit_receipt_id ?? '',
    notes: r.notes ?? '',
  };
}

function blankEntry(li: LotIngredient): Entry {
  const product = li.ingredient_kind === 'AGUARDENTE' ? '' : li.ingredient_name_snapshot;
  return { id: crypto.randomUUID(), liId: li.id, draft: emptyDraft(product, li.unit), version: 0, status: 'new', errors: {}, touched: [], rev: 0, createdAt: Date.now() };
}

export const draftStorageKey = (userId: string, lotId: string) => `sp-rast-rascunho-${userId}-${lotId}`;
/** Chave da V1.0, sem usuário: não é mais lida (não se sabe quem digitou) e é apagada. */
const legacyKey = (lotId: string) => `sp-rast-rascunho-${lotId}`;

interface StoredDraft {
  id: string;
  liId: string;
  draft: RecordDraft;
  version: number;
  createdAt: number;
  reusedFrom?: string;
}

/** Dados de origem a reaproveitar (sem quantidade). */
export interface ReuseSource {
  liId: string;
  drafts: Omit<RecordDraft, 'quantity'>[];
}

export function useLotDrafts(lot: Lot, userId: string, onConflict: () => void) {
  const lis = useMemo(() => lot.rast_production_lot_ingredients ?? [], [lot]);
  const liById = useMemo(() => new Map(lis.map((li) => [li.id, li])), [lis]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [recovered, setRecovered] = useState(0);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const entriesRef = useRef<Entry[]>([]);
  entriesRef.current = entries;
  const inFlight = useRef(new Map<string, Promise<unknown>>());
  const deleted = useRef(new Set<string>());
  const sent = useRef(new Set<string>());
  const key = draftStorageKey(userId, lot.id);

  // Inicializa a partir do servidor + rascunhos locais deste usuário que não chegaram ao servidor.
  useEffect(() => {
    try {
      localStorage.removeItem(legacyKey(lot.id));
    } catch {
      /* ignora */
    }
    const server: Entry[] = [];
    lis.forEach((li) =>
      li.rast_ingredient_records.forEach((r, i) => {
        if (deleted.current.has(r.id)) return;
        server.push({
          id: r.id,
          liId: li.id,
          draft: draftFromRecord(r),
          version: r.version,
          status: 'saved',
          errors: {},
          touched: [],
          rev: 0,
          createdAt: Date.parse(r.created_at) || i,
        });
      }),
    );
    let stored: StoredDraft[] = [];
    try {
      stored = JSON.parse(localStorage.getItem(key) ?? '[]');
    } catch {
      stored = [];
    }
    let restored = 0;
    for (const s of stored) {
      if (!liById.has(s.liId) || deleted.current.has(s.id)) continue;
      const draft = { ...emptyDraft('', s.draft.unit), ...s.draft };
      const existing = server.find((e) => e.id === s.id);
      if (existing) {
        if (existing.version === s.version && JSON.stringify(existing.draft) !== JSON.stringify(draft)) {
          existing.draft = draft;
          existing.status = 'dirty';
          existing.touched = Object.keys(draft) as RecordField[];
          restored++;
        }
      } else if (s.version === 0) {
        const sli = liById.get(s.liId);
        const { errors, payload } = validateDraft(draft, sli?.ingredient_kind, lot.production_date, !!sli?.is_packaging);
        server.push({
          id: s.id, liId: s.liId, draft, version: 0, status: payload ? 'dirty' : 'invalid', errors,
          touched: Object.keys(draft) as RecordField[], rev: 0, createdAt: s.createdAt, reusedFrom: s.reusedFrom,
        });
        restored++;
      }
    }
    server.sort((a, b) => a.createdAt - b.createdAt);
    // Um registro em branco por ingrediente ainda sem registros: o líder já começa digitando.
    lis.forEach((li, i) => {
      if (!server.some((e) => e.liId === li.id)) {
        server.push({ ...blankEntry(li), createdAt: Date.now() + i });
      }
    });
    setEntries(server);
    setRecovered(restored);
    // Envia o que foi recuperado.
    server.filter((e) => e.status === 'dirty').forEach((e) => {
      const t = setTimeout(() => saveNowRef.current(e.id), 300);
      timers.current.set(e.id, t);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lot.id, lot.version, key]);

  // Guarda localmente (por usuário e lote) o que ainda não foi confirmado pelo servidor.
  useEffect(() => {
    const pending: StoredDraft[] = entries
      .filter((e) => e.status !== 'saved' && e.status !== 'new')
      .map((e) => ({ id: e.id, liId: e.liId, draft: e.draft, version: e.version, createdAt: e.createdAt, reusedFrom: e.reusedFrom }));
    try {
      if (pending.length) localStorage.setItem(key, JSON.stringify(pending));
      else localStorage.removeItem(key);
    } catch {
      /* armazenamento indisponível: segue só em memória */
    }
  }, [entries, key]);

  const patch = useCallback((id: string, fn: (e: Entry) => Entry) => {
    setEntries((list) => list.map((e) => (e.id === id ? fn(e) : e)));
  }, []);

  const kindOf = useCallback((liId: string) => liById.get(liId)?.ingredient_kind, [liById]);
  const packOf = useCallback((liId: string) => !!liById.get(liId)?.is_packaging, [liById]);

  const saveNowRef = useRef<(id: string) => Promise<void>>(async () => {});
  const saveNow = useCallback(
    async (id: string) => {
      if (deleted.current.has(id)) return;
      const entry = entriesRef.current.find((e) => e.id === id);
      if (!entry || entry.status === 'saved' || entry.status === 'new') return;
      if (inFlight.current.has(id)) {
        // Já existe um envio em andamento: tenta de novo logo depois.
        timers.current.set(id, setTimeout(() => saveNowRef.current(id), 400));
        return;
      }
      const { errors, payload } = validateDraft(entry.draft, kindOf(entry.liId), lot.production_date, packOf(entry.liId));
      if (!payload) {
        patch(id, (e) => ({ ...e, status: 'invalid', errors }));
        return;
      }
      const rev = entry.rev;
      sent.current.add(id);
      patch(id, (e) => ({ ...e, status: 'saving', errors: {}, serverError: undefined, offline: false, conflict: false }));
      const req = saveRecord(id, entry.liId, entry.version, payload);
      inFlight.current.set(id, req);
      try {
        const rec = await req;
        if (deleted.current.has(id)) return; // excluído enquanto salvava: não confirma nem reenvia
        patch(id, (e) => ({ ...e, version: rec.version, status: e.rev === rev ? 'saved' : 'dirty', reusedFrom: e.rev === rev ? undefined : e.reusedFrom }));
        const latest = entriesRef.current.find((e) => e.id === id);
        if (latest && latest.rev !== rev) timers.current.set(id, setTimeout(() => saveNowRef.current(id), 50));
      } catch (err) {
        if (deleted.current.has(id)) return;
        const ae = toAppError(err);
        if (ae.hint === 'REMOVIDO') {
          deleted.current.add(id);
          setEntries((list) => list.filter((e) => e.id !== id));
          return;
        }
        patch(id, (e) => ({ ...e, status: 'error', serverError: ae.message, offline: ae.offline, conflict: ae.conflict }));
        if (ae.conflict) onConflict();
      } finally {
        inFlight.current.delete(id);
      }
    },
    [kindOf, packOf, lot.production_date, onConflict, patch],
  );
  saveNowRef.current = saveNow;

  const schedule = useCallback((id: string, ms = SAVE_DEBOUNCE_MS) => {
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.set(id, setTimeout(() => saveNowRef.current(id), ms));
  }, []);

  const change = useCallback(
    (id: string, field: RecordField, value: string) => {
      if (deleted.current.has(id)) return;
      setEntries((list) =>
        list.map((e) => {
          if (e.id !== id) return e;
          const draft = { ...e.draft, [field]: value };
          const { errors } = validateDraft(draft, kindOf(e.liId), lot.production_date, packOf(e.liId));
          return {
            ...e,
            draft,
            errors,
            touched: e.touched.includes(field) ? e.touched : [...e.touched, field],
            status: e.status === 'saving' ? 'saving' : 'dirty',
            rev: e.rev + 1,
          };
        }),
      );
      schedule(id);
    },
    [kindOf, packOf, lot.production_date, schedule],
  );

  const add = useCallback((li: LotIngredient) => {
    const e = blankEntry(li);
    setEntries((list) => [...list, e]);
    return e.id;
  }, []);

  const remove = useCallback(async (id: string) => {
    const entry = entriesRef.current.find((e) => e.id === id);
    if (!entry) return;
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
    deleted.current.add(id);
    try {
      // Espera um envio em andamento terminar antes de excluir no servidor.
      const pending = inFlight.current.get(id);
      if (pending) await pending.catch(() => undefined);
      if (entry.version > 0 || sent.current.has(id)) {
        await deleteRecord(id); // idempotente; erros sobem para a tela
      }
    } catch (e) {
      deleted.current.delete(id);
      throw e;
    }
    setEntries((list) => list.filter((e) => e.id !== id));
  }, []);

  /** Traz os dados de origem do último lote. Não envia nada: a quantidade precisa ser informada de novo. */
  const applyReuse = useCallback(
    (sources: ReuseSource[], sourceLotNumber: string) => {
      setEntries((list) => {
        let out = [...list];
        let n = 0;
        for (const src of sources) {
          const li = liById.get(src.liId);
          if (!li || src.drafts.length === 0) continue;
          // Substitui somente o registro em branco ainda não preenchido.
          out = out.filter((e) => !(e.liId === src.liId && e.status === 'new'));
          for (const d of src.drafts) {
            const draft: RecordDraft = { ...emptyDraft('', li.unit), ...d, quantity: '' };
            const { errors, payload } = validateDraft(draft, li.ingredient_kind, lot.production_date, !!li.is_packaging);
            // Ingredientes exigem nova quantidade; embalagens (sem quantidade) são salvas se estiverem válidas.
            const packReady = !!li.is_packaging && !!payload;
            out.push({
              id: crypto.randomUUID(), liId: li.id, draft, version: 0, status: packReady ? 'dirty' : 'invalid', errors,
              touched: li.is_packaging ? (Object.keys(draft) as RecordField[]) : ['quantity'], rev: 0, createdAt: Date.now() + n++, reusedFrom: sourceLotNumber,
            });
          }
        }
        return out;
      });
      // Embalagens reaproveitadas e válidas seguem para o servidor como qualquer alteração.
      setTimeout(() => entriesRef.current.filter((e) => e.status === 'dirty').forEach((e) => schedule(e.id, 0)), 50);
    },
    [liById, lot.production_date, schedule],
  );

  const retryAll = useCallback(() => {
    entriesRef.current.filter((e) => e.status === 'error' || e.status === 'dirty').forEach((e) => schedule(e.id, 10));
  }, [schedule]);

  /** Força o envio imediato de tudo que estiver pendente. */
  const flush = useCallback(() => {
    entriesRef.current.filter((e) => e.status === 'dirty').forEach((e) => schedule(e.id, 0));
  }, [schedule]);

  // Volta a tentar quando a internet retorna.
  useEffect(() => {
    const on = () => retryAll();
    window.addEventListener('online', on);
    return () => window.removeEventListener('online', on);
  }, [retryAll]);

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearTimeout(t));
  }, []);

  const summary = useMemo(() => {
    const count = (s: EntryStatus) => entries.filter((e) => e.status === s).length;
    return {
      saving: count('saving'),
      dirty: count('dirty'),
      error: count('error'),
      invalid: count('invalid'),
      offline: entries.some((e) => e.status === 'error' && e.offline),
      allSaved: entries.every((e) => e.status === 'saved' || e.status === 'new'),
    };
  }, [entries]);

  const clearLocal = useCallback(() => {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignora */
    }
  }, [key]);

  return { entries, change, add, remove, applyReuse, saveNow, retryAll, flush, summary, recovered, clearLocal };
}
