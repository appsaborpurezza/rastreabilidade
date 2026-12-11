// Acesso a dados. Cada função devolve só os campos usados pela tela.
import { supabase } from './supabase';
import { toAppError } from './errors';
import type {
  AuditLog,
  Ingredient,
  IngredientRecord,
  LabelPrint,
  LotCalcResult,
  Lot,
  LotStatus,
  Profile,
  Recipe,
  RecipeLine,
  ReleaseStatus,
  Settings,
  SpiritReceipt,
  TraceRow,
  TrackingRequirements,
} from './types';
import type { RecordPayload } from './validation';

async function run<T>(p: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  let res: { data: T | null; error: unknown };
  try {
    res = await p;
  } catch (e) {
    throw toAppError(e);
  }
  if (res.error) throw toAppError(res.error);
  return res.data as T;
}

// ---------------- Perfil ----------------
export async function fetchMyProfile(userId: string): Promise<Profile | null> {
  return run(
    supabase
      .from('rast_profiles')
      .select('user_id, full_name, email, role, active, must_change_password, created_at')
      .eq('user_id', userId)
      .maybeSingle(),
  );
}

// ---------------- Início ----------------
export interface Dashboard {
  started_today: number;
  open: number;
  finished_today: number;
  my_open: { id: string; lot_number: string; recipe_name: string | null; created_at: string }[];
  latest: { id: string; lot_number: string; recipe_name: string | null; status: LotStatus; created_at: string; created_by_name: string }[];
}
export async function fetchDashboard(): Promise<Dashboard> {
  return run(supabase.rpc('rast_dashboard'));
}

// ---------------- Ingredientes ----------------
const ING_COLS =
  'id, code, name, default_unit, tracking_requirements, kind, is_packaging, density_kg_per_l, unit_weight_kg, notes, active, created_at, created_by';
export async function listIngredients(): Promise<Ingredient[]> {
  return run(supabase.from('rast_ingredients').select(ING_COLS).order('name'));
}
export interface IngredientInput {
  code: string | null;
  name: string;
  default_unit: string | null;
  tracking_requirements?: TrackingRequirements;
  kind: Ingredient['kind'];
  is_packaging: boolean;
  density_kg_per_l: string | null;
  unit_weight_kg: string | null;
  notes: string | null;
  active: boolean;
}
export async function saveIngredient(id: string | null, input: IngredientInput): Promise<Ingredient> {
  if (id) return run(supabase.from('rast_ingredients').update(input).eq('id', id).select(ING_COLS).single());
  return run(supabase.from('rast_ingredients').insert(input).select(ING_COLS).single());
}
export async function setIngredientActive(id: string, active: boolean): Promise<void> {
  await run(supabase.from('rast_ingredients').update({ active }).eq('id', id).select('id').single());
}
/** Exclusão segura: o servidor só exclui cadastros nunca usados e explica o motivo do bloqueio. */
export async function deleteIngredient(id: string): Promise<{ deleted: boolean }> {
  return run(supabase.rpc('rast_delete_ingredient', { p_id: id }));
}
export interface CatalogUsage {
  ingredients: Record<string, { recipes: number; lots: number }>;
  recipes: Record<string, { lots: number }>;
}
export async function catalogUsage(): Promise<CatalogUsage> {
  return run(supabase.rpc('rast_catalog_usage'));
}

// ---------------- Receitas ----------------
const RECIPE_COLS =
  'id, code, name, description, notes, active, yield_kg_per_batch, shelf_life_days, created_at, updated_at, rast_recipe_ingredients(id, ingredient_id, reference_quantity, unit, required, display_order)';
export async function listRecipes(): Promise<Recipe[]> {
  return run(supabase.from('rast_recipes').select(RECIPE_COLS).order('name'));
}
export async function getRecipe(id: string): Promise<Recipe> {
  return run(supabase.from('rast_recipes').select(RECIPE_COLS).eq('id', id).single());
}
export interface RecipeInput {
  code: string;
  name: string;
  description: string;
  notes: string;
  active: boolean;
  /** kg por massada; vazio = não informado (nunca presumido). */
  yield_kg_per_batch: string;
  /** dias; vazio = não informado. */
  shelf_life_days: string;
  lines: Pick<RecipeLine, 'ingredient_id' | 'reference_quantity' | 'unit' | 'required'>[];
}
export async function saveRecipe(id: string | null, r: RecipeInput): Promise<Recipe> {
  return run(
    supabase.rpc('rast_save_recipe_v2', {
      p_id: id,
      p_recipe: {
        code: r.code,
        name: r.name,
        description: r.description,
        notes: r.notes,
        active: r.active,
        yield_kg_per_batch: r.yield_kg_per_batch.trim() || null,
        shelf_life_days: r.shelf_life_days.trim() || null,
      },
      p_lines: r.lines,
    }),
  );
}
export async function setRecipeActive(id: string, active: boolean) {
  return run(supabase.rpc('rast_set_recipe_active', { p_id: id, p_active: active }));
}
export async function deleteRecipe(id: string): Promise<{ deleted: boolean }> {
  return run(supabase.rpc('rast_delete_recipe', { p_id: id }));
}
export async function duplicateRecipe(id: string, name: string | null): Promise<Recipe> {
  return run(supabase.rpc('rast_duplicate_recipe', { p_id: id, p_name: name }));
}

// ---------------- Configurações ----------------
export async function getSettings(): Promise<Settings> {
  return run(
    supabase
      .from('rast_settings')
      .select('id, lot_prefix, next_lot_number, lot_padding, spirit_prefix, spirit_next_number, spirit_padding, updated_at')
      .eq('id', 1)
      .single(),
  );
}
export async function getLastLotNumber(): Promise<{ lot_number: string; numeric_sequence: number } | null> {
  return run(
    supabase.from('rast_production_lots').select('lot_number, numeric_sequence').order('numeric_sequence', { ascending: false }).limit(1).maybeSingle(),
  );
}
export async function updateSpiritSettings(prefix: string, next: number, padding: number, reason: string | null) {
  return run(supabase.rpc('rast_update_spirit_settings', { p_prefix: prefix, p_next: next, p_padding: padding, p_reason: reason }));
}
export async function getLastSpiritNumber(): Promise<{ internal_lot: string; numeric_sequence: number } | null> {
  return run(
    supabase.from('rast_spirit_receipts').select('internal_lot, numeric_sequence').order('numeric_sequence', { ascending: false }).limit(1).maybeSingle(),
  );
}
export async function updateSettings(prefix: string, next: number, padding: number, reason: string | null) {
  return run(supabase.rpc('rast_update_settings', { p_prefix: prefix, p_next: next, p_padding: padding, p_reason: reason }));
}

// ---------------- Lotes ----------------
const LOT_COLS =
  'id, lot_number, numeric_sequence, recipe_id, recipe_name_snapshot, recipe_code_snapshot, status, production_date, created_at, created_by, created_by_name, finalized_at, finalized_by_name, produced_quantity, produced_unit, notes, version, correction_count, cancelled_at, cancelled_by_name, cancellation_reason, rules_version, batch_count, yield_kg_per_batch_snapshot, shelf_life_days_default_snapshot, shelf_life_days, shelf_life_reason, manufacturing_date, expiration_date, planned_production_kg, theoretical_weight_kg, theoretical_weight_complete';
const LOT_DETAIL = `${LOT_COLS}, rast_production_lot_ingredients(id, production_lot_id, ingredient_id, ingredient_name_snapshot, ingredient_code_snapshot, reference_quantity, unit, required, tracking_requirements_snapshot, ingredient_kind, is_packaging, density_kg_per_l_snapshot, unit_weight_kg_snapshot, display_order, rast_ingredient_records(id, production_lot_ingredient_id, product_name, manufacturer_name, manufacturer_lot, manufacturing_date, expiration_date, quantity, unit, notes, spirit_receipt_id, internal_lot_snapshot, supplier_name_snapshot, invoice_number_snapshot, barrel_id_snapshot, version, created_at, created_by, updated_at))`;

export async function createLot(requestId: string): Promise<{ id: string; lot_number: string; reused: boolean }> {
  return run(supabase.rpc('rast_create_lot', { p_request_id: requestId }));
}

export async function getLot(id: string): Promise<Lot> {
  const lot = await run<Lot>(supabase.from('rast_production_lots').select(LOT_DETAIL).eq('id', id).single());
  return sortLot(lot);
}

export async function findLotsByNumber(q: string): Promise<Pick<Lot, 'id' | 'lot_number' | 'recipe_name_snapshot' | 'production_date' | 'status'>[]> {
  const term = q.trim().replace(/[%_,()]/g, '');
  return run(
    supabase
      .from('rast_production_lots')
      .select('id, lot_number, recipe_name_snapshot, production_date, status')
      .ilike('lot_number', `%${term}%`)
      .order('numeric_sequence', { ascending: false })
      .limit(20),
  );
}

function sortLot(lot: Lot): Lot {
  lot.rast_production_lot_ingredients?.sort((a, b) => a.display_order - b.display_order);
  lot.rast_production_lot_ingredients?.forEach((li) =>
    li.rast_ingredient_records.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
  );
  return lot;
}

/** Versão e massadas atuais do lote (consulta leve, antes de alterar as massadas). */
export async function getLotHead(id: string): Promise<{ version: number; batch_count: number; status: LotStatus }> {
  return run(supabase.from('rast_production_lots').select('version, batch_count, status').eq('id', id).single());
}
export async function setLotRecipe(lotId: string, recipeId: string) {
  return run(supabase.rpc('rast_set_lot_recipe', { p_lot_id: lotId, p_recipe_id: recipeId }));
}
export async function saveRecord(recordId: string, lotIngredientId: string, expectedVersion: number, data: RecordPayload): Promise<IngredientRecord> {
  return run(
    supabase.rpc('rast_save_record', {
      p_record_id: recordId,
      p_lot_ingredient_id: lotIngredientId,
      p_expected_version: expectedVersion,
      p_data: data,
    }),
  );
}
export async function deleteRecord(recordId: string) {
  return run(supabase.rpc('rast_delete_record', { p_record_id: recordId }));
}
export interface FinalizeInput {
  produced_quantity_kg: string;
  shelf_life_days: string;
  manufacturing_date: string;
  batch_count: number;
  shelf_life_reason: string | null;
  notes: string | null;
}
/** Finalização V1.2: o servidor revalida tudo e calcula a validade (fabricação + prazo). */
export async function finalizeLot(lotId: string, version: number, data: FinalizeInput): Promise<{ id: string; status: string; already: boolean; expiration_date?: string }> {
  return run(supabase.rpc('rast_finalize_lot_v2', { p_lot_id: lotId, p_expected_version: version, p_data: data }));
}
export async function setBatchCount(lotId: string, version: number, count: number): Promise<{ id: string; version: number; batch_count: number; unchanged: boolean; labels_printed: boolean }> {
  return run(supabase.rpc('rast_set_batch_count', { p_lot_id: lotId, p_expected_version: version, p_batch_count: count }));
}
export async function lotCalc(lotId: string): Promise<LotCalcResult> {
  return run(supabase.rpc('rast_lot_calc', { p_lot_id: lotId }));
}
export async function logLabelPrint(
  lotId: string,
  copies: number,
  mode: LabelPrint['mode'],
  batches: number[] | null,
  method: LabelPrint['method'],
): Promise<LabelPrint> {
  return run(supabase.rpc('rast_log_label_print', { p_lot_id: lotId, p_copies: copies, p_mode: mode, p_batches: batches, p_method: method }));
}
export async function labelPrints(lotId: string): Promise<LabelPrint[]> {
  return run(
    supabase
      .from('rast_label_prints')
      .select('id, production_lot_id, lot_number_snapshot, copies, mode, batch_numbers, method, status, requested_at, requested_by_name')
      .eq('production_lot_id', lotId)
      .order('requested_at'),
  );
}
export async function cancelLot(lotId: string, reason: string) {
  return run(supabase.rpc('rast_cancel_lot', { p_lot_id: lotId, p_reason: reason }));
}
export async function correctRecord(recordId: string | null, lotIngredientId: string, data: RecordPayload, reason: string) {
  return run(
    supabase.rpc('rast_correct_record', { p_record_id: recordId, p_lot_ingredient_id: lotIngredientId, p_data: data, p_reason: reason }),
  );
}
export interface CorrectLotInput {
  produced_quantity: string | null;
  produced_unit: string | null;
  notes: string | null;
  batch_count?: number;
  shelf_life_days?: string | null;
  manufacturing_date?: string | null;
}
export async function correctLot(lotId: string, data: CorrectLotInput, reason: string) {
  return run(supabase.rpc('rast_correct_lot_v2', { p_lot_id: lotId, p_data: data, p_reason: reason }));
}
export async function lotHistory(lotId: string): Promise<AuditLog[]> {
  return run(
    supabase
      .from('rast_audit_logs')
      .select('id, entity_type, entity_id, production_lot_id, action, previous_data, new_data, reason, performed_by_name, performed_at')
      .eq('production_lot_id', lotId)
      .order('performed_at'),
  );
}

export interface LotFilters {
  lotNumber?: string;
  recipeId?: string;
  dateFrom?: string;
  dateTo?: string;
  userId?: string;
  status?: LotStatus | '';
}
export type LotListRow = Pick<
  Lot,
  | 'id' | 'lot_number' | 'recipe_name_snapshot' | 'production_date' | 'created_at' | 'created_by_name' | 'produced_quantity' | 'produced_unit'
  | 'status' | 'correction_count' | 'finalized_at' | 'batch_count' | 'expiration_date' | 'planned_production_kg'
>;
const LIST_COLS =
  'id, lot_number, recipe_name_snapshot, production_date, created_at, created_by_name, produced_quantity, produced_unit, status, correction_count, finalized_at, batch_count, expiration_date, planned_production_kg';

function applyLotFilters<Q extends { ilike: Function; eq: Function; gte: Function; lte: Function }>(q: Q, f: LotFilters): Q {
  let r: any = q;
  if (f.lotNumber?.trim()) r = r.ilike('lot_number', `%${f.lotNumber.trim().replace(/[%_,()]/g, '')}%`);
  if (f.recipeId) r = r.eq('recipe_id', f.recipeId);
  if (f.dateFrom) r = r.gte('production_date', f.dateFrom);
  if (f.dateTo) r = r.lte('production_date', f.dateTo);
  if (f.userId) r = r.eq('created_by', f.userId);
  if (f.status) r = r.eq('status', f.status);
  return r;
}

export async function listLots(f: LotFilters, page: number, pageSize: number): Promise<{ rows: LotListRow[]; total: number }> {
  let q = supabase.from('rast_production_lots').select(LIST_COLS, { count: 'exact' });
  q = applyLotFilters(q, f);
  const from = page * pageSize;
  let res;
  try {
    res = await q.order('created_at', { ascending: false }).range(from, from + pageSize - 1);
  } catch (e) {
    throw toAppError(e);
  }
  if (res.error) throw toAppError(res.error);
  return { rows: (res.data ?? []) as LotListRow[], total: res.count ?? 0 };
}

/** Exportação completa: busca todas as páginas (sem limite total). */
export async function listLotsForExport(f: LotFilters, onProgress?: (n: number) => void): Promise<LotListRow[]> {
  const all: LotListRow[] = [];
  const size = 1000;
  for (let page = 0; ; page++) {
    let q = supabase.from('rast_production_lots').select(LIST_COLS);
    q = applyLotFilters(q, f);
    const rows = await run<LotListRow[]>(q.order('created_at', { ascending: false }).order('id').range(page * size, page * size + size - 1));
    all.push(...rows);
    onProgress?.(all.length);
    if (rows.length < size) break;
  }
  return all;
}

export interface ReuseRecord {
  product_name: string;
  manufacturer_name: string | null;
  manufacturer_lot: string | null;
  manufacturing_date: string | null;
  expiration_date: string | null;
  unit: string | null;
  previous_quantity: string | number | null;
  notes?: string | null;
  spirit_receipt_id: string | null;
  internal_lot: string | null;
  supplier_name: string | null;
  invoice_number: string | null;
  barrel_id: string | null;
  release_status: ReleaseStatus | null;
  block_reason: string | null;
}
export interface LastLotSources {
  source: { id: string; lot_number: string; production_date: string; finalized_at: string } | null;
  items: { lot_ingredient_id: string; ingredient_id: string; ingredient_name: string; ingredient_kind: string; is_packaging?: boolean; records: ReuseRecord[] }[];
}
export async function lastLotSources(lotId: string): Promise<LastLotSources> {
  return run(supabase.rpc('rast_last_lot_sources', { p_lot_id: lotId }));
}

export async function listResponsibles(): Promise<{ user_id: string; full_name: string }[]> {
  return run(supabase.rpc('rast_list_responsibles'));
}

// ---------------- Rastreabilidade ----------------
export interface TraceFilters {
  ingredient?: string;
  product?: string;
  manufacturer?: string;
  manufacturerLot?: string;
  spiritLot?: string;
  supplier?: string;
  invoice?: string;
  spiritReceiptId?: string;
  dateFrom?: string;
  dateTo?: string;
  recipe?: string;
  /** '' = todos; 'INGREDIENTE' ou 'EMBALAGEM'. */
  itemType?: '' | 'INGREDIENTE' | 'EMBALAGEM';
}
export interface TracePage {
  rows: TraceRow[];
  totalRows: number;
  totalLots: number;
}
export const TRACE_PAGE = 200;
export async function traceSearch(f: TraceFilters, limit = TRACE_PAGE, offset = 0): Promise<TracePage> {
  const rows = await run<TraceRow[]>(
    supabase.rpc('rast_trace_search2', {
      p_ingredient: f.ingredient || null,
      p_product: f.product || null,
      p_manufacturer: f.manufacturer || null,
      p_manufacturer_lot: f.manufacturerLot || null,
      p_spirit_lot: f.spiritLot || null,
      p_supplier: f.supplier || null,
      p_invoice: f.invoice || null,
      p_spirit_receipt_id: f.spiritReceiptId || null,
      p_date_from: f.dateFrom || null,
      p_date_to: f.dateTo || null,
      p_recipe: f.recipe || null,
      p_item_type: f.itemType || null,
      p_limit: limit,
      p_offset: offset,
    }),
  );
  return { rows, totalRows: Number(rows[0]?.total_rows ?? 0), totalLots: Number(rows[0]?.total_lots ?? 0) };
}
/** Todas as linhas da pesquisa, página a página (para exportação completa). */
export async function traceSearchAll(f: TraceFilters, onProgress?: (n: number, total: number) => void): Promise<TracePage> {
  const size = 1000;
  const first = await traceSearch(f, size, 0);
  const rows = [...first.rows];
  onProgress?.(rows.length, first.totalRows);
  while (rows.length < first.totalRows) {
    const next = await traceSearch(f, size, rows.length);
    if (next.rows.length === 0) break;
    rows.push(...next.rows);
    onProgress?.(rows.length, first.totalRows);
  }
  return { rows, totalRows: first.totalRows, totalLots: first.totalLots };
}

// ---------------- Aguardente ----------------
const SPIRIT_COLS =
  'id, internal_lot, numeric_sequence, product_name, manufacturer_name, supplier_name, invoice_number, received_date, quantity_liters, barrel_id, manufacturer_lot, manufacturing_date, expiration_date, missing_info_justification, notes, release_status, release_reason, released_at, released_by_name, version, created_at, created_by, created_by_name, updated_at';
export interface SpiritListRow {
  receipt: SpiritReceipt;
  used_in_lots: number;
  total_count: number;
}
export async function searchSpiritReceipts(
  query: string,
  status: ReleaseStatus | '',
  onlySelectable: boolean,
  limit = 50,
  offset = 0,
): Promise<{ rows: SpiritListRow[]; total: number }> {
  const rows = await run<SpiritListRow[]>(
    supabase.rpc('rast_spirit_search', {
      p_query: query.trim() || null,
      p_status: status || null,
      p_only_selectable: onlySelectable,
      p_limit: limit,
      p_offset: offset,
    }),
  );
  return { rows, total: Number(rows[0]?.total_count ?? 0) };
}
export async function getSpiritReceipt(id: string): Promise<SpiritReceipt> {
  return run(supabase.from('rast_spirit_receipts').select(SPIRIT_COLS).eq('id', id).single());
}
export async function getSpiritReceiptsByIds(ids: string[]): Promise<SpiritReceipt[]> {
  if (ids.length === 0) return [];
  return run(supabase.from('rast_spirit_receipts').select(SPIRIT_COLS).in('id', ids));
}
export interface SpiritInput {
  product_name: string;
  manufacturer_name: string;
  supplier_name: string;
  invoice_number: string;
  received_date: string;
  quantity_liters: string;
  barrel_id: string;
  manufacturer_lot: string | null;
  manufacturing_date: string | null;
  expiration_date: string | null;
  missing_info_justification: string | null;
  notes: string | null;
  release_status?: ReleaseStatus;
}
export async function createSpiritReceipt(requestId: string, data: SpiritInput): Promise<SpiritReceipt & { reused: boolean }> {
  return run(supabase.rpc('rast_create_spirit_receipt', { p_request_id: requestId, p_data: data }));
}
export async function updateSpiritReceipt(id: string, version: number, data: SpiritInput, reason: string | null): Promise<SpiritReceipt> {
  return run(supabase.rpc('rast_update_spirit_receipt', { p_id: id, p_expected_version: version, p_data: data, p_reason: reason }));
}
export async function setSpiritRelease(id: string, status: ReleaseStatus, reason: string | null): Promise<SpiritReceipt> {
  return run(supabase.rpc('rast_set_spirit_release', { p_id: id, p_status: status, p_reason: reason }));
}
export async function spiritHistory(id: string): Promise<AuditLog[]> {
  return run(
    supabase
      .from('rast_audit_logs')
      .select('id, entity_type, entity_id, production_lot_id, action, previous_data, new_data, reason, performed_by_name, performed_at')
      .eq('entity_type', 'aguardente')
      .eq('entity_id', id)
      .order('performed_at'),
  );
}

export type SuggestField = 'manufacturer' | 'product' | 'spirit_product' | 'spirit_manufacturer' | 'spirit_supplier';
export async function suggestions(field: SuggestField, ingredientId: string | null, q: string): Promise<string[]> {
  const rows = await run<{ value: string }[]>(
    supabase.rpc('rast_suggestions', { p_field: field, p_ingredient_id: ingredientId, p_query: q }),
  );
  return rows.map((r) => r.value);
}

// ---------------- Usuários ----------------
export async function listProfiles(): Promise<Profile[]> {
  return run(
    supabase.from('rast_profiles').select('user_id, full_name, email, role, active, must_change_password, created_at').order('full_name'),
  );
}
export async function updateProfile(userId: string, fullName: string, role: string, active: boolean) {
  return run(supabase.rpc('rast_admin_update_profile', { p_user_id: userId, p_full_name: fullName, p_role: role, p_active: active }));
}

async function callUsersFunction(body: Record<string, unknown>) {
  let res;
  try {
    res = await supabase.functions.invoke('rast-admin-users', { body });
  } catch (e) {
    throw toAppError(e);
  }
  if (res.error) {
    // A função devolve { error: "mensagem em português" } com status de erro.
    let msg: string | undefined;
    try {
      const ctx = (res.error as { context?: Response }).context;
      if (ctx && typeof ctx.json === 'function') msg = (await ctx.json())?.error;
    } catch {
      /* ignora */
    }
    throw toAppError(msg ? { message: msg, code: 'P0001' } : res.error);
  }
  return res.data as { user_id?: string; temporary_password: string | null; existing_account?: boolean };
}
export function createUser(fullName: string, email: string, role: string) {
  return callUsersFunction({ action: 'create', full_name: fullName, email, role });
}
export function resetUserPassword(userId: string) {
  return callUsersFunction({ action: 'reset_password', user_id: userId });
}
export async function passwordChanged() {
  await run(supabase.rpc('rast_password_changed'));
}
