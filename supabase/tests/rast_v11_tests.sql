-- Testes do banco da Rastreabilidade V1.1 (aguardente, obrigatoriedade, reaproveitamento,
-- exclusão segura, pesquisa paginada, conflito exclusão x salvamento, permissões).
-- Tudo roda em uma transação SEMPRE desfeita no final: nenhum dado de teste fica gravado.
-- Resultado esperado: erro "RAST_V11_OK ..." listando os cenários aprovados.
do $test$
declare
  v_admin uuid := gen_random_uuid();
  v_lider1 uuid := gen_random_uuid();
  v_lider2 uuid := gen_random_uuid();
  v_inativo uuid := gen_random_uuid();
  v_ag uuid; v_far uuid; v_sobra uuid;
  v_receita uuid; v_receita_livre uuid;
  v_rcp1 jsonb; v_rcp2 jsonb; v_rcp3 jsonb;
  v_req1 uuid := gen_random_uuid(); v_req2 uuid := gen_random_uuid(); v_req3 uuid := gen_random_uuid();
  r jsonb;
  v_lot uuid; v_lot2 uuid; v_li_ag uuid; v_li_far uuid; v_li_ag2 uuid; v_li_far2 uuid;
  v_r1 uuid := gen_random_uuid(); v_r2 uuid := gen_random_uuid(); v_r3 uuid := gen_random_uuid(); v_r4 uuid := gen_random_uuid();
  v_r5 uuid := gen_random_uuid();
  v_ver int; v_cnt int; v_txt text; v_tot bigint; v_lots bigint;
  ok text[] := '{}';
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_fp_before text; v_fp_after text;
  v_far_data jsonb;
begin
  select md5(string_agg(t || ':' || md5(coalesce(j::text, '')), ',' order by t)) into v_fp_before from (
    select schemaname || '.' || tablename t,
      ((xpath('/row/j/text()', query_to_xml(format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]'') j from %I.%I t', schemaname, tablename), false, true, '')))[1])::text j
    from pg_tables where schemaname in ('public', 'purezza_private') and tablename not like 'rast\_%') x;

  insert into auth.users (id, email, aud, role) values
    (v_admin, 'v11.admin@rast.test', 'authenticated', 'authenticated'),
    (v_lider1, 'v11.lider1@rast.test', 'authenticated', 'authenticated'),
    (v_lider2, 'v11.lider2@rast.test', 'authenticated', 'authenticated'),
    (v_inativo, 'v11.inativo@rast.test', 'authenticated', 'authenticated');
  insert into public.rast_profiles (user_id, full_name, email, role, active) values
    (v_admin, 'V11 Admin', 'v11.admin@rast.test', 'ADMIN', true),
    (v_lider1, 'V11 Líder Um', 'v11.lider1@rast.test', 'LIDER', true),
    (v_lider2, 'V11 Líder Dois', 'v11.lider2@rast.test', 'LIDER', true),
    (v_inativo, 'V11 Inativo', 'v11.inativo@rast.test', 'LIDER', false);

  -- ===================== Administrador: cadastros e numeração =====================
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  insert into public.rast_ingredients (name, default_unit, kind) values ('Aguardente V11', 'L', 'AGUARDENTE') returning id into v_ag;
  insert into public.rast_ingredients (name, default_unit) values ('Farinha V11', 'kg') returning id into v_far;
  insert into public.rast_ingredients (name, default_unit) values ('Ingrediente nunca usado V11', 'g') returning id into v_sobra;
  begin
    insert into public.rast_ingredients (name, default_unit, tracking_requirements)
      values ('Dispensa V11', 'kg', '{"exempt": ["expiration_date"], "justification": "sem validade no rótulo"}');
    raise exception 'FALHOU: dispensa genérica aceita';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, 'B01 dispensas genéricas bloqueadas; somente a aguardente é diferenciada');

  r := public.rast_save_recipe(null, null, 'Receita V11', null, null, true, jsonb_build_array(
    jsonb_build_object('ingredient_id', v_far, 'reference_quantity', 100, 'unit', 'kg', 'required', true),
    jsonb_build_object('ingredient_id', v_ag, 'reference_quantity', 3, 'unit', 'L', 'required', true)));
  v_receita := (r ->> 'id')::uuid;
  r := public.rast_save_recipe(null, null, 'Receita livre V11', null, null, true, jsonb_build_array(
    jsonb_build_object('ingredient_id', v_far, 'reference_quantity', 1, 'unit', 'kg', 'required', true)));
  v_receita_livre := (r ->> 'id')::uuid;

  begin
    perform public.rast_update_spirit_settings('AG-', 0, 6, null);
    raise exception 'FALHOU: número zero aceito';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  r := public.rast_update_spirit_settings('AG-', 50, 6, 'início da homologação');
  if r ->> 'next_preview' <> 'AG-000050' then raise exception 'FALHOU: prévia %', r ->> 'next_preview'; end if;
  select count(*) into v_cnt from public.rast_audit_logs where entity_type = 'configuracao_aguardente' and performed_by = v_admin;
  if v_cnt <> 1 then raise exception 'FALHOU: auditoria da numeração'; end if;
  ok := array_append(ok, 'B02 numeração AG personalizável (prévia AG-000050) e auditada');

  -- ===================== Líder 1: recebimentos =====================
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider1, 'role', 'authenticated')::text, true);
  begin
    perform public.rast_create_spirit_receipt(v_req1, jsonb_build_object('product_name', 'Aguardente de cana', 'manufacturer_name', 'Alambique Bom',
      'supplier_name', 'Distribuidora São João', 'invoice_number', 'NF 123', 'received_date', v_today, 'quantity_liters', '200', 'barrel_id', 'TONEL 1'));
    raise exception 'FALHOU: ausência de dados sem justificativa aceita';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_create_spirit_receipt(v_req1, jsonb_build_object('product_name', 'Aguardente de cana', 'manufacturer_name', 'Alambique Bom',
      'supplier_name', 'Distribuidora São João', 'invoice_number', 'NF 123', 'received_date', v_today, 'quantity_liters', '200', 'barrel_id', 'TONEL 1',
      'missing_info_justification', 'Rótulo do tonel sem lote, fabricação e validade', 'release_status', 'LIBERADO'));
    raise exception 'FALHOU: líder liberou recebimento';
  exception when insufficient_privilege then null; end;
  begin
    perform public.rast_create_spirit_receipt(gen_random_uuid(), jsonb_build_object('product_name', 'A', 'manufacturer_name', 'B',
      'supplier_name', 'C', 'invoice_number', '1', 'received_date', v_today + 1, 'quantity_liters', '10', 'barrel_id', 'T',
      'missing_info_justification', 'sem dados no rótulo do tonel'));
    raise exception 'FALHOU: recebimento futuro aceito';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  v_rcp1 := public.rast_create_spirit_receipt(v_req1, jsonb_build_object('product_name', 'Aguardente de cana', 'manufacturer_name', 'Alambique Bom',
    'supplier_name', 'Distribuidora São João', 'invoice_number', 'NF 123', 'received_date', v_today, 'quantity_liters', '200', 'barrel_id', 'TONEL 1',
    'missing_info_justification', 'Rótulo do tonel sem lote, fabricação e validade'));
  if v_rcp1 ->> 'internal_lot' <> 'AG-000050' then raise exception 'FALHOU: número %', v_rcp1 ->> 'internal_lot'; end if;
  if v_rcp1 ->> 'release_status' <> 'PENDENTE' then raise exception 'FALHOU: situação inicial'; end if;
  if v_rcp1 ->> 'expiration_date' is not null or v_rcp1 ->> 'manufacturing_date' is not null then raise exception 'FALHOU: datas inventadas'; end if;
  if v_rcp1 ->> 'created_by_name' <> 'V11 Líder Um' then raise exception 'FALHOU: responsável'; end if;
  r := public.rast_create_spirit_receipt(v_req1, jsonb_build_object('product_name', 'x'));
  if r ->> 'id' <> v_rcp1 ->> 'id' or not (r ->> 'reused')::boolean then raise exception 'FALHOU: duplo clique'; end if;
  ok := array_append(ok, 'B03 recebimento AG-000050: obrigatórios, justificativa de ausência, data futura bloqueada, sem datas inventadas, duplo clique');

  -- ===================== Líder 2 (outro dispositivo): numeração sequencial =====================
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider2, 'role', 'authenticated')::text, true);
  v_rcp2 := public.rast_create_spirit_receipt(v_req2, jsonb_build_object('product_name', 'Aguardente de cana', 'manufacturer_name', 'Engenho Novo',
    'supplier_name', 'Comercial Ávila', 'invoice_number', '000777', 'received_date', v_today - 3, 'quantity_liters', '150.5', 'barrel_id', 'T-02',
    'manufacturer_lot', 'EN-01', 'manufacturing_date', v_today - 60, 'expiration_date', v_today + 700));
  if v_rcp2 ->> 'internal_lot' <> 'AG-000051' then raise exception 'FALHOU: segundo número %', v_rcp2 ->> 'internal_lot'; end if;
  begin
    perform public.rast_create_spirit_receipt(v_req1, jsonb_build_object('product_name', 'x'));
    raise exception 'FALHOU: pedido de outro usuário reaproveitado';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_update_spirit_receipt((v_rcp1 ->> 'id')::uuid, 1, v_rcp1, null);
    raise exception 'FALHOU: líder alterou recebimento de outro';
  exception when insufficient_privilege then null; end;
  ok := array_append(ok, 'B04 dois líderes: AG-000050 e AG-000051 sem repetição; um não altera o recebimento do outro');

  begin
    perform public.rast_set_spirit_release((v_rcp1 ->> 'id')::uuid, 'LIBERADO', null);
    raise exception 'FALHOU: líder liberou';
  exception when insufficient_privilege then null; end;

  -- ===================== Administrador: liberação e numeração =====================
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  begin
    perform public.rast_update_spirit_settings('AG-', 51, 6, null);
    raise exception 'FALHOU: retrocesso de numeração aceito';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  r := public.rast_set_spirit_release((v_rcp1 ->> 'id')::uuid, 'LIBERADO', null);
  if r ->> 'release_status' <> 'LIBERADO' or r ->> 'released_by_name' <> 'V11 Admin' then raise exception 'FALHOU: liberação'; end if;
  begin
    perform public.rast_set_spirit_release((v_rcp2 ->> 'id')::uuid, 'BLOQUEADO', '');
    raise exception 'FALHOU: bloqueio sem motivo';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  perform public.rast_set_spirit_release((v_rcp2 ->> 'id')::uuid, 'LIBERADO', null);
  v_rcp3 := public.rast_create_spirit_receipt(v_req3, jsonb_build_object('product_name', 'Aguardente', 'manufacturer_name', 'Alambique Bom',
    'supplier_name', 'Distribuidora Sao Joao', 'invoice_number', 'NF 999', 'received_date', v_today, 'quantity_liters', '50', 'barrel_id', 'T-03',
    'missing_info_justification', 'Sem informação de validade no rótulo', 'release_status', 'PENDENTE'));
  select count(*) into v_cnt from public.rast_audit_logs where entity_type = 'aguardente' and entity_id = v_rcp1 ->> 'id';
  if v_cnt < 2 then raise exception 'FALHOU: auditoria do recebimento (%)', v_cnt; end if;
  ok := array_append(ok, 'B05 liberação somente pelo Administrador, bloqueio exige motivo, retrocesso bloqueado, auditoria');

  -- ===================== Líder 1: lote com aguardente =====================
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider1, 'role', 'authenticated')::text, true);
  r := public.rast_create_lot(gen_random_uuid());
  v_lot := (r ->> 'id')::uuid;
  perform public.rast_set_lot_recipe(v_lot, v_receita);
  select id into v_li_ag from public.rast_production_lot_ingredients where production_lot_id = v_lot and ingredient_id = v_ag;
  select id into v_li_far from public.rast_production_lot_ingredients where production_lot_id = v_lot and ingredient_id = v_far;
  select ingredient_kind into v_txt from public.rast_production_lot_ingredients where id = v_li_ag;
  if v_txt <> 'AGUARDENTE' then raise exception 'FALHOU: tipo no lote'; end if;

  begin
    perform public.rast_save_record(v_r1, v_li_ag, 0, jsonb_build_object('product_name', 'Digitado', 'manufacturer_name', 'Digitado',
      'manufacturer_lot', 'X', 'expiration_date', v_today + 10, 'quantity', '2', 'unit', 'L'));
    raise exception 'FALHOU: aguardente sem lote interno aceita';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_save_record(v_r1, v_li_ag, 0, jsonb_build_object('spirit_receipt_id', v_rcp3 ->> 'id', 'quantity', '2', 'unit', 'L'));
    raise exception 'FALHOU: recebimento pendente aceito';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  r := public.rast_save_record(v_r1, v_li_ag, 0, jsonb_build_object('spirit_receipt_id', v_rcp1 ->> 'id', 'product_name', 'Ignorado',
    'manufacturer_name', 'Ignorado', 'expiration_date', v_today + 999, 'quantity', '2', 'unit', 'L'));
  if r ->> 'manufacturer_name' <> 'Alambique Bom' or r ->> 'internal_lot_snapshot' <> 'AG-000050'
     or r ->> 'supplier_name_snapshot' <> 'Distribuidora São João' or r ->> 'invoice_number_snapshot' <> 'NF 123'
     or r ->> 'expiration_date' is not null or r ->> 'manufacturing_date' is not null then
    raise exception 'FALHOU: dados do recebimento não carregados: %', r;
  end if;
  r := public.rast_save_record(v_r2, v_li_ag, 0, jsonb_build_object('spirit_receipt_id', v_rcp2 ->> 'id', 'quantity', '1.5', 'unit', 'L'));
  if r ->> 'manufacturer_lot' <> 'EN-01' then raise exception 'FALHOU: segundo lote interno'; end if;
  begin
    perform public.rast_save_record(v_r3, v_li_far, 0, jsonb_build_object('spirit_receipt_id', v_rcp1 ->> 'id', 'quantity', '1', 'unit', 'kg'));
    raise exception 'FALHOU: lote interno em ingrediente comum';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, 'B06 seleção do lote interno: pendente bloqueado, dados carregados do recebimento, dois lotes internos na mesma massada');

  -- dois fabricantes e dois lotes do mesmo fabricante na farinha
  v_far_data := jsonb_build_object('product_name', 'Farinha Tipo 1', 'manufacturer_name', 'Moinho A', 'manufacturer_lot', 'MA-1',
    'expiration_date', v_today + 90, 'quantity', '50', 'unit', 'kg');
  perform public.rast_save_record(v_r3, v_li_far, 0, v_far_data);
  perform public.rast_save_record(v_r4, v_li_far, 0, v_far_data || jsonb_build_object('manufacturer_lot', 'MA-2', 'quantity', '30'));
  perform public.rast_save_record(v_r5, v_li_far, 0, v_far_data || jsonb_build_object('manufacturer_name', 'Moinho B', 'manufacturer_lot', 'MB-7', 'quantity', '20'));
  select sum(quantity) into v_tot from public.rast_ingredient_records where production_lot_ingredient_id = v_li_far;
  if v_tot <> 100 then raise exception 'FALHOU: soma farinha %', v_tot; end if;
  ok := array_append(ok, 'B07 dois fabricantes e dois lotes do mesmo fabricante no mesmo ingrediente');

  -- conflito exclusão x salvamento atrasado
  perform public.rast_delete_record(v_r5);
  begin
    perform public.rast_save_record(v_r5, v_li_far, 0, v_far_data || jsonb_build_object('manufacturer_name', 'Moinho B', 'manufacturer_lot', 'MB-7', 'quantity', '20'));
    raise exception 'FALHOU: salvamento atrasado recriou registro excluído';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  select count(*) into v_cnt from public.rast_ingredient_records where id = v_r5;
  if v_cnt <> 0 then raise exception 'FALHOU: registro excluído voltou'; end if;
  perform public.rast_save_record(gen_random_uuid(), v_li_far, 0, v_far_data || jsonb_build_object('manufacturer_name', 'Moinho B', 'manufacturer_lot', 'MB-7', 'quantity', '20'));
  ok := array_append(ok, 'B08 exclusão x salvamento automático: registro excluído não é recriado por envio atrasado');

  -- Líder 2 não edita lote do Líder 1
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider2, 'role', 'authenticated')::text, true);
  begin
    perform public.rast_save_record(gen_random_uuid(), v_li_far, 0, v_far_data);
    raise exception 'FALHOU: líder 2 editou lote do líder 1';
  exception when insufficient_privilege then null; end;
  ok := array_append(ok, 'B09 permissões: líder não edita lote de outro líder');

  -- ===================== Bloqueio depois do uso impede finalizar =====================
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform public.rast_set_spirit_release((v_rcp2 ->> 'id')::uuid, 'BLOQUEADO', 'Análise sensorial reprovada');
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider1, 'role', 'authenticated')::text, true);
  select version into v_ver from public.rast_production_lots where id = v_lot;
  begin
    perform public.rast_finalize_lot_v2(v_lot, v_ver, '{}'::jsonb);
    raise exception 'FALHOU: finalizou com aguardente bloqueada';
  exception when raise_exception then
    if sqlerrm like 'FALHOU%' then raise; end if;
    if sqlerrm not like '%AG-000051%' then raise exception 'FALHOU: mensagem sem o lote interno: %', sqlerrm; end if;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform public.rast_set_spirit_release((v_rcp2 ->> 'id')::uuid, 'LIBERADO', 'Reanálise aprovada');
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider1, 'role', 'authenticated')::text, true);
  select version into v_ver from public.rast_production_lots where id = v_lot;
  r := public.rast_finalize_lot_v2(v_lot, v_ver, jsonb_build_object('produced_quantity_kg', 1500, 'shelf_life_days', 30, 'notes', null));
  if r ->> 'status' <> 'CONCLUIDO' then raise exception 'FALHOU: finalização'; end if;
  ok := array_append(ok, 'B10 recebimento bloqueado depois do uso impede finalizar; liberado de novo, finaliza');

  -- ===================== Reaproveitamento do último lote =====================
  r := public.rast_create_lot(gen_random_uuid());
  v_lot2 := (r ->> 'id')::uuid;
  r := public.rast_last_lot_sources(v_lot2);
  if r -> 'source' <> 'null'::jsonb then raise exception 'FALHOU: origem sem receita'; end if;
  perform public.rast_set_lot_recipe(v_lot2, v_receita);
  r := public.rast_last_lot_sources(v_lot2);
  if r -> 'source' ->> 'id' <> v_lot::text then raise exception 'FALHOU: lote de origem %', r -> 'source'; end if;
  select jsonb_array_length(i -> 'records') into v_cnt from jsonb_array_elements(r -> 'items') i where i ->> 'ingredient_id' = v_ag::text;
  if v_cnt <> 2 then raise exception 'FALHOU: aguardente reaproveitada %', v_cnt; end if;
  select count(*) into v_cnt from public.rast_ingredient_records ir join public.rast_production_lot_ingredients li on li.id = ir.production_lot_ingredient_id
    where li.production_lot_id = v_lot2;
  if v_cnt <> 0 then raise exception 'FALHOU: consumo registrado automaticamente'; end if;
  -- recebimento bloqueado aparece com motivo e não pode ser usado
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform public.rast_set_spirit_release((v_rcp2 ->> 'id')::uuid, 'BLOQUEADO', 'Bloqueio para teste');
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider1, 'role', 'authenticated')::text, true);
  r := public.rast_last_lot_sources(v_lot2);
  select count(*) into v_cnt from jsonb_array_elements(r -> 'items') i, jsonb_array_elements(i -> 'records') x
    where x ->> 'internal_lot' = 'AG-000051' and x ->> 'block_reason' like '%não está liberado%';
  if v_cnt <> 1 then raise exception 'FALHOU: motivo do bloqueio no reaproveitamento'; end if;
  ok := array_append(ok, 'B11 reaproveitamento: último lote concluído da mesma receita, sem registrar consumo, revalida liberação');

  -- ===================== Rastreabilidade =====================
  select count(*), max(total_lots) into v_tot, v_lots from public.rast_trace_search(p_spirit_lot => 'ag-000050');
  if v_tot <> 1 or v_lots <> 1 then raise exception 'FALHOU: pesquisa lote interno (%/%)', v_tot, v_lots; end if;
  select count(*) into v_tot from public.rast_trace_search(p_supplier => 'distribuidora sao joao');
  if v_tot <> 1 then raise exception 'FALHOU: pesquisa fornecedor sem acento (%)', v_tot; end if;
  select count(*) into v_tot from public.rast_trace_search(p_invoice => '777');
  if v_tot <> 1 then raise exception 'FALHOU: pesquisa nota fiscal (%)', v_tot; end if;
  select count(*) into v_tot from public.rast_trace_search(p_manufacturer => 'MOINHO');
  if v_tot <> 3 then raise exception 'FALHOU: pesquisa fabricante (%)', v_tot; end if;
  select count(*), max(total_rows) into v_tot, v_lots from public.rast_trace_search(p_manufacturer => 'moinho', p_limit => 2, p_offset => 0);
  if v_tot <> 2 or v_lots <> 3 then raise exception 'FALHOU: paginação página 1 (%/%)', v_tot, v_lots; end if;
  select count(*) into v_tot from public.rast_trace_search(p_manufacturer => 'moinho', p_limit => 2, p_offset => 2);
  if v_tot <> 1 then raise exception 'FALHOU: paginação página 2 (%)', v_tot; end if;
  select count(*) into v_tot from public.rast_trace_search(p_spirit_receipt_id => (v_rcp1 ->> 'id')::uuid);
  if v_tot <> 1 then raise exception 'FALHOU: lotes do recebimento'; end if;
  select count(*) into v_tot from public.rast_spirit_search(p_query => 'avila') s
    where (s.receipt ->> 'id')::uuid in ((v_rcp1 ->> 'id')::uuid, (v_rcp2 ->> 'id')::uuid, (v_rcp3 ->> 'id')::uuid);
  if v_tot <> 1 then raise exception 'FALHOU: lista de recebimentos sem acento'; end if;
  select count(*) into v_tot from public.rast_spirit_search(p_only_selectable => true) s
    where (s.receipt ->> 'id')::uuid in ((v_rcp1 ->> 'id')::uuid, (v_rcp2 ->> 'id')::uuid, (v_rcp3 ->> 'id')::uuid);
  if v_tot <> 1 then raise exception 'FALHOU: somente liberados selecionáveis (%)', v_tot; end if;
  ok := array_append(ok, 'B12 rastreabilidade por lote interno, fornecedor e nota fiscal, sem acento, paginada com total');

  -- ===================== Exclusão segura =====================
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider1, 'role', 'authenticated')::text, true);
  begin
    perform public.rast_delete_ingredient(v_sobra);
    raise exception 'FALHOU: líder excluiu ingrediente';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  begin
    perform public.rast_delete_ingredient(v_far);
    raise exception 'FALHOU: ingrediente em uso excluído';
  exception when raise_exception then
    if sqlerrm like 'FALHOU%' then raise; end if;
    if sqlerrm not like '%Inative%' then raise exception 'FALHOU: motivo do bloqueio: %', sqlerrm; end if;
  end;
  begin
    perform public.rast_delete_recipe(v_receita);
    raise exception 'FALHOU: receita usada excluída';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    delete from public.rast_ingredients where id = v_sobra;
    raise exception 'FALHOU: exclusão direta permitida';
  exception when insufficient_privilege then null; end;
  r := public.rast_delete_ingredient(v_sobra);
  if not (r ->> 'deleted')::boolean then raise exception 'FALHOU: exclusão de ingrediente livre'; end if;
  r := public.rast_delete_recipe(v_receita_livre);
  if not (r ->> 'deleted')::boolean then raise exception 'FALHOU: exclusão de receita livre'; end if;
  select count(*) into v_cnt from public.rast_audit_logs where entity_id in (v_sobra::text, v_receita_livre::text) and action like 'EXCLU%';
  if v_cnt < 2 then raise exception 'FALHOU: auditoria da exclusão (%)', v_cnt; end if;
  ok := array_append(ok, 'B13 exclusão segura: só cadastros nunca usados, com motivo do bloqueio e auditoria');

  -- ===================== Permissões =====================
  begin
    update public.rast_spirit_receipts set release_status = 'LIBERADO' where id = (v_rcp3 ->> 'id')::uuid;
    raise exception 'FALHOU: escrita direta em recebimentos';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims', json_build_object('sub', v_inativo, 'role', 'authenticated')::text, true);
  begin
    perform public.rast_create_spirit_receipt(gen_random_uuid(), '{}'::jsonb);
    raise exception 'FALHOU: inativo registrou recebimento';
  exception when insufficient_privilege then null; end;
  select count(*) into v_cnt from public.rast_spirit_receipts;
  if v_cnt <> 0 then raise exception 'FALHOU: inativo leu recebimentos'; end if;
  execute 'reset role';
  execute 'set local role anon';
  begin
    select count(*) into v_cnt from public.rast_spirit_receipts;
    raise exception 'FALHOU: anônimo leu recebimentos';
  exception when insufficient_privilege then null; end;
  begin
    perform public.rast_trace_search(p_supplier => 'x');
    raise exception 'FALHOU: anônimo pesquisou';
  exception when insufficient_privilege then null; end;
  execute 'reset role';
  ok := array_append(ok, 'B14 permissões: sem escrita direta, inativo e anônimo bloqueados');

  select md5(string_agg(t || ':' || md5(coalesce(j::text, '')), ',' order by t)) into v_fp_after from (
    select schemaname || '.' || tablename t,
      ((xpath('/row/j/text()', query_to_xml(format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]'') j from %I.%I t', schemaname, tablename), false, true, '')))[1])::text j
    from pg_tables where schemaname in ('public', 'purezza_private') and tablename not like 'rast\_%') x;
  if v_fp_before <> v_fp_after then raise exception 'FALHOU: dados do ERP alterados'; end if;
  ok := array_append(ok, 'B15 dados do ERP intactos');

  raise exception 'RAST_V11_OK (%): %', cardinality(ok), array_to_string(ok, ' | ');
end $test$;
