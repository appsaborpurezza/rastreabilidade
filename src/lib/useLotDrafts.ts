// Salvamento progressivo dos registros de ingredientes de um lote em aberto.
// - Cada alteração é guardada localmente (rascunho) e enviada ao servidor após uma pausa na digitação (debounce).
// - O status "Salvo" só aparece depois da confirmação do servidor.
// - Controle de versão por registro evita sobrescrever alterações feitas em outra tela.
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
}

export const SAVE_DEBOUNCE_MS = 1200;

function draftFromRecord(r: IngredientRecord): RecordDraft {
  return {
    product_name: r.product_name ?? '',
    manufacturer_name: r.manufacturer_name ?? '',
    manufacturer_lot: r.manufacturer_lot ?? '',
    manufacturing_date: formatDateBR(r.manufacturing_date),
    expiration_date: formatDateBR(r.expiration_date),
    quantity: formatQuantity(r.quantity).replace(/\./g, ''),
    unit: r.unit,
  };
}

function blankEntry(li: LotIngredient): Entry {
  const product = li.tracking_requirements_snapshot?.exempt?.includes('manufacturer')
    ? li.tracking_requirements_snapshot?.origin_hint ?? ''
    : li.ingredient_name_snapshot;
  return { id: crypto.randomUUID(), liId: li.id, draft: emptyDraft(product, li.unit), version: 0, status: 'new', errors: {}, touched: [], rev: 0, createdAt: Date.now() };
}

const storageKey = (lotId: string) => `sp-rast-rascunho-${lotId}`;

interface StoredDraft {
  id: string;
  liId: string;
  draft: RecordDraft;
  version: number;
  createdAt: number;
}

export function useLotDrafts(lot: Lot, onConflict: () => void) {
  const lis = useMemo(() => lot.rast_production_lot_ingredients ?? [], [lot]);
  const liById = useMemo(() => new Map(lis.map((li) => [li.id, li])), [lis]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [recovered, setRecovered] = useState(0);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const entriesRef = useRef<Entry[]>([]);
  entriesRef.current = entries;
  const inFlight = useRef(new Set<string>());

  // Inicializa a partir do servidor + rascunhos locais que não chegaram ao servidor.
  useEffect(() => {
    const server: Entry[] = [];
    lis.forEach((li) =>
      li.rast_ingredient_records.forEach((r, i) =>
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
        }),
      ),
    );
    let stored: StoredDraft[] = [];
    try {
      stored = JSON.parse(localStorage.getItem(storageKey(lot.id)) ?? '[]');
    } catch {
      stored = [];
    }
    let restored = 0;
    for (const s of stored) {
      if (!liById.has(s.liId)) continue;
      const existing = server.find((e) => e.id === s.id);
      if (existing) {
        if (existing.version === s.version && JSON.stringify(existing.draft) !== JSON.stringify(s.draft)) {
          existing.draft = s.draft;
          existing.status = 'dirty';
          existing.touched = Object.keys(s.draft) as RecordField[];
          restored++;
        }
      } else if (s.version === 0) {
        server.push({ id: s.id, liId: s.liId, draft: s.draft, version: 0, status: 'dirty', errors: {}, touched: Object.keys(s.draft) as RecordField[], rev: 0, createdAt: s.createdAt });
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lot.id, lot.version]);

  // Guarda localmente o que ainda não foi confirmado pelo servidor.
  useEffect(() => {
    const pending: StoredDraft[] = entries
      .filter((e) => e.status !== 'saved' && e.status !== 'new')
      .map((e) => ({ id: e.id, liId: e.liId, draft: e.draft, version: e.version, createdAt: e.createdAt }));
    if (pending.length) localStorage.setItem(storageKey(lot.id), JSON.stringify(pending));
    else localStorage.removeItem(storageKey(lot.id));
  }, [entries, lot.id]);

  const patch = useCallback((id: string, fn: (e: Entry) => Entry) => {
    setEntries((list) => list.map((e) => (e.id === id ? fn(e) : e)));
  }, []);

  const exemptOf = useCallback((liId: string) => liById.get(liId)?.tracking_requirements_snapshot?.exempt ?? [], [liById]);

  const saveNow = useCallback(
    async (id: string) => {
      const entry = entriesRef.current.find((e) => e.id === id);
      if (!entry || entry.status === 'saved' || entry.status === 'new') return;
      if (inFlight.current.has(id)) {
        // Já existe um envio em andamento: tenta de novo logo depois.
        timers.current.set(id, setTimeout(() => saveNow(id), 400));
        return;
      }
      const { errors, payload } = validateDraft(entry.draft, exemptOf(entry.liId), lot.production_date);
      if (!payload) {
        patch(id, (e) => ({ ...e, status: 'invalid', errors }));
        return;
      }
      const rev = entry.rev;
      inFlight.current.add(id);
      patch(id, (e) => ({ ...e, status: 'saving', errors: {}, serverError: undefined, offline: false, conflict: false }));
      try {
        const rec = await saveRecord(id, entry.liId, entry.version, payload);
        patch(id, (e) => ({ ...e, version: rec.version, status: e.rev === rev ? 'saved' : 'dirty' }));
        const latest = entriesRef.current.find((e) => e.id === id);
        if (latest && latest.rev !== rev) timers.current.set(id, setTimeout(() => saveNow(id), 50));
      } catch (err) {
        const ae = toAppError(err);
        patch(id, (e) => ({ ...e, status: 'error', serverError: ae.message, offline: ae.offline, conflict: ae.conflict }));
        if (ae.conflict) onConflict();
      } finally {
        inFlight.current.delete(id);
      }
    },
    [exemptOf, lot.production_date, onConflict, patch],
  );

  const schedule = useCallback(
    (id: string, ms = SAVE_DEBOUNCE_MS) => {
      const t = timers.current.get(id);
      if (t) clearTimeout(t);
      timers.current.set(id, setTimeout(() => saveNow(id), ms));
    },
    [saveNow],
  );

  const change = useCallback(
    (id: string, field: RecordField, value: string) => {
      setEntries((list) =>
        list.map((e) => {
          if (e.id !== id) return e;
          const draft = { ...e.draft, [field]: value };
          const { errors } = validateDraft(draft, exemptOf(e.liId), lot.production_date);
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
    [exemptOf, lot.production_date, schedule],
  );

  const add = useCallback((li: LotIngredient) => {
    const e = blankEntry(li);
    setEntries((list) => [...list, e]);
    return e.id;
  }, []);

  const remove = useCallback(
    async (id: string) => {
      const entry = entriesRef.current.find((e) => e.id === id);
      if (!entry) return;
      const t = timers.current.get(id);
      if (t) clearTimeout(t);
      if (entry.version > 0 || inFlight.current.has(id)) {
        await deleteRecord(id); // erros sobem para a tela
      }
      setEntries((list) => list.filter((e) => e.id !== id));
    },
    [],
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

  const clearLocal = useCallback(() => localStorage.removeItem(storageKey(lot.id)), [lot.id]);

  return { entries, change, add, remove, saveNow, retryAll, flush, summary, recovered, clearLocal };
}
