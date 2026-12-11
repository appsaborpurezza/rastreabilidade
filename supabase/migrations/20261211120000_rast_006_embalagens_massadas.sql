-- Sabor Purezza | Rastreabilidade V1.2 — embalagens em contato com o alimento, múltiplas massadas por lote,
-- peso teórico, produção prevista e realizada, validade do produto e registro de impressão de etiquetas.
-- Migration incremental: somente ADD COLUMN, DROP NOT NULL, CREATE e CREATE OR REPLACE em objetos rast_.
-- Nenhum objeto do ERP é tocado. Nenhum dado existente é removido. Funções cujo retorno muda ganham nome novo.

-- ---------------------------------------------------------------------------
-- Cadastro: embalagem, densidade e peso unitário
-- ---------------------------------------------------------------------------
create or replace function rast_private.packaging_justification()
returns text language sql immutable parallel safe
set search_path = ''
as $$ select 'Material de embalagem destinado ao contato com alimentos, cadastrado exclusivamente para rastreabilidade de fabricante e lote. Não integra a formulação nem o peso da massa. A validade será registrada quando informada ou exigida pelo fabricante.'::text $$;

alter table public.rast_ingredients
  add column is_packaging boolean not null default false,
  add column density_kg_per_l numeric(10, 4) check (density_kg_per_l is null or density_kg_per_l > 0),
  add column unit_weight_kg numeric(14, 6) check (unit_weight_kg is null or unit_weight_kg > 0);
alter table public.rast_ingredients alter column default_unit drop not null;
alter table public.rast_ingredients
  add constraint rast_ingredients_unit_or_packaging check (is_packaging or default_unit is not null),
  add constraint rast_ingredients_packaging_kind check (not is_packaging or kind = 'PADRAO');

grant insert (is_packaging, density_kg_per_l, unit_weight_kg), update (is_packaging, density_kg_per_l, unit_weight_kg)
  on public.rast_ingredients to authenticated;

-- Regras automáticas do cadastro (valem também para gravação direta pela API).
create or replace function rast_private.guard_ingredient_tracking()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.is_packaging is distinct from old.is_packaging
     and (exists (select 1 from public.rast_recipe_ingredients where ingredient_id = new.id)
          or exists (select 1 from public.rast_production_lot_ingredients where ingredient_id = new.id)) then
    raise exception using errcode = 'P0001', hint = 'CLASSIFICACAO_EM_USO',
      message = 'Este item já foi usado em receitas ou lotes. A classificação de embalagem não pode ser alterada; cadastre um item novo.';
  end if;
  if new.is_packaging then
    if new.kind <> 'PADRAO' then
      raise exception using errcode = 'P0001', hint = 'EMBALAGEM_AGUARDENTE', message = 'Uma embalagem não pode ser classificada como aguardente.';
    end if;
    -- Embalagem: somente a validade deixa de ser obrigatória (fabricante, lote e produto continuam obrigatórios).
    new.tracking_requirements := jsonb_build_object('exempt', jsonb_build_array('expiration_date'),
      'justification', rast_private.packaging_justification());
    new.default_unit := null;
    new.density_kg_per_l := null;
    new.unit_weight_kg := null;
    return new;
  end if;
  if tg_op = 'UPDATE' and old.is_packaging then
    new.tracking_requirements := '{"exempt": []}'::jsonb;
  end if;
  if new.kind = 'PADRAO' and jsonb_array_length(coalesce(new.tracking_requirements -> 'exempt', '[]'::jsonb)) > 0
     and (tg_op = 'INSERT' or old.kind <> 'PADRAO' or new.tracking_requirements is distinct from old.tracking_requirements) then
    raise exception using errcode = 'P0001', hint = 'DISPENSA_RESTRITA',
      message = 'Somente a aguardente e as embalagens têm tratamento diferenciado. Para os demais ingredientes são obrigatórios produto, fabricante, lote do fabricante, validade e quantidade.';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Receitas: embalagens sem quantidade, rendimento por massada e prazo de validade padrão
-- ---------------------------------------------------------------------------
alter table public.rast_recipe_ingredients alter column unit drop not null;
alter table public.rast_recipe_ingredients
  add constraint rast_recipe_lines_unit check (unit is null or rast_private.valid_unit(unit));
alter table public.rast_recipes
  add column yield_kg_per_batch numeric(14, 3) check (yield_kg_per_batch is null or yield_kg_per_batch > 0),
  add column shelf_life_days integer check (shelf_life_days is null or shelf_life_days between 1 and 3650);

-- ---------------------------------------------------------------------------
-- Lote: massadas, snapshots, produção e validade
-- ---------------------------------------------------------------------------
alter table public.rast_production_lot_ingredients alter column unit drop not null;
alter table public.rast_production_lot_ingredients
  add column is_packaging boolean not null default false,
  add column density_kg_per_l_snapshot numeric(10, 4),
  add column unit_weight_kg_snapshot numeric(14, 6);

alter table public.rast_production_lots
  add column rules_version smallint not null default 1,
  add column batch_count integer not null default 1 check (batch_count between 1 and 999),
  add column yield_kg_per_batch_snapshot numeric(14, 3),
  add column shelf_life_days_default_snapshot integer,
  add column shelf_life_days integer check (shelf_life_days is null or shelf_life_days between 1 and 3650),
  add column shelf_life_reason text check (shelf_life_reason is null or char_length(shelf_life_reason) <= 500),
  add column manufacturing_date date,
  add column expiration_date date,
  add column planned_production_kg numeric(14, 3),
  add column theoretical_weight_kg numeric(14, 3),
  add column theoretical_weight_complete boolean,
  add constraint rast_lots_expiration check (expiration_date is null or (manufacturing_date is not null and expiration_date >= manufacturing_date));
-- Lotes já concluídos seguem as regras da época (versão 1). Lotes em aberto e novos seguem a V1.2.
alter table public.rast_production_lots alter column rules_version set default 2;
update public.rast_production_lots set rules_version = 2 where status = 'EM_ABERTO';

-- Registros: quantidade e unidade nulas somente para embalagens; observações opcionais.
alter table public.rast_ingredient_records alter column quantity drop not null;
alter table public.rast_ingredient_records alter column unit drop not null;
alter table public.rast_ingredient_records
  add column notes text check (notes is null or char_length(notes) <= 500),
  add constraint rast_records_qty_unit check ((quantity is null) = (unit is null));

create or replace function rast_private.guard_record_quantity()
returns trigger language plpgsql
set search_path = ''
as $$
declare v_pack boolean;
begin
  select is_packaging into v_pack from public.rast_production_lot_ingredients where id = new.production_lot_ingredient_id;
  if v_pack and new.quantity is not null then
    raise exception using errcode = 'P0001', hint = 'EMBALAGEM_SEM_QUANTIDADE', message = 'Embalagens não registram quantidade nem unidade.';
  end if;
  if not v_pack and new.quantity is null then
    raise exception using errcode = 'P0001', hint = 'QUANTIDADE_INVALIDA', message = 'A quantidade é obrigatória para ingredientes da massa.';
  end if;
  return new;
end $$;
create trigger rast_records_quantity_guard before insert or update on public.rast_ingredient_records
  for each row execute function rast_private.guard_record_quantity();

-- Densidade e peso unitário atualizados alcançam os lotes ainda em aberto (somente cálculo; registros não mudam).
create or replace function rast_private.sync_open_lot_conversion()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  update public.rast_production_lot_ingredients li
     set density_kg_per_l_snapshot = new.density_kg_per_l, unit_weight_kg_snapshot = new.unit_weight_kg
   where li.ingredient_id = new.id
     and exists (select 1 from public.rast_production_lots l where l.id = li.production_lot_id and l.status = 'EM_ABERTO');
  return null;
end $$;
create trigger rast_ingredients_conversion_sync after update of density_kg_per_l, unit_weight_kg on public.rast_ingredients
  for each row when (old.density_kg_per_l is distinct from new.density_kg_per_l or old.unit_weight_kg is distinct from new.unit_weight_kg)
  execute function rast_private.sync_open_lot_conversion();

-- ---------------------------------------------------------------------------
-- Cálculos (servidor): peso teórico, produção prevista, validade
-- ---------------------------------------------------------------------------
-- Converte uma quantidade para kg. Nulo quando não há fator validado (nunca presume 1 L = 1 kg).
create or replace function rast_private.to_kg(p_qty numeric, p_unit text, p_density numeric, p_unit_weight numeric)
returns numeric language sql immutable parallel safe
set search_path = ''
as $$
  select case
    when p_qty is null then null
    when p_unit = 'kg' then p_qty
    when p_unit = 'g' then p_qty / 1000
    when p_unit = 'L' then p_qty * p_density
    when p_unit = 'mL' then p_qty / 1000 * p_density
    when p_unit = 'un' then p_qty * p_unit_weight
    else null end
$$;

create or replace function rast_private.lot_calc(p_lot_id uuid)
returns jsonb language sql stable
set search_path = ''
as $$
  with l as (select * from public.rast_production_lots where id = p_lot_id),
  items as (
    select li.ingredient_name_snapshot as name, li.unit, li.reference_quantity,
           li.reference_quantity * l.batch_count as expected,
           rast_private.to_kg(li.reference_quantity * l.batch_count, li.unit, li.density_kg_per_l_snapshot, li.unit_weight_kg_snapshot) as kg
    from public.rast_production_lot_ingredients li join l on l.id = li.production_lot_id
    where not li.is_packaging
  )
  select jsonb_build_object(
    'batch_count', l.batch_count,
    'yield_kg_per_batch', l.yield_kg_per_batch_snapshot,
    'planned_production_kg', round(l.yield_kg_per_batch_snapshot * l.batch_count, 3),
    'theoretical_weight_kg', case when (select count(*) from items) > 0 and not exists (select 1 from items where kg is null)
                                  then round((select sum(kg) from items), 3) end,
    'theoretical_weight_partial_kg', round((select coalesce(sum(kg), 0) from items), 3),
    'theoretical_weight_complete', (select count(*) from items) > 0 and not exists (select 1 from items where kg is null),
    'missing_conversion', coalesce((select jsonb_agg(name order by name) from items where kg is null), '[]'::jsonb))
  from l
$$;

-- Validade = data de fabricação + prazo em dias corridos (tipo DATE: sem efeito de fuso horário).
create or replace function rast_private.expiration_from(p_manufacturing date, p_days integer)
returns date language sql immutable parallel safe
set search_path = ''
as $$ select case when p_manufacturing is null or p_days is null then null else p_manufacturing + p_days end $$;

-- ---------------------------------------------------------------------------
-- Validação dos registros (ingredientes, aguardente e embalagens)
-- ---------------------------------------------------------------------------
create or replace function rast_private.validate_record(p_li public.rast_production_lot_ingredients, p_production_date date, p_data jsonb)
returns jsonb language plpgsql stable
set search_path = ''
as $$
declare
  v_product text := nullif(btrim(coalesce(p_data ->> 'product_name', '')), '');
  v_mfr text := nullif(btrim(coalesce(p_data ->> 'manufacturer_name', '')), '');
  v_lot text := nullif(btrim(coalesce(p_data ->> 'manufacturer_lot', '')), '');
  v_notes text := nullif(btrim(coalesce(p_data ->> 'notes', '')), '');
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
  if v_notes is not null and char_length(v_notes) > 500 then
    raise exception using errcode = 'P0001', hint = 'OBSERVACAO', message = format('%s: observação com mais de 500 caracteres.', v_name);
  end if;

  if p_li.is_packaging then
    -- Embalagem: produto, fabricante e lote obrigatórios; fabricação opcional; validade quando informada; sem quantidade.
    if v_receipt_id is not null then
      raise exception using errcode = 'P0001', hint = 'REQUISICAO', message = format('%s: embalagens não usam lote interno de aguardente.', v_name);
    end if;
    if v_product is null then
      raise exception using errcode = 'P0001', hint = 'PRODUTO_OBRIGATORIO', message = format('%s: informe o produto.', v_name);
    end if;
    if v_mfr is null then
      raise exception using errcode = 'P0001', hint = 'FABRICANTE_OBRIGATORIO', message = format('%s: informe o fabricante da embalagem.', v_name);
    end if;
    if v_lot is null then
      raise exception using errcode = 'P0001', hint = 'LOTE_FABRICANTE_OBRIGATORIO', message = format('%s: informe o número do lote da embalagem.', v_name);
    end if;
    if v_mfg is not null and v_mfg > p_production_date then
      raise exception using errcode = 'P0001', hint = 'FABRICACAO_FUTURA', message = format('%s: a fabricação não pode ser posterior à data de produção.', v_name);
    end if;
    if v_exp is not null and v_mfg is not null and v_exp < v_mfg then
      raise exception using errcode = 'P0001', hint = 'VALIDADE_ANTES_FABRICACAO', message = format('%s: a validade não pode ser anterior à fabricação.', v_name);
    end if;
    if v_exp is not null and v_exp < p_production_date then
      raise exception using errcode = 'P0001', hint = 'VENCIDO',
        message = format('%s: embalagem vencida em %s. Não é permitido usar.', v_name, to_char(v_exp, 'DD/MM/YYYY'));
    end if;
    return jsonb_build_object(
      'product_name', v_product, 'manufacturer_name', v_mfr, 'manufacturer_lot', v_lot,
      'manufacturing_date', v_mfg, 'expiration_date', v_exp, 'quantity', null, 'unit', null, 'notes', v_notes,
      'spirit_receipt_id', null, 'internal_lot', null, 'supplier_name', null, 'invoice_number', null, 'barrel_id', null);
  end if;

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
      'manufacturing_date', r.manufacturing_date, 'expiration_date', r.expiration_date, 'quantity', v_qty, 'unit', v_unit, 'notes', v_notes,
      'spirit_receipt_id', r.id, 'internal_lot', r.internal_lot, 'supplier_name', r.supplier_name,
      'invoice_number', r.invoice_number, 'barrel_id', r.barrel_id);
  end if;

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
    'manufacturing_date', v_mfg, 'expiration_date', v_exp, 'quantity', v_qty, 'unit', v_unit, 'notes', v_notes,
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
    if exists (select 1 from public.rast_audit_logs where entity_type = 'registro' and entity_id = p_record_id::text
               and action = 'REMOVIDO_EM_ABERTO') then
      raise exception using errcode = 'P0001', hint = 'REMOVIDO', message = 'Este registro foi excluído. Ele não será salvo novamente.';
    end if;
    insert into public.rast_ingredient_records (id, production_lot_ingredient_id, product_name, manufacturer_name, manufacturer_lot,
      manufacturing_date, expiration_date, quantity, unit, notes, spirit_receipt_id, internal_lot_snapshot, supplier_name_snapshot,
      invoice_number_snapshot, barrel_id_snapshot, created_by, updated_by)
    values (p_record_id, li.id, v ->> 'product_name', v ->> 'manufacturer_name', v ->> 'manufacturer_lot',
      (v ->> 'manufacturing_date')::date, (v ->> 'expiration_date')::date, (v ->> 'quantity')::numeric, v ->> 'unit', v ->> 'notes',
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
           quantity = (v ->> 'quantity')::numeric, unit = v ->> 'unit', notes = v ->> 'notes',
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
           quantity = (v ->> 'quantity')::numeric, unit = v ->> 'unit', notes = v ->> 'notes',
           spirit_receipt_id = (v ->> 'spirit_receipt_id')::uuid, internal_lot_snapshot = v ->> 'internal_lot',
           supplier_name_snapshot = v ->> 'supplier_name', invoice_number_snapshot = v ->> 'invoice_number',
           barrel_id_snapshot = v ->> 'barrel_id',
           version = version + 1, updated_at = now(), updated_by = p.user_id
     where id = p_record_id returning * into rec;
  else
    insert into public.rast_ingredient_records (id, production_lot_ingredient_id, product_name, manufacturer_name, manufacturer_lot,
      manufacturing_date, expiration_date, quantity, unit, notes, spirit_receipt_id, internal_lot_snapshot, supplier_name_snapshot,
      invoice_number_snapshot, barrel_id_snapshot, created_by, updated_by)
    values (coalesce(p_record_id, gen_random_uuid()), li.id, v ->> 'product_name', v ->> 'manufacturer_name', v ->> 'manufacturer_lot',
      (v ->> 'manufacturing_date')::date, (v ->> 'expiration_date')::date, (v ->> 'quantity')::numeric, v ->> 'unit', v ->> 'notes',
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

-- ---------------------------------------------------------------------------
-- Receitas
-- ---------------------------------------------------------------------------
create or replace function rast_private.save_recipe_v2(p_id uuid, p_recipe jsonb, p_lines jsonb)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  r public.rast_recipes;
  v_prev_lines jsonb;
  v_new_lines jsonb;
  v_prev_recipe jsonb;
  ln jsonb;
  ing public.rast_ingredients;
  v_order int := 0;
  v_name text := btrim(coalesce(p_recipe ->> 'name', ''));
  v_code text := nullif(btrim(coalesce(p_recipe ->> 'code', '')), '');
  v_yield numeric;
  v_shelf integer;
  v_qty numeric;
  v_unit text;
begin
  perform rast_private.require_member(true);
  begin
    v_yield := nullif(p_recipe ->> 'yield_kg_per_batch', '')::numeric;
    v_shelf := nullif(p_recipe ->> 'shelf_life_days', '')::integer;
  exception when others then
    raise exception using errcode = 'P0001', hint = 'RECEITA_INVALIDA', message = 'Rendimento ou prazo de validade inválido.';
  end;
  if v_yield is not null and (v_yield <= 0 or scale(v_yield) > 3) then
    raise exception using errcode = 'P0001', hint = 'RENDIMENTO_INVALIDO', message = 'O rendimento por massada deve ser maior que zero, com até 3 casas decimais.';
  end if;
  if v_shelf is not null and v_shelf not between 1 and 3650 then
    raise exception using errcode = 'P0001', hint = 'PRAZO_INVALIDO', message = 'O prazo de validade padrão deve ficar entre 1 e 3650 dias.';
  end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then
    raise exception using errcode = 'P0001', hint = 'RECEITA_VAZIA', message = 'Adicione pelo menos um ingrediente à receita.';
  end if;
  if exists (select 1 from public.rast_recipes where name_key = rast_private.norm(v_name) and id is distinct from p_id) then
    raise exception using errcode = 'P0001', hint = 'DUPLICADO', message = 'Já existe uma receita com este nome.';
  end if;
  if v_code is not null
     and exists (select 1 from public.rast_recipes where code is not null and rast_private.norm(code) = rast_private.norm(v_code) and id is distinct from p_id) then
    raise exception using errcode = 'P0001', hint = 'DUPLICADO', message = 'Já existe uma receita com este código.';
  end if;
  if p_id is null then
    insert into public.rast_recipes (code, name, description, notes, active, yield_kg_per_batch, shelf_life_days)
    values (v_code, v_name, nullif(btrim(coalesce(p_recipe ->> 'description', '')), ''), nullif(btrim(coalesce(p_recipe ->> 'notes', '')), ''),
            coalesce((p_recipe ->> 'active')::boolean, true), v_yield, v_shelf)
    returning * into r;
  else
    select coalesce(jsonb_agg(to_jsonb(x) - 'id' order by x.display_order), '[]') into v_prev_lines
      from public.rast_recipe_ingredients x where recipe_id = p_id;
    select jsonb_build_object('yield_kg_per_batch', yield_kg_per_batch, 'shelf_life_days', shelf_life_days) into v_prev_recipe
      from public.rast_recipes where id = p_id;
    update public.rast_recipes
       set code = v_code, name = v_name, description = nullif(btrim(coalesce(p_recipe ->> 'description', '')), ''),
           notes = nullif(btrim(coalesce(p_recipe ->> 'notes', '')), ''), active = coalesce((p_recipe ->> 'active')::boolean, true),
           yield_kg_per_batch = v_yield, shelf_life_days = v_shelf
     where id = p_id returning * into r;
    if not found then
      raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Receita não encontrada.';
    end if;
    delete from public.rast_recipe_ingredients where recipe_id = r.id;
  end if;
  for ln in select * from jsonb_array_elements(p_lines) loop
    v_order := v_order + 1;
    select * into ing from public.rast_ingredients where id = (ln ->> 'ingredient_id')::uuid;
    if not found then
      raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Ingrediente não encontrado.';
    end if;
    if exists (select 1 from public.rast_recipe_ingredients where recipe_id = r.id and ingredient_id = ing.id) then
      raise exception using errcode = 'P0001', hint = 'DUPLICADO', message = 'O mesmo item foi incluído mais de uma vez na receita.';
    end if;
    if ing.is_packaging then
      -- Embalagem: sem quantidade de referência e sem unidade (não é multiplicada pelas massadas).
      v_qty := null;
      v_unit := null;
    else
      begin
        v_qty := nullif(ln ->> 'reference_quantity', '')::numeric;
      exception when others then
        raise exception using errcode = 'P0001', hint = 'QUANTIDADE_INVALIDA', message = format('%s: quantidade de referência inválida.', ing.name);
      end;
      v_unit := nullif(ln ->> 'unit', '');
      if v_unit is null or not rast_private.valid_unit(v_unit) then
        raise exception using errcode = 'P0001', hint = 'UNIDADE_INVALIDA', message = format('%s: escolha a unidade.', ing.name);
      end if;
    end if;
    insert into public.rast_recipe_ingredients (recipe_id, ingredient_id, reference_quantity, unit, required, display_order)
    values (r.id, ing.id, v_qty, v_unit, coalesce((ln ->> 'required')::boolean, true), v_order);
  end loop;
  select coalesce(jsonb_agg(to_jsonb(x) - 'id' order by x.display_order), '[]') into v_new_lines
    from public.rast_recipe_ingredients x where recipe_id = r.id;
  if p_id is not null and v_prev_lines is distinct from v_new_lines then
    perform rast_private.write_audit('receita', r.id::text, null, 'INGREDIENTES_ALTERADOS', jsonb_build_object('lines', v_prev_lines),
      jsonb_build_object('lines', v_new_lines), null);
  end if;
  return to_jsonb(r);
end $$;

-- Assinatura anterior: preserva rendimento e prazo já cadastrados.
create or replace function rast_private.save_recipe(p_id uuid, p_code text, p_name text, p_description text, p_notes text, p_active boolean, p_lines jsonb)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare r public.rast_recipes;
begin
  if p_id is not null then
    select * into r from public.rast_recipes where id = p_id;
  end if;
  return rast_private.save_recipe_v2(p_id, jsonb_build_object('code', p_code, 'name', p_name, 'description', p_description,
    'notes', p_notes, 'active', p_active, 'yield_kg_per_batch', r.yield_kg_per_batch, 'shelf_life_days', r.shelf_life_days), p_lines);
end $$;

create or replace function rast_private.duplicate_recipe(p_id uuid, p_name text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  src public.rast_recipes;
  v_lines jsonb;
begin
  perform rast_private.require_member(true);
  select * into src from public.rast_recipes where id = p_id;
  if not found then
    raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Receita não encontrada.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('ingredient_id', ri.ingredient_id, 'reference_quantity', ri.reference_quantity,
           'unit', ri.unit, 'required', ri.required) order by ri.display_order), '[]')
    into v_lines
    from public.rast_recipe_ingredients ri join public.rast_ingredients i on i.id = ri.ingredient_id
   where ri.recipe_id = p_id and i.active;
  return rast_private.save_recipe_v2(null, jsonb_build_object('name', coalesce(nullif(btrim(coalesce(p_name, '')), ''), src.name || ' (cópia)'),
    'description', src.description, 'notes', src.notes, 'active', true, 'yield_kg_per_batch', src.yield_kg_per_batch,
    'shelf_life_days', src.shelf_life_days), v_lines);
end $$;

-- ---------------------------------------------------------------------------
-- Lote: receita (com snapshots), quantidade de massadas, finalização e correção
-- ---------------------------------------------------------------------------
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
    reference_quantity, unit, required, tracking_requirements_snapshot, display_order, ingredient_kind, is_packaging,
    density_kg_per_l_snapshot, unit_weight_kg_snapshot)
  select l.id, i.id, i.name, i.code,
         case when i.is_packaging then null else ri.reference_quantity end,
         case when i.is_packaging then null else ri.unit end,
         ri.required, i.tracking_requirements,
         row_number() over (order by i.is_packaging, ri.display_order, i.name), i.kind, i.is_packaging,
         i.density_kg_per_l, i.unit_weight_kg
  from public.rast_recipe_ingredients ri join public.rast_ingredients i on i.id = ri.ingredient_id
  where ri.recipe_id = r.id;

  update public.rast_production_lots
     set recipe_id = r.id, recipe_name_snapshot = r.name, recipe_code_snapshot = r.code,
         yield_kg_per_batch_snapshot = r.yield_kg_per_batch, shelf_life_days_default_snapshot = r.shelf_life_days,
         version = version + 1, updated_at = now()
   where id = l.id returning * into l;
  perform rast_private.write_audit('lote', l.id::text, l.id, 'RECEITA_DEFINIDA', null,
    jsonb_build_object('recipe_id', r.id, 'recipe_name', r.name, 'batch_count', l.batch_count,
      'yield_kg_per_batch', r.yield_kg_per_batch, 'shelf_life_days', r.shelf_life_days), null);
  return jsonb_build_object('id', l.id, 'version', l.version, 'unchanged', false);
end $$;

-- Quantidade de massadas: recalcula previsões; registros já feitos não são alterados.
create or replace function rast_private.set_batch_count(p_lot_id uuid, p_expected_version int, p_batch_count int)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  l public.rast_production_lots;
  v_prev int;
begin
  p := rast_private.require_member(false);
  l := rast_private.lot_for_edit(p_lot_id, p);
  if p_batch_count is null or p_batch_count not between 1 and 999 then
    raise exception using errcode = 'P0001', hint = 'MASSADAS_INVALIDAS', message = 'Informe uma quantidade de massadas inteira entre 1 e 999.';
  end if;
  if p_expected_version is not null and p_expected_version <> l.version then
    raise exception using errcode = 'P0001', hint = 'CONFLITO', message = 'O lote foi alterado em outra tela. Recarregue antes de mudar as massadas.';
  end if;
  if l.batch_count = p_batch_count then
    return jsonb_build_object('id', l.id, 'version', l.version, 'batch_count', l.batch_count, 'unchanged', true,
      'labels_printed', exists (select 1 from public.rast_label_prints where production_lot_id = l.id));
  end if;
  v_prev := l.batch_count;
  update public.rast_production_lots set batch_count = p_batch_count, version = version + 1, updated_at = now()
   where id = l.id returning * into l;
  perform rast_private.write_audit('lote', l.id::text, l.id, 'MASSADAS_ALTERADAS',
    jsonb_build_object('batch_count', v_prev), jsonb_build_object('batch_count', l.batch_count), null);
  return jsonb_build_object('id', l.id, 'version', l.version, 'batch_count', l.batch_count, 'unchanged', false,
    'labels_printed', exists (select 1 from public.rast_label_prints where production_lot_id = l.id));
end $$;

create or replace function rast_private.finalize_lot_v2(p_lot_id uuid, p_expected_version int, p_data jsonb)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  l public.rast_production_lots;
  v_pending text[];
  li public.rast_production_lot_ingredients;
  ir public.rast_ingredient_records;
  v_qty numeric;
  v_days integer;
  v_mfg date;
  v_batches integer;
  v_reason text := nullif(btrim(coalesce(p_data ->> 'shelf_life_reason', '')), '');
  v_notes text := nullif(btrim(coalesce(p_data ->> 'notes', '')), '');
  c jsonb;
begin
  p := rast_private.require_member(false);
  select * into l from public.rast_production_lots where id = p_lot_id for update;
  if found and l.status = 'CONCLUIDO' then
    return jsonb_build_object('id', l.id, 'status', l.status, 'already', true);
  end if;
  l := rast_private.lot_for_edit(p_lot_id, p);
  if l.recipe_id is null then
    raise exception using errcode = 'P0001', hint = 'SEM_RECEITA', message = 'Selecione a receita antes de finalizar o lote.';
  end if;
  if p_expected_version is distinct from l.version then
    raise exception using errcode = 'P0001', hint = 'CONFLITO',
      message = 'O lote foi alterado depois da conferência. Revise o resumo e confirme novamente.';
  end if;
  begin
    v_qty := nullif(p_data ->> 'produced_quantity_kg', '')::numeric;
    v_days := nullif(p_data ->> 'shelf_life_days', '')::integer;
    v_mfg := coalesce(nullif(p_data ->> 'manufacturing_date', '')::date, l.production_date);
    v_batches := nullif(p_data ->> 'batch_count', '')::integer;
  exception when others then
    raise exception using errcode = 'P0001', hint = 'DADO_INVALIDO', message = 'Dados da finalização inválidos.';
  end;
  if v_batches is not null and v_batches <> l.batch_count then
    raise exception using errcode = 'P0001', hint = 'CONFLITO', message = 'A quantidade de massadas mudou. Revise o resumo e confirme novamente.';
  end if;
  v_pending := rast_private.lot_pending(l.id);
  if cardinality(v_pending) > 0 then
    raise exception using errcode = 'P0001', hint = 'INCOMPLETO',
      message = format('Faltam registros dos itens obrigatórios: %s.', array_to_string(v_pending, ', '));
  end if;
  for li in select * from public.rast_production_lot_ingredients where production_lot_id = l.id loop
    for ir in select * from public.rast_ingredient_records where production_lot_ingredient_id = li.id loop
      perform rast_private.validate_record(li, l.production_date, to_jsonb(ir));
    end loop;
  end loop;
  if v_qty is null or v_qty <= 0 then
    raise exception using errcode = 'P0001', hint = 'PRODUZIDO', message = 'Informe a quantidade total fabricada em kg (maior que zero).';
  end if;
  if v_qty >= 100000000000 or scale(v_qty) > 3 then
    raise exception using errcode = 'P0001', hint = 'PRODUZIDO', message = 'Quantidade fabricada: use no máximo 3 casas decimais.';
  end if;
  if v_days is null or v_days not between 1 and 3650 then
    raise exception using errcode = 'P0001', hint = 'PRAZO_OBRIGATORIO', message = 'Informe o prazo de validade em dias (entre 1 e 3650).';
  end if;
  if l.shelf_life_days_default_snapshot is not null and v_days <> l.shelf_life_days_default_snapshot
     and char_length(coalesce(v_reason, '')) < 10 then
    raise exception using errcode = 'P0001', hint = 'PRAZO_DIVERGENTE',
      message = format('O prazo informado (%s dias) é diferente do padrão da receita (%s dias). Informe a justificativa ou autorização (mínimo de 10 caracteres).',
                       v_days, l.shelf_life_days_default_snapshot);
  end if;
  if v_mfg < l.production_date or v_mfg > rast_private.today_br() then
    raise exception using errcode = 'P0001', hint = 'FABRICACAO_INVALIDA',
      message = format('A data de fabricação deve ficar entre %s e hoje.', to_char(l.production_date, 'DD/MM/YYYY'));
  end if;
  if v_notes is not null and char_length(v_notes) > 1000 then
    raise exception using errcode = 'P0001', hint = 'OBSERVACAO', message = 'Observações com mais de 1000 caracteres.';
  end if;
  c := rast_private.lot_calc(l.id);
  update public.rast_production_lots
     set status = 'CONCLUIDO', finalized_at = now(), finalized_by = p.user_id, finalized_by_name = p.full_name,
         produced_quantity = v_qty, produced_unit = 'kg', notes = v_notes,
         shelf_life_days = v_days, shelf_life_reason = case when v_days is distinct from l.shelf_life_days_default_snapshot then v_reason end,
         manufacturing_date = v_mfg, expiration_date = rast_private.expiration_from(v_mfg, v_days),
         planned_production_kg = (c ->> 'planned_production_kg')::numeric,
         theoretical_weight_kg = (c ->> 'theoretical_weight_kg')::numeric,
         theoretical_weight_complete = (c ->> 'theoretical_weight_complete')::boolean,
         version = version + 1, updated_at = now()
   where id = l.id returning * into l;
  perform rast_private.write_audit('lote', l.id::text, l.id, 'CONCLUIDO', null,
    jsonb_build_object('status', l.status, 'batch_count', l.batch_count, 'produced_quantity', l.produced_quantity, 'produced_unit', l.produced_unit,
      'planned_production_kg', l.planned_production_kg, 'theoretical_weight_kg', l.theoretical_weight_kg,
      'shelf_life_days', l.shelf_life_days, 'manufacturing_date', l.manufacturing_date, 'expiration_date', l.expiration_date, 'notes', l.notes),
    l.shelf_life_reason);
  return jsonb_build_object('id', l.id, 'status', l.status, 'already', false, 'expiration_date', l.expiration_date);
end $$;

-- A finalização antiga (sem prazo de validade) não é mais aceita para lotes novos.
create or replace function rast_private.finalize_lot(p_lot_id uuid, p_expected_version int, p_produced_quantity numeric, p_produced_unit text, p_notes text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare l public.rast_production_lots;
begin
  perform rast_private.require_member(false);
  select * into l from public.rast_production_lots where id = p_lot_id;
  if found and l.status = 'CONCLUIDO' then
    return jsonb_build_object('id', l.id, 'status', l.status, 'already', true);
  end if;
  raise exception using errcode = 'P0001', hint = 'ATUALIZAR_APP',
    message = 'Esta tela está desatualizada. Recarregue a página para finalizar o lote com o prazo de validade.';
end $$;

-- Correção administrativa do lote concluído (produção, massadas, prazo e fabricação), sempre com justificativa.
create or replace function rast_private.correct_lot_v2(p_lot_id uuid, p_data jsonb, p_reason text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  l public.rast_production_lots;
  v_prev jsonb;
  v_qty numeric;
  v_unit text;
  v_days integer;
  v_mfg date;
  v_batches integer;
  c jsonb;
begin
  p := rast_private.require_member(true);
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception using errcode = 'P0001', hint = 'JUSTIFICATIVA', message = 'Informe a justificativa da correção (mínimo de 10 caracteres).';
  end if;
  select * into l from public.rast_production_lots where id = p_lot_id for update;
  if not found or l.status <> 'CONCLUIDO' then
    raise exception using errcode = 'P0001', hint = 'NAO_CONCLUIDO', message = 'A correção administrativa vale apenas para lotes concluídos.';
  end if;
  begin
    v_qty := nullif(p_data ->> 'produced_quantity', '')::numeric;
    v_unit := nullif(p_data ->> 'produced_unit', '');
    v_days := nullif(p_data ->> 'shelf_life_days', '')::integer;
    v_mfg := nullif(p_data ->> 'manufacturing_date', '')::date;
    v_batches := coalesce(nullif(p_data ->> 'batch_count', '')::integer, l.batch_count);
  exception when others then
    raise exception using errcode = 'P0001', hint = 'DADO_INVALIDO', message = 'Dados da correção inválidos.';
  end;
  if l.rules_version >= 2 then
    v_unit := 'kg';
    if v_qty is null or v_qty <= 0 then
      raise exception using errcode = 'P0001', hint = 'PRODUZIDO', message = 'Informe a quantidade fabricada em kg (maior que zero).';
    end if;
    if v_days is null or v_days not between 1 and 3650 then
      raise exception using errcode = 'P0001', hint = 'PRAZO_OBRIGATORIO', message = 'Informe o prazo de validade em dias (entre 1 e 3650).';
    end if;
    v_mfg := coalesce(v_mfg, l.manufacturing_date, l.production_date);
    if v_mfg < l.production_date then
      raise exception using errcode = 'P0001', hint = 'FABRICACAO_INVALIDA', message = 'A fabricação não pode ser anterior ao início do lote.';
    end if;
  else
    if (v_qty is null) <> (v_unit is null) then
      raise exception using errcode = 'P0001', hint = 'PRODUZIDO', message = 'Informe a quantidade produzida e a unidade juntas, ou deixe as duas em branco.';
    end if;
    if v_unit is not null and not rast_private.valid_unit(v_unit) then
      raise exception using errcode = 'P0001', hint = 'UNIDADE_INVALIDA', message = 'Unidade inválida.';
    end if;
  end if;
  if v_batches not between 1 and 999 then
    raise exception using errcode = 'P0001', hint = 'MASSADAS_INVALIDAS', message = 'Informe uma quantidade de massadas inteira entre 1 e 999.';
  end if;
  v_prev := jsonb_build_object('produced_quantity', l.produced_quantity, 'produced_unit', l.produced_unit, 'notes', l.notes,
    'batch_count', l.batch_count, 'shelf_life_days', l.shelf_life_days, 'manufacturing_date', l.manufacturing_date, 'expiration_date', l.expiration_date);
  update public.rast_production_lots
     set produced_quantity = v_qty, produced_unit = v_unit, notes = nullif(btrim(coalesce(p_data ->> 'notes', '')), ''),
         batch_count = v_batches, shelf_life_days = coalesce(v_days, shelf_life_days),
         manufacturing_date = coalesce(v_mfg, manufacturing_date),
         expiration_date = rast_private.expiration_from(coalesce(v_mfg, manufacturing_date), coalesce(v_days, shelf_life_days)),
         correction_count = correction_count + 1, version = version + 1, updated_at = now()
   where id = l.id returning * into l;
  if l.rules_version >= 2 then
    c := rast_private.lot_calc(l.id);
    update public.rast_production_lots
       set planned_production_kg = (c ->> 'planned_production_kg')::numeric,
           theoretical_weight_kg = (c ->> 'theoretical_weight_kg')::numeric,
           theoretical_weight_complete = (c ->> 'theoretical_weight_complete')::boolean
     where id = l.id returning * into l;
  end if;
  perform rast_private.write_audit('lote', l.id::text, l.id, 'CORRECAO', v_prev,
    jsonb_build_object('produced_quantity', l.produced_quantity, 'produced_unit', l.produced_unit, 'notes', l.notes,
      'batch_count', l.batch_count, 'shelf_life_days', l.shelf_life_days, 'manufacturing_date', l.manufacturing_date, 'expiration_date', l.expiration_date),
    btrim(p_reason));
  return jsonb_build_object('id', l.id, 'version', l.version);
end $$;

-- ---------------------------------------------------------------------------
-- Registro de solicitações de impressão de etiquetas (não confirma impressão física)
-- ---------------------------------------------------------------------------
create table public.rast_label_prints (
  id uuid primary key default gen_random_uuid(),
  production_lot_id uuid not null references public.rast_production_lots (id),
  lot_number_snapshot text not null,
  copies integer not null check (copies between 1 and 500),
  mode text not null check (mode in ('IDENTICAS', 'POR_MASSADA')),
  batch_numbers integer[],
  method text not null check (method in ('NAVEGADOR', 'PDF', 'QZ_TRAY')),
  status text not null default 'SOLICITADA' check (status in ('SOLICITADA')),
  requested_at timestamptz not null default now(),
  requested_by uuid not null references auth.users (id),
  requested_by_name text not null
);
create index rast_label_prints_lot on public.rast_label_prints (production_lot_id, requested_at);
alter table public.rast_label_prints enable row level security;
revoke all on public.rast_label_prints from anon, authenticated, public;
grant select on public.rast_label_prints to authenticated;
create policy rast_label_prints_read on public.rast_label_prints for select to authenticated
  using ((select rast_private.is_member()));
create trigger rast_label_prints_guard before update or delete on public.rast_label_prints
  for each row execute function rast_private.guard_audit();

create or replace function rast_private.log_label_print(p_lot_id uuid, p_copies int, p_mode text, p_batches int[], p_method text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  l public.rast_production_lots;
  x public.rast_label_prints;
begin
  p := rast_private.require_member(false);
  select * into l from public.rast_production_lots where id = p_lot_id;
  if not found then
    raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Lote não encontrado.';
  end if;
  if l.status = 'CANCELADO' then
    raise exception using errcode = 'P0001', hint = 'LOTE_CANCELADO', message = 'Lote cancelado: a etiqueta não pode ser impressa.';
  end if;
  if l.recipe_id is null then
    raise exception using errcode = 'P0001', hint = 'SEM_RECEITA', message = 'Escolha a receita antes de imprimir a etiqueta.';
  end if;
  if p_copies is null or p_copies not between 1 and 500 then
    raise exception using errcode = 'P0001', hint = 'COPIAS', message = 'Quantidade de etiquetas entre 1 e 500.';
  end if;
  if p_mode = 'POR_MASSADA' and (p_batches is null or exists (select 1 from unnest(p_batches) b where b < 1 or b > l.batch_count)) then
    raise exception using errcode = 'P0001', hint = 'MASSADA_INVALIDA', message = format('Escolha massadas entre 1 e %s.', l.batch_count);
  end if;
  insert into public.rast_label_prints (production_lot_id, lot_number_snapshot, copies, mode, batch_numbers, method, requested_by, requested_by_name)
  values (l.id, l.lot_number, p_copies, p_mode, case when p_mode = 'POR_MASSADA' then p_batches end, p_method, p.user_id, p.full_name)
  returning * into x;
  return to_jsonb(x);
end $$;

-- ---------------------------------------------------------------------------
-- Consultas (SECURITY INVOKER)
-- ---------------------------------------------------------------------------
create or replace function public.rast_lot_calc(p_lot_id uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select rast_private.lot_calc(p_lot_id) $$;

-- Pesquisa de rastreabilidade com embalagens e receita (paginada, sem limite total).
create or replace function public.rast_trace_search2(
  p_ingredient text default null, p_product text default null, p_manufacturer text default null,
  p_manufacturer_lot text default null, p_spirit_lot text default null, p_supplier text default null,
  p_invoice text default null, p_spirit_receipt_id uuid default null,
  p_date_from date default null, p_date_to date default null,
  p_recipe text default null, p_item_type text default null,
  p_limit int default 200, p_offset int default 0)
returns table (
  lot_id uuid, lot_number text, production_date date, status text, recipe_name text, created_by_name text,
  ingredient_name text, is_packaging boolean, product_name text, manufacturer_name text, manufacturer_lot text,
  manufacturing_date date, expiration_date date, quantity numeric, unit text, record_notes text,
  internal_lot text, supplier_name text, invoice_number text, barrel_id text, batch_count integer,
  total_rows bigint, total_lots bigint)
language sql stable security invoker
set search_path = ''
as $$
  with m as (
    select l.id as lot_id, l.lot_number, l.production_date, l.status, l.recipe_name_snapshot as recipe_name, l.created_by_name,
           li.ingredient_name_snapshot as ingredient_name, li.is_packaging, ir.product_name, ir.manufacturer_name, ir.manufacturer_lot,
           ir.manufacturing_date, ir.expiration_date, ir.quantity, ir.unit, ir.notes as record_notes,
           ir.internal_lot_snapshot as internal_lot, ir.supplier_name_snapshot as supplier_name,
           ir.invoice_number_snapshot as invoice_number, ir.barrel_id_snapshot as barrel_id, l.batch_count,
           l.numeric_sequence, li.display_order, ir.id as record_id
    from public.rast_ingredient_records ir
    join public.rast_production_lot_ingredients li on li.id = ir.production_lot_ingredient_id
    join public.rast_production_lots l on l.id = li.production_lot_id
    where (coalesce(p_ingredient, '') <> '' or coalesce(p_product, '') <> '' or coalesce(p_manufacturer, '') <> ''
           or coalesce(p_manufacturer_lot, '') <> '' or coalesce(p_spirit_lot, '') <> '' or coalesce(p_supplier, '') <> ''
           or coalesce(p_invoice, '') <> '' or p_spirit_receipt_id is not null or coalesce(p_recipe, '') <> ''
           or coalesce(p_item_type, '') <> '')
      and (coalesce(p_ingredient, '') = '' or rast_private.fold(li.ingredient_name_snapshot) like rast_private.fold_like(p_ingredient))
      and (coalesce(p_product, '') = '' or rast_private.fold(ir.product_name) like rast_private.fold_like(p_product))
      and (coalesce(p_manufacturer, '') = '' or rast_private.fold(ir.manufacturer_name) like rast_private.fold_like(p_manufacturer))
      and (coalesce(p_manufacturer_lot, '') = '' or rast_private.fold(ir.manufacturer_lot) like rast_private.fold_like(p_manufacturer_lot))
      and (coalesce(p_spirit_lot, '') = '' or rast_private.fold(ir.internal_lot_snapshot) like rast_private.fold_like(p_spirit_lot))
      and (coalesce(p_supplier, '') = '' or rast_private.fold(ir.supplier_name_snapshot) like rast_private.fold_like(p_supplier))
      and (coalesce(p_invoice, '') = '' or rast_private.fold(ir.invoice_number_snapshot) like rast_private.fold_like(p_invoice))
      and (p_spirit_receipt_id is null or ir.spirit_receipt_id = p_spirit_receipt_id)
      and (coalesce(p_recipe, '') = '' or rast_private.fold(l.recipe_name_snapshot) like rast_private.fold_like(p_recipe))
      and (coalesce(p_item_type, '') = '' or (p_item_type = 'EMBALAGEM') = li.is_packaging)
      and (p_date_from is null or l.production_date >= p_date_from)
      and (p_date_to is null or l.production_date <= p_date_to)
  )
  select lot_id, lot_number, production_date, status, recipe_name, created_by_name, ingredient_name, is_packaging, product_name,
         manufacturer_name, manufacturer_lot, manufacturing_date, expiration_date, quantity, unit, record_notes,
         internal_lot, supplier_name, invoice_number, barrel_id, batch_count,
         (select count(*) from m), (select count(distinct lot_id) from m)
  from m
  order by production_date desc, numeric_sequence desc, display_order, record_id
  limit least(greatest(coalesce(p_limit, 200), 1), 1000) offset greatest(coalesce(p_offset, 0), 0)
$$;

-- Último lote: embalagens também podem ser reaproveitadas (validade opcional).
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
        'ingredient_kind', tli.ingredient_kind, 'is_packaging', tli.is_packaging, 'records', recs) order by tli.display_order)
      from public.rast_production_lot_ingredients tli
      join target t on t.id = tli.production_lot_id
      cross join lateral (
        select jsonb_agg(jsonb_build_object(
          'product_name', ir.product_name, 'manufacturer_name', ir.manufacturer_name, 'manufacturer_lot', ir.manufacturer_lot,
          'manufacturing_date', ir.manufacturing_date, 'expiration_date', coalesce(sr.expiration_date, ir.expiration_date),
          'unit', ir.unit, 'previous_quantity', ir.quantity, 'notes', ir.notes,
          'spirit_receipt_id', ir.spirit_receipt_id, 'internal_lot', ir.internal_lot_snapshot,
          'supplier_name', ir.supplier_name_snapshot, 'invoice_number', ir.invoice_number_snapshot, 'barrel_id', ir.barrel_id_snapshot,
          'release_status', sr.release_status,
          'block_reason', case
            when tli.ingredient_kind = 'AGUARDENTE' and ir.spirit_receipt_id is null then 'Registro anterior sem lote interno de aguardente.'
            when tli.ingredient_kind = 'AGUARDENTE' and sr.release_status <> 'LIBERADO' then format('Lote interno %s não está liberado.', sr.internal_lot)
            when tli.is_packaging and (ir.manufacturer_name is null or ir.manufacturer_lot is null)
              then 'Registro anterior incompleto (fabricante ou lote).'
            when tli.ingredient_kind = 'PADRAO' and not tli.is_packaging and (ir.manufacturer_name is null or ir.manufacturer_lot is null or ir.expiration_date is null)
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

-- ---------------------------------------------------------------------------
-- Funções públicas que repassam para as funções protegidas
-- ---------------------------------------------------------------------------
create or replace function public.rast_save_recipe_v2(p_id uuid, p_recipe jsonb, p_lines jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.save_recipe_v2(p_id, p_recipe, p_lines) $$;
create or replace function public.rast_set_batch_count(p_lot_id uuid, p_expected_version int, p_batch_count int)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.set_batch_count(p_lot_id, p_expected_version, p_batch_count) $$;
create or replace function public.rast_finalize_lot_v2(p_lot_id uuid, p_expected_version int, p_data jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.finalize_lot_v2(p_lot_id, p_expected_version, p_data) $$;
create or replace function public.rast_correct_lot_v2(p_lot_id uuid, p_data jsonb, p_reason text)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.correct_lot_v2(p_lot_id, p_data, p_reason) $$;
create or replace function public.rast_log_label_print(p_lot_id uuid, p_copies int, p_mode text, p_batches int[], p_method text)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.log_label_print(p_lot_id, p_copies, p_mode, p_batches, p_method) $$;

-- ---------------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------------
revoke execute on function rast_private.packaging_justification(), rast_private.guard_record_quantity(),
  rast_private.sync_open_lot_conversion(), rast_private.to_kg(numeric, text, numeric, numeric), rast_private.lot_calc(uuid),
  rast_private.expiration_from(date, integer), rast_private.save_recipe_v2(uuid, jsonb, jsonb),
  rast_private.set_batch_count(uuid, int, int), rast_private.finalize_lot_v2(uuid, int, jsonb),
  rast_private.correct_lot_v2(uuid, jsonb, text), rast_private.log_label_print(uuid, int, text, int[], text)
  from public, anon;
grant execute on function rast_private.packaging_justification(), rast_private.to_kg(numeric, text, numeric, numeric),
  rast_private.lot_calc(uuid), rast_private.expiration_from(date, integer), rast_private.save_recipe_v2(uuid, jsonb, jsonb),
  rast_private.set_batch_count(uuid, int, int), rast_private.finalize_lot_v2(uuid, int, jsonb),
  rast_private.correct_lot_v2(uuid, jsonb, text), rast_private.log_label_print(uuid, int, text, int[], text)
  to authenticated;

revoke execute on function public.rast_lot_calc(uuid),
  public.rast_trace_search2(text, text, text, text, text, text, text, uuid, date, date, text, text, int, int),
  public.rast_save_recipe_v2(uuid, jsonb, jsonb), public.rast_set_batch_count(uuid, int, int),
  public.rast_finalize_lot_v2(uuid, int, jsonb), public.rast_correct_lot_v2(uuid, jsonb, text),
  public.rast_log_label_print(uuid, int, text, int[], text)
  from public, anon;
grant execute on function public.rast_lot_calc(uuid),
  public.rast_trace_search2(text, text, text, text, text, text, text, uuid, date, date, text, text, int, int),
  public.rast_save_recipe_v2(uuid, jsonb, jsonb), public.rast_set_batch_count(uuid, int, int),
  public.rast_finalize_lot_v2(uuid, int, jsonb), public.rast_correct_lot_v2(uuid, jsonb, text),
  public.rast_log_label_print(uuid, int, text, int[], text)
  to authenticated;
