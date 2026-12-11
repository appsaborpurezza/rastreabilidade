// Simulação em memória da API do Supabase para os testes de interface.
// Os testes de tela não gravam nada no banco real; as regras de negócio do banco
// são testadas separadamente em supabase/tests/rast_backend_tests.sql.
import type { Page, Route } from '@playwright/test';

const BASE = 'https://vooyoomskkaivlluioeq.supabase.co';

type Row = Record<string, any>;

export interface MockState {
  users: { id: string; email: string; password: string; profile: Row | null }[];
  ingredients: Row[];
  recipes: Row[];
  recipeLines: Row[];
  settings: Row;
  lots: Row[];
  lotIngs: Row[];
  records: Row[];
  spirits: Row[];
  labelPrints: Row[];
  tombstones: string[];
  audit: Row[];
  createCalls: number;
  offline: boolean;
  currentUser: string | null;
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (sub: string, email: string) =>
  `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, email, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.assinatura-de-teste`;

let n = 0;
const uuid = () => `10000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

export function initialState(): MockState {
  const ing = (name: string, unit: string, kind = 'PADRAO') => ({
    id: uuid(), code: null, name, default_unit: unit, notes: null, active: true, created_at: new Date().toISOString(), created_by: null,
    tracking_requirements: { exempt: [] }, kind, is_packaging: false, density_kg_per_l: null, unit_weight_kg: null,
  });
  const farinha = ing('Farinha de trigo (teste)', 'kg');
  const agua = ing('Aguardente (teste)', 'L', 'AGUARDENTE');
  const sal = ing('Sal (teste)', 'kg');
  const semUso = ing('Fermento (teste, nunca usado)', 'g');
  agua.density_kg_per_l = '0.95';
  const saco = {
    ...ing('Saco plástico (teste)', 'un'), default_unit: null, is_packaging: true,
    tracking_requirements: { exempt: ['expiration_date'], justification: 'Material de embalagem destinado ao contato com alimentos.' },
  };
  const recipe = { id: uuid(), code: 'T1', name: 'Massa de teste', description: null, notes: null, active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), yield_kg_per_batch: null, shelf_life_days: null };
  const recipe2 = { id: uuid(), code: 'T2', name: 'Massa embalada (teste)', description: null, notes: null, active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), yield_kg_per_batch: '110', shelf_life_days: 30 };
  return {
    users: [
      { id: 'u-admin', email: 'admin@teste.local', password: 'Senha123', profile: { user_id: 'u-admin', full_name: 'Admin Teste', email: 'admin@teste.local', role: 'ADMIN', active: true, must_change_password: false, created_at: new Date().toISOString() } },
      { id: 'u-lider', email: 'lider@teste.local', password: 'Senha123', profile: { user_id: 'u-lider', full_name: 'Líder Teste', email: 'lider@teste.local', role: 'LIDER', active: true, must_change_password: false, created_at: new Date().toISOString() } },
      { id: 'u-inativo', email: 'inativo@teste.local', password: 'Senha123', profile: { user_id: 'u-inativo', full_name: 'Inativo Teste', email: 'inativo@teste.local', role: 'LIDER', active: false, must_change_password: false, created_at: new Date().toISOString() } },
      { id: 'u-erp', email: 'erp@teste.local', password: 'Senha123', profile: null },
    ],
    ingredients: [farinha, agua, sal, semUso, saco],
    recipes: [recipe, recipe2],
    recipeLines: [
      { id: uuid(), recipe_id: recipe.id, ingredient_id: farinha.id, reference_quantity: 100, unit: 'kg', required: true, display_order: 1 },
      { id: uuid(), recipe_id: recipe.id, ingredient_id: agua.id, reference_quantity: 4, unit: 'L', required: true, display_order: 2 },
      { id: uuid(), recipe_id: recipe.id, ingredient_id: sal.id, reference_quantity: 2, unit: 'kg', required: true, display_order: 3 },
      { id: uuid(), recipe_id: recipe2.id, ingredient_id: farinha.id, reference_quantity: 100, unit: 'kg', required: true, display_order: 1 },
      { id: uuid(), recipe_id: recipe2.id, ingredient_id: agua.id, reference_quantity: 4, unit: 'L', required: true, display_order: 2 },
      { id: uuid(), recipe_id: recipe2.id, ingredient_id: saco.id, reference_quantity: null, unit: null, required: true, display_order: 3 },
    ],
    settings: { id: 1, lot_prefix: '', next_lot_number: 125, lot_padding: 6, spirit_prefix: 'AG-', spirit_next_number: 1, spirit_padding: 6, updated_at: new Date().toISOString() },
    lots: [],
    lotIngs: [],
    records: [],
    spirits: [],
    labelPrints: [],
    tombstones: [],
    audit: [],
    createCalls: 0,
    offline: false,
    currentUser: null,
  };
}

function pgError(route: Route, status: number, message: string, code = 'P0001', hint: string | null = null) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ code, message, hint, details: null }) });
}

function lotDetail(s: MockState, lot: Row) {
  return {
    ...lot,
    rast_production_lot_ingredients: s.lotIngs
      .filter((li) => li.production_lot_id === lot.id)
      .map((li) => ({ ...li, rast_ingredient_records: s.records.filter((r) => r.production_lot_ingredient_id === li.id) })),
  };
}

function filterRows(rows: Row[], params: URLSearchParams): Row[] {
  let out = rows;
  for (const [k, v] of params) {
    if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
    const [op, ...rest] = v.split('.');
    const val = rest.join('.');
    if (op === 'eq') out = out.filter((r) => String(r[k]) === val);
    if (op === 'ilike') {
      const needle = val.replace(/%/g, '').toLowerCase();
      out = out.filter((r) => String(r[k] ?? '').toLowerCase().includes(needle));
    }
    if (op === 'in') {
      const list = val.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/"/g, ''));
      out = out.filter((r) => list.includes(String(r[k])));
    }
    if (op === 'gte') out = out.filter((r) => String(r[k]) >= val);
    if (op === 'lte') out = out.filter((r) => String(r[k]) <= val);
  }
  return out;
}

export async function installMock(page: Page, s: MockState) {
  await page.route(`${BASE}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    if (s.offline) return route.abort('internetdisconnected');
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = req.postData() ? JSON.parse(req.postData()!) : {};
    const auth = req.headers()['authorization'] ?? '';
    const me = s.users.find((u) => auth.includes(b64({ alg: 'HS256', typ: 'JWT' })) && auth.split('.')[1] && JSON.parse(Buffer.from(auth.split('.')[1], 'base64url').toString()).sub === u.id);
    const profile = me?.profile;
    const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
      route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range', ...headers }, body: JSON.stringify(data) });

    // ---------------- Auth ----------------
    if (path === '/auth/v1/token') {
      const u = s.users.find((x) => x.email === body.email && x.password === body.password);
      if (!u) return json({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
      s.currentUser = u.id;
      const user = { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
      return json({ access_token: jwt(u.id, u.email), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'refresh-' + u.id, user });
    }
    if (path === '/auth/v1/user') {
      if (!me) return json({ msg: 'invalid JWT' }, 401);
      return json({ id: me.id, email: me.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} });
    }
    if (path === '/auth/v1/logout') return route.fulfill({ status: 204 });

    // ---------------- RLS simplificado ----------------
    const member = !!profile?.active;
    const admin = member && profile?.role === 'ADMIN';
    const single = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');

    // ---------------- Tabelas ----------------
    if (path.startsWith('/rest/v1/') && !path.startsWith('/rest/v1/rpc/')) {
      const table = path.replace('/rest/v1/', '');
      let rows: Row[] = [];
      if (table === 'rast_profiles') rows = s.users.filter((u) => u.profile && (u.id === me?.id || admin)).map((u) => u.profile!);
      else if (!member) rows = [];
      else if (table === 'rast_ingredients') rows = s.ingredients;
      else if (table === 'rast_recipes') rows = s.recipes.map((r) => ({ ...r, rast_recipe_ingredients: s.recipeLines.filter((l) => l.recipe_id === r.id) }));
      else if (table === 'rast_settings') rows = [s.settings];
      else if (table === 'rast_production_lots') rows = s.lots.map((l) => (url.searchParams.get('select')?.includes('rast_production_lot_ingredients') ? lotDetail(s, l) : l));
      else if (table === 'rast_audit_logs') rows = s.audit;
      else if (table === 'rast_label_prints') rows = s.labelPrints;
      else if (table === 'rast_spirit_receipts') rows = [...s.spirits].sort((a, b) => a.numeric_sequence - b.numeric_sequence);
      if (method === 'POST' && table === 'rast_ingredients' && admin) {
        // Espelha o gatilho guard_ingredient_tracking: embalagem dispensa validade e não tem unidade.
        const d = { ...body };
        if (d.is_packaging) Object.assign(d, { default_unit: null, density_kg_per_l: null, unit_weight_kg: null, tracking_requirements: { exempt: ['expiration_date'], justification: 'Material de embalagem destinado ao contato com alimentos.' } });
        const row = { id: uuid(), created_at: new Date().toISOString(), created_by: me!.id, kind: 'PADRAO', tracking_requirements: { exempt: [] }, ...d };
        s.ingredients.push(row);
        return json(single ? row : [row], 201);
      }
      if (method !== 'GET') return pgError(route, 403, 'permission denied', '42501');
      rows = filterRows(rows, url.searchParams);
      const order = url.searchParams.get('order');
      if (order?.startsWith('created_at.desc') || order?.startsWith('numeric_sequence.desc')) rows = [...rows].reverse();
      const total = rows.length;
      const range = req.headers()['range'];
      if (range) {
        const [a, b] = range.split('-').map(Number);
        rows = rows.slice(a, b + 1);
      }
      const limit = url.searchParams.get('limit');
      if (limit) rows = rows.slice(0, Number(limit));
      if (single) {
        if (rows.length === 0) return pgError(route, 406, 'JSON object requested, multiple (or no) rows returned', 'PGRST116');
        return json(rows[0]);
      }
      return json(rows, 200, { 'content-range': `0-${Math.max(rows.length - 1, 0)}/${total}` });
    }

    // ---------------- Funções ----------------
    const fn = path.replace('/rest/v1/rpc/', '');
    if (!member) return pgError(route, 403, 'Acesso não autorizado. Seu usuário não tem perfil ativo na Rastreabilidade.', '42501', 'SEM_ACESSO');

    if (fn === 'rast_dashboard') {
      const d = today();
      return json({
        started_today: s.lots.filter((l) => l.production_date === d && l.status !== 'CANCELADO').length,
        open: s.lots.filter((l) => l.status === 'EM_ABERTO').length,
        finished_today: s.lots.filter((l) => l.status === 'CONCLUIDO').length,
        my_open: s.lots.filter((l) => l.status === 'EM_ABERTO' && l.created_by === me!.id).map((l) => ({ id: l.id, lot_number: l.lot_number, recipe_name: l.recipe_name_snapshot, created_at: l.created_at })),
        latest: [...s.lots].reverse().slice(0, 8).map((l) => ({ id: l.id, lot_number: l.lot_number, recipe_name: l.recipe_name_snapshot, status: l.status, created_at: l.created_at, created_by_name: l.created_by_name })),
      });
    }
    if (fn === 'rast_create_lot') {
      s.createCalls++;
      await new Promise((r) => setTimeout(r, 300)); // simula latência para testar duplo clique
      const existing = s.lots.find((l) => l.request_id === body.p_request_id);
      if (existing) return json({ id: existing.id, lot_number: existing.lot_number, reused: true });
      const num = s.settings.next_lot_number;
      s.settings.next_lot_number++;
      const lot = {
        id: uuid(), request_id: body.p_request_id, lot_number: s.settings.lot_prefix + String(num).padStart(s.settings.lot_padding, '0'), numeric_sequence: num,
        recipe_id: null, recipe_name_snapshot: null, recipe_code_snapshot: null, status: 'EM_ABERTO', production_date: today(), created_at: new Date().toISOString(),
        created_by: me!.id, created_by_name: profile!.full_name, finalized_at: null, finalized_by_name: null, produced_quantity: null, produced_unit: null, notes: null,
        version: 1, correction_count: 0, cancelled_at: null, cancelled_by_name: null, cancellation_reason: null,
        rules_version: 2, batch_count: 1, yield_kg_per_batch_snapshot: null, shelf_life_days_default_snapshot: null, shelf_life_days: null, shelf_life_reason: null,
        manufacturing_date: null, expiration_date: null, planned_production_kg: null, theoretical_weight_kg: null, theoretical_weight_complete: null,
      };
      s.lots.push(lot);
      return json({ id: lot.id, lot_number: lot.lot_number, reused: false });
    }
    if (fn === 'rast_set_lot_recipe') {
      const lot = s.lots.find((l) => l.id === body.p_lot_id)!;
      const r = s.recipes.find((x) => x.id === body.p_recipe_id)!;
      s.lotIngs = s.lotIngs.filter((li) => li.production_lot_id !== lot.id);
      s.recipeLines.filter((l) => l.recipe_id === r.id).forEach((l, i) => {
        const ing = s.ingredients.find((x) => x.id === l.ingredient_id)!;
        s.lotIngs.push({ id: uuid(), production_lot_id: lot.id, ingredient_id: ing.id, ingredient_name_snapshot: ing.name, ingredient_code_snapshot: null, reference_quantity: l.reference_quantity, unit: l.unit, required: l.required, tracking_requirements_snapshot: ing.tracking_requirements, ingredient_kind: ing.kind, display_order: i + 1,
          is_packaging: ing.is_packaging, density_kg_per_l_snapshot: ing.density_kg_per_l, unit_weight_kg_snapshot: ing.unit_weight_kg });
      });
      Object.assign(lot, { recipe_id: r.id, recipe_name_snapshot: r.name, yield_kg_per_batch_snapshot: r.yield_kg_per_batch, shelf_life_days_default_snapshot: r.shelf_life_days, version: lot.version + 1 });
      return json({ id: lot.id, version: lot.version, unchanged: false });
    }
    if (fn === 'rast_save_record') {
      const li = s.lotIngs.find((x) => x.id === body.p_lot_ingredient_id)!;
      const lot = s.lots.find((l) => l.id === li.production_lot_id)!;
      if (lot.status !== 'EM_ABERTO') return pgError(route, 400, 'Este lote já foi concluído e não pode ser editado diretamente.', 'P0001', 'LOTE_FECHADO');
      let d = body.p_data;
      if (s.tombstones.includes(body.p_record_id)) return pgError(route, 400, 'Este registro foi removido. Ele não será recriado.', 'P0001', 'REMOVIDO');
      if (li.ingredient_kind === 'AGUARDENTE') {
        const sp = s.spirits.find((x) => x.id === d.spirit_receipt_id);
        if (!sp) return pgError(route, 400, 'Selecione o lote interno da aguardente.', 'P0001', 'AGUARDENTE_OBRIGATORIA');
        if (sp.release_status !== 'LIBERADO') return pgError(route, 400, `O lote interno ${sp.internal_lot} não está liberado.`, 'P0001', 'AGUARDENTE_NAO_LIBERADA');
        d = { ...d, product_name: sp.product_name, manufacturer_name: sp.manufacturer_name, manufacturer_lot: sp.manufacturer_lot, manufacturing_date: sp.manufacturing_date,
          expiration_date: sp.expiration_date, internal_lot_snapshot: sp.internal_lot, supplier_name_snapshot: sp.supplier_name, invoice_number_snapshot: sp.invoice_number, barrel_id_snapshot: sp.barrel_id };
      } else if (li.is_packaging) {
        if (!d.product_name || !d.manufacturer_name || !d.manufacturer_lot) return pgError(route, 400, `${li.ingredient_name_snapshot}: informe produto, fabricante e lote da embalagem.`, 'P0001', 'CAMPO_OBRIGATORIO');
        if (d.quantity != null || d.unit != null) return pgError(route, 400, 'Embalagem não recebe quantidade.', 'P0001', 'EMBALAGEM_SEM_QUANTIDADE');
      } else if (!d.manufacturer_name || !d.manufacturer_lot || !d.expiration_date) {
        return pgError(route, 400, `${li.ingredient_name_snapshot}: informe fabricante, lote do fabricante e validade.`, 'P0001', 'CAMPO_OBRIGATORIO');
      }
      if (d.expiration_date && d.expiration_date < lot.production_date) return pgError(route, 400, `${li.ingredient_name_snapshot}: matéria-prima vencida.`, 'P0001', 'VENCIDO');
      let rec = s.records.find((r) => r.id === body.p_record_id);
      if (!rec) {
        rec = { id: body.p_record_id, production_lot_ingredient_id: li.id, version: 1, created_at: new Date().toISOString(), created_by: me!.id, updated_at: new Date().toISOString(), ...d };
        s.records.push(rec);
      } else {
        if (rec.version !== body.p_expected_version) return pgError(route, 400, 'Este registro foi alterado em outra tela ou por outra pessoa. Recarregue o lote para ver a versão atual.', 'P0001', 'CONFLITO');
        Object.assign(rec, d, { version: rec.version + 1 });
      }
      lot.version++;
      return json(rec);
    }
    if (fn === 'rast_delete_record') {
      s.records = s.records.filter((r) => r.id !== body.p_record_id);
      s.tombstones.push(body.p_record_id);
      return json({ deleted: true });
    }
    if (fn === 'rast_finalize_lot') return pgError(route, 400, 'Atualize o aplicativo.', 'P0001', 'ATUALIZAR_APP');
    if (fn === 'rast_finalize_lot_v2') {
      const lot = s.lots.find((l) => l.id === body.p_lot_id)!;
      if (lot.status === 'CONCLUIDO') return json({ id: lot.id, status: lot.status, already: true });
      const pending = s.lotIngs.filter((li) => li.production_lot_id === lot.id && li.required && !s.records.some((r) => r.production_lot_ingredient_id === li.id));
      if (pending.length) return pgError(route, 400, `Faltam registros dos ingredientes obrigatórios: ${pending.map((p) => p.ingredient_name_snapshot).join(', ')}.`, 'P0001', 'INCOMPLETO');
      if (body.p_expected_version !== lot.version) return pgError(route, 400, 'O lote foi alterado depois da conferência.', 'P0001', 'CONFLITO');
      const d = body.p_data;
      if (!(Number(d.produced_quantity_kg) > 0)) return pgError(route, 400, 'Informe a quantidade fabricada.', 'P0001', 'QUANTIDADE_PRODUZIDA');
      const days = Number(d.shelf_life_days);
      if (!(days >= 1)) return pgError(route, 400, 'Informe o prazo de validade.', 'P0001', 'PRAZO_VALIDADE');
      const mfg = d.manufacturing_date ?? lot.production_date;
      const dt = new Date(mfg + 'T12:00:00Z');
      dt.setUTCDate(dt.getUTCDate() + days);
      const planned = lot.yield_kg_per_batch_snapshot ? String(Number(lot.yield_kg_per_batch_snapshot) * lot.batch_count) : null;
      Object.assign(lot, { status: 'CONCLUIDO', finalized_at: new Date().toISOString(), finalized_by_name: profile!.full_name, produced_quantity: d.produced_quantity_kg, produced_unit: 'kg',
        notes: d.notes, shelf_life_days: days, shelf_life_reason: d.shelf_life_reason ?? null, manufacturing_date: mfg, expiration_date: dt.toISOString().slice(0, 10),
        planned_production_kg: planned, version: lot.version + 1 });
      return json({ id: lot.id, status: 'CONCLUIDO', already: false, expiration_date: lot.expiration_date });
    }
    if (fn === 'rast_set_batch_count') {
      const lot = s.lots.find((l) => l.id === body.p_lot_id)!;
      if (lot.status !== 'EM_ABERTO') return pgError(route, 400, 'Este lote já foi concluído e não pode ser editado diretamente.', 'P0001', 'LOTE_FECHADO');
      if (body.p_expected_version !== lot.version) return pgError(route, 400, 'O lote foi alterado em outra tela.', 'P0001', 'CONFLITO');
      const n2 = Number(body.p_batch_count);
      if (!Number.isInteger(n2) || n2 < 1 || n2 > 999) return pgError(route, 400, 'Informe de 1 a 999 massadas.', 'P0001', 'MASSADAS_INVALIDAS');
      if (n2 === lot.batch_count) return json({ id: lot.id, version: lot.version, batch_count: n2, unchanged: true, labels_printed: false });
      const prev = lot.batch_count;
      lot.batch_count = n2;
      lot.version++;
      s.audit.push({ id: uuid(), entity_type: 'lote', entity_id: lot.id, production_lot_id: lot.id, action: 'MASSADAS_ALTERADAS', previous_data: { batch_count: prev }, new_data: { batch_count: n2 }, reason: null, performed_by_name: profile!.full_name, performed_at: new Date().toISOString() });
      return json({ id: lot.id, version: lot.version, batch_count: n2, unchanged: false, labels_printed: s.labelPrints.some((p) => p.production_lot_id === lot.id) });
    }
    if (fn === 'rast_log_label_print') {
      const lot = s.lots.find((l) => l.id === body.p_lot_id)!;
      if (lot.status === 'CANCELADO') return pgError(route, 400, 'Lote cancelado: não é possível imprimir etiquetas.', 'P0001', 'LOTE_CANCELADO');
      const row = { id: uuid(), production_lot_id: lot.id, lot_number_snapshot: lot.lot_number, copies: body.p_copies, mode: body.p_mode, batch_numbers: body.p_batches, method: body.p_method,
        status: 'ENVIADA_AO_NAVEGADOR', requested_at: new Date().toISOString(), requested_by_name: profile!.full_name };
      s.labelPrints.push(row);
      return json(row);
    }
    if (fn === 'rast_suggestions') return json([{ value: 'Moinho Exemplo', uses: 3 }]);
    if (fn === 'rast_list_responsibles') return json(s.users.filter((u) => u.profile).map((u) => ({ user_id: u.id, full_name: u.profile!.full_name })));
    if (fn === 'rast_trace_search' || fn === 'rast_trace_search2') {
      const has = (v: unknown, q: unknown) => !q || String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(String(q).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''));
      const all = s.records
        .map((r) => {
          const li = s.lotIngs.find((x) => x.id === r.production_lot_ingredient_id)!;
          const l = s.lots.find((x) => x.id === li.production_lot_id)!;
          return { lot_id: l.id, lot_number: l.lot_number, production_date: l.production_date, status: l.status, recipe_name: l.recipe_name_snapshot, created_by_name: l.created_by_name,
            batch_count: l.batch_count ?? 1, is_packaging: !!li.is_packaging, record_notes: r.notes ?? null, ingredient_name: li.ingredient_name_snapshot, product_name: r.product_name, manufacturer_name: r.manufacturer_name, manufacturer_lot: r.manufacturer_lot,
            manufacturing_date: r.manufacturing_date, expiration_date: r.expiration_date, quantity: r.quantity, unit: r.unit, internal_lot: r.internal_lot_snapshot ?? null,
            supplier_name: r.supplier_name_snapshot ?? null, invoice_number: r.invoice_number_snapshot ?? null, barrel_id: r.barrel_id_snapshot ?? null, spirit_receipt_id: r.spirit_receipt_id ?? null };
        })
        .filter((r) => has(r.ingredient_name, body.p_ingredient) && has(r.product_name, body.p_product) && has(r.manufacturer_name, body.p_manufacturer)
          && has(r.manufacturer_lot, body.p_manufacturer_lot) && has(r.internal_lot, body.p_spirit_lot) && has(r.supplier_name, body.p_supplier) && has(r.invoice_number, body.p_invoice)
          && (!body.p_spirit_receipt_id || r.spirit_receipt_id === body.p_spirit_receipt_id) && has(r.recipe_name, body.p_recipe)
          && (!body.p_item_type || (body.p_item_type === 'EMBALAGEM') === r.is_packaging))
        .sort((a, b) => b.lot_number.localeCompare(a.lot_number));
      const totalLots = new Set(all.map((r) => r.lot_id)).size;
      return json(all.slice(body.p_offset ?? 0, (body.p_offset ?? 0) + (body.p_limit ?? 200)).map(({ spirit_receipt_id: _x, ...r }) => ({ ...r, total_rows: all.length, total_lots: totalLots })));
    }
    if (fn === 'rast_spirit_search') {
      const q = String(body.p_query ?? '').toLowerCase();
      const rows = [...s.spirits]
        .filter((r) => !q || [r.internal_lot, r.barrel_id, r.manufacturer_name, r.supplier_name, r.invoice_number].some((v) => String(v).toLowerCase().includes(q)))
        .filter((r) => !body.p_status || r.release_status === body.p_status)
        .filter((r) => !body.p_only_selectable || (r.release_status === 'LIBERADO' && (!r.expiration_date || r.expiration_date >= today())))
        .sort((a, b) => b.numeric_sequence - a.numeric_sequence);
      return json(rows.slice(body.p_offset ?? 0, (body.p_offset ?? 0) + (body.p_limit ?? 50)).map((r) => ({
        receipt: r, used_in_lots: new Set(s.records.filter((x) => x.spirit_receipt_id === r.id).map((x) => x.production_lot_ingredient_id)).size, total_count: rows.length,
      })));
    }
    if (fn === 'rast_create_spirit_receipt') {
      s.createCalls++;
      await new Promise((r) => setTimeout(r, 300));
      const ex = s.spirits.find((r) => r.request_id === body.p_request_id);
      if (ex) return json({ ...ex, reused: true });
      const d = body.p_data;
      const status = d.release_status ?? 'PENDENTE';
      if (status !== 'PENDENTE' && !admin) return pgError(route, 403, 'Somente o Administrador libera ou bloqueia recebimentos.', '42501', 'SOMENTE_ADMIN');
      const num = s.settings.spirit_next_number++;
      const r = { id: uuid(), request_id: body.p_request_id, internal_lot: s.settings.spirit_prefix + String(num).padStart(s.settings.spirit_padding, '0'), numeric_sequence: num,
        ...d, release_status: status, release_reason: null, released_at: status === 'PENDENTE' ? null : new Date().toISOString(), released_by_name: status === 'PENDENTE' ? null : profile!.full_name,
        version: 1, created_at: new Date().toISOString(), created_by: me!.id, created_by_name: profile!.full_name, updated_at: new Date().toISOString() };
      s.spirits.push(r);
      s.audit.push({ id: uuid(), entity_type: 'aguardente', entity_id: r.id, production_lot_id: null, action: 'CRIADO', previous_data: null, new_data: r, reason: null, performed_by_name: profile!.full_name, performed_at: new Date().toISOString() });
      return json({ ...r, reused: false });
    }
    if (fn === 'rast_set_spirit_release') {
      if (!admin) return pgError(route, 403, 'Somente o Administrador pode realizar esta ação.', '42501', 'SOMENTE_ADMIN');
      const r = s.spirits.find((x) => x.id === body.p_id)!;
      const prev = r.release_status;
      Object.assign(r, { release_status: body.p_status, release_reason: body.p_reason, released_at: new Date().toISOString(), released_by_name: profile!.full_name, version: r.version + 1 });
      s.audit.push({ id: uuid(), entity_type: 'aguardente', entity_id: r.id, production_lot_id: null, action: 'SITUACAO_' + body.p_status, previous_data: { release_status: prev }, new_data: { release_status: r.release_status }, reason: body.p_reason, performed_by_name: profile!.full_name, performed_at: new Date().toISOString() });
      return json(r);
    }
    if (fn === 'rast_update_spirit_settings') {
      if (!admin) return pgError(route, 403, 'Somente o Administrador pode realizar esta ação.', '42501', 'SOMENTE_ADMIN');
      Object.assign(s.settings, { spirit_prefix: body.p_prefix, spirit_next_number: body.p_next, spirit_padding: body.p_padding });
      return json(s.settings);
    }
    if (fn === 'rast_last_lot_sources') {
      const lot = s.lots.find((l) => l.id === body.p_lot_id)!;
      const src = [...s.lots].filter((l) => l.status === 'CONCLUIDO' && l.recipe_id === lot.recipe_id && l.id !== lot.id).pop();
      if (!src) return json({ source: null, items: [] });
      const items = s.lotIngs.filter((li) => li.production_lot_id === lot.id).map((li) => {
        const srcLi = s.lotIngs.find((x) => x.production_lot_id === src.id && x.ingredient_id === li.ingredient_id);
        const recs = srcLi ? s.records.filter((r) => r.production_lot_ingredient_id === srcLi.id) : [];
        return { lot_ingredient_id: li.id, ingredient_id: li.ingredient_id, ingredient_name: li.ingredient_name_snapshot, ingredient_kind: li.ingredient_kind,
          records: recs.map((r) => {
            const sp = r.spirit_receipt_id ? s.spirits.find((x) => x.id === r.spirit_receipt_id) : null;
            const block = sp && sp.release_status !== 'LIBERADO' ? 'lote interno não liberado' : r.expiration_date && r.expiration_date < lot.production_date ? 'vencido' : null;
            return { product_name: r.product_name, manufacturer_name: r.manufacturer_name, manufacturer_lot: r.manufacturer_lot, manufacturing_date: r.manufacturing_date,
              expiration_date: r.expiration_date, unit: r.unit, previous_quantity: r.quantity, spirit_receipt_id: r.spirit_receipt_id ?? null, internal_lot: sp?.internal_lot ?? null,
              supplier_name: sp?.supplier_name ?? null, invoice_number: sp?.invoice_number ?? null, barrel_id: sp?.barrel_id ?? null, release_status: sp?.release_status ?? null, block_reason: block };
          }) };
      });
      return json({ source: { id: src.id, lot_number: src.lot_number, production_date: src.production_date, finalized_at: src.finalized_at }, items });
    }
    if (fn === 'rast_catalog_usage') {
      const ingredients: Record<string, { recipes: number; lots: number }> = {};
      for (const i of s.ingredients) ingredients[i.id] = { recipes: s.recipeLines.filter((l) => l.ingredient_id === i.id).length, lots: s.lotIngs.filter((l) => l.ingredient_id === i.id).length };
      const recipes: Record<string, { lots: number }> = {};
      for (const r of s.recipes) recipes[r.id] = { lots: s.lots.filter((l) => l.recipe_id === r.id).length };
      return json({ ingredients, recipes });
    }
    if (fn === 'rast_delete_ingredient') {
      if (!admin) return pgError(route, 403, 'Somente o Administrador pode realizar esta ação.', '42501', 'SOMENTE_ADMIN');
      if (s.recipeLines.some((l) => l.ingredient_id === body.p_id) || s.lotIngs.some((l) => l.ingredient_id === body.p_id)) {
        return pgError(route, 400, 'Este ingrediente já foi usado em receitas ou lotes e não pode ser excluído. Inative-o.', 'P0001', 'EM_USO');
      }
      s.ingredients = s.ingredients.filter((i) => i.id !== body.p_id);
      return json({ deleted: true });
    }
    if (fn === 'rast_update_settings') {
      if (!admin) return pgError(route, 403, 'Somente o Administrador pode realizar esta ação.', '42501', 'SOMENTE_ADMIN');
      Object.assign(s.settings, { lot_prefix: body.p_prefix, next_lot_number: body.p_next, lot_padding: body.p_padding });
      return json({ ...s.settings, next_preview: s.settings.lot_prefix + String(s.settings.next_lot_number).padStart(s.settings.lot_padding, '0') });
    }
    return pgError(route, 404, `função ${fn} não simulada`, 'PGRST202');
  });
}

// ---------------- Dados semeados para cenários específicos ----------------
export function seedSpirit(s: MockState, over: Row = {}): Row {
  const num = s.settings.spirit_next_number++;
  const r = {
    id: uuid(), request_id: uuid(), internal_lot: s.settings.spirit_prefix + String(num).padStart(s.settings.spirit_padding, '0'), numeric_sequence: num,
    product_name: 'Aguardente de cana', manufacturer_name: 'Alambique Teste', supplier_name: 'Distribuidora Teste', invoice_number: `NF${1000 + num}`,
    received_date: today(), quantity_liters: '200', barrel_id: `T-0${num}`, manufacturer_lot: null, manufacturing_date: null, expiration_date: null,
    missing_info_justification: 'Fabricante não informa no tonel.', notes: null, release_status: 'LIBERADO', release_reason: null,
    released_at: new Date().toISOString(), released_by_name: 'Admin Teste', version: 1, created_at: new Date().toISOString(), created_by: 'u-admin',
    created_by_name: 'Admin Teste', updated_at: new Date().toISOString(), ...over,
  };
  s.spirits.push(r);
  return r;
}

/** Lote concluído da receita de teste, com dois fabricantes de farinha, sal vencido e aguardente. */
export function seedConcludedLot(s: MockState, spiritId: string) {
  const recipe = s.recipes[0];
  const num = s.settings.next_lot_number++;
  const lot = {
    id: uuid(), request_id: uuid(), lot_number: String(num).padStart(6, '0'), numeric_sequence: num, recipe_id: recipe.id, recipe_name_snapshot: recipe.name,
    recipe_code_snapshot: null, status: 'CONCLUIDO', production_date: today(), created_at: new Date().toISOString(), created_by: 'u-lider', created_by_name: 'Líder Teste',
    finalized_at: new Date().toISOString(), finalized_by_name: 'Líder Teste', produced_quantity: '1000', produced_unit: 'un', notes: null, version: 9, correction_count: 0,
    cancelled_at: null, cancelled_by_name: null, cancellation_reason: null,
  };
  s.lots.push(lot);
  const sp = s.spirits.find((x) => x.id === spiritId)!;
  s.recipeLines.filter((l) => l.recipe_id === recipe.id).forEach((l, i) => {
    const ing = s.ingredients.find((x) => x.id === l.ingredient_id)!;
    const li = { id: uuid(), production_lot_id: lot.id, ingredient_id: ing.id, ingredient_name_snapshot: ing.name, ingredient_code_snapshot: null, reference_quantity: l.reference_quantity,
      unit: l.unit, required: true, tracking_requirements_snapshot: { exempt: [] }, ingredient_kind: ing.kind, display_order: i + 1 };
    s.lotIngs.push(li);
    const base = { production_lot_ingredient_id: li.id, version: 1, created_at: new Date().toISOString(), created_by: 'u-lider', updated_at: new Date().toISOString(), unit: l.unit };
    if (ing.kind === 'AGUARDENTE') {
      s.records.push({ id: uuid(), ...base, product_name: sp.product_name, manufacturer_name: sp.manufacturer_name, manufacturer_lot: null, manufacturing_date: null, expiration_date: null,
        quantity: '4', spirit_receipt_id: sp.id, internal_lot_snapshot: sp.internal_lot, supplier_name_snapshot: sp.supplier_name, invoice_number_snapshot: sp.invoice_number, barrel_id_snapshot: sp.barrel_id });
    } else if (ing.name.startsWith('Farinha')) {
      s.records.push({ id: uuid(), ...base, product_name: ing.name, manufacturer_name: 'Moinho Anterior', manufacturer_lot: 'MA-1', manufacturing_date: null, expiration_date: '2099-01-01', quantity: '60' });
      s.records.push({ id: uuid(), ...base, product_name: ing.name, manufacturer_name: 'Moinho Anterior', manufacturer_lot: 'MA-2', manufacturing_date: null, expiration_date: '2099-01-01', quantity: '40' });
    } else {
      s.records.push({ id: uuid(), ...base, product_name: ing.name, manufacturer_name: 'Salineira Antiga', manufacturer_lot: 'SA-1', manufacturing_date: null, expiration_date: '2020-01-01', quantity: '2' });
    }
  });
  return lot;
}
