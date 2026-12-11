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
  const ing = (name: string, unit: string, exempt: string[] = []) => ({
    id: uuid(), code: null, name, default_unit: unit, notes: null, active: true, created_at: new Date().toISOString(), created_by: null,
    tracking_requirements: exempt.length ? { exempt, justification: 'Sem lote comercial (teste)', origin_hint: 'Rede pública de abastecimento' } : { exempt: [] },
  });
  const farinha = ing('Farinha de trigo (teste)', 'kg');
  const agua = ing('Água (teste)', 'L', ['manufacturer', 'manufacturer_lot', 'expiration_date']);
  const sal = ing('Sal (teste)', 'kg');
  const recipe = { id: uuid(), code: 'T1', name: 'Massa de teste', description: null, notes: null, active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
  return {
    users: [
      { id: 'u-admin', email: 'admin@teste.local', password: 'Senha123', profile: { user_id: 'u-admin', full_name: 'Admin Teste', email: 'admin@teste.local', role: 'ADMIN', active: true, must_change_password: false, created_at: new Date().toISOString() } },
      { id: 'u-lider', email: 'lider@teste.local', password: 'Senha123', profile: { user_id: 'u-lider', full_name: 'Líder Teste', email: 'lider@teste.local', role: 'LIDER', active: true, must_change_password: false, created_at: new Date().toISOString() } },
      { id: 'u-inativo', email: 'inativo@teste.local', password: 'Senha123', profile: { user_id: 'u-inativo', full_name: 'Inativo Teste', email: 'inativo@teste.local', role: 'LIDER', active: false, must_change_password: false, created_at: new Date().toISOString() } },
      { id: 'u-erp', email: 'erp@teste.local', password: 'Senha123', profile: null },
    ],
    ingredients: [farinha, agua, sal],
    recipes: [recipe],
    recipeLines: [
      { id: uuid(), recipe_id: recipe.id, ingredient_id: farinha.id, reference_quantity: 100, unit: 'kg', required: true, display_order: 1 },
      { id: uuid(), recipe_id: recipe.id, ingredient_id: agua.id, reference_quantity: 40, unit: 'L', required: true, display_order: 2 },
      { id: uuid(), recipe_id: recipe.id, ingredient_id: sal.id, reference_quantity: 2, unit: 'kg', required: true, display_order: 3 },
    ],
    settings: { id: 1, lot_prefix: '', next_lot_number: 125, lot_padding: 6, updated_at: new Date().toISOString() },
    lots: [],
    lotIngs: [],
    records: [],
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
        s.lotIngs.push({ id: uuid(), production_lot_id: lot.id, ingredient_id: ing.id, ingredient_name_snapshot: ing.name, ingredient_code_snapshot: null, reference_quantity: l.reference_quantity, unit: l.unit, required: l.required, tracking_requirements_snapshot: ing.tracking_requirements, display_order: i + 1 });
      });
      Object.assign(lot, { recipe_id: r.id, recipe_name_snapshot: r.name, version: lot.version + 1 });
      return json({ id: lot.id, version: lot.version, unchanged: false });
    }
    if (fn === 'rast_save_record') {
      const li = s.lotIngs.find((x) => x.id === body.p_lot_ingredient_id)!;
      const lot = s.lots.find((l) => l.id === li.production_lot_id)!;
      if (lot.status !== 'EM_ABERTO') return pgError(route, 400, 'Este lote já foi concluído e não pode ser editado diretamente.', 'P0001', 'LOTE_FECHADO');
      const d = body.p_data;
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
      return json({ deleted: true });
    }
    if (fn === 'rast_finalize_lot') {
      const lot = s.lots.find((l) => l.id === body.p_lot_id)!;
      if (lot.status === 'CONCLUIDO') return json({ id: lot.id, status: lot.status, already: true });
      const pending = s.lotIngs.filter((li) => li.production_lot_id === lot.id && li.required && !s.records.some((r) => r.production_lot_ingredient_id === li.id));
      if (pending.length) return pgError(route, 400, `Faltam registros dos ingredientes obrigatórios: ${pending.map((p) => p.ingredient_name_snapshot).join(', ')}.`, 'P0001', 'INCOMPLETO');
      if (body.p_expected_version !== lot.version) return pgError(route, 400, 'O lote foi alterado depois da conferência.', 'P0001', 'CONFLITO');
      Object.assign(lot, { status: 'CONCLUIDO', finalized_at: new Date().toISOString(), finalized_by_name: profile!.full_name, produced_quantity: body.p_produced_quantity, produced_unit: body.p_produced_unit, notes: body.p_notes, version: lot.version + 1 });
      return json({ id: lot.id, status: 'CONCLUIDO', already: false });
    }
    if (fn === 'rast_suggestions') return json([{ value: 'Moinho Exemplo', uses: 3 }]);
    if (fn === 'rast_list_responsibles') return json(s.users.filter((u) => u.profile).map((u) => ({ user_id: u.id, full_name: u.profile!.full_name })));
    if (fn === 'rast_trace_material') {
      const rows = s.records
        .filter((r) => !body.p_manufacturer_lot || String(r.manufacturer_lot).toLowerCase().includes(String(body.p_manufacturer_lot).toLowerCase()))
        .filter((r) => !body.p_manufacturer || String(r.manufacturer_name).toLowerCase().includes(String(body.p_manufacturer).toLowerCase()))
        .map((r) => {
          const li = s.lotIngs.find((x) => x.id === r.production_lot_ingredient_id)!;
          const l = s.lots.find((x) => x.id === li.production_lot_id)!;
          return { lot_id: l.id, lot_number: l.lot_number, production_date: l.production_date, status: l.status, recipe_name: l.recipe_name_snapshot, created_by_name: l.created_by_name, ingredient_name: li.ingredient_name_snapshot, ...r };
        });
      return json(rows);
    }
    if (fn === 'rast_update_settings') {
      if (!admin) return pgError(route, 403, 'Somente o Administrador pode realizar esta ação.', '42501', 'SOMENTE_ADMIN');
      Object.assign(s.settings, { lot_prefix: body.p_prefix, next_lot_number: body.p_next, lot_padding: body.p_padding });
      return json({ ...s.settings, next_preview: s.settings.lot_prefix + String(s.settings.next_lot_number).padStart(s.settings.lot_padding, '0') });
    }
    return pgError(route, 404, `função ${fn} não simulada`, 'PGRST202');
  });
}
