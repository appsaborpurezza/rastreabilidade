-- Sabor Purezza | Rastreabilidade V1.1 — recebimento de aguardente, obrigatoriedade dos ingredientes,
-- reaproveitamento do último lote, exclusão segura de cadastros e pesquisa paginada sem acentuação.
-- Migration incremental: somente ADD COLUMN, CREATE e CREATE OR REPLACE em objetos rast_.
-- Nenhum objeto do ERP é tocado. Nenhum dado existente é removido.

-- ---------------------------------------------------------------------------
-- Pesquisa sem acentuação
-- ---------------------------------------------------------------------------
create or replace function rast_private.fold(t text)
returns text language sql immutable parallel safe
set search_path = ''
as $$
  select lower(regexp_replace(btrim(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(t, ''))), '\s+', ' ', 'g'))
$$;

-- Padrão de busca "contém", sem acentos e sem curingas digitados pelo usuário.
create or replace function rast_private.fold_like(t text)
returns text language sql immutable parallel safe
set search_path = ''
as $$ select '%' || rast_private.fold(replace(replace(replace(coalesce(t, ''), '\', ''), '%', ''), '_', '')) || '%' $$;

-- ---------------------------------------------------------------------------
-- Tipo do ingrediente: somente a aguardente tem tratamento diferenciado
-- ---------------------------------------------------------------------------
alter table public.rast_ingredients
  add column kind text not null default 'PADRAO' check (kind in ('PADRAO', 'AGUARDENTE'));
alter table public.rast_production_lot_ingredients
  add column ingredient_kind text not null default 'PADRAO' check (ingredient_kind in ('PADRAO', 'AGUARDENTE'));

grant insert (kind), update (kind) on public.rast_ingredients to authenticated;

-- Dispensas genéricas não são mais aceitas para ingredientes comuns (registros antigos são preservados).
create or replace function rast_private.guard_ingredient_tracking()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  if new.kind = 'PADRAO' and jsonb_array_length(coalesce(new.tracking_requirements -> 'exempt', '[]'::jsonb)) > 0
     and (tg_op = 'INSERT' or old.kind <> 'PADRAO' or new.tracking_requirements is distinct from old.tracking_requirements) then
    raise exception using errcode = 'P0001', hint = 'DISPENSA_RESTRITA',
      message = 'Somente a aguardente tem tratamento diferenciado. Para os demais ingredientes são obrigatórios produto, fabricante, lote do fabricante, validade e quantidade.';
  end if;
  return new;
end $$;
create trigger rast_ingredients_tracking_guard before insert or update on public.rast_ingredients
  for each row execute function rast_private.guard_ingredient_tracking();

-- Lotes em aberto acompanham a mudança de tipo enquanto o ingrediente ainda não tem registros.
create or replace function rast_private.sync_open_lot_kind()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  update public.rast_production_lot_ingredients li
     set ingredient_kind = new.kind
   where li.ingredient_id = new.id
     and li.ingredient_kind <> new.kind
     and exists (select 1 from public.rast_production_lots l where l.id = li.production_lot_id and l.status = 'EM_ABERTO')
     and not exists (select 1 from public.rast_ingredient_records ir where ir.production_lot_ingredient_id = li.id);
  return null;
end $$;
create trigger rast_ingredients_kind_sync after update of kind on public.rast_ingredients
  for each row when (old.kind is distinct from new.kind) execute function rast_private.sync_open_lot_kind();

-- ---------------------------------------------------------------------------
-- Numeração independente dos recebimentos de aguardente (AG-000001)
-- ---------------------------------------------------------------------------
alter table public.rast_settings
  add column spirit_prefix text not null default 'AG-' check (spirit_prefix ~ '^[A-Z0-9/-]{0,10}$'),
  add column spirit_next_number bigint not null default 1 check (spirit_next_number between 1 and 999999999999),
  add column spirit_padding smallint not null default 6 check (spirit_padding between 1 and 12);

-- ---------------------------------------------------------------------------
-- Recebimentos de aguardente
-- ---------------------------------------------------------------------------
create table public.rast_spirit_receipts (
  id uuid primary key default gen_random_uuid(),
  internal_lot text not null unique,
  numeric_sequence bigint not null unique,
  request_id uuid not null unique,
  product_name text not null check (char_length(btrim(product_name)) between 1 and 120),
  manufacturer_name text not null check (char_length(btrim(manufacturer_name)) between 1 and 120),
  supplier_name text not null check (char_length(btrim(supplier_name)) between 1 and 120),
  invoice_number text not null check (char_length(btrim(invoice_number)) between 1 and 40),
  received_date date not null,
  quantity_liters numeric(14, 3) not null check (quantity_liters > 0),
  barrel_id text not null check (char_length(btrim(barrel_id)) between 1 and 40),
  manufacturer_lot text check (manufacturer_lot is null or char_length(btrim(manufacturer_lot)) between 1 and 60),
  manufacturing_date date,
  expiration_date date,
  missing_info_justification text check (missing_info_justification is null or char_length(missing_info_justification) <= 500),
  notes text check (notes is null or char_length(notes) <= 1000),
  release_status text not null default 'PENDENTE' check (release_status in ('PENDENTE', 'LIBERADO', 'BLOQUEADO')),
  release_reason text check (release_reason is null or char_length(release_reason) <= 500),
  released_at timestamptz,
  released_by uuid references auth.users (id),
  released_by_name text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users (id),
  created_by_name text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id),
  check (expiration_date is null or manufacturing_date is null or expiration_date >= manufacturing_date),
  check (manufacturing_date is null or manufacturing_date <= received_date),
  -- Informação ausente nunca é inventada: exige justificativa.
  check ((manufacturer_lot is not null and manufacturing_date is not null and expiration_date is not null)
         or char_length(btrim(coalesce(missing_info_justification, ''))) >= 10)
);
create index rast_spirit_received on public.rast_spirit_receipts (received_date desc, numeric_sequence desc);
create index rast_spirit_status on public.rast_spirit_receipts (release_status);
create index rast_spirit_supplier on public.rast_spirit_receipts (rast_private.fold(supplier_name));
create index rast_spirit_invoice on public.rast_spirit_receipts (rast_private.fold(invoice_number));
create index rast_spirit_manufacturer on public.rast_spirit_receipts (rast_private.fold(manufacturer_name));

alter table public.rast_spirit_receipts enable row level security;
revoke all on public.rast_spirit_receipts from anon, authenticated, public;
grant select on public.rast_spirit_receipts to authenticated;
create policy rast_spirit_read on public.rast_spirit_receipts for select to authenticated
  using ((select rast_private.is_member()));

create or replace function rast_private.guard_spirit()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = 'P0001', hint = 'SEM_EXCLUSAO', message = 'Recebimentos de aguardente não podem ser excluídos. Use o bloqueio com justificativa.';
  end if;
  if new.internal_lot <> old.internal_lot or new.numeric_sequence <> old.numeric_sequence or new.request_id <> old.request_id
     or new.created_at <> old.created_at or new.created_by <> old.created_by then
    raise exception using errcode = 'P0001', hint = 'IMUTAVEL', message = 'Número interno, data de criação e responsável do recebimento não podem ser alterados.';
  end if;
  return new;
end $$;
create trigger rast_spirit_guard before update or delete on public.rast_spirit_receipts
  for each row execute function rast_private.guard_spirit();

-- Vínculo do registro do lote com o recebimento (dados copiados no momento do registro).
alter table public.rast_ingredient_records
  add column spirit_receipt_id uuid references public.rast_spirit_receipts (id) on delete restrict,
  add column internal_lot_snapshot text,
  add column supplier_name_snapshot text,
  add column invoice_number_snapshot text,
  add column barrel_id_snapshot text;
create index rast_records_spirit on public.rast_ingredient_records (spirit_receipt_id) where spirit_receipt_id is not null;
create index rast_records_manufacturer_fold on public.rast_ingredient_records (rast_private.fold(manufacturer_name));
create index rast_records_manufacturer_lot_fold on public.rast_ingredient_records (rast_private.fold(manufacturer_lot));

-- Marca o ingrediente de aguardente já cadastrado (único caso diferenciado informado pela empresa).
-- Não altera nome, unidade, receitas nem quantidades.
select set_config('rast.reason', 'V1.1: ingrediente identificado como aguardente (rastreado pelo lote interno de recebimento).', true);
update public.rast_ingredients set kind = 'AGUARDENTE'
 where rast_private.fold(name) like 'aguardente%' and kind = 'PADRAO';
select set_config('rast.reason', '', true);

-- ---------------------------------------------------------------------------
-- Recebimentos: validação, criação, edição, liberação, numeração
-- ---------------------------------------------------------------------------
create or replace function rast_private.validate_receipt(p_data jsonb)
returns jsonb language plpgsql stable
set search_path = ''
as $$
declare
  v_product text := nullif(btrim(coalesce(p_data ->> 'product_name', '')), '');
  v_mfr text := nullif(btrim(coalesce(p_data ->> 'manufacturer_name', '')), '');
  v_supplier text := nullif(btrim(coalesce(p_data ->> 'supplier_name', '')), '');
  v_invoice text := nullif(btrim(coalesce(p_data ->> 'invoice_number', '')), '');
  v_barrel text := nullif(btrim(coalesce(p_data ->> 'barrel_id', '')), '');
  v_lot text := nullif(btrim(coalesce(p_data ->> 'manufacturer_lot', '')), '');
  v_just text := nullif(btrim(coalesce(p_data ->> 'missing_info_justification', '')), '');
  v_notes text := nullif(btrim(coalesce(p_data ->> 'notes', '')), '');
  v_received date;
  v_mfg date;
  v_exp date;
  v_qty numeric;
begin
  begin
    v_received := nullif(p_data ->> 'received_date', '')::date;
    v_mfg := nullif(p_data ->> 'manufacturing_date', '')::date;
    v_exp := nullif(p_data ->> 'expiration_date', '')::date;
  exception when others then
    raise exception using errcode = 'P0001', hint = 'DATA_INVALIDA', message = 'Data inválida.';
  end;
  begin
    v_qty := nullif(p_data ->> 'quantity_liters', '')::numeric;
  exception when others then
    raise exception using errcode = 'P0001', hint = 'QUANTIDADE_INVALIDA', message = 'Quantidade recebida inválida.';
  end;
  if v_product is null then raise exception using errcode = 'P0001', hint = 'PRODUTO_OBRIGATORIO', message = 'Informe o produto.'; end if;
  if v_mfr is null then raise exception using errcode = 'P0001', hint = 'FABRICANTE_OBRIGATORIO', message = 'Informe o fabricante.'; end if;
  if v_supplier is null then raise exception using errcode = 'P0001', hint = 'FORNECEDOR_OBRIGATORIO', message = 'Informe o fornecedor.'; end if;
  if v_invoice is null then raise exception using errcode = 'P0001', hint = 'NOTA_OBRIGATORIA', message = 'Informe a nota fiscal.'; end if;
  if v_barrel is null then raise exception using errcode = 'P0001', hint = 'TONEL_OBRIGATORIO', message = 'Informe a identificação do tonel.'; end if;
  if v_received is null then raise exception using errcode = 'P0001', hint = 'RECEBIMENTO_OBRIGATORIO', message = 'Informe a data de recebimento.'; end if;
  if v_received > rast_private.today_br() then
    raise exception using errcode = 'P0001', hint = 'DATA_FUTURA', message = 'A data de recebimento não pode ser futura.';
  end if;
  if v_qty is null or v_qty <= 0 then
    raise exception using errcode = 'P0001', hint = 'QUANTIDADE_INVALIDA', message = 'A quantidade recebida deve ser maior que zero.';
  end if;
  if v_qty >= 100000000000 or scale(v_qty) > 3 then
    raise exception using errcode = 'P0001', hint = 'QUANTIDADE_INVALIDA', message = 'Use no máximo 3 casas decimais.';
  end if;
  if v_mfg is not null and v_mfg > v_received then
    raise exception using errcode = 'P0001', hint = 'FABRICACAO_FUTURA', message = 'A fabricação não pode ser posterior ao recebimento.';
  end if;
  if v_exp is not null and v_mfg is not null and v_exp < v_mfg then
    raise exception using errcode = 'P0001', hint = 'VALIDADE_ANTES_FABRICACAO', message = 'A validade não pode ser anterior à fabricação.';
  end if;
  if (v_lot is null or v_mfg is null or v_exp is null) and char_length(coalesce(v_just, '')) < 10 then
    raise exception using errcode = 'P0001', hint = 'JUSTIFICATIVA_AUSENCIA',
      message = 'Explique por que lote do fabricante, fabricação ou validade não foram informados (mínimo de 10 caracteres).';
  end if;
  return jsonb_build_object('product_name', v_product, 'manufacturer_name', v_mfr, 'supplier_name', v_supplier,
    'invoice_number', v_invoice, 'barrel_id', v_barrel, 'received_date', v_received, 'quantity_liters', v_qty,
    'manufacturer_lot', v_lot, 'manufacturing_date', v_mfg, 'expiration_date', v_exp,
    'missing_info_justification', v_just, 'notes', v_notes);
end $$;

create or replace function rast_private.create_spirit_receipt(p_request_id uuid, p_data jsonb)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  s public.rast_settings;
  r public.rast_spirit_receipts;
  v jsonb;
  v_status text := coalesce(nullif(p_data ->> 'release_status', ''), 'PENDENTE');
begin
  p := rast_private.require_member(false);
  if p_request_id is null then
    raise exception using errcode = 'P0001', hint = 'REQUISICAO', message = 'Requisição inválida.';
  end if;
  select * into s from public.rast_settings where id = 1 for update;
  select * into r from public.rast_spirit_receipts where request_id = p_request_id;
  if found then
    if r.created_by <> p.user_id then
      raise exception using errcode = 'P0001', hint = 'REQUISICAO', message = 'Requisição inválida.';
    end if;
    return to_jsonb(r) || jsonb_build_object('reused', true);
  end if;
  v := rast_private.validate_receipt(p_data);
  if v_status not in ('PENDENTE', 'LIBERADO', 'BLOQUEADO') then
    raise exception using errcode = 'P0001', hint = 'SITUACAO', message = 'Situação de liberação inválida.';
  end if;
  if v_status <> 'PENDENTE' and p.role <> 'ADMIN' then
    raise exception using errcode = '42501', hint = 'SOMENTE_ADMIN', message = 'Somente o Administrador libera ou bloqueia recebimentos.';
  end if;
  insert into public.rast_spirit_receipts (internal_lot, numeric_sequence, request_id, product_name, manufacturer_name, supplier_name,
    invoice_number, received_date, quantity_liters, barrel_id, manufacturer_lot, manufacturing_date, expiration_date,
    missing_info_justification, notes, release_status, released_at, released_by, released_by_name,
    created_by, created_by_name, updated_by)
  values (rast_private.format_lot_number(s.spirit_prefix, s.spirit_next_number, s.spirit_padding), s.spirit_next_number, p_request_id,
    v ->> 'product_name', v ->> 'manufacturer_name', v ->> 'supplier_name', v ->> 'invoice_number', (v ->> 'received_date')::date,
    (v ->> 'quantity_liters')::numeric, v ->> 'barrel_id', v ->> 'manufacturer_lot', (v ->> 'manufacturing_date')::date,
    (v ->> 'expiration_date')::date, v ->> 'missing_info_justification', v ->> 'notes', v_status,
    case when v_status <> 'PENDENTE' then now() end, case when v_status <> 'PENDENTE' then p.user_id end,
    case when v_status <> 'PENDENTE' then p.full_name end, p.user_id, p.full_name, p.user_id)
  returning * into r;
  update public.rast_settings set spirit_next_number = s.spirit_next_number + 1 where id = 1;
  perform rast_private.write_audit('aguardente', r.id::text, null, 'CRIADO', null, to_jsonb(r), null);
  return to_jsonb(r) || jsonb_build_object('reused', false);
end $$;

create or replace function rast_private.update_spirit_receipt(p_id uuid, p_expected_version int, p_data jsonb, p_reason text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  r public.rast_spirit_receipts;
  n public.rast_spirit_receipts;
  v jsonb;
  v_used boolean;
begin
  p := rast_private.require_member(false);
  select * into r from public.rast_spirit_receipts where id = p_id for update;
  if not found then
    raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Recebimento não encontrado.';
  end if;
  if p_expected_version is distinct from r.version then
    raise exception using errcode = 'P0001', hint = 'CONFLITO', message = 'Este recebimento foi alterado por outra pessoa. Recarregue a tela.';
  end if;
  v_used := exists (select 1 from public.rast_ingredient_records where spirit_receipt_id = r.id);
  if p.role <> 'ADMIN' and (r.created_by <> p.user_id or r.release_status <> 'PENDENTE' or v_used) then
    raise exception using errcode = '42501', hint = 'SOMENTE_ADMIN',
      message = 'Somente o Administrador altera recebimentos já liberados, bloqueados ou utilizados em lotes.';
  end if;
  if v_used and char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception using errcode = 'P0001', hint = 'JUSTIFICATIVA',
      message = 'Este recebimento já foi usado em lotes. Informe a justificativa da alteração (mínimo de 10 caracteres).';
  end if;
  v := rast_private.validate_receipt(p_data);
  update public.rast_spirit_receipts
     set product_name = v ->> 'product_name', manufacturer_name = v ->> 'manufacturer_name', supplier_name = v ->> 'supplier_name',
         invoice_number = v ->> 'invoice_number', received_date = (v ->> 'received_date')::date,
         quantity_liters = (v ->> 'quantity_liters')::numeric, barrel_id = v ->> 'barrel_id', manufacturer_lot = v ->> 'manufacturer_lot',
         manufacturing_date = (v ->> 'manufacturing_date')::date, expiration_date = (v ->> 'expiration_date')::date,
         missing_info_justification = v ->> 'missing_info_justification', notes = v ->> 'notes',
         version = version + 1, updated_at = now(), updated_by = p.user_id
   where id = r.id returning * into n;
  perform rast_private.write_audit('aguardente', r.id::text, null, 'ALTERADO', to_jsonb(r), to_jsonb(n), nullif(btrim(coalesce(p_reason, '')), ''));
  return to_jsonb(n);
end $$;

create or replace function rast_private.set_spirit_release(p_id uuid, p_status text, p_reason text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  r public.rast_spirit_receipts;
  n public.rast_spirit_receipts;
begin
  p := rast_private.require_member(true);
  if p_status not in ('PENDENTE', 'LIBERADO', 'BLOQUEADO') then
    raise exception using errcode = 'P0001', hint = 'SITUACAO', message = 'Situação de liberação inválida.';
  end if;
  if p_status = 'BLOQUEADO' and char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception using errcode = 'P0001', hint = 'JUSTIFICATIVA', message = 'Informe o motivo do bloqueio.';
  end if;
  select * into r from public.rast_spirit_receipts where id = p_id for update;
  if not found then
    raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Recebimento não encontrado.';
  end if;
  if r.release_status = p_status then
    return to_jsonb(r);
  end if;
  update public.rast_spirit_receipts
     set release_status = p_status, release_reason = nullif(btrim(coalesce(p_reason, '')), ''),
         released_at = now(), released_by = p.user_id, released_by_name = p.full_name,
         version = version + 1, updated_at = now(), updated_by = p.user_id
   where id = r.id returning * into n;
  perform rast_private.write_audit('aguardente', r.id::text, null, 'SITUACAO_' || p_status,
    jsonb_build_object('release_status', r.release_status), jsonb_build_object('release_status', n.release_status),
    nullif(btrim(coalesce(p_reason, '')), ''));
  return to_jsonb(n);
end $$;

create or replace function rast_private.update_spirit_settings(p_prefix text, p_next bigint, p_padding int, p_reason text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  s public.rast_settings;
  n public.rast_settings;
  v_last bigint;
  v_prefix text := upper(btrim(coalesce(p_prefix, '')));
begin
  perform rast_private.require_member(true);
  select * into s from public.rast_settings where id = 1 for update;
  select max(numeric_sequence) into v_last from public.rast_spirit_receipts;
  if p_next is null or p_next < 1 then
    raise exception using errcode = 'P0001', hint = 'NUMERO_INVALIDO', message = 'Informe um próximo número maior que zero.';
  end if;
  if v_last is not null and p_next <= v_last then
    raise exception using errcode = 'P0001', hint = 'RETROCESSO',
      message = format('O próximo número precisa ser maior que o último recebimento já gerado (%s).', v_last);
  end if;
  if v_prefix !~ '^[A-Z0-9/-]{0,10}$' then
    raise exception using errcode = 'P0001', hint = 'PREFIXO_INVALIDO', message = 'O prefixo aceita até 10 caracteres: letras, números, hífen ou barra.';
  end if;
  if p_padding is null or p_padding not between 1 and 12 then
    raise exception using errcode = 'P0001', hint = 'DIGITOS_INVALIDOS', message = 'A quantidade mínima de dígitos deve ficar entre 1 e 12.';
  end if;
  update public.rast_settings
     set spirit_prefix = v_prefix, spirit_next_number = p_next, spirit_padding = p_padding, updated_at = now(), updated_by = auth.uid()
   where id = 1 returning * into n;
  if row(s.spirit_prefix, s.spirit_next_number, s.spirit_padding) is distinct from row(n.spirit_prefix, n.spirit_next_number, n.spirit_padding) then
    perform rast_private.write_audit('configuracao_aguardente', '1', null, 'ALTERADO',
      jsonb_build_object('spirit_prefix', s.spirit_prefix, 'spirit_next_number', s.spirit_next_number, 'spirit_padding', s.spirit_padding),
      jsonb_build_object('spirit_prefix', n.spirit_prefix, 'spirit_next_number', n.spirit_next_number, 'spirit_padding', n.spirit_padding), p_reason);
  end if;
  return jsonb_build_object('spirit_prefix', n.spirit_prefix, 'spirit_next_number', n.spirit_next_number, 'spirit_padding', n.spirit_padding,
    'next_preview', rast_private.format_lot_number(n.spirit_prefix, n.spirit_next_number, n.spirit_padding));
end $$;

-- ---------------------------------------------------------------------------
-- Registros do lote: validação com aguardente e obrigatoriedade completa
-- ---------------------------------------------------------------------------
create or replace function rast_private.validate_record(p_li public.rast_production_lot_ingredients, p_production_date date, p_data jsonb)
returns jsonb language plpgsql stable
set search_path = ''
as $$
declare
  v_product text := nullif(btrim(coalesce(p_data ->> 'product_name', '')), '');
  v_mfr text := nullif(btrim(coalesce(p_data ->> 'manufacturer_name', '')), '');
  v_lot text := nullif(btrim(coalesce(p_data ->> 'manufacturer_lot', '')), '');
  v_mfg date;
  v_exp date;
  v_qty numeric;
  v_unit text := p_data ->> 'unit';
  v_name text := p_li.ingredient_name_snapshot;
  v_receipt_id uuid;
  r public.rast_spirit_receipts;
begin
  begin
    v_mfg := nullif(p_data ->> 'manufacturing_date', '')::date;
    v_exp := nullif(p_data ->> 'expiration_date', '')::date;
    v_receipt_id := nullif(p_data ->> 'spirit_receipt_id', '')::uuid;
  exception when others then
    raise exception using errcode = 'P0001', hint = 'DATA_INVALIDA', message = format('%s: dado inválido.', v_name);
  end;
  begin
    v_qty := nullif(p_data ->> 'quantity', '')::numeric;
  exception when others then
    raise exception using errcode = 'P0001', hint = 'QUANTIDADE_INVALIDA', message = format('%s: quantidade inválida.', v_name);
  end;
  if v_qty is null or v_qty <= 0 then
    raise exception using errcode = 'P0001', hint = 'QUANTIDADE_INVALIDA', message = format('%s: a quantidade deve ser maior que zero.', v_name);
  end if;
  if v_qty >= 100000000000 or scale(v_qty) > 3 then
    raise exception using errcode = 'P0001', hint = 'QUANTIDADE_INVALIDA', message = format('%s: use no máximo 3 casas decimais.', v_name);
  end if;
  if v_unit is null or not rast_private.valid_unit(v_unit) then
    raise exception using errcode = 'P0001', hint = 'UNIDADE_INVALIDA', message = format('%s: unidade de medida inválida.', v_name);
  end if;

  if p_li.ingredient_kind = 'AGUARDENTE' then
    -- Aguardente: os dados de origem vêm do recebimento (lote interno); nada é digitado nem inventado.
    if v_receipt_id is null then
      raise exception using errcode = 'P0001', hint = 'AGUARDENTE_LOTE_INTERNO', message = format('%s: selecione o lote interno da aguardente.', v_name);
    end if;
    select * into r from public.rast_spirit_receipts where id = v_receipt_id;
    if not found then
      raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = format('%s: recebimento de aguardente não encontrado.', v_name);
    end if;
    if r.release_status <> 'LIBERADO' then
      raise exception using errcode = 'P0001', hint = 'AGUARDENTE_NAO_LIBERADA',
        message = format('%s: o lote interno %s não está liberado (%s).', v_name, r.internal_lot, lower(r.release_status));
    end if;
    if r.expiration_date is not null and r.expiration_date < p_production_date then
      raise exception using errcode = 'P0001', hint = 'VENCIDO',
        message = format('%s: o lote interno %s venceu em %s.', v_name, r.internal_lot, to_char(r.expiration_date, 'DD/MM/YYYY'));
    end if;
    if r.manufacturing_date is not null and r.manufacturing_date > p_production_date then
      raise exception using errcode = 'P0001', hint = 'FABRICACAO_FUTURA', message = format('%s: fabricação posterior à data de produção.', v_name);
    end if;
    if r.received_date > p_production_date then
      raise exception using errcode = 'P0001', hint = 'RECEBIMENTO_POSTERIOR',
        message = format('%s: o lote interno %s foi recebido depois da data de produção.', v_name, r.internal_lot);
    end if;
    return jsonb_build_object(
      'product_name', r.product_name, 'manufacturer_name', r.manufacturer_name, 'manufacturer_lot', r.manufacturer_lot,
      'manufacturing_date', r.manufacturing_date, 'expiration_date', r.expiration_date, 'quantity', v_qty, 'unit', v_unit,
      'spirit_receipt_id', r.id, 'internal_lot', r.internal_lot, 'supplier_name', r.supplier_name,
      'invoice_number', r.invoice_number, 'barrel_id', r.barrel_id);
  end if;

  -- Demais ingredientes: produto, fabricante, lote do fabricante, validade e quantidade obrigatórios.
  if v_receipt_id is not null then
    raise exception using errcode = 'P0001', hint = 'REQUISICAO', message = format('%s: este ingrediente não usa lote interno de aguardente.', v_name);
  end if;
  if v_product is null then
    raise exception using errcode = 'P0001', hint = 'PRODUTO_OBRIGATORIO', message = format('%s: informe o produto.', v_name);
  end if;
  if v_mfr is null then
    raise exception using errcode = 'P0001', hint = 'FABRICANTE_OBRIGATORIO', message = format('%s: informe o fabricante.', v_name);
  end if;
  if v_lot is null then
    raise exception using errcode = 'P0001', hint = 'LOTE_FABRICANTE_OBRIGATORIO', message = format('%s: informe o número do lote do fabricante.', v_name);
  end if;
  if v_exp is null then
    raise exception using errcode = 'P0001', hint = 'VALIDADE_OBRIGATORIA', message = format('%s: informe a data de validade.', v_name);
  end if;
  if v_mfg is not null and v_mfg > p_production_date then
    raise exception using errcode = 'P0001', hint = 'FABRICACAO_FUTURA',
      message = format('%s: a data de fabricação não pode ser posterior à data de produção.', v_name);
  end if;
  if v_mfg is not null and v_exp < v_mfg then
    raise exception using errcode = 'P0001', hint = 'VALIDADE_ANTES_FABRICACAO',
      message = format('%s: a validade não pode ser anterior à fabricação.', v_name);
  end if;
  if v_exp < p_production_date then
    raise exception using errcode = 'P0001', hint = 'VENCIDO',
      message = format('%s: matéria-prima vencida em %s. Não é permitido registrar ingrediente vencido.', v_name, to_char(v_exp, 'DD/MM/YYYY'));
  end if;
  return jsonb_build_object(
    'product_name', v_product, 'manufacturer_name', v_mfr, 'manufacturer_lot', v_lot,
    'manufacturing_date', v_mfg, 'expiration_date', v_exp, 'quantity', v_qty, 'unit', v_unit,
    'spirit_receipt_id', null, 'internal_lot', null, 'supplier_name', null, 'invoice_number', null, 'barrel_id', null);
end $$;

create or replace function rast_private.save_record(p_record_id uuid, p_lot_ingredient_id uuid, p_expected_version int, p_data jsonb)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  li public.rast_production_lot_ingredients;
  l public.rast_production_lots;
  v jsonb;
  rec public.rast_ingredient_records;
  v_existing public.rast_ingredient_records;
begin
  p := rast_private.require_member(false);
  if p_record_id is null then
    raise exception using errcode = 'P0001', hint = 'REQUISICAO', message = 'Requisição inválida.';
  end if;
  select * into li from public.rast_production_lot_ingredients where id = p_lot_ingredient_id;
  if not found then
    raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Ingrediente do lote não encontrado.';
  end if;
  l := rast_private.lot_for_edit(li.production_lot_id, p);
  v := rast_private.validate_record(li, l.production_date, p_data);

  select * into v_existing from public.rast_ingredient_records where id = p_record_id for update;
  if not found then
    -- Registro já excluído: um salvamento atrasado não pode recriá-lo.
    if exists (select 1 from public.rast_audit_logs where entity_type = 'registro' and entity_id = p_record_id::text
               and action = 'REMOVIDO_EM_ABERTO') then
      raise exception using errcode = 'P0001', hint = 'REMOVIDO', message = 'Este registro foi excluído. Ele não será salvo novamente.';
    end if;
    insert into public.rast_ingredient_records (id, production_lot_ingredient_id, product_name, manufacturer_name, manufacturer_lot,
      manufacturing_date, expiration_date, quantity, unit, spirit_receipt_id, internal_lot_snapshot, supplier_name_snapshot,
      invoice_number_snapshot, barrel_id_snapshot, created_by, updated_by)
    values (p_record_id, li.id, v ->> 'product_name', v ->> 'manufacturer_name', v ->> 'manufacturer_lot',
      (v ->> 'manufacturing_date')::date, (v ->> 'expiration_date')::date, (v ->> 'quantity')::numeric, v ->> 'unit',
      (v ->> 'spirit_receipt_id')::uuid, v ->> 'internal_lot', v ->> 'supplier_name', v ->> 'invoice_number', v ->> 'barrel_id',
      p.user_id, p.user_id)
    returning * into rec;
  else
    if v_existing.production_lot_ingredient_id <> li.id then
      raise exception using errcode = 'P0001', hint = 'REQUISICAO', message = 'Requisição inválida.';
    end if;
    if not (v_existing.version = coalesce(p_expected_version, 0)
            or (coalesce(p_expected_version, 0) = 0 and v_existing.version = 1 and v_existing.created_by = p.user_id)) then
      raise exception using errcode = 'P0001', hint = 'CONFLITO',
        message = 'Este registro foi alterado em outra tela ou por outra pessoa. Recarregue o lote para ver a versão atual.';
    end if;
    update public.rast_ingredient_records
       set product_name = v ->> 'product_name', manufacturer_name = v ->> 'manufacturer_name', manufacturer_lot = v ->> 'manufacturer_lot',
           manufacturing_date = (v ->> 'manufacturing_date')::date, expiration_date = (v ->> 'expiration_date')::date,
           quantity = (v ->> 'quantity')::numeric, unit = v ->> 'unit',
           spirit_receipt_id = (v ->> 'spirit_receipt_id')::uuid, internal_lot_snapshot = v ->> 'internal_lot',
           supplier_name_snapshot = v ->> 'supplier_name', invoice_number_snapshot = v ->> 'invoice_number',
           barrel_id_snapshot = v ->> 'barrel_id',
           version = version + 1, updated_at = now(), updated_by = p.user_id
     where id = p_record_id returning * into rec;
  end if;
  update public.rast_production_lots set version = version + 1, updated_at = now() where id = l.id;
  return to_jsonb(rec);
end $$;

create or replace function rast_private.correct_record(p_record_id uuid, p_lot_ingredient_id uuid, p_data jsonb, p_reason text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  li public.rast_production_lot_ingredients;
  l public.rast_production_lots;
  v jsonb;
  prev public.rast_ingredient_records;
  rec public.rast_ingredient_records;
begin
  p := rast_private.require_member(true);
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception using errcode = 'P0001', hint = 'JUSTIFICATIVA', message = 'Informe a justificativa da correção (mínimo de 10 caracteres).';
  end if;
  select * into li from public.rast_production_lot_ingredients where id = p_lot_ingredient_id;
  if not found then
    raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Ingrediente do lote não encontrado.';
  end if;
  select * into l from public.rast_production_lots where id = li.production_lot_id for update;
  if l.status <> 'CONCLUIDO' then
    raise exception using errcode = 'P0001', hint = 'NAO_CONCLUIDO', message = 'A correção administrativa vale apenas para lotes concluídos.';
  end if;
  v := rast_private.validate_record(li, l.production_date, p_data);
  perform set_config('rast.correction', 'on', true);
  select * into prev from public.rast_ingredient_records where id = p_record_id for update;
  if found then
    if prev.production_lot_ingredient_id <> li.id then
      raise exception using errcode = 'P0001', hint = 'REQUISICAO', message = 'Requisição inválida.';
    end if;
    update public.rast_ingredient_records
       set product_name = v ->> 'product_name', manufacturer_name = v ->> 'manufacturer_name', manufacturer_lot = v ->> 'manufacturer_lot',
           manufacturing_date = (v ->> 'manufacturing_date')::date, expiration_date = (v ->> 'expiration_date')::date,
           quantity = (v ->> 'quantity')::numeric, unit = v ->> 'unit',
           spirit_receipt_id = (v ->> 'spirit_receipt_id')::uuid, internal_lot_snapshot = v ->> 'internal_lot',
           supplier_name_snapshot = v ->> 'supplier_name', invoice_number_snapshot = v ->> 'invoice_number',
           barrel_id_snapshot = v ->> 'barrel_id',
           version = version + 1, updated_at = now(), updated_by = p.user_id
     where id = p_record_id returning * into rec;
  else
    insert into public.rast_ingredient_records (id, production_lot_ingredient_id, product_name, manufacturer_name, manufacturer_lot,
      manufacturing_date, expiration_date, quantity, unit, spirit_receipt_id, internal_lot_snapshot, supplier_name_snapshot,
      invoice_number_snapshot, barrel_id_snapshot, created_by, updated_by)
    values (coalesce(p_record_id, gen_random_uuid()), li.id, v ->> 'product_name', v ->> 'manufacturer_name', v ->> 'manufacturer_lot',
      (v ->> 'manufacturing_date')::date, (v ->> 'expiration_date')::date, (v ->> 'quantity')::numeric, v ->> 'unit',
      (v ->> 'spirit_receipt_id')::uuid, v ->> 'internal_lot', v ->> 'supplier_name', v ->> 'invoice_number', v ->> 'barrel_id',
      p.user_id, p.user_id)
    returning * into rec;
  end if;
  perform set_config('rast.correction', 'off', true);
  update public.rast_production_lots set correction_count = correction_count + 1, version = version + 1, updated_at = now() where id = l.id;
  perform rast_private.write_audit('registro', rec.id::text, l.id, case when prev.id is null then 'CORRECAO_INCLUSAO' else 'CORRECAO' end,
    case when prev.id is null then null else to_jsonb(prev) end, to_jsonb(rec), btrim(p_reason));
  return to_jsonb(rec);
end $$;

-- A receita escolhida copia também o tipo do ingrediente.
create or replace function rast_private.set_lot_recipe(p_lot_id uuid, p_recipe_id uuid)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  l public.rast_production_lots;
  r public.rast_recipes;
  v_inactive text;
  v_count int;
begin
  p := rast_private.require_member(false);
  l := rast_private.lot_for_edit(p_lot_id, p);
  if l.recipe_id = p_recipe_id then
    return jsonb_build_object('id', l.id, 'version', l.version, 'unchanged', true);
  end if;
  select * into r from public.rast_recipes where id = p_recipe_id;
  if not found or not r.active then
    raise exception using errcode = 'P0001', hint = 'RECEITA_INATIVA', message = 'Receita não encontrada ou inativa.';
  end if;
  if exists (select 1 from public.rast_ingredient_records ir join public.rast_production_lot_ingredients li on li.id = ir.production_lot_ingredient_id
             where li.production_lot_id = l.id) then
    raise exception using errcode = 'P0001', hint = 'RECEITA_COM_REGISTROS',
      message = 'A receita não pode ser trocada depois que ingredientes foram registrados. Remova os registros primeiro.';
  end if;
  select string_agg(i.name, ', ' order by i.name) into v_inactive
  from public.rast_recipe_ingredients ri join public.rast_ingredients i on i.id = ri.ingredient_id
  where ri.recipe_id = r.id and not i.active;
  if v_inactive is not null then
    raise exception using errcode = 'P0001', hint = 'INGREDIENTE_INATIVO',
      message = format('A receita usa ingredientes inativos (%s). Peça ao Administrador para revisar a receita.', v_inactive);
  end if;
  select count(*) into v_count from public.rast_recipe_ingredients where recipe_id = r.id;
  if v_count = 0 then
    raise exception using errcode = 'P0001', hint = 'RECEITA_VAZIA', message = 'A receita não possui ingredientes cadastrados.';
  end if;

  delete from public.rast_production_lot_ingredients where production_lot_id = l.id;
  insert into public.rast_production_lot_ingredients (production_lot_id, ingredient_id, ingredient_name_snapshot, ingredient_code_snapshot,
    reference_quantity, unit, required, tracking_requirements_snapshot, display_order, ingredient_kind)
  select l.id, i.id, i.name, i.code, ri.reference_quantity, ri.unit, ri.required, i.tracking_requirements,
         row_number() over (order by ri.display_order, i.name), i.kind
  from public.rast_recipe_ingredients ri join public.rast_ingredients i on i.id = ri.ingredient_id
  where ri.recipe_id = r.id;

  update public.rast_production_lots
     set recipe_id = r.id, recipe_name_snapshot = r.name, recipe_code_snapshot = r.code,
         version = version + 1, updated_at = now()
   where id = l.id returning * into l;
  perform rast_private.write_audit('lote', l.id::text, l.id, 'RECEITA_DEFINIDA', null,
    jsonb_build_object('recipe_id', r.id, 'recipe_name', r.name), null);
  return jsonb_build_object('id', l.id, 'version', l.version, 'unchanged', false);
end $$;

-- ---------------------------------------------------------------------------
-- Exclusão segura de cadastros nunca utilizados
-- ---------------------------------------------------------------------------
create or replace function rast_private.delete_ingredient(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  i public.rast_ingredients;
  v_recipes int;
  v_lots int;
begin
  perform rast_private.require_member(true);
  select * into i from public.rast_ingredients where id = p_id for update;
  if not found then
    return jsonb_build_object('deleted', false);
  end if;
  select count(*) into v_recipes from public.rast_recipe_ingredients where ingredient_id = p_id;
  select count(distinct production_lot_id) into v_lots from public.rast_production_lot_ingredients where ingredient_id = p_id;
  if v_recipes > 0 or v_lots > 0 then
    raise exception using errcode = 'P0001', hint = 'EM_USO',
      message = format('"%s" não pode ser excluído porque está em %s receita(s) e %s lote(s). Inative o ingrediente para impedir novos usos.',
                       i.name, v_recipes, v_lots);
  end if;
  perform set_config('rast.reason', 'Exclusão de ingrediente nunca utilizado', true);
  delete from public.rast_ingredients where id = p_id;
  perform set_config('rast.reason', '', true);
  return jsonb_build_object('deleted', true);
end $$;

create or replace function rast_private.delete_recipe(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  r public.rast_recipes;
  v_lots int;
  v_lines jsonb;
begin
  perform rast_private.require_member(true);
  select * into r from public.rast_recipes where id = p_id for update;
  if not found then
    return jsonb_build_object('deleted', false);
  end if;
  select count(*) into v_lots from public.rast_production_lots where recipe_id = p_id;
  if v_lots > 0 then
    raise exception using errcode = 'P0001', hint = 'EM_USO',
      message = format('"%s" não pode ser excluída porque foi usada em %s lote(s). Inative a receita para impedir novos usos.', r.name, v_lots);
  end if;
  select coalesce(jsonb_agg(to_jsonb(ri)), '[]') into v_lines from public.rast_recipe_ingredients ri where recipe_id = p_id;
  perform rast_private.write_audit('receita', r.id::text, null, 'EXCLUIDA_COM_ITENS', jsonb_build_object('recipe', to_jsonb(r), 'lines', v_lines), null,
    'Exclusão de receita nunca utilizada');
  perform set_config('rast.reason', 'Exclusão de receita nunca utilizada', true);
  delete from public.rast_recipe_ingredients where recipe_id = p_id;
  delete from public.rast_recipes where id = p_id;
  perform set_config('rast.reason', '', true);
  return jsonb_build_object('deleted', true);
end $$;

-- A exclusão passa a ser feita somente pela função acima (com verificação de uso).
revoke delete on public.rast_ingredients from authenticated;

-- ---------------------------------------------------------------------------
-- Consultas (SECURITY INVOKER, respeitam RLS)
-- ---------------------------------------------------------------------------
-- Uso de cada cadastro (para a tela decidir entre excluir e inativar).
create or replace function public.rast_catalog_usage()
returns jsonb language sql stable security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'ingredients', (select coalesce(jsonb_object_agg(i.id, jsonb_build_object(
        'recipes', (select count(*) from public.rast_recipe_ingredients ri where ri.ingredient_id = i.id),
        'lots', (select count(distinct li.production_lot_id) from public.rast_production_lot_ingredients li where li.ingredient_id = i.id))), '{}')
      from public.rast_ingredients i),
    'recipes', (select coalesce(jsonb_object_agg(r.id, jsonb_build_object(
        'lots', (select count(*) from public.rast_production_lots l where l.recipe_id = r.id))), '{}')
      from public.rast_recipes r))
$$;

-- Lista de recebimentos com pesquisa sem acentuação e paginação.
create or replace function public.rast_spirit_search(
  p_query text default null, p_status text default null, p_only_selectable boolean default false,
  p_limit int default 50, p_offset int default 0)
returns table (receipt jsonb, used_in_lots bigint, total_count bigint)
language sql stable security invoker
set search_path = ''
as $$
  with m as (
    select r.* from public.rast_spirit_receipts r
    where (coalesce(p_status, '') = '' or r.release_status = p_status)
      and (not p_only_selectable or (r.release_status = 'LIBERADO'
           and (r.expiration_date is null or r.expiration_date >= rast_private.today_br())))
      and (coalesce(btrim(p_query), '') = ''
           or rast_private.fold(r.internal_lot || ' ' || r.product_name || ' ' || r.manufacturer_name || ' ' || r.supplier_name || ' '
                                || r.invoice_number || ' ' || r.barrel_id || ' ' || coalesce(r.manufacturer_lot, ''))
              like rast_private.fold_like(p_query))
  )
  select to_jsonb(m),
         (select count(distinct li.production_lot_id) from public.rast_ingredient_records ir
            join public.rast_production_lot_ingredients li on li.id = ir.production_lot_ingredient_id
          where ir.spirit_receipt_id = m.id),
         (select count(*) from m)
  from m
  order by m.numeric_sequence desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0)
$$;

-- Pesquisa de rastreabilidade pela matéria-prima, paginada (sem limite total de resultados).
create or replace function public.rast_trace_search(
  p_ingredient text default null, p_product text default null, p_manufacturer text default null,
  p_manufacturer_lot text default null, p_spirit_lot text default null, p_supplier text default null,
  p_invoice text default null, p_spirit_receipt_id uuid default null,
  p_date_from date default null, p_date_to date default null,
  p_limit int default 200, p_offset int default 0)
returns table (
  lot_id uuid, lot_number text, production_date date, status text, recipe_name text, created_by_name text,
  ingredient_name text, product_name text, manufacturer_name text, manufacturer_lot text,
  manufacturing_date date, expiration_date date, quantity numeric, unit text,
  internal_lot text, supplier_name text, invoice_number text, barrel_id text,
  total_rows bigint, total_lots bigint)
language sql stable security invoker
set search_path = ''
as $$
  with m as (
    select l.id as lot_id, l.lot_number, l.production_date, l.status, l.recipe_name_snapshot as recipe_name, l.created_by_name,
           li.ingredient_name_snapshot as ingredient_name, ir.product_name, ir.manufacturer_name, ir.manufacturer_lot,
           ir.manufacturing_date, ir.expiration_date, ir.quantity, ir.unit,
           ir.internal_lot_snapshot as internal_lot, ir.supplier_name_snapshot as supplier_name,
           ir.invoice_number_snapshot as invoice_number, ir.barrel_id_snapshot as barrel_id,
           l.numeric_sequence, li.display_order, ir.id as record_id
    from public.rast_ingredient_records ir
    join public.rast_production_lot_ingredients li on li.id = ir.production_lot_ingredient_id
    join public.rast_production_lots l on l.id = li.production_lot_id
    where (coalesce(p_ingredient, '') <> '' or coalesce(p_product, '') <> '' or coalesce(p_manufacturer, '') <> ''
           or coalesce(p_manufacturer_lot, '') <> '' or coalesce(p_spirit_lot, '') <> '' or coalesce(p_supplier, '') <> ''
           or coalesce(p_invoice, '') <> '' or p_spirit_receipt_id is not null)
      and (coalesce(p_ingredient, '') = '' or rast_private.fold(li.ingredient_name_snapshot) like rast_private.fold_like(p_ingredient))
      and (coalesce(p_product, '') = '' or rast_private.fold(ir.product_name) like rast_private.fold_like(p_product))
      and (coalesce(p_manufacturer, '') = '' or rast_private.fold(ir.manufacturer_name) like rast_private.fold_like(p_manufacturer))
      and (coalesce(p_manufacturer_lot, '') = '' or rast_private.fold(ir.manufacturer_lot) like rast_private.fold_like(p_manufacturer_lot))
      and (coalesce(p_spirit_lot, '') = '' or rast_private.fold(ir.internal_lot_snapshot) like rast_private.fold_like(p_spirit_lot))
      and (coalesce(p_supplier, '') = '' or rast_private.fold(ir.supplier_name_snapshot) like rast_private.fold_like(p_supplier))
      and (coalesce(p_invoice, '') = '' or rast_private.fold(ir.invoice_number_snapshot) like rast_private.fold_like(p_invoice))
      and (p_spirit_receipt_id is null or ir.spirit_receipt_id = p_spirit_receipt_id)
      and (p_date_from is null or l.production_date >= p_date_from)
      and (p_date_to is null or l.production_date <= p_date_to)
  )
  select lot_id, lot_number, production_date, status, recipe_name, created_by_name, ingredient_name, product_name, manufacturer_name,
         manufacturer_lot, manufacturing_date, expiration_date, quantity, unit, internal_lot, supplier_name, invoice_number, barrel_id,
         (select count(*) from m), (select count(distinct lot_id) from m)
  from m
  order by production_date desc, numeric_sequence desc, display_order, record_id
  limit least(greatest(coalesce(p_limit, 200), 1), 1000) offset greatest(coalesce(p_offset, 0), 0)
$$;

-- Origem dos ingredientes no último lote concluído da mesma receita (nada é gravado).
create or replace function public.rast_last_lot_sources(p_lot_id uuid)
returns jsonb language sql stable security invoker
set search_path = ''
as $$
  with target as (
    select l.* from public.rast_production_lots l where l.id = p_lot_id
  ), src as (
    select l.* from public.rast_production_lots l, target t
    where l.status = 'CONCLUIDO' and l.recipe_id = t.recipe_id and l.id <> t.id
    order by l.finalized_at desc, l.numeric_sequence desc
    limit 1
  )
  select case when not exists (select 1 from src) then jsonb_build_object('source', null, 'items', '[]'::jsonb)
  else jsonb_build_object(
    'source', (select jsonb_build_object('id', id, 'lot_number', lot_number, 'production_date', production_date, 'finalized_at', finalized_at) from src),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'lot_ingredient_id', tli.id, 'ingredient_id', tli.ingredient_id, 'ingredient_name', tli.ingredient_name_snapshot,
        'ingredient_kind', tli.ingredient_kind, 'records', recs) order by tli.display_order)
      from public.rast_production_lot_ingredients tli
      join target t on t.id = tli.production_lot_id
      cross join lateral (
        select jsonb_agg(jsonb_build_object(
          'product_name', ir.product_name, 'manufacturer_name', ir.manufacturer_name, 'manufacturer_lot', ir.manufacturer_lot,
          'manufacturing_date', ir.manufacturing_date, 'expiration_date', coalesce(sr.expiration_date, ir.expiration_date),
          'unit', ir.unit, 'previous_quantity', ir.quantity,
          'spirit_receipt_id', ir.spirit_receipt_id, 'internal_lot', ir.internal_lot_snapshot,
          'supplier_name', ir.supplier_name_snapshot, 'invoice_number', ir.invoice_number_snapshot, 'barrel_id', ir.barrel_id_snapshot,
          'release_status', sr.release_status,
          'block_reason', case
            when tli.ingredient_kind = 'AGUARDENTE' and ir.spirit_receipt_id is null then 'Registro anterior sem lote interno de aguardente.'
            when tli.ingredient_kind = 'AGUARDENTE' and sr.release_status <> 'LIBERADO' then format('Lote interno %s não está liberado.', sr.internal_lot)
            when tli.ingredient_kind = 'PADRAO' and (ir.manufacturer_name is null or ir.manufacturer_lot is null or ir.expiration_date is null)
              then 'Registro anterior incompleto (fabricante, lote ou validade).'
            when coalesce(sr.expiration_date, ir.expiration_date) is not null and coalesce(sr.expiration_date, ir.expiration_date) < t.production_date
              then format('Vencido em %s.', to_char(coalesce(sr.expiration_date, ir.expiration_date), 'DD/MM/YYYY'))
            else null end
        ) order by ir.created_at) as recs
        from public.rast_ingredient_records ir
        join public.rast_production_lot_ingredients sli on sli.id = ir.production_lot_ingredient_id
        join src s on s.id = sli.production_lot_id
        left join public.rast_spirit_receipts sr on sr.id = ir.spirit_receipt_id
        where sli.ingredient_id = tli.ingredient_id
      ) x
      where x.recs is not null), '[]'::jsonb))
  end
$$;

-- Sugestões sem acentuação, incluindo campos do recebimento de aguardente.
create or replace function public.rast_suggestions(p_field text, p_ingredient_id uuid, p_query text)
returns table (value text, uses bigint) language sql stable security invoker
set search_path = ''
as $$
  select v, count(*) as uses from (
    select case p_field when 'manufacturer' then ir.manufacturer_name when 'product' then ir.product_name end as v
    from public.rast_ingredient_records ir
    join public.rast_production_lot_ingredients li on li.id = ir.production_lot_ingredient_id
    where p_field in ('manufacturer', 'product') and ir.spirit_receipt_id is null
      and (p_ingredient_id is null or li.ingredient_id = p_ingredient_id)
    union all
    select case p_field when 'spirit_product' then r.product_name when 'spirit_manufacturer' then r.manufacturer_name
                        when 'spirit_supplier' then r.supplier_name end
    from public.rast_spirit_receipts r
    where p_field in ('spirit_product', 'spirit_manufacturer', 'spirit_supplier')
  ) s
  where v is not null
    and (coalesce(p_query, '') = '' or rast_private.fold(v) like rast_private.fold_like(p_query))
  group by v
  order by count(*) desc, v
  limit 15
$$;

-- ---------------------------------------------------------------------------
-- Funções públicas que repassam para as funções protegidas
-- ---------------------------------------------------------------------------
create or replace function public.rast_create_spirit_receipt(p_request_id uuid, p_data jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.create_spirit_receipt(p_request_id, p_data) $$;
create or replace function public.rast_update_spirit_receipt(p_id uuid, p_expected_version int, p_data jsonb, p_reason text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.update_spirit_receipt(p_id, p_expected_version, p_data, p_reason) $$;
create or replace function public.rast_set_spirit_release(p_id uuid, p_status text, p_reason text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.set_spirit_release(p_id, p_status, p_reason) $$;
create or replace function public.rast_update_spirit_settings(p_prefix text, p_next bigint, p_padding int, p_reason text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.update_spirit_settings(p_prefix, p_next, p_padding, p_reason) $$;
create or replace function public.rast_delete_ingredient(p_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.delete_ingredient(p_id) $$;
create or replace function public.rast_delete_recipe(p_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.delete_recipe(p_id) $$;

-- ---------------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------------
revoke execute on function rast_private.fold(text), rast_private.fold_like(text),
  rast_private.guard_ingredient_tracking(), rast_private.sync_open_lot_kind(), rast_private.guard_spirit(),
  rast_private.validate_receipt(jsonb), rast_private.create_spirit_receipt(uuid, jsonb),
  rast_private.update_spirit_receipt(uuid, int, jsonb, text), rast_private.set_spirit_release(uuid, text, text),
  rast_private.update_spirit_settings(text, bigint, int, text), rast_private.delete_ingredient(uuid), rast_private.delete_recipe(uuid),
  rast_private.validate_record(public.rast_production_lot_ingredients, date, jsonb)
  from public, anon;
grant execute on function rast_private.fold(text), rast_private.fold_like(text),
  rast_private.create_spirit_receipt(uuid, jsonb), rast_private.update_spirit_receipt(uuid, int, jsonb, text),
  rast_private.set_spirit_release(uuid, text, text), rast_private.update_spirit_settings(text, bigint, int, text),
  rast_private.delete_ingredient(uuid), rast_private.delete_recipe(uuid)
  to authenticated;

revoke execute on function public.rast_catalog_usage(), public.rast_spirit_search(text, text, boolean, int, int),
  public.rast_trace_search(text, text, text, text, text, text, text, uuid, date, date, int, int),
  public.rast_last_lot_sources(uuid), public.rast_suggestions(text, uuid, text),
  public.rast_create_spirit_receipt(uuid, jsonb), public.rast_update_spirit_receipt(uuid, int, jsonb, text),
  public.rast_set_spirit_release(uuid, text, text), public.rast_update_spirit_settings(text, bigint, int, text),
  public.rast_delete_ingredient(uuid), public.rast_delete_recipe(uuid)
  from public, anon;
grant execute on function public.rast_catalog_usage(), public.rast_spirit_search(text, text, boolean, int, int),
  public.rast_trace_search(text, text, text, text, text, text, text, uuid, date, date, int, int),
  public.rast_last_lot_sources(uuid), public.rast_suggestions(text, uuid, text),
  public.rast_create_spirit_receipt(uuid, jsonb), public.rast_update_spirit_receipt(uuid, int, jsonb, text),
  public.rast_set_spirit_release(uuid, text, text), public.rast_update_spirit_settings(text, bigint, int, text),
  public.rast_delete_ingredient(uuid), public.rast_delete_recipe(uuid)
  to authenticated;
