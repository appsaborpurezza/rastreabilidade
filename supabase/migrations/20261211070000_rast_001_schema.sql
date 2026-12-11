-- Sabor Purezza | Rastreabilidade — estrutura principal.
-- Somente objetos novos com prefixo rast_ (schema public) e o schema rast_private.
-- Nenhuma tabela, função ou política do ERP anterior é alterada.

alter default privileges in schema rast_private revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- Utilitários
-- ---------------------------------------------------------------------------
create or replace function rast_private.norm(t text)
returns text language sql immutable parallel safe
set search_path = ''
as $$ select lower(regexp_replace(btrim(coalesce(t, '')), '\s+', ' ', 'g')) $$;

create or replace function rast_private.valid_unit(u text)
returns boolean language sql immutable parallel safe
set search_path = ''
as $$ select u in ('kg', 'g', 'L', 'mL', 'un') $$;

-- tracking_requirements: {"exempt": ["manufacturer","manufacturer_lot","expiration_date"],
--                          "justification": "...", "origin_hint": "..."}
create or replace function rast_private.valid_tracking(j jsonb)
returns boolean language sql immutable parallel safe
set search_path = ''
as $$
  select jsonb_typeof(j) = 'object'
     and jsonb_typeof(j -> 'exempt') = 'array'
     and not exists (
       select 1 from jsonb_array_elements(j -> 'exempt') e
       where jsonb_typeof(e) <> 'string'
          or e #>> '{}' not in ('manufacturer', 'manufacturer_lot', 'expiration_date'))
     and (jsonb_array_length(j -> 'exempt') = 0
          or char_length(btrim(coalesce(j ->> 'justification', ''))) >= 10)
$$;

create or replace function rast_private.today_br()
returns date language sql stable
set search_path = ''
as $$ select (now() at time zone 'America/Sao_Paulo')::date $$;

-- ---------------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------------
create table public.rast_profiles (
  user_id uuid primary key references auth.users (id),
  full_name text not null check (char_length(btrim(full_name)) between 3 and 120),
  email text not null,
  role text not null check (role in ('ADMIN', 'LIDER')),
  active boolean not null default true,
  must_change_password boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table public.rast_profiles is 'Rastreabilidade: perfil de acesso (independente do perfil do ERP).';

create table public.rast_ingredients (
  id uuid primary key default gen_random_uuid(),
  code text check (code is null or char_length(btrim(code)) between 1 and 30),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  name_key text generated always as (rast_private.norm(name)) stored,
  default_unit text not null check (rast_private.valid_unit(default_unit)),
  tracking_requirements jsonb not null default '{"exempt": []}'::jsonb
    check (rast_private.valid_tracking(tracking_requirements)),
  notes text check (notes is null or char_length(notes) <= 500),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id)
);
create unique index rast_ingredients_name_key on public.rast_ingredients (name_key);
create unique index rast_ingredients_code_key on public.rast_ingredients (rast_private.norm(code)) where code is not null;

create table public.rast_recipes (
  id uuid primary key default gen_random_uuid(),
  code text check (code is null or char_length(btrim(code)) between 1 and 30),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  name_key text generated always as (rast_private.norm(name)) stored,
  description text check (description is null or char_length(description) <= 500),
  notes text check (notes is null or char_length(notes) <= 1000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id)
);
create unique index rast_recipes_name_key on public.rast_recipes (name_key);
create unique index rast_recipes_code_key on public.rast_recipes (rast_private.norm(code)) where code is not null;

create table public.rast_recipe_ingredients (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.rast_recipes (id) on delete cascade,
  ingredient_id uuid not null references public.rast_ingredients (id) on delete restrict,
  reference_quantity numeric(14, 3) check (reference_quantity is null or reference_quantity > 0),
  unit text not null check (rast_private.valid_unit(unit)),
  required boolean not null default true,
  display_order integer not null default 0,
  unique (recipe_id, ingredient_id)
);
create index rast_recipe_ingredients_ingredient on public.rast_recipe_ingredients (ingredient_id);

create table public.rast_settings (
  id smallint primary key default 1 check (id = 1),
  lot_prefix text not null default '' check (lot_prefix ~ '^[A-Z0-9/-]{0,10}$'),
  next_lot_number bigint not null default 1 check (next_lot_number between 1 and 999999999999),
  lot_padding smallint not null default 6 check (lot_padding between 1 and 12),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id)
);
insert into public.rast_settings (id) values (1);

create table public.rast_production_lots (
  id uuid primary key default gen_random_uuid(),
  lot_number text not null unique,
  numeric_sequence bigint not null unique,
  request_id uuid not null unique,
  recipe_id uuid references public.rast_recipes (id),
  recipe_name_snapshot text,
  recipe_code_snapshot text,
  status text not null default 'EM_ABERTO' check (status in ('EM_ABERTO', 'CONCLUIDO', 'CANCELADO')),
  production_date date not null,
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users (id),
  created_by_name text not null,
  finalized_at timestamptz,
  finalized_by uuid references auth.users (id),
  finalized_by_name text,
  produced_quantity numeric(14, 3) check (produced_quantity is null or produced_quantity > 0),
  produced_unit text check (produced_unit is null or rast_private.valid_unit(produced_unit)),
  notes text check (notes is null or char_length(notes) <= 1000),
  version integer not null default 1,
  correction_count integer not null default 0,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users (id),
  cancelled_by_name text,
  cancellation_reason text,
  updated_at timestamptz not null default now(),
  check ((produced_quantity is null) = (produced_unit is null)),
  check (status <> 'CONCLUIDO' or (finalized_at is not null and finalized_by is not null and recipe_id is not null)),
  check (status <> 'CANCELADO' or (cancelled_at is not null and char_length(btrim(coalesce(cancellation_reason, ''))) >= 5))
);
create index rast_lots_created_at on public.rast_production_lots (created_at desc);
create index rast_lots_production_date on public.rast_production_lots (production_date desc);
create index rast_lots_status on public.rast_production_lots (status);
create index rast_lots_recipe on public.rast_production_lots (recipe_id);
create index rast_lots_created_by on public.rast_production_lots (created_by);

create table public.rast_production_lot_ingredients (
  id uuid primary key default gen_random_uuid(),
  production_lot_id uuid not null references public.rast_production_lots (id),
  ingredient_id uuid not null references public.rast_ingredients (id) on delete restrict,
  ingredient_name_snapshot text not null,
  ingredient_code_snapshot text,
  reference_quantity numeric(14, 3),
  unit text not null check (rast_private.valid_unit(unit)),
  required boolean not null,
  tracking_requirements_snapshot jsonb not null,
  display_order integer not null,
  unique (production_lot_id, ingredient_id)
);
create index rast_lot_ingredients_ingredient on public.rast_production_lot_ingredients (ingredient_id);

create table public.rast_ingredient_records (
  id uuid primary key default gen_random_uuid(),
  production_lot_ingredient_id uuid not null references public.rast_production_lot_ingredients (id),
  product_name text not null check (char_length(btrim(product_name)) between 1 and 120),
  manufacturer_name text check (manufacturer_name is null or char_length(btrim(manufacturer_name)) between 1 and 120),
  manufacturer_lot text check (manufacturer_lot is null or char_length(btrim(manufacturer_lot)) between 1 and 60),
  manufacturing_date date,
  expiration_date date,
  quantity numeric(14, 3) not null check (quantity > 0),
  unit text not null check (rast_private.valid_unit(unit)),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id),
  check (expiration_date is null or manufacturing_date is null or expiration_date >= manufacturing_date)
);
create index rast_records_lot_ingredient on public.rast_ingredient_records (production_lot_ingredient_id);
create index rast_records_manufacturer on public.rast_ingredient_records (rast_private.norm(manufacturer_name));
create index rast_records_manufacturer_lot on public.rast_ingredient_records (rast_private.norm(manufacturer_lot));
create index rast_records_product on public.rast_ingredient_records (rast_private.norm(product_name));

create table public.rast_audit_logs (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null,
  entity_id text not null,
  production_lot_id uuid references public.rast_production_lots (id),
  action text not null,
  previous_data jsonb,
  new_data jsonb,
  reason text,
  performed_by uuid references auth.users (id),
  performed_by_name text,
  performed_at timestamptz not null default now()
);
create index rast_audit_lot on public.rast_audit_logs (production_lot_id, performed_at);
create index rast_audit_entity on public.rast_audit_logs (entity_type, entity_id, performed_at);

-- ---------------------------------------------------------------------------
-- Autorização
-- ---------------------------------------------------------------------------
create or replace function rast_private.profile_role()
returns text language sql stable security definer
set search_path = ''
as $$ select role from public.rast_profiles where user_id = auth.uid() and active $$;

create or replace function rast_private.is_member()
returns boolean language sql stable security definer
set search_path = ''
as $$ select exists (select 1 from public.rast_profiles where user_id = auth.uid() and active) $$;

create or replace function rast_private.is_admin()
returns boolean language sql stable security definer
set search_path = ''
as $$ select exists (select 1 from public.rast_profiles where user_id = auth.uid() and active and role = 'ADMIN') $$;

create or replace function rast_private.require_member(p_admin boolean default false)
returns public.rast_profiles language plpgsql stable security definer
set search_path = ''
as $$
declare p public.rast_profiles;
begin
  select * into p from public.rast_profiles where user_id = auth.uid();
  if not found or not p.active then
    raise exception using errcode = '42501', hint = 'SEM_ACESSO',
      message = 'Acesso não autorizado. Seu usuário não tem perfil ativo na Rastreabilidade.';
  end if;
  if p_admin and p.role <> 'ADMIN' then
    raise exception using errcode = '42501', hint = 'SOMENTE_ADMIN',
      message = 'Somente o Administrador pode realizar esta ação.';
  end if;
  return p;
end $$;

create or replace function rast_private.write_audit(
  p_entity_type text, p_entity_id text, p_lot uuid, p_action text,
  p_previous jsonb, p_new jsonb, p_reason text)
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.rast_audit_logs (entity_type, entity_id, production_lot_id, action, previous_data, new_data, reason, performed_by, performed_by_name)
  values (p_entity_type, p_entity_id, p_lot, p_action, p_previous, p_new, nullif(btrim(coalesce(p_reason, '')), ''),
          auth.uid(), (select full_name from public.rast_profiles where user_id = auth.uid()));
end $$;

-- ---------------------------------------------------------------------------
-- Gatilhos de carimbo, imutabilidade e auditoria
-- ---------------------------------------------------------------------------
create or replace function rast_private.stamp_catalog()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.created_by := auth.uid();
  else
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

create trigger rast_ingredients_stamp before insert or update on public.rast_ingredients
  for each row execute function rast_private.stamp_catalog();
create trigger rast_recipes_stamp before insert or update on public.rast_recipes
  for each row execute function rast_private.stamp_catalog();

create or replace function rast_private.audit_catalog()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  perform rast_private.write_audit(
    tg_argv[0],
    coalesce(to_jsonb(new) ->> 'id', to_jsonb(old) ->> 'id'),
    null,
    case tg_op when 'INSERT' then 'CRIADO' when 'UPDATE' then 'ALTERADO' else 'EXCLUIDO' end,
    case when tg_op = 'INSERT' then null else to_jsonb(old) end,
    case when tg_op = 'DELETE' then null else to_jsonb(new) end,
    current_setting('rast.reason', true));
  return null;
end $$;

create trigger rast_ingredients_audit after insert or update or delete on public.rast_ingredients
  for each row execute function rast_private.audit_catalog('ingrediente');
create trigger rast_recipes_audit after insert or update or delete on public.rast_recipes
  for each row execute function rast_private.audit_catalog('receita');

create or replace function rast_private.guard_recipe_line()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from public.rast_ingredients where id = new.ingredient_id and active) then
    raise exception using errcode = 'P0001', hint = 'INGREDIENTE_INATIVO',
      message = format('O ingrediente "%s" está inativo e não pode ser usado em receitas.',
                       (select name from public.rast_ingredients where id = new.ingredient_id));
  end if;
  return new;
end $$;
create trigger rast_recipe_ingredients_guard before insert or update of ingredient_id on public.rast_recipe_ingredients
  for each row execute function rast_private.guard_recipe_line();

create or replace function rast_private.guard_lot()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = 'P0001', hint = 'SEM_EXCLUSAO', message = 'Lotes não podem ser excluídos. Use o cancelamento com justificativa.';
  end if;
  if new.lot_number <> old.lot_number or new.numeric_sequence <> old.numeric_sequence
     or new.created_at <> old.created_at or new.created_by <> old.created_by
     or new.request_id <> old.request_id or new.production_date <> old.production_date then
    raise exception using errcode = 'P0001', hint = 'IMUTAVEL', message = 'Número, data de criação e responsável do lote não podem ser alterados.';
  end if;
  if old.status = 'CANCELADO' then
    raise exception using errcode = 'P0001', hint = 'LOTE_CANCELADO', message = 'Lote cancelado não pode ser alterado.';
  end if;
  return new;
end $$;
create trigger rast_lots_guard before update or delete on public.rast_production_lots
  for each row execute function rast_private.guard_lot();

create or replace function rast_private.guard_record()
returns trigger language plpgsql
set search_path = ''
as $$
declare v_status text;
begin
  select l.status into v_status
  from public.rast_production_lot_ingredients li join public.rast_production_lots l on l.id = li.production_lot_id
  where li.id = coalesce(new.production_lot_ingredient_id, old.production_lot_ingredient_id);
  if v_status = 'EM_ABERTO' then
    return coalesce(new, old);
  end if;
  if v_status = 'CONCLUIDO' and tg_op <> 'DELETE' and current_setting('rast.correction', true) = 'on' then
    return new;
  end if;
  raise exception using errcode = 'P0001', hint = 'LOTE_FECHADO',
    message = 'Este lote não está em aberto. Somente o Administrador pode corrigir, com justificativa.';
end $$;
create trigger rast_records_guard before insert or update or delete on public.rast_ingredient_records
  for each row execute function rast_private.guard_record();

create or replace function rast_private.guard_lot_ingredient()
returns trigger language plpgsql
set search_path = ''
as $$
declare v_status text;
begin
  select status into v_status from public.rast_production_lots where id = coalesce(new.production_lot_id, old.production_lot_id);
  if v_status <> 'EM_ABERTO' then
    raise exception using errcode = 'P0001', hint = 'LOTE_FECHADO', message = 'A composição de um lote fechado não pode ser alterada.';
  end if;
  return coalesce(new, old);
end $$;
create trigger rast_lot_ingredients_guard before insert or update or delete on public.rast_production_lot_ingredients
  for each row execute function rast_private.guard_lot_ingredient();

create or replace function rast_private.guard_audit()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = 'P0001', hint = 'AUDITORIA', message = 'O histórico de auditoria não pode ser alterado nem excluído.';
end $$;
create trigger rast_audit_guard before update or delete on public.rast_audit_logs
  for each row execute function rast_private.guard_audit();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.rast_profiles enable row level security;
alter table public.rast_ingredients enable row level security;
alter table public.rast_recipes enable row level security;
alter table public.rast_recipe_ingredients enable row level security;
alter table public.rast_settings enable row level security;
alter table public.rast_production_lots enable row level security;
alter table public.rast_production_lot_ingredients enable row level security;
alter table public.rast_ingredient_records enable row level security;
alter table public.rast_audit_logs enable row level security;

revoke all on public.rast_profiles, public.rast_ingredients, public.rast_recipes, public.rast_recipe_ingredients,
  public.rast_settings, public.rast_production_lots, public.rast_production_lot_ingredients,
  public.rast_ingredient_records, public.rast_audit_logs from anon, authenticated, public;

grant select on public.rast_profiles, public.rast_ingredients, public.rast_recipes, public.rast_recipe_ingredients,
  public.rast_settings, public.rast_production_lots, public.rast_production_lot_ingredients,
  public.rast_ingredient_records, public.rast_audit_logs to authenticated;
-- Ingredientes: escrita direta (SECURITY INVOKER), restrita ao Administrador pelas políticas abaixo.
grant insert (code, name, default_unit, tracking_requirements, notes, active),
      update (code, name, default_unit, tracking_requirements, notes, active),
      delete on public.rast_ingredients to authenticated;

grant usage on schema rast_private to authenticated;
grant execute on function rast_private.is_member(), rast_private.is_admin(), rast_private.profile_role(),
  rast_private.norm(text), rast_private.valid_unit(text), rast_private.valid_tracking(jsonb), rast_private.today_br()
  to authenticated;

create policy rast_profiles_read on public.rast_profiles for select to authenticated
  using (user_id = (select auth.uid()) or (select rast_private.is_admin()));

create policy rast_ingredients_read on public.rast_ingredients for select to authenticated
  using ((select rast_private.is_member()));
create policy rast_ingredients_insert on public.rast_ingredients for insert to authenticated
  with check ((select rast_private.is_admin()));
create policy rast_ingredients_update on public.rast_ingredients for update to authenticated
  using ((select rast_private.is_admin())) with check ((select rast_private.is_admin()));
create policy rast_ingredients_delete on public.rast_ingredients for delete to authenticated
  using ((select rast_private.is_admin()));

create policy rast_recipes_read on public.rast_recipes for select to authenticated
  using ((select rast_private.is_member()));
create policy rast_recipe_ingredients_read on public.rast_recipe_ingredients for select to authenticated
  using ((select rast_private.is_member()));
create policy rast_settings_read on public.rast_settings for select to authenticated
  using ((select rast_private.is_member()));
create policy rast_lots_read on public.rast_production_lots for select to authenticated
  using ((select rast_private.is_member()));
create policy rast_lot_ingredients_read on public.rast_production_lot_ingredients for select to authenticated
  using ((select rast_private.is_member()));
create policy rast_records_read on public.rast_ingredient_records for select to authenticated
  using ((select rast_private.is_member()));
create policy rast_audit_read on public.rast_audit_logs for select to authenticated
  using ((select rast_private.is_admin()) or (production_lot_id is not null and (select rast_private.is_member())));
