-- Testes do banco da Rastreabilidade V1.2 (embalagens, massadas, peso teórico, produção prevista,
-- finalização com validade, etiquetas, pesquisa, compatibilidade, permissões e concorrência).
-- Tudo roda em uma transação SEMPRE desfeita no final: nenhum dado de teste fica gravado.
-- Resultado esperado: erro "RAST_V12_OK (n): ..." listando os cenários aprovados.
do $test$
declare
  v_admin uuid := gen_random_uuid();
  v_lider1 uuid := gen_random_uuid();
  v_lider2 uuid := gen_random_uuid();
  v_far uuid; v_acucar uuid; v_oleo uuid; v_agua uuid; v_ovo uuid; v_saco uuid; v_filme uuid; v_conv uuid;
  v_receita uuid; v_receita_sem uuid;
  r jsonb; c jsonb;
  v_lot uuid; v_lot_old uuid; v_lot_c uuid;
  v_li_far uuid; v_li_acucar uuid; v_li_oleo uuid; v_li_agua uuid; v_li_ovo uuid; v_li_saco uuid; v_li_filme uuid;
  v_ver int; v_cnt int; v_txt text; v_num numeric; v_d date;
  ok text[] := '{}';
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_fp_before text; v_fp_after text;
  v_base jsonb;
begin
  select md5(string_agg(t || ':' || md5(coalesce(j::text, '')), ',' order by t)) into v_fp_before from (
    select schemaname || '.' || tablename t,
      ((xpath('/row/j/text()', query_to_xml(format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]'') j from %I.%I t', schemaname, tablename), false, true, '')))[1])::text j
    from pg_tables where schemaname in ('public', 'purezza_private') and tablename not like 'rast\_%') x;

  insert into auth.users (id, email, aud, role) values
    (v_admin, 'v12.admin@rast.test', 'authenticated', 'authenticated'),
    (v_lider1, 'v12.lider1@rast.test', 'authenticated', 'authenticated'),
    (v_lider2, 'v12.lider2@rast.test', 'authenticated', 'authenticated');
  insert into public.rast_profiles (user_id, full_name, email, role, active) values
    (v_admin, 'V12 Admin', 'v12.admin@rast.test', 'ADMIN', true),
    (v_lider1, 'V12 Líder Um', 'v12.lider1@rast.test', 'LIDER', true),
    (v_lider2, 'V12 Líder Dois', 'v12.lider2@rast.test', 'LIDER', true);

  -- ===================== Administrador: cadastros =====================
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  insert into public.rast_ingredients (name, default_unit) values ('Farinha V12', 'kg') returning id into v_far;
  if (select is_packaging from public.rast_ingredients where id = v_far)
     or jsonb_array_length((select tracking_requirements -> 'exempt' from public.rast_ingredients where id = v_far)) <> 0 then
    raise exception 'FALHOU: ingrediente convencional alterado';
  end if;
  ok := array_append(ok, 'T01 ingrediente convencional sem dispensa');

  insert into public.rast_ingredients (name, default_unit) values ('Açúcar V12', 'g') returning id into v_acucar;
  insert into public.rast_ingredients (name, default_unit, density_kg_per_l) values ('Óleo V12', 'L', 0.92) returning id into v_oleo;
  insert into public.rast_ingredients (name, default_unit) values ('Água V12', 'L') returning id into v_agua;
  insert into public.rast_ingredients (name, default_unit) values ('Ovo V12', 'un') returning id into v_ovo;

  -- Embalagem: tenta gravar unidade, densidade e dispensa diferente; o servidor impõe as regras.
  insert into public.rast_ingredients (name, default_unit, is_packaging, density_kg_per_l, tracking_requirements)
    values ('Saco plástico V12', 'un', true, 1.5, '{"exempt": ["manufacturer", "manufacturer_lot"], "justification": "x"}')
    returning id into v_saco;
  select to_jsonb(i) into r from public.rast_ingredients i where id = v_saco;
  if not (r ->> 'is_packaging')::boolean then raise exception 'FALHOU: embalagem não marcada'; end if;
  ok := array_append(ok, 'T02 cadastro de embalagem');
  if r ->> 'default_unit' is not null or r ->> 'density_kg_per_l' is not null then raise exception 'FALHOU: embalagem com unidade/densidade'; end if;
  ok := array_append(ok, 'T03 embalagem sem unidade, densidade ou peso (quantidade dispensada)');
  if r -> 'tracking_requirements' -> 'exempt' <> '["expiration_date"]'::jsonb then
    raise exception 'FALHOU: dispensa da embalagem %', r -> 'tracking_requirements';
  end if;
  ok := array_append(ok, 'T04 dispensa automática somente da validade (fabricante e lote nunca dispensados)');
  if r -> 'tracking_requirements' ->> 'justification' <> rast_private.packaging_justification()
     or r -> 'tracking_requirements' ->> 'justification' not like 'Material de embalagem destinado ao contato com alimentos%' then
    raise exception 'FALHOU: justificativa automática';
  end if;
  ok := array_append(ok, 'T05 justificativa automática padrão');
  insert into public.rast_ingredients (name, is_packaging) values ('Filme stretch V12', true) returning id into v_filme;

  begin
    insert into public.rast_ingredients (name, default_unit, kind, is_packaging) values ('Embalagem aguardente V12', 'L', 'AGUARDENTE', true);
    raise exception 'FALHOU: embalagem aguardente';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    insert into public.rast_ingredients (name) values ('Sem unidade V12');
    raise exception 'FALHOU: ingrediente sem unidade';
  exception when check_violation then null; end;
  insert into public.rast_ingredients (name, default_unit) values ('Conversível V12', 'kg') returning id into v_conv;
  update public.rast_ingredients set is_packaging = true where id = v_conv;
  if (select default_unit from public.rast_ingredients where id = v_conv) is not null then raise exception 'FALHOU: conversão sem uso'; end if;
  update public.rast_ingredients set is_packaging = false, default_unit = 'kg' where id = v_conv;
  if jsonb_array_length((select tracking_requirements -> 'exempt' from public.rast_ingredients where id = v_conv)) <> 0 then
    raise exception 'FALHOU: dispensa ficou após desmarcar embalagem';
  end if;
  ok := array_append(ok, 'B01 embalagem não pode ser aguardente; desmarcar embalagem remove a dispensa');

  -- Receita: ingredientes + duas embalagens; rendimento e prazo
  begin
    perform public.rast_save_recipe_v2(null, jsonb_build_object('name', 'Rend inválido V12', 'yield_kg_per_batch', 0),
      jsonb_build_array(jsonb_build_object('ingredient_id', v_far, 'reference_quantity', 1, 'unit', 'kg')));
    raise exception 'FALHOU: rendimento zero';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  r := public.rast_save_recipe_v2(null, jsonb_build_object('name', 'Massa V12', 'code', 'V12', 'yield_kg_per_batch', 135, 'shelf_life_days', 30),
    jsonb_build_array(
      jsonb_build_object('ingredient_id', v_far, 'reference_quantity', 100, 'unit', 'kg', 'required', true),
      jsonb_build_object('ingredient_id', v_acucar, 'reference_quantity', 2500, 'unit', 'g', 'required', true),
      jsonb_build_object('ingredient_id', v_oleo, 'reference_quantity', 10, 'unit', 'L', 'required', true),
      jsonb_build_object('ingredient_id', v_agua, 'reference_quantity', 20, 'unit', 'L', 'required', true),
      jsonb_build_object('ingredient_id', v_saco, 'reference_quantity', 5, 'unit', 'un', 'required', true),
      jsonb_build_object('ingredient_id', v_filme, 'required', true)));
  v_receita := (r ->> 'id')::uuid;
  select count(*) into v_cnt from public.rast_recipe_ingredients ri join public.rast_ingredients i on i.id = ri.ingredient_id
   where ri.recipe_id = v_receita and i.is_packaging and ri.reference_quantity is null and ri.unit is null;
  if v_cnt <> 2 then raise exception 'FALHOU: embalagens da receita com quantidade (%)', v_cnt; end if;
  ok := array_append(ok, 'T08 duas embalagens na mesma receita, sem quantidade nem unidade');
  r := public.rast_save_recipe_v2(null, jsonb_build_object('name', 'Massa sem rendimento V12'),
    jsonb_build_array(jsonb_build_object('ingredient_id', v_far, 'reference_quantity', 50, 'unit', 'kg'),
                      jsonb_build_object('ingredient_id', v_ovo, 'reference_quantity', 12, 'unit', 'un')));
  v_receita_sem := (r ->> 'id')::uuid;
  if (select yield_kg_per_batch from public.rast_recipes where id = v_receita_sem) is not null then raise exception 'FALHOU: rendimento inventado'; end if;
  -- assinatura antiga preserva rendimento e prazo
  perform public.rast_save_recipe(v_receita, 'V12', 'Massa V12', 'nova descrição', null, true, jsonb_build_array(
      jsonb_build_object('ingredient_id', v_far, 'reference_quantity', 100, 'unit', 'kg', 'required', true),
      jsonb_build_object('ingredient_id', v_acucar, 'reference_quantity', 2500, 'unit', 'g', 'required', true),
      jsonb_build_object('ingredient_id', v_oleo, 'reference_quantity', 10, 'unit', 'L', 'required', true),
      jsonb_build_object('ingredient_id', v_agua, 'reference_quantity', 20, 'unit', 'L', 'required', true),
      jsonb_build_object('ingredient_id', v_saco, 'required', true),
      jsonb_build_object('ingredient_id', v_filme, 'required', true)));
  if (select yield_kg_per_batch from public.rast_recipes where id = v_receita) <> 135
     or (select shelf_life_days from public.rast_recipes where id = v_receita) <> 30 then
    raise exception 'FALHOU: rendimento/prazo perdidos';
  end if;
  ok := array_append(ok, 'B02 rendimento não é presumido; rendimento e prazo preservados');

  begin
    update public.rast_ingredients set is_packaging = false where id = v_saco;
    raise exception 'FALHOU: classificação em uso alterada';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, 'B03 classificação de embalagem travada depois do uso');

  -- ===================== Líder 1: lote com massadas =====================
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider1, 'role', 'authenticated')::text, true);
  r := public.rast_create_lot(gen_random_uuid());
  v_lot := (r ->> 'id')::uuid;
  if (select batch_count from public.rast_production_lots where id = v_lot) <> 1
     or (select rules_version from public.rast_production_lots where id = v_lot) <> 2 then
    raise exception 'FALHOU: padrão de massadas';
  end if;
  ok := array_append(ok, 'T11 lote novo com 1 massada (padrão)');
  begin
    perform public.rast_log_label_print(v_lot, 1, 'IDENTICAS', null, 'NAVEGADOR');
    raise exception 'FALHOU: etiqueta sem receita';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  perform public.rast_set_lot_recipe(v_lot, v_receita);
  select id into v_li_far from public.rast_production_lot_ingredients where production_lot_id = v_lot and ingredient_id = v_far;
  select id into v_li_acucar from public.rast_production_lot_ingredients where production_lot_id = v_lot and ingredient_id = v_acucar;
  select id into v_li_oleo from public.rast_production_lot_ingredients where production_lot_id = v_lot and ingredient_id = v_oleo;
  select id into v_li_agua from public.rast_production_lot_ingredients where production_lot_id = v_lot and ingredient_id = v_agua;
  select id into v_li_saco from public.rast_production_lot_ingredients where production_lot_id = v_lot and ingredient_id = v_saco;
  select id into v_li_filme from public.rast_production_lot_ingredients where production_lot_id = v_lot and ingredient_id = v_filme;
  if not (select is_packaging from public.rast_production_lot_ingredients where id = v_li_saco)
     or (select reference_quantity from public.rast_production_lot_ingredients where id = v_li_saco) is not null
     or (select max(display_order) from public.rast_production_lot_ingredients where production_lot_id = v_lot and not is_packaging)
        > (select min(display_order) from public.rast_production_lot_ingredients where production_lot_id = v_lot and is_packaging)
     or (select yield_kg_per_batch_snapshot from public.rast_production_lots where id = v_lot) <> 135
     or (select shelf_life_days_default_snapshot from public.rast_production_lots where id = v_lot) <> 30
     or (select density_kg_per_l_snapshot from public.rast_production_lot_ingredients where id = v_li_oleo) <> 0.92 then
    raise exception 'FALHOU: snapshots do lote';
  end if;
  ok := array_append(ok, 'B04 snapshots no lote: classificação de embalagem, densidade, rendimento e prazo; embalagens depois dos ingredientes');

  -- 1 massada: água sem densidade => peso incompleto
  c := public.rast_lot_calc(v_lot);
  if (c ->> 'theoretical_weight_complete')::boolean or c ->> 'theoretical_weight_kg' is not null
     or c -> 'missing_conversion' <> '["Água V12"]'::jsonb then
    raise exception 'FALHOU: peso incompleto %', c;
  end if;
  ok := array_append(ok, 'T18 sem densidade validada não converte (nunca presume 1 L = 1 kg)');
  -- parcial = 100 + 2,5 + 10*0,92 = 111,7 (água fora; embalagens fora)
  if (c ->> 'theoretical_weight_partial_kg')::numeric <> 111.7 then raise exception 'FALHOU: parcial %', c; end if;
  ok := array_append(ok, 'T19 peso incompleto sinalizado; parcial não é apresentado como total');
  if (c ->> 'planned_production_kg')::numeric <> 135 then raise exception 'FALHOU: previsto 1 massada %', c; end if;

  -- Administrador valida densidade da água: alcança o lote em aberto
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  update public.rast_ingredients set density_kg_per_l = 1.0 where id = v_agua;
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider1, 'role', 'authenticated')::text, true);
  c := public.rast_lot_calc(v_lot);
  -- 100 + 2,5 + 9,2 + 20 = 131,7
  if not (c ->> 'theoretical_weight_complete')::boolean or (c ->> 'theoretical_weight_kg')::numeric <> 131.7 then
    raise exception 'FALHOU: peso completo %', c;
  end if;
  ok := array_append(ok, 'T16 g→kg (2500 g = 2,5 kg)');
  ok := array_append(ok, 'T17 L→kg com densidade validada (10 L × 0,92 = 9,2 kg); água entra quando faz parte da fórmula');
  ok := array_append(ok, 'T10 embalagens fora do peso teórico');
  if rast_private.to_kg(500, 'mL', 0.92, null) <> 0.46 or rast_private.to_kg(12, 'un', null, null) is not null
     or rast_private.to_kg(12, 'un', null, 0.05) <> 0.6 or rast_private.to_kg(1, 'L', null, null) is not null then
    raise exception 'FALHOU: conversões unitárias';
  end if;
  ok := array_append(ok, 'B05 mL e unidade somente com fator validado');

  -- 5 massadas
  select version into v_ver from public.rast_production_lots where id = v_lot;
  begin
    perform public.rast_set_batch_count(v_lot, v_ver, 0);
    raise exception 'FALHOU: zero massadas';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_set_batch_count(v_lot, v_ver - 1, 5);
    raise exception 'FALHOU: versão antiga aceita';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  r := public.rast_set_batch_count(v_lot, v_ver, 5);
  if (r ->> 'labels_printed')::boolean then raise exception 'FALHOU: etiquetas inexistentes'; end if;
  c := public.rast_lot_calc(v_lot);
  if (c ->> 'batch_count')::int <> 5 or (c ->> 'theoretical_weight_kg')::numeric <> 658.5 then raise exception 'FALHOU: 5 massadas %', c; end if;
  ok := array_append(ok, 'T12 lote com 5 massadas');
  ok := array_append(ok, 'T13 multiplicação: previsto = referência × massadas (131,7 × 5 = 658,5 kg; embalagens não multiplicam)');
  if (c ->> 'planned_production_kg')::numeric <> 675 then raise exception 'FALHOU: produção prevista %', c; end if;
  ok := array_append(ok, 'T20 produção prevista = rendimento × massadas (135 × 5 = 675 kg)');

  -- registros: ingredientes com vários lotes; embalagens sem quantidade
  v_base := jsonb_build_object('product_name', 'Farinha T1', 'manufacturer_name', 'Moinho A', 'manufacturer_lot', 'MA-1',
    'expiration_date', v_today + 60, 'quantity', '300', 'unit', 'kg');
  perform public.rast_save_record(gen_random_uuid(), v_li_far, 0, v_base);
  perform public.rast_save_record(gen_random_uuid(), v_li_far, 0, v_base || jsonb_build_object('manufacturer_lot', 'MA-2', 'quantity', '200'));
  perform public.rast_save_record(gen_random_uuid(), v_li_acucar, 0, jsonb_build_object('product_name', 'Açúcar', 'manufacturer_name', 'Usina',
    'manufacturer_lot', 'U1', 'expiration_date', v_today + 200, 'quantity', '12500', 'unit', 'g'));
  perform public.rast_save_record(gen_random_uuid(), v_li_oleo, 0, jsonb_build_object('product_name', 'Óleo de soja', 'manufacturer_name', 'Oleos SA',
    'manufacturer_lot', 'O1', 'expiration_date', v_today + 200, 'quantity', '50', 'unit', 'L'));
  perform public.rast_save_record(gen_random_uuid(), v_li_agua, 0, jsonb_build_object('product_name', 'Água mineral', 'manufacturer_name', 'Fonte',
    'manufacturer_lot', 'F1', 'expiration_date', v_today + 200, 'quantity', '100', 'unit', 'L'));

  begin
    perform public.rast_save_record(gen_random_uuid(), v_li_saco, 0, jsonb_build_object('product_name', 'Saco PE 5 kg', 'manufacturer_lot', 'S-1'));
    raise exception 'FALHOU: embalagem sem fabricante';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, 'T06 fabricante da embalagem obrigatório');
  begin
    perform public.rast_save_record(gen_random_uuid(), v_li_saco, 0, jsonb_build_object('product_name', 'Saco PE 5 kg', 'manufacturer_name', 'Plastic'));
    raise exception 'FALHOU: embalagem sem lote';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, 'T07 lote da embalagem obrigatório');
  begin
    perform public.rast_save_record(gen_random_uuid(), v_li_saco, 0, jsonb_build_object('product_name', 'Saco PE 5 kg', 'manufacturer_name', 'Plastic',
      'manufacturer_lot', 'S-1', 'expiration_date', v_today - 1));
    raise exception 'FALHOU: embalagem vencida';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  r := public.rast_save_record(gen_random_uuid(), v_li_saco, 0, jsonb_build_object('product_name', 'Saco PE 5 kg', 'manufacturer_name', 'Plastic',
    'manufacturer_lot', 'SACO-LOTE-777', 'quantity', '5', 'unit', 'un', 'notes', 'caixa aberta'));
  if r ->> 'quantity' is not null or r ->> 'unit' is not null or r ->> 'notes' <> 'caixa aberta' or r ->> 'expiration_date' is not null then
    raise exception 'FALHOU: registro de embalagem %', r;
  end if;
  perform public.rast_save_record(gen_random_uuid(), v_li_saco, 0, jsonb_build_object('product_name', 'Saco PE 5 kg', 'manufacturer_name', 'Outra Plast',
    'manufacturer_lot', 'OP-9', 'expiration_date', v_today + 365));
  perform public.rast_save_record(gen_random_uuid(), v_li_filme, 0, jsonb_build_object('product_name', 'Filme PVC', 'manufacturer_name', 'Filmes',
    'manufacturer_lot', 'FL-1'));
  select count(*) into v_cnt from public.rast_ingredient_records where production_lot_ingredient_id = v_li_saco;
  if v_cnt <> 2 then raise exception 'FALHOU: lotes da embalagem'; end if;
  ok := array_append(ok, 'T09 vários fabricantes e lotes da mesma embalagem; sem quantidade falsa (quantidade enviada é descartada)');
  begin
    insert into public.rast_ingredient_records (production_lot_ingredient_id, product_name, quantity, unit, created_by, updated_by)
      values (v_li_saco, 'direto', 1, 'un', v_lider1, v_lider1);
    raise exception 'FALHOU: gravação direta';
  exception when insufficient_privilege then null;
    when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;

  -- volta a 3 massadas: registros preservados, auditado
  select count(*) into v_cnt from public.rast_ingredient_records ir join public.rast_production_lot_ingredients li on li.id = ir.production_lot_ingredient_id
   where li.production_lot_id = v_lot;
  select version into v_ver from public.rast_production_lots where id = v_lot;
  r := public.rast_log_label_print(v_lot, 5, 'POR_MASSADA', array[1, 2, 3, 4, 5], 'NAVEGADOR');
  if r ->> 'status' <> 'SOLICITADA' or r ->> 'lot_number_snapshot' is null then raise exception 'FALHOU: registro da etiqueta'; end if;
  ok := array_append(ok, 'T27 etiqueta de massa em processo antes da finalização (registro como SOLICITADA, sem confirmar impressão física)');
  ok := array_append(ok, 'T31 identificação por massada registrada (1 a 5)');
  begin
    perform public.rast_log_label_print(v_lot, 1, 'POR_MASSADA', array[6], 'NAVEGADOR');
    raise exception 'FALHOU: massada inexistente';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_log_label_print(v_lot, 501, 'IDENTICAS', null, 'NAVEGADOR');
    raise exception 'FALHOU: limite de cópias';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, 'T29 várias etiquetas com limite seguro (até 500)');
  select version into v_ver from public.rast_production_lots where id = v_lot;
  r := public.rast_set_batch_count(v_lot, v_ver, 3);
  if not (r ->> 'labels_printed')::boolean then raise exception 'FALHOU: aviso de etiquetas impressas'; end if;
  if (select count(*) from public.rast_ingredient_records ir join public.rast_production_lot_ingredients li on li.id = ir.production_lot_ingredient_id
      where li.production_lot_id = v_lot) <> v_cnt
     or (select quantity from public.rast_ingredient_records where production_lot_ingredient_id = v_li_acucar) <> 12500 then
    raise exception 'FALHOU: registros alterados ao mudar massadas';
  end if;
  if (select count(*) from public.rast_audit_logs where production_lot_id = v_lot and action = 'MASSADAS_ALTERADAS') <> 2 then
    raise exception 'FALHOU: auditoria das massadas';
  end if;
  ok := array_append(ok, 'T14 alteração de massadas recalcula previsões, é auditada e avisa sobre etiquetas já impressas');
  ok := array_append(ok, 'T15 registros e quantidades preservados ao alterar massadas');

  -- concorrência: outra tela com versão antiga
  begin
    perform public.rast_set_batch_count(v_lot, v_ver, 4);
    raise exception 'FALHOU: concorrência';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  select version into v_ver from public.rast_production_lots where id = v_lot;
  begin
    perform public.rast_finalize_lot_v2(v_lot, v_ver, jsonb_build_object('produced_quantity_kg', 400, 'shelf_life_days', 30, 'batch_count', 5));
    raise exception 'FALHOU: massadas divergentes na finalização';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, 'T38 concorrência: versão antiga e massadas divergentes bloqueiam alteração e finalização');

  -- permissões: líder 2 não mexe no lote do líder 1; líder não grava etiqueta direto
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider2, 'role', 'authenticated')::text, true);
  begin
    perform public.rast_set_batch_count(v_lot, v_ver, 2);
    raise exception 'FALHOU: líder 2 alterou massadas';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.rast_label_prints (production_lot_id, lot_number_snapshot, copies, mode, method, requested_by, requested_by_name)
      values (v_lot, 'X', 1, 'IDENTICAS', 'NAVEGADOR', v_lider2, 'x');
    raise exception 'FALHOU: insert direto em etiquetas';
  exception when insufficient_privilege then null; end;
  begin
    perform public.rast_save_recipe_v2(v_receita, jsonb_build_object('name', 'Massa V12', 'yield_kg_per_batch', 1),
      jsonb_build_array(jsonb_build_object('ingredient_id', v_far, 'reference_quantity', 1, 'unit', 'kg')));
    raise exception 'FALHOU: líder editou receita';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.rast_ingredients (name, is_packaging) values ('Embalagem do líder', true);
    raise exception 'FALHOU: líder cadastrou embalagem';
  exception when insufficient_privilege then null; end;
  ok := array_append(ok, 'T39 permissões: líder não altera lote de outro, receitas, cadastros ou o registro de etiquetas');

  -- ===================== Finalização (líder 1) =====================
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider1, 'role', 'authenticated')::text, true);
  select version into v_ver from public.rast_production_lots where id = v_lot;
  begin
    perform public.rast_finalize_lot(v_lot, v_ver, 400, 'kg', null);
    raise exception 'FALHOU: finalização antiga aceita';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_finalize_lot_v2(v_lot, v_ver, jsonb_build_object('shelf_life_days', 30));
    raise exception 'FALHOU: sem quantidade produzida';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_finalize_lot_v2(v_lot, v_ver, jsonb_build_object('produced_quantity_kg', 0, 'shelf_life_days', 30));
    raise exception 'FALHOU: produção zero';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, 'T21 quantidade produzida obrigatória e maior que zero');
  begin
    perform public.rast_finalize_lot_v2(v_lot, v_ver, jsonb_build_object('produced_quantity_kg', 400));
    raise exception 'FALHOU: sem prazo';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_finalize_lot_v2(v_lot, v_ver, jsonb_build_object('produced_quantity_kg', 400, 'shelf_life_days', 45));
    raise exception 'FALHOU: prazo divergente sem justificativa';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_finalize_lot_v2(v_lot, v_ver, jsonb_build_object('produced_quantity_kg', 400, 'shelf_life_days', 30,
      'manufacturing_date', v_today + 1));
    raise exception 'FALHOU: fabricação futura';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  r := public.rast_finalize_lot_v2(v_lot, v_ver, jsonb_build_object('produced_quantity_kg', '401.5', 'shelf_life_days', 30, 'batch_count', 3,
    'manufacturing_date', v_today));
  select to_jsonb(l) into r from public.rast_production_lots l where id = v_lot;
  if r ->> 'status' <> 'CONCLUIDO' or (r ->> 'produced_quantity')::numeric <> 401.5 or r ->> 'produced_unit' <> 'kg'
     or (r ->> 'planned_production_kg')::numeric <> 405 or (r ->> 'theoretical_weight_kg')::numeric <> 395.1
     or not (r ->> 'theoretical_weight_complete')::boolean
     or (r ->> 'expiration_date')::date <> v_today + 30 or (r ->> 'shelf_life_days')::int <> 30
     or r ->> 'finalized_by' <> v_lider1::text or r ->> 'finalized_at' is null then
    raise exception 'FALHOU: dados da finalização %', r;
  end if;
  ok := array_append(ok, 'T23 validade = fabricação + prazo, gravada com responsável e data e hora');
  -- indicadores: rendimento por massada 133,833; diferença -3,5 kg; 99,14 %
  if round((r ->> 'produced_quantity')::numeric / (r ->> 'batch_count')::int, 3) <> 133.833
     or (r ->> 'produced_quantity')::numeric - (r ->> 'planned_production_kg')::numeric <> -3.5 then
    raise exception 'FALHOU: indicadores';
  end if;
  ok := array_append(ok, 'T22 rendimento por massada = produzido ÷ massadas');
  r := public.rast_finalize_lot_v2(v_lot, v_ver, jsonb_build_object('produced_quantity_kg', 1, 'shelf_life_days', 1));
  if not (r ->> 'already')::boolean or (select produced_quantity from public.rast_production_lots where id = v_lot) <> 401.5 then
    raise exception 'FALHOU: finalização não idempotente';
  end if;
  begin
    perform public.rast_set_batch_count(v_lot, v_ver + 1, 4);
    raise exception 'FALHOU: massadas após concluir';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_save_record(gen_random_uuid(), v_li_saco, 0, jsonb_build_object('product_name', 'Saco', 'manufacturer_name', 'P',
      'manufacturer_lot', 'L'));
    raise exception 'FALHOU: registro em concluído';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, 'T37 lote concluído bloqueado (massadas e registros); finalização idempotente');

  -- reimpressão: usa histórico, sem novo número
  select count(*) into v_cnt from public.rast_production_lots;
  r := public.rast_log_label_print(v_lot, 1, 'POR_MASSADA', array[2], 'PDF');
  if (select count(*) from public.rast_production_lots) <> v_cnt or r ->> 'lot_number_snapshot' <> (select lot_number from public.rast_production_lots where id = v_lot)
     or (select count(*) from public.rast_label_prints where production_lot_id = v_lot) <> 2 then
    raise exception 'FALHOU: reimpressão';
  end if;
  begin
    update public.rast_label_prints set copies = 2 where production_lot_id = v_lot;
    raise exception 'FALHOU: registro de etiqueta alterado';
  exception when insufficient_privilege then null;
    when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, 'T30 reimpressão registrada (lote, usuário, data e hora, quantidade, método) sem gerar novo número');

  -- pesquisa por lote de embalagem e por tipo
  select count(*), max(lot_number) into v_cnt, v_txt from public.rast_trace_search2(p_manufacturer_lot => 'saco-lote-777');
  if v_cnt <> 1 or v_txt <> (select lot_number from public.rast_production_lots where id = v_lot) then raise exception 'FALHOU: pesquisa embalagem'; end if;
  select count(*) into v_cnt from public.rast_trace_search2(p_item_type => 'EMBALAGEM', p_recipe => 'massa v12');
  if v_cnt <> 3 then raise exception 'FALHOU: filtro embalagem (%)', v_cnt; end if;
  select count(*) into v_cnt from public.rast_trace_search2(p_manufacturer => 'outra plast', p_limit => 1, p_offset => 0);
  if v_cnt <> 1 then raise exception 'FALHOU: pesquisa fabricante embalagem'; end if;
  ok := array_append(ok, 'T34 pesquisa por lote e fabricante de embalagem, receita e tipo de item');

  -- ===================== Administrador: correção, compatibilidade e cancelamento =====================
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  begin
    perform public.rast_correct_lot_v2(v_lot, jsonb_build_object('produced_quantity', 400, 'shelf_life_days', null), 'Ajuste de pesagem final');
    raise exception 'FALHOU: correção sem prazo';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  perform public.rast_correct_lot_v2(v_lot, jsonb_build_object('produced_quantity', 400, 'shelf_life_days', 31, 'manufacturing_date', v_today),
    'Ajuste de pesagem final');
  if (select expiration_date from public.rast_production_lots where id = v_lot) <> v_today + 31
     or (select produced_unit from public.rast_production_lots where id = v_lot) <> 'kg' then
    raise exception 'FALHOU: correção v2';
  end if;
  ok := array_append(ok, 'B06 correção administrativa recalcula validade e mantém histórico');

  -- lote antigo (regras V1): finalizado no formato anterior continua legível e corrigível sem prazo
  r := public.rast_create_lot(gen_random_uuid());
  v_lot_old := (r ->> 'id')::uuid;
  perform public.rast_set_lot_recipe(v_lot_old, v_receita_sem);
  perform set_config('rast.correction', 'on', true);
  execute 'reset role';
  update public.rast_production_lots set rules_version = 1, status = 'CONCLUIDO', finalized_at = now(), finalized_by = v_admin,
    finalized_by_name = 'V12 Admin', produced_quantity = 1500, produced_unit = 'un' where id = v_lot_old;
  perform set_config('rast.correction', 'off', true);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform public.rast_correct_lot_v2(v_lot_old, jsonb_build_object('produced_quantity', 1400, 'produced_unit', 'un'), 'Recontagem do lote antigo');
  select to_jsonb(l) into r from public.rast_production_lots l where id = v_lot_old;
  if r ->> 'produced_unit' <> 'un' or r ->> 'expiration_date' is not null or (r ->> 'batch_count')::int <> 1 then
    raise exception 'FALHOU: lote antigo %', r;
  end if;
  c := public.rast_lot_calc(v_lot_old);
  if c ->> 'planned_production_kg' is not null or (c ->> 'theoretical_weight_complete')::boolean then
    raise exception 'FALHOU: cálculo do lote antigo %', c;
  end if;
  ok := array_append(ok, 'T36 lotes antigos compatíveis (sem prazo, unidade original, sem previsão inventada; ovo sem peso unitário não converte)');

  -- etiqueta bloqueada para lote cancelado
  r := public.rast_create_lot(gen_random_uuid());
  v_lot_c := (r ->> 'id')::uuid;
  perform public.rast_set_lot_recipe(v_lot_c, v_receita);
  perform public.rast_cancel_lot(v_lot_c, 'Lote aberto por engano no teste');
  begin
    perform public.rast_log_label_print(v_lot_c, 1, 'IDENTICAS', null, 'NAVEGADOR');
    raise exception 'FALHOU: etiqueta de lote cancelado';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, 'B07 etiqueta bloqueada para lote cancelado');

  -- ===================== Validade: virada de mês, ano e bissexto =====================
  if rast_private.expiration_from('2026-12-11', 30) <> '2027-01-10' then raise exception 'FALHOU: exemplo do documento'; end if;
  if rast_private.expiration_from('2027-01-31', 30) <> '2027-03-02' or rast_private.expiration_from('2026-04-15', 20) <> '2026-05-05' then
    raise exception 'FALHOU: virada de mês';
  end if;
  ok := array_append(ok, 'T24 virada de mês (31/01/2027 + 30 = 02/03/2027)');
  if rast_private.expiration_from('2026-12-20', 15) <> '2027-01-04' then raise exception 'FALHOU: virada de ano'; end if;
  ok := array_append(ok, 'T25 virada de ano (11/12/2026 + 30 = 10/01/2027; 20/12/2026 + 15 = 04/01/2027)');
  if rast_private.expiration_from('2028-02-28', 1) <> '2028-02-29' or rast_private.expiration_from('2027-02-28', 1) <> '2027-03-01'
     or rast_private.expiration_from('2028-02-01', 30) <> '2028-03-02' then
    raise exception 'FALHOU: bissexto';
  end if;
  ok := array_append(ok, 'T26 ano bissexto (28/02/2028 + 1 = 29/02/2028; 2027 vai para 01/03)');

  execute 'reset role';
  select md5(string_agg(t || ':' || md5(coalesce(j::text, '')), ',' order by t)) into v_fp_after from (
    select schemaname || '.' || tablename t,
      ((xpath('/row/j/text()', query_to_xml(format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]'') j from %I.%I t', schemaname, tablename), false, true, '')))[1])::text j
    from pg_tables where schemaname in ('public', 'purezza_private') and tablename not like 'rast\_%') x;
  if v_fp_before <> v_fp_after then raise exception 'FALHOU: dados do ERP alterados'; end if;
  ok := array_append(ok, 'B08 ERP intocado');

  raise exception 'RAST_V12_OK (%): %', cardinality(ok), array_to_string(ok, ' | ');
end $test$;
