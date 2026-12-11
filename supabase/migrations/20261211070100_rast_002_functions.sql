-- Sabor Purezza | Rastreabilidade — operações transacionais.
-- Padrão: função SECURITY DEFINER em rast_private (schema não exposto pela API), com verificação
-- de perfil no início, e função pública SECURITY INVOKER de mesmo nome com prefixo rast_ que
-- apenas repassa a chamada. Leituras usam SECURITY INVOKER e respeitam o RLS.

-- ---------------------------------------------------------------------------
-- Numeração
-- ---------------------------------------------------------------------------
create or replace function rast_private.format_lot_number(p_prefix text, p_number bigint, p_padding int)
returns text language sql immutable
set search_path = ''
as $$
  select coalesce(p_prefix, '') ||
    case when char_length(p_number::text) >= p_padding then p_number::text
         else lpad(p_number::text, p_padding, '0') end
$$;

create or replace function rast_private.update_settings(p_prefix text, p_next bigint, p_padding int, p_reason text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  s public.rast_settings;
  v_new public.rast_settings;
  v_last bigint;
  v_prefix text := upper(btrim(coalesce(p_prefix, '')));
begin
  perform rast_private.require_member(true);
  select * into s from public.rast_settings where id = 1 for update;
  select max(numeric_sequence) into v_last from public.rast_production_lots;
  if p_next is null or p_next < 1 then
    raise exception using errcode = 'P0001', hint = 'NUMERO_INVALIDO', message = 'Informe um próximo número maior que zero.';
  end if;
  if v_last is not null and p_next <= v_last then
    raise exception using errcode = 'P0001', hint = 'RETROCESSO',
      message = format('O próximo número precisa ser maior que o último lote já gerado (%s).', v_last);
  end if;
  if v_prefix !~ '^[A-Z0-9/-]{0,10}$' then
    raise exception using errcode = 'P0001', hint = 'PREFIXO_INVALIDO',
      message = 'O prefixo aceita até 10 caracteres: letras, números, hífen ou barra.';
  end if;
  if p_padding is null or p_padding not between 1 and 12 then
    raise exception using errcode = 'P0001', hint = 'DIGITOS_INVALIDOS', message = 'A quantidade mínima de dígitos deve ficar entre 1 e 12.';
  end if;
  update public.rast_settings
     set lot_prefix = v_prefix, next_lot_number = p_next, lot_padding = p_padding,
         updated_at = now(), updated_by = auth.uid()
   where id = 1 returning * into v_new;
  if row(s.lot_prefix, s.next_lot_number, s.lot_padding) is distinct from row(v_new.lot_prefix, v_new.next_lot_number, v_new.lot_padding) then
    perform rast_private.write_audit('configuracao', '1', null, 'ALTERADO', to_jsonb(s), to_jsonb(v_new), p_reason);
  end if;
  return to_jsonb(v_new) || jsonb_build_object('next_preview',
    rast_private.format_lot_number(v_new.lot_prefix, v_new.next_lot_number, v_new.lot_padding));
end $$;

-- ---------------------------------------------------------------------------
-- Lotes
-- ---------------------------------------------------------------------------
create or replace function rast_private.lot_for_edit(p_lot_id uuid, p_profile public.rast_profiles)
returns public.rast_production_lots language plpgsql security definer
set search_path = ''
as $$
declare l public.rast_production_lots;
begin
  select * into l from public.rast_production_lots where id = p_lot_id for update;
  if not found then
    raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Lote não encontrado.';
  end if;
  if l.status <> 'EM_ABERTO' then
    raise exception using errcode = 'P0001', hint = 'LOTE_FECHADO',
      message = case l.status when 'CONCLUIDO' then 'Este lote já foi concluído e não pode ser editado diretamente.'
                              else 'Este lote foi cancelado e não pode ser editado.' end;
  end if;
  if p_profile.role <> 'ADMIN' and l.created_by <> p_profile.user_id then
    raise exception using errcode = '42501', hint = 'NAO_RESPONSAVEL',
      message = format('Somente %s (responsável) ou o Administrador pode editar este lote.', l.created_by_name);
  end if;
  return l;
end $$;

create or replace function rast_private.create_lot(p_request_id uuid)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  s public.rast_settings;
  l public.rast_production_lots;
begin
  p := rast_private.require_member(false);
  if p_request_id is null then
    raise exception using errcode = 'P0001', hint = 'REQUISICAO', message = 'Requisição inválida.';
  end if;
  -- Trava a configuração: serializa a geração de números entre usuários simultâneos.
  select * into s from public.rast_settings where id = 1 for update;
  -- Repetição da mesma requisição (duplo clique, nova tentativa): devolve o lote já criado.
  select * into l from public.rast_production_lots where request_id = p_request_id;
  if found then
    if l.created_by <> p.user_id then
      raise exception using errcode = 'P0001', hint = 'REQUISICAO', message = 'Requisição inválida.';
    end if;
    return jsonb_build_object('id', l.id, 'lot_number', l.lot_number, 'reused', true);
  end if;
  insert into public.rast_production_lots (lot_number, numeric_sequence, request_id, status, production_date, created_by, created_by_name)
  values (rast_private.format_lot_number(s.lot_prefix, s.next_lot_number, s.lot_padding), s.next_lot_number, p_request_id,
          'EM_ABERTO', rast_private.today_br(), p.user_id, p.full_name)
  returning * into l;
  update public.rast_settings set next_lot_number = s.next_lot_number + 1 where id = 1;
  perform rast_private.write_audit('lote', l.id::text, l.id, 'CRIADO', null,
    jsonb_build_object('lot_number', l.lot_number, 'status', l.status), null);
  return jsonb_build_object('id', l.id, 'lot_number', l.lot_number, 'reused', false);
end $$;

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
    reference_quantity, unit, required, tracking_requirements_snapshot, display_order)
  select l.id, i.id, i.name, i.code, ri.reference_quantity, ri.unit, ri.required, i.tracking_requirements,
         row_number() over (order by ri.display_order, i.name)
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

-- Valida um registro de ingrediente. Devolve os dados normalizados.
create or replace function rast_private.validate_record(p_li public.rast_production_lot_ingredients, p_production_date date, p_data jsonb)
returns jsonb language plpgsql stable
set search_path = ''
as $$
declare
  v_exempt jsonb := coalesce(p_li.tracking_requirements_snapshot -> 'exempt', '[]'::jsonb);
  v_product text := nullif(btrim(coalesce(p_data ->> 'product_name', '')), '');
  v_mfr text := nullif(btrim(coalesce(p_data ->> 'manufacturer_name', '')), '');
  v_lot text := nullif(btrim(coalesce(p_data ->> 'manufacturer_lot', '')), '');
  v_mfg date;
  v_exp date;
  v_qty numeric;
  v_unit text := p_data ->> 'unit';
  v_name text := p_li.ingredient_name_snapshot;
begin
  begin
    v_mfg := nullif(p_data ->> 'manufacturing_date', '')::date;
    v_exp := nullif(p_data ->> 'expiration_date', '')::date;
  exception when others then
    raise exception using errcode = 'P0001', hint = 'DATA_INVALIDA', message = format('%s: data inválida.', v_name);
  end;
  begin
    v_qty := nullif(p_data ->> 'quantity', '')::numeric;
  exception when others then
    raise exception using errcode = 'P0001', hint = 'QUANTIDADE_INVALIDA', message = format('%s: quantidade inválida.', v_name);
  end;
  if v_product is null then
    raise exception using errcode = 'P0001', hint = 'PRODUTO_OBRIGATORIO',
      message = format('%s: informe o produto (ou a origem/identificação).', v_name);
  end if;
  if v_mfr is null and not v_exempt ? 'manufacturer' then
    raise exception using errcode = 'P0001', hint = 'FABRICANTE_OBRIGATORIO', message = format('%s: informe o fabricante.', v_name);
  end if;
  if v_lot is null and not v_exempt ? 'manufacturer_lot' then
    raise exception using errcode = 'P0001', hint = 'LOTE_FABRICANTE_OBRIGATORIO', message = format('%s: informe o número do lote do fabricante.', v_name);
  end if;
  if v_exp is null and not v_exempt ? 'expiration_date' then
    raise exception using errcode = 'P0001', hint = 'VALIDADE_OBRIGATORIA', message = format('%s: informe a data de validade.', v_name);
  end if;
  if v_qty is null or v_qty <= 0 then
    raise exception using errcode = 'P0001', hint = 'QUANTIDADE_INVALIDA', message = format('%s: a quantidade deve ser maior que zero.', v_name);
  end if;
  if v_qty >= 100000000000 or scale(v_qty) > 3 then
    raise exception using errcode = 'P0001', hint = 'QUANTIDADE_INVALIDA', message = format('%s: use no máximo 3 casas decimais.', v_name);
  end if;
  if v_unit is null or not rast_private.valid_unit(v_unit) then
    raise exception using errcode = 'P0001', hint = 'UNIDADE_INVALIDA', message = format('%s: unidade de medida inválida.', v_name);
  end if;
  if v_mfg is not null and v_mfg > p_production_date then
    raise exception using errcode = 'P0001', hint = 'FABRICACAO_FUTURA',
      message = format('%s: a data de fabricação não pode ser posterior à data de produção.', v_name);
  end if;
  if v_exp is not null and v_mfg is not null and v_exp < v_mfg then
    raise exception using errcode = 'P0001', hint = 'VALIDADE_ANTES_FABRICACAO',
      message = format('%s: a validade não pode ser anterior à fabricação.', v_name);
  end if;
  if v_exp is not null and v_exp < p_production_date then
    raise exception using errcode = 'P0001', hint = 'VENCIDO',
      message = format('%s: matéria-prima vencida em %s. Não é permitido registrar ingrediente vencido.', v_name, to_char(v_exp, 'DD/MM/YYYY'));
  end if;
  return jsonb_build_object(
    'product_name', v_product,
    'manufacturer_name', case when v_exempt ? 'manufacturer' and v_mfr is null then null else v_mfr end,
    'manufacturer_lot', case when v_exempt ? 'manufacturer_lot' and v_lot is null then null else v_lot end,
    'manufacturing_date', v_mfg, 'expiration_date', v_exp, 'quantity', v_qty, 'unit', v_unit);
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
    insert into public.rast_ingredient_records (id, production_lot_ingredient_id, product_name, manufacturer_name, manufacturer_lot,
      manufacturing_date, expiration_date, quantity, unit, created_by, updated_by)
    values (p_record_id, li.id, v ->> 'product_name', v ->> 'manufacturer_name', v ->> 'manufacturer_lot',
      (v ->> 'manufacturing_date')::date, (v ->> 'expiration_date')::date, (v ->> 'quantity')::numeric, v ->> 'unit', p.user_id, p.user_id)
    returning * into rec;
  else
    if v_existing.production_lot_ingredient_id <> li.id then
      raise exception using errcode = 'P0001', hint = 'REQUISICAO', message = 'Requisição inválida.';
    end if;
    -- Nova tentativa de uma inclusão que já chegou ao servidor: aceita como atualização.
    if not (v_existing.version = coalesce(p_expected_version, 0)
            or (coalesce(p_expected_version, 0) = 0 and v_existing.version = 1 and v_existing.created_by = p.user_id)) then
      raise exception using errcode = 'P0001', hint = 'CONFLITO',
        message = 'Este registro foi alterado em outra tela ou por outra pessoa. Recarregue o lote para ver a versão atual.';
    end if;
    update public.rast_ingredient_records
       set product_name = v ->> 'product_name', manufacturer_name = v ->> 'manufacturer_name', manufacturer_lot = v ->> 'manufacturer_lot',
           manufacturing_date = (v ->> 'manufacturing_date')::date, expiration_date = (v ->> 'expiration_date')::date,
           quantity = (v ->> 'quantity')::numeric, unit = v ->> 'unit',
           version = version + 1, updated_at = now(), updated_by = p.user_id
     where id = p_record_id returning * into rec;
  end if;
  update public.rast_production_lots set version = version + 1, updated_at = now() where id = l.id;
  return to_jsonb(rec);
end $$;

create or replace function rast_private.delete_record(p_record_id uuid)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  rec public.rast_ingredient_records;
  l public.rast_production_lots;
  v_lot uuid;
begin
  p := rast_private.require_member(false);
  select li.production_lot_id into v_lot from public.rast_ingredient_records ir
    join public.rast_production_lot_ingredients li on li.id = ir.production_lot_ingredient_id where ir.id = p_record_id;
  if v_lot is null then
    return jsonb_build_object('deleted', false);  -- já removido: operação idempotente
  end if;
  l := rast_private.lot_for_edit(v_lot, p);
  delete from public.rast_ingredient_records where id = p_record_id returning * into rec;
  update public.rast_production_lots set version = version + 1, updated_at = now() where id = l.id;
  perform rast_private.write_audit('registro', rec.id::text, l.id, 'REMOVIDO_EM_ABERTO', to_jsonb(rec), null, null);
  return jsonb_build_object('deleted', true);
end $$;

-- Pendências de um lote (vazio = pode finalizar).
create or replace function rast_private.lot_pending(p_lot_id uuid)
returns text[] language sql stable
set search_path = ''
as $$
  select coalesce(array_agg(li.ingredient_name_snapshot order by li.display_order), '{}')
  from public.rast_production_lot_ingredients li
  where li.production_lot_id = p_lot_id and li.required
    and not exists (select 1 from public.rast_ingredient_records ir where ir.production_lot_ingredient_id = li.id)
$$;

create or replace function rast_private.finalize_lot(p_lot_id uuid, p_expected_version int, p_produced_quantity numeric, p_produced_unit text, p_notes text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  l public.rast_production_lots;
  v_pending text[];
  li public.rast_production_lot_ingredients;
  ir public.rast_ingredient_records;
begin
  p := rast_private.require_member(false);
  select * into l from public.rast_production_lots where id = p_lot_id for update;
  if found and l.status = 'CONCLUIDO' then
    return jsonb_build_object('id', l.id, 'status', l.status, 'already', true);  -- idempotente
  end if;
  l := rast_private.lot_for_edit(p_lot_id, p);
  if l.recipe_id is null then
    raise exception using errcode = 'P0001', hint = 'SEM_RECEITA', message = 'Selecione a receita antes de finalizar o lote.';
  end if;
  if p_expected_version is distinct from l.version then
    raise exception using errcode = 'P0001', hint = 'CONFLITO',
      message = 'O lote foi alterado depois da conferência. Revise o resumo e confirme novamente.';
  end if;
  v_pending := rast_private.lot_pending(l.id);
  if cardinality(v_pending) > 0 then
    raise exception using errcode = 'P0001', hint = 'INCOMPLETO',
      message = format('Faltam registros dos ingredientes obrigatórios: %s.', array_to_string(v_pending, ', '));
  end if;
  -- Revalida todos os registros no servidor.
  for li in select * from public.rast_production_lot_ingredients where production_lot_id = l.id loop
    for ir in select * from public.rast_ingredient_records where production_lot_ingredient_id = li.id loop
      perform rast_private.validate_record(li, l.production_date, to_jsonb(ir));
    end loop;
  end loop;
  if (p_produced_quantity is null) <> (nullif(p_produced_unit, '') is null) then
    raise exception using errcode = 'P0001', hint = 'PRODUZIDO', message = 'Informe a quantidade produzida e a unidade juntas, ou deixe as duas em branco.';
  end if;
  if p_produced_quantity is not null and p_produced_quantity <= 0 then
    raise exception using errcode = 'P0001', hint = 'PRODUZIDO', message = 'A quantidade produzida deve ser maior que zero.';
  end if;
  update public.rast_production_lots
     set status = 'CONCLUIDO', finalized_at = now(), finalized_by = p.user_id, finalized_by_name = p.full_name,
         produced_quantity = p_produced_quantity, produced_unit = nullif(p_produced_unit, ''),
         notes = nullif(btrim(coalesce(p_notes, '')), ''), version = version + 1, updated_at = now()
   where id = l.id returning * into l;
  perform rast_private.write_audit('lote', l.id::text, l.id, 'CONCLUIDO', null,
    jsonb_build_object('status', l.status, 'produced_quantity', l.produced_quantity, 'produced_unit', l.produced_unit, 'notes', l.notes), null);
  return jsonb_build_object('id', l.id, 'status', l.status, 'already', false);
end $$;

create or replace function rast_private.cancel_lot(p_lot_id uuid, p_reason text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  l public.rast_production_lots;
  v_prev jsonb;
begin
  p := rast_private.require_member(true);
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception using errcode = 'P0001', hint = 'JUSTIFICATIVA', message = 'Informe a justificativa do cancelamento (mínimo de 10 caracteres).';
  end if;
  select * into l from public.rast_production_lots where id = p_lot_id for update;
  if not found then
    raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Lote não encontrado.';
  end if;
  if l.status = 'CANCELADO' then
    return jsonb_build_object('id', l.id, 'status', l.status, 'already', true);
  end if;
  v_prev := jsonb_build_object('status', l.status);
  update public.rast_production_lots
     set status = 'CANCELADO', cancelled_at = now(), cancelled_by = p.user_id, cancelled_by_name = p.full_name,
         cancellation_reason = btrim(p_reason), version = version + 1, updated_at = now()
   where id = l.id returning * into l;
  perform rast_private.write_audit('lote', l.id::text, l.id, 'CANCELADO', v_prev, jsonb_build_object('status', l.status), btrim(p_reason));
  return jsonb_build_object('id', l.id, 'status', l.status, 'already', false);
end $$;

-- Correção administrativa de lote concluído (registro novo ou existente).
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
           version = version + 1, updated_at = now(), updated_by = p.user_id
     where id = p_record_id returning * into rec;
  else
    insert into public.rast_ingredient_records (id, production_lot_ingredient_id, product_name, manufacturer_name, manufacturer_lot,
      manufacturing_date, expiration_date, quantity, unit, created_by, updated_by)
    values (coalesce(p_record_id, gen_random_uuid()), li.id, v ->> 'product_name', v ->> 'manufacturer_name', v ->> 'manufacturer_lot',
      (v ->> 'manufacturing_date')::date, (v ->> 'expiration_date')::date, (v ->> 'quantity')::numeric, v ->> 'unit', p.user_id, p.user_id)
    returning * into rec;
  end if;
  perform set_config('rast.correction', 'off', true);
  update public.rast_production_lots set correction_count = correction_count + 1, version = version + 1, updated_at = now() where id = l.id;
  perform rast_private.write_audit('registro', rec.id::text, l.id, case when prev.id is null then 'CORRECAO_INCLUSAO' else 'CORRECAO' end,
    case when prev.id is null then null else to_jsonb(prev) end, to_jsonb(rec), btrim(p_reason));
  return to_jsonb(rec);
end $$;

create or replace function rast_private.correct_lot(p_lot_id uuid, p_produced_quantity numeric, p_produced_unit text, p_notes text, p_reason text)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  p public.rast_profiles;
  l public.rast_production_lots;
  v_prev jsonb;
begin
  p := rast_private.require_member(true);
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception using errcode = 'P0001', hint = 'JUSTIFICATIVA', message = 'Informe a justificativa da correção (mínimo de 10 caracteres).';
  end if;
  select * into l from public.rast_production_lots where id = p_lot_id for update;
  if not found or l.status <> 'CONCLUIDO' then
    raise exception using errcode = 'P0001', hint = 'NAO_CONCLUIDO', message = 'A correção administrativa vale apenas para lotes concluídos.';
  end if;
  if (p_produced_quantity is null) <> (nullif(p_produced_unit, '') is null) then
    raise exception using errcode = 'P0001', hint = 'PRODUZIDO', message = 'Informe a quantidade produzida e a unidade juntas, ou deixe as duas em branco.';
  end if;
  v_prev := jsonb_build_object('produced_quantity', l.produced_quantity, 'produced_unit', l.produced_unit, 'notes', l.notes);
  update public.rast_production_lots
     set produced_quantity = p_produced_quantity, produced_unit = nullif(p_produced_unit, ''), notes = nullif(btrim(coalesce(p_notes, '')), ''),
         correction_count = correction_count + 1, version = version + 1, updated_at = now()
   where id = l.id returning * into l;
  perform rast_private.write_audit('lote', l.id::text, l.id, 'CORRECAO', v_prev,
    jsonb_build_object('produced_quantity', l.produced_quantity, 'produced_unit', l.produced_unit, 'notes', l.notes), btrim(p_reason));
  return jsonb_build_object('id', l.id, 'version', l.version);
end $$;

-- ---------------------------------------------------------------------------
-- Receitas
-- ---------------------------------------------------------------------------
create or replace function rast_private.save_recipe(p_id uuid, p_code text, p_name text, p_description text, p_notes text, p_active boolean, p_lines jsonb)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  r public.rast_recipes;
  v_prev_lines jsonb;
  v_new_lines jsonb;
  ln jsonb;
  v_order int := 0;
begin
  perform rast_private.require_member(true);
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then
    raise exception using errcode = 'P0001', hint = 'RECEITA_VAZIA', message = 'Adicione pelo menos um ingrediente à receita.';
  end if;
  if exists (select 1 from public.rast_recipes where name_key = rast_private.norm(p_name) and id is distinct from p_id) then
    raise exception using errcode = 'P0001', hint = 'DUPLICADO', message = 'Já existe uma receita com este nome.';
  end if;
  if nullif(btrim(coalesce(p_code, '')), '') is not null
     and exists (select 1 from public.rast_recipes where code is not null and rast_private.norm(code) = rast_private.norm(p_code) and id is distinct from p_id) then
    raise exception using errcode = 'P0001', hint = 'DUPLICADO', message = 'Já existe uma receita com este código.';
  end if;
  if p_id is null then
    insert into public.rast_recipes (code, name, description, notes, active)
    values (nullif(btrim(coalesce(p_code, '')), ''), btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''), nullif(btrim(coalesce(p_notes, '')), ''), coalesce(p_active, true))
    returning * into r;
  else
    select coalesce(jsonb_agg(to_jsonb(x) - 'id' order by x.display_order), '[]') into v_prev_lines
      from public.rast_recipe_ingredients x where recipe_id = p_id;
    update public.rast_recipes
       set code = nullif(btrim(coalesce(p_code, '')), ''), name = btrim(p_name), description = nullif(btrim(coalesce(p_description, '')), ''),
           notes = nullif(btrim(coalesce(p_notes, '')), ''), active = coalesce(p_active, true)
     where id = p_id returning * into r;
    if not found then
      raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Receita não encontrada.';
    end if;
    delete from public.rast_recipe_ingredients where recipe_id = r.id;
  end if;
  for ln in select * from jsonb_array_elements(p_lines) loop
    v_order := v_order + 1;
    if exists (select 1 from public.rast_recipe_ingredients where recipe_id = r.id and ingredient_id = (ln ->> 'ingredient_id')::uuid) then
      raise exception using errcode = 'P0001', hint = 'DUPLICADO', message = 'O mesmo ingrediente foi incluído mais de uma vez na receita.';
    end if;
    insert into public.rast_recipe_ingredients (recipe_id, ingredient_id, reference_quantity, unit, required, display_order)
    values (r.id, (ln ->> 'ingredient_id')::uuid, nullif(ln ->> 'reference_quantity', '')::numeric, ln ->> 'unit',
            coalesce((ln ->> 'required')::boolean, true), v_order);
  end loop;
  select coalesce(jsonb_agg(to_jsonb(x) - 'id' order by x.display_order), '[]') into v_new_lines
    from public.rast_recipe_ingredients x where recipe_id = r.id;
  if v_prev_lines is distinct from v_new_lines then
    perform rast_private.write_audit('receita', r.id::text, null, 'INGREDIENTES_ALTERADOS', jsonb_build_object('lines', v_prev_lines),
      jsonb_build_object('lines', v_new_lines), null);
  end if;
  return to_jsonb(r);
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
  return rast_private.save_recipe(null, null, coalesce(nullif(btrim(coalesce(p_name, '')), ''), src.name || ' (cópia)'),
    src.description, src.notes, true, v_lines);
end $$;

-- ---------------------------------------------------------------------------
-- Usuários
-- ---------------------------------------------------------------------------
create or replace function rast_private.admin_update_profile(p_user_id uuid, p_full_name text, p_role text, p_active boolean)
returns jsonb language plpgsql security definer
set search_path = ''
as $$
declare
  me public.rast_profiles;
  prev public.rast_profiles;
  nw public.rast_profiles;
begin
  me := rast_private.require_member(true);
  select * into prev from public.rast_profiles where user_id = p_user_id for update;
  if not found then
    raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Usuário não encontrado.';
  end if;
  if p_role not in ('ADMIN', 'LIDER') then
    raise exception using errcode = 'P0001', hint = 'PERFIL_INVALIDO', message = 'Perfil inválido.';
  end if;
  if (not p_active or p_role <> 'ADMIN') and prev.role = 'ADMIN' and prev.active
     and not exists (select 1 from public.rast_profiles where role = 'ADMIN' and active and user_id <> p_user_id) then
    raise exception using errcode = 'P0001', hint = 'ULTIMO_ADMIN', message = 'É preciso manter pelo menos um Administrador ativo.';
  end if;
  update public.rast_profiles
     set full_name = btrim(p_full_name), role = p_role, active = p_active, updated_at = now(), updated_by = me.user_id
   where user_id = p_user_id returning * into nw;
  perform rast_private.write_audit('usuario', p_user_id::text, null, 'ALTERADO',
    to_jsonb(prev) - 'email', to_jsonb(nw) - 'email', null);
  return to_jsonb(nw);
end $$;

create or replace function rast_private.password_changed()
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  update public.rast_profiles set must_change_password = false, updated_at = now() where user_id = auth.uid() and must_change_password;
end $$;

create or replace function rast_private.list_responsibles()
returns table (user_id uuid, full_name text) language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform rast_private.require_member(false);
  return query select p.user_id, p.full_name from public.rast_profiles p order by p.full_name;
end $$;

-- Usada somente pela Edge Function de usuários (service_role).
create or replace function rast_private.find_auth_user(p_email text)
returns uuid language sql stable security definer
set search_path = ''
as $$ select id from auth.users where lower(email) = lower(btrim(p_email)) limit 1 $$;

-- ---------------------------------------------------------------------------
-- Consultas (SECURITY INVOKER, respeitam RLS)
-- ---------------------------------------------------------------------------
create or replace function public.rast_dashboard()
returns jsonb language sql stable security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'started_today', (select count(*) from public.rast_production_lots where production_date = rast_private.today_br() and status <> 'CANCELADO'),
    'open', (select count(*) from public.rast_production_lots where status = 'EM_ABERTO'),
    'finished_today', (select count(*) from public.rast_production_lots
                       where status = 'CONCLUIDO' and (finalized_at at time zone 'America/Sao_Paulo')::date = rast_private.today_br()),
    'my_open', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'lot_number', lot_number, 'recipe_name', recipe_name_snapshot, 'created_at', created_at) order by created_at desc), '[]')
                from public.rast_production_lots where status = 'EM_ABERTO' and created_by = auth.uid()),
    'latest', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]') from (
                 select id, lot_number, recipe_name_snapshot as recipe_name, status, created_at, created_by_name
                 from public.rast_production_lots order by created_at desc limit 8) x)
  )
$$;

create or replace function public.rast_suggestions(p_field text, p_ingredient_id uuid, p_query text)
returns table (value text, uses bigint) language sql stable security invoker
set search_path = ''
as $$
  select v, count(*) as uses from (
    select case p_field when 'manufacturer' then ir.manufacturer_name when 'product' then ir.product_name end as v,
           li.ingredient_id
    from public.rast_ingredient_records ir
    join public.rast_production_lot_ingredients li on li.id = ir.production_lot_ingredient_id
  ) s
  where v is not null
    and (p_ingredient_id is null or s.ingredient_id = p_ingredient_id)
    and (coalesce(p_query, '') = '' or rast_private.norm(v) like '%' || rast_private.norm(replace(replace(p_query, '%', ''), '_', '')) || '%')
  group by v
  order by count(*) desc, v
  limit 15
$$;

create or replace function public.rast_trace_material(
  p_ingredient text default null, p_product text default null, p_manufacturer text default null,
  p_manufacturer_lot text default null, p_date_from date default null, p_date_to date default null)
returns table (
  lot_id uuid, lot_number text, production_date date, status text, recipe_name text, created_by_name text,
  ingredient_name text, product_name text, manufacturer_name text, manufacturer_lot text,
  manufacturing_date date, expiration_date date, quantity numeric, unit text)
language sql stable security invoker
set search_path = ''
as $$
  select l.id, l.lot_number, l.production_date, l.status, l.recipe_name_snapshot, l.created_by_name,
         li.ingredient_name_snapshot, ir.product_name, ir.manufacturer_name, ir.manufacturer_lot,
         ir.manufacturing_date, ir.expiration_date, ir.quantity, ir.unit
  from public.rast_ingredient_records ir
  join public.rast_production_lot_ingredients li on li.id = ir.production_lot_ingredient_id
  join public.rast_production_lots l on l.id = li.production_lot_id
  where (coalesce(p_ingredient, '') <> '' or coalesce(p_product, '') <> '' or coalesce(p_manufacturer, '') <> ''
         or coalesce(p_manufacturer_lot, '') <> '')
    and (coalesce(p_ingredient, '') = '' or rast_private.norm(li.ingredient_name_snapshot) like '%' || rast_private.norm(replace(replace(p_ingredient, '%', ''), '_', '')) || '%')
    and (coalesce(p_product, '') = '' or rast_private.norm(ir.product_name) like '%' || rast_private.norm(replace(replace(p_product, '%', ''), '_', '')) || '%')
    and (coalesce(p_manufacturer, '') = '' or rast_private.norm(ir.manufacturer_name) like '%' || rast_private.norm(replace(replace(p_manufacturer, '%', ''), '_', '')) || '%')
    and (coalesce(p_manufacturer_lot, '') = '' or rast_private.norm(ir.manufacturer_lot) like '%' || rast_private.norm(replace(replace(p_manufacturer_lot, '%', ''), '_', '')) || '%')
    and (p_date_from is null or l.production_date >= p_date_from)
    and (p_date_to is null or l.production_date <= p_date_to)
  order by l.production_date desc, l.numeric_sequence desc, li.display_order
  limit 1000
$$;

-- ---------------------------------------------------------------------------
-- Funções públicas (SECURITY INVOKER) que repassam para as funções protegidas
-- ---------------------------------------------------------------------------
create or replace function public.rast_update_settings(p_prefix text, p_next bigint, p_padding int, p_reason text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.update_settings(p_prefix, p_next, p_padding, p_reason) $$;
create or replace function public.rast_create_lot(p_request_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.create_lot(p_request_id) $$;
create or replace function public.rast_set_lot_recipe(p_lot_id uuid, p_recipe_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.set_lot_recipe(p_lot_id, p_recipe_id) $$;
create or replace function public.rast_save_record(p_record_id uuid, p_lot_ingredient_id uuid, p_expected_version int, p_data jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.save_record(p_record_id, p_lot_ingredient_id, p_expected_version, p_data) $$;
create or replace function public.rast_delete_record(p_record_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.delete_record(p_record_id) $$;
create or replace function public.rast_finalize_lot(p_lot_id uuid, p_expected_version int, p_produced_quantity numeric default null, p_produced_unit text default null, p_notes text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.finalize_lot(p_lot_id, p_expected_version, p_produced_quantity, p_produced_unit, p_notes) $$;
create or replace function public.rast_cancel_lot(p_lot_id uuid, p_reason text)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.cancel_lot(p_lot_id, p_reason) $$;
create or replace function public.rast_correct_record(p_record_id uuid, p_lot_ingredient_id uuid, p_data jsonb, p_reason text)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.correct_record(p_record_id, p_lot_ingredient_id, p_data, p_reason) $$;
create or replace function public.rast_correct_lot(p_lot_id uuid, p_produced_quantity numeric, p_produced_unit text, p_notes text, p_reason text)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.correct_lot(p_lot_id, p_produced_quantity, p_produced_unit, p_notes, p_reason) $$;
create or replace function public.rast_save_recipe(p_id uuid, p_code text, p_name text, p_description text, p_notes text, p_active boolean, p_lines jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.save_recipe(p_id, p_code, p_name, p_description, p_notes, p_active, p_lines) $$;
create or replace function public.rast_duplicate_recipe(p_id uuid, p_name text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.duplicate_recipe(p_id, p_name) $$;
create or replace function public.rast_admin_update_profile(p_user_id uuid, p_full_name text, p_role text, p_active boolean)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.admin_update_profile(p_user_id, p_full_name, p_role, p_active) $$;
create or replace function public.rast_password_changed()
returns void language sql security invoker set search_path = ''
as $$ select rast_private.password_changed() $$;
create or replace function public.rast_list_responsibles()
returns table (user_id uuid, full_name text) language sql stable security invoker set search_path = ''
as $$ select * from rast_private.list_responsibles() $$;

-- ---------------------------------------------------------------------------
-- Permissões de execução: nada para anon; somente o necessário para authenticated.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema rast_private from public, anon, authenticated;
grant execute on function rast_private.is_member(), rast_private.is_admin(), rast_private.profile_role(),
  rast_private.norm(text), rast_private.valid_unit(text), rast_private.valid_tracking(jsonb), rast_private.today_br(),
  rast_private.update_settings(text, bigint, int, text), rast_private.create_lot(uuid), rast_private.set_lot_recipe(uuid, uuid),
  rast_private.save_record(uuid, uuid, int, jsonb), rast_private.delete_record(uuid),
  rast_private.finalize_lot(uuid, int, numeric, text, text), rast_private.cancel_lot(uuid, text),
  rast_private.correct_record(uuid, uuid, jsonb, text), rast_private.correct_lot(uuid, numeric, text, text, text),
  rast_private.save_recipe(uuid, text, text, text, text, boolean, jsonb), rast_private.duplicate_recipe(uuid, text),
  rast_private.admin_update_profile(uuid, text, text, boolean), rast_private.password_changed(),
  rast_private.list_responsibles()
  to authenticated;
grant execute on function rast_private.find_auth_user(text) to service_role;
grant usage on schema rast_private to service_role;

revoke execute on function public.rast_dashboard(), public.rast_suggestions(text, uuid, text),
  public.rast_trace_material(text, text, text, text, date, date),
  public.rast_update_settings(text, bigint, int, text), public.rast_create_lot(uuid), public.rast_set_lot_recipe(uuid, uuid),
  public.rast_save_record(uuid, uuid, int, jsonb), public.rast_delete_record(uuid),
  public.rast_finalize_lot(uuid, int, numeric, text, text), public.rast_cancel_lot(uuid, text),
  public.rast_correct_record(uuid, uuid, jsonb, text), public.rast_correct_lot(uuid, numeric, text, text, text),
  public.rast_save_recipe(uuid, text, text, text, text, boolean, jsonb), public.rast_duplicate_recipe(uuid, text),
  public.rast_admin_update_profile(uuid, text, text, boolean), public.rast_password_changed(), public.rast_list_responsibles()
  from public, anon;
grant execute on function public.rast_dashboard(), public.rast_suggestions(text, uuid, text),
  public.rast_trace_material(text, text, text, text, date, date),
  public.rast_update_settings(text, bigint, int, text), public.rast_create_lot(uuid), public.rast_set_lot_recipe(uuid, uuid),
  public.rast_save_record(uuid, uuid, int, jsonb), public.rast_delete_record(uuid),
  public.rast_finalize_lot(uuid, int, numeric, text, text), public.rast_cancel_lot(uuid, text),
  public.rast_correct_record(uuid, uuid, jsonb, text), public.rast_correct_lot(uuid, numeric, text, text, text),
  public.rast_save_recipe(uuid, text, text, text, text, boolean, jsonb), public.rast_duplicate_recipe(uuid, text),
  public.rast_admin_update_profile(uuid, text, text, boolean), public.rast_password_changed(), public.rast_list_responsibles()
  to authenticated;
