-- Testes do banco da Rastreabilidade.
-- Rodam dentro de uma única transação que é SEMPRE desfeita no final (raise exception),
-- então nenhum dado de teste fica gravado. Execute pelo SQL Editor do Supabase ou via MCP.
-- Resultado esperado: erro "RAST_TESTES_OK ..." listando os cenários aprovados.
do $test$
declare
  v_admin uuid := gen_random_uuid();
  v_lider1 uuid := gen_random_uuid();
  v_lider2 uuid := gen_random_uuid();
  v_inativo uuid := gen_random_uuid();
  v_semperfil uuid := gen_random_uuid();
  v_farinha uuid; v_agua uuid; v_sal uuid; v_oleo uuid;
  v_receita uuid; v_copia jsonb;
  r jsonb; r2 jsonb;
  v_lot uuid; v_lot2 uuid; v_lot3 uuid;
  v_li_farinha uuid; v_li_agua uuid; v_li_sal uuid; v_li_oleo uuid;
  v_rec1 uuid := gen_random_uuid(); v_rec2 uuid := gen_random_uuid(); v_rec3 uuid := gen_random_uuid();
  v_rec4 uuid := gen_random_uuid(); v_rec5 uuid := gen_random_uuid(); v_rec6 uuid := gen_random_uuid();
  v_req uuid := gen_random_uuid();
  v_ver int; v_num text; v_cnt int; v_sum numeric; v_txt text;
  ok text[] := '{}';
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_fp_before text; v_fp_after text;

begin
  -- Impressão digital do ERP (cenário 38)
  select md5(string_agg(t || ':' || md5(coalesce(j::text, '')), ',' order by t)) into v_fp_before from (
    select schemaname || '.' || tablename t,
      ((xpath('/row/j/text()', query_to_xml(format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]'') j from %I.%I t', schemaname, tablename), false, true, '')))[1])::text j
    from pg_tables where schemaname in ('public', 'purezza_private') and tablename not like 'rast\_%') x;

  -- Usuários de teste (existem só dentro desta transação)
  insert into auth.users (id, email, aud, role) values
    (v_admin, 'teste.admin@rast.test', 'authenticated', 'authenticated'),
    (v_lider1, 'teste.lider1@rast.test', 'authenticated', 'authenticated'),
    (v_lider2, 'teste.lider2@rast.test', 'authenticated', 'authenticated'),
    (v_inativo, 'teste.inativo@rast.test', 'authenticated', 'authenticated'),
    (v_semperfil, 'teste.semperfil@rast.test', 'authenticated', 'authenticated');
  insert into public.rast_profiles (user_id, full_name, email, role, active) values
    (v_admin, 'Teste Admin', 'teste.admin@rast.test', 'ADMIN', true),
    (v_lider1, 'Teste Líder Um', 'teste.lider1@rast.test', 'LIDER', true),
    (v_lider2, 'Teste Líder Dois', 'teste.lider2@rast.test', 'LIDER', true),
    (v_inativo, 'Teste Inativo', 'teste.inativo@rast.test', 'LIDER', false);
  ok := array_append(ok, '03 cadastro de usuário (perfil)');

  -- ===== como Administrador =====
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  insert into public.rast_ingredients (name, code, default_unit) values ('Farinha de trigo TESTE', 'T-FAR', 'kg') returning id into v_farinha;
  insert into public.rast_ingredients (name, default_unit) values ('Sal TESTE', 'kg') returning id into v_sal;
  insert into public.rast_ingredients (name, default_unit) values ('Óleo TESTE', 'L') returning id into v_oleo;
  -- V1.1: dispensas genéricas não são aceitas (somente a aguardente é diferenciada).
  begin
    insert into public.rast_ingredients (name, default_unit, tracking_requirements)
      values ('Água TESTE', 'L', '{"exempt": ["manufacturer", "manufacturer_lot", "expiration_date"], "justification": "Água da rede pública, sem lote comercial"}');
    raise exception 'FALHOU: dispensa genérica aceita';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  insert into public.rast_ingredients (name, default_unit) values ('Água TESTE', 'L') returning id into v_agua;
  update public.rast_ingredients set notes = 'editado' where id = v_sal;
  begin
    insert into public.rast_ingredients (name, default_unit) values ('  farinha   de TRIGO teste ', 'kg');
    raise exception 'FALHOU: nome duplicado aceito';
  exception when unique_violation then null; end;
  begin
    insert into public.rast_ingredients (name, default_unit, tracking_requirements) values ('Ing sem justificativa', 'kg', '{"exempt": ["manufacturer"]}');
    raise exception 'FALHOU: dispensa sem justificativa aceita';
  exception when check_violation then null;
    when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, '06 cadastro e edição de ingrediente (duplicidade e dispensa validadas)');

  r := public.rast_save_recipe(null, 'T-R1', 'Massa TESTE', 'desc', null, true, jsonb_build_array(
    jsonb_build_object('ingredient_id', v_farinha, 'reference_quantity', 100, 'unit', 'kg', 'required', true),
    jsonb_build_object('ingredient_id', v_agua, 'reference_quantity', 40, 'unit', 'L', 'required', true),
    jsonb_build_object('ingredient_id', v_sal, 'reference_quantity', 2, 'unit', 'kg', 'required', true),
    jsonb_build_object('ingredient_id', v_oleo, 'reference_quantity', null, 'unit', 'L', 'required', false)));
  v_receita := (r ->> 'id')::uuid;
  select count(*) into v_cnt from public.rast_recipe_ingredients where recipe_id = v_receita;
  if v_cnt <> 4 then raise exception 'FALHOU: receita com % ingredientes', v_cnt; end if;
  ok := array_append(ok, '07 cadastro de receita');

  v_copia := public.rast_duplicate_recipe(v_receita, 'Massa TESTE cópia');
  select count(*) into v_cnt from public.rast_recipe_ingredients where recipe_id = (v_copia ->> 'id')::uuid;
  if v_cnt <> 4 then raise exception 'FALHOU: cópia com % ingredientes', v_cnt; end if;
  ok := array_append(ok, '08 duplicação de receita');

  r := public.rast_update_settings('', 125, 6, 'teste');
  if r ->> 'next_preview' <> '000125' then raise exception 'FALHOU: prévia %', r ->> 'next_preview'; end if;
  ok := array_append(ok, '09 configuração da numeração inicial (prévia 000125)');

  -- ===== como Líder 1 =====
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider1, 'role', 'authenticated')::text, true);
  begin
    perform public.rast_update_settings('', 1, 6, null);
    raise exception 'FALHOU: líder alterou numeração';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.rast_ingredients (name, default_unit) values ('Ingrediente do líder', 'kg');
    raise exception 'FALHOU: líder cadastrou ingrediente';
  exception when insufficient_privilege then null; end;

  r := public.rast_create_lot(v_req);
  v_lot := (r ->> 'id')::uuid;
  if r ->> 'lot_number' <> '000125' then raise exception 'FALHOU: primeiro lote %', r ->> 'lot_number'; end if;
  ok := array_append(ok, '10 primeiro lote = 000125');
  r2 := public.rast_create_lot(v_req);
  if (r2 ->> 'id')::uuid <> v_lot or not (r2 ->> 'reused')::boolean then raise exception 'FALHOU: duplo clique criou outro lote'; end if;
  select count(*) into v_cnt from public.rast_production_lots where request_id = v_req;
  if v_cnt <> 1 then raise exception 'FALHOU: % lotes para a mesma requisição', v_cnt; end if;
  ok := array_append(ok, '12 duplo clique sem duplicação');

  if (select created_by from public.rast_production_lots where id = v_lot) <> v_lider1
     or (select status from public.rast_production_lots where id = v_lot) <> 'EM_ABERTO' then
    raise exception 'FALHOU: responsável/status';
  end if;

  begin
    perform public.rast_finalize_lot_v2(v_lot, 1, '{}'::jsonb);
    raise exception 'FALHOU: finalizou sem receita';
  exception when raise_exception then
    if sqlerrm like 'FALHOU%' then raise; end if;
  end;

  r := public.rast_set_lot_recipe(v_lot, v_receita);
  select count(*) into v_cnt from public.rast_production_lot_ingredients where production_lot_id = v_lot;
  if v_cnt <> 4 then raise exception 'FALHOU: lote carregou % ingredientes', v_cnt; end if;
  ok := array_append(ok, '13 carregamento automático da receita');
  select id into v_li_farinha from public.rast_production_lot_ingredients where production_lot_id = v_lot and ingredient_id = v_farinha;
  select id into v_li_agua from public.rast_production_lot_ingredients where production_lot_id = v_lot and ingredient_id = v_agua;
  select id into v_li_sal from public.rast_production_lot_ingredients where production_lot_id = v_lot and ingredient_id = v_sal;
  select id into v_li_oleo from public.rast_production_lot_ingredients where production_lot_id = v_lot and ingredient_id = v_oleo;

  -- acesso direto à tabela (fora das funções) é negado
  begin
    insert into public.rast_ingredient_records (production_lot_ingredient_id, product_name, quantity, unit, created_by)
    values (v_li_farinha, 'x', 1, 'kg', v_lider1);
    raise exception 'FALHOU: inserção direta aceita';
  exception when insufficient_privilege then null; end;
  begin
    update public.rast_production_lots set lot_number = '999' where id = v_lot;
    raise exception 'FALHOU: alteração direta do lote aceita';
  exception when insufficient_privilege then null; end;

  -- registros
  r := public.rast_save_record(v_rec1, v_li_farinha, 0, jsonb_build_object('product_name', 'Farinha Tipo 1', 'manufacturer_name', 'Fabricante A',
        'manufacturer_lot', 'FT001', 'manufacturing_date', v_today - 30, 'expiration_date', v_today + 90, 'quantity', '75', 'unit', 'kg'));
  ok := array_append(ok, '14 registro com um fabricante');
  r := public.rast_save_record(v_rec2, v_li_farinha, 0, jsonb_build_object('product_name', 'Farinha Tipo 1', 'manufacturer_name', 'Fabricante B',
        'manufacturer_lot', 'FT002', 'manufacturing_date', null, 'expiration_date', v_today + 60, 'quantity', '25.5', 'unit', 'kg'));
  ok := array_append(ok, '15 registro com dois fabricantes');
  ok := array_append(ok, '18 registro sem data de fabricação');
  r := public.rast_save_record(v_rec3, v_li_sal, 0, jsonb_build_object('product_name', 'Sal refinado', 'manufacturer_name', 'Fabricante A',
        'manufacturer_lot', 'S-01', 'expiration_date', v_today + 300, 'quantity', '1.250', 'unit', 'kg'));
  r := public.rast_save_record(v_rec4, v_li_sal, 0, jsonb_build_object('product_name', 'Sal refinado', 'manufacturer_name', 'Fabricante A',
        'manufacturer_lot', 'S-02', 'expiration_date', v_today + 200, 'quantity', '0.75', 'unit', 'kg'));
  ok := array_append(ok, '16 lotes diferentes do mesmo fabricante');
  select sum(quantity) into v_sum from public.rast_ingredient_records where production_lot_ingredient_id = v_li_farinha;
  if v_sum <> 100.5 then raise exception 'FALHOU: soma farinha %', v_sum; end if;
  select sum(quantity) into v_sum from public.rast_ingredient_records where production_lot_ingredient_id = v_li_sal;
  if v_sum <> 2 then raise exception 'FALHOU: soma sal %', v_sum; end if;
  ok := array_append(ok, '17 soma correta das quantidades');

  -- validações
  begin
    perform public.rast_save_record(gen_random_uuid(), v_li_farinha, 0, jsonb_build_object('product_name', 'Farinha', 'manufacturer_name', 'X',
        'manufacturer_lot', 'L1', 'quantity', '10', 'unit', 'kg'));
    raise exception 'FALHOU: aceitou sem validade';
  exception when raise_exception then
    if sqlerrm like 'FALHOU%' then raise; end if;
    if sqlerrm not like '%validade%' then raise exception 'FALHOU: mensagem %', sqlerrm; end if;
  end;
  ok := array_append(ok, '19 bloqueio de validade ausente');
  begin
    perform public.rast_save_record(gen_random_uuid(), v_li_farinha, 0, jsonb_build_object('product_name', 'Farinha', 'manufacturer_name', 'X',
        'manufacturer_lot', 'L1', 'expiration_date', v_today - 1, 'quantity', '10', 'unit', 'kg'));
    raise exception 'FALHOU: aceitou vencido';
  exception when raise_exception then
    if sqlerrm like 'FALHOU%' then raise; end if;
    if sqlerrm not like '%vencida%' then raise exception 'FALHOU: mensagem %', sqlerrm; end if;
  end;
  ok := array_append(ok, '20 bloqueio de ingrediente vencido');
  begin
    perform public.rast_save_record(gen_random_uuid(), v_li_farinha, 0, jsonb_build_object('product_name', 'Farinha', 'manufacturer_name', 'X',
        'manufacturer_lot', 'L1', 'expiration_date', v_today + 10, 'quantity', '0', 'unit', 'kg'));
    raise exception 'FALHOU: aceitou quantidade zero';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_save_record(gen_random_uuid(), v_li_farinha, 0, jsonb_build_object('product_name', 'Farinha', 'manufacturer_name', 'X',
        'manufacturer_lot', 'L1', 'expiration_date', v_today + 10, 'quantity', '-3', 'unit', 'kg'));
    raise exception 'FALHOU: aceitou quantidade negativa';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, '21 bloqueio de quantidade inválida');
  begin
    perform public.rast_save_record(gen_random_uuid(), v_li_farinha, 0, jsonb_build_object('product_name', 'Farinha', 'manufacturer_name', 'X',
        'manufacturer_lot', 'L1', 'manufacturing_date', v_today + 1, 'expiration_date', v_today + 10, 'quantity', '1', 'unit', 'kg'));
    raise exception 'FALHOU: aceitou fabricação futura';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_save_record(gen_random_uuid(), v_li_farinha, 0, jsonb_build_object('product_name', 'Farinha', 'manufacturer_name', 'X',
        'manufacturer_lot', 'L1', 'manufacturing_date', v_today - 5, 'expiration_date', v_today - 6, 'quantity', '1', 'unit', 'kg'));
    raise exception 'FALHOU: aceitou validade antes da fabricação';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_save_record(gen_random_uuid(), v_li_farinha, 0, jsonb_build_object('product_name', 'Farinha', 'manufacturer_name', '',
        'manufacturer_lot', 'L1', 'expiration_date', v_today + 10, 'quantity', '1', 'unit', 'kg'));
    raise exception 'FALHOU: aceitou sem fabricante';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, '15b validações de fabricação futura, validade x fabricação e fabricante obrigatório');

  -- conflito de versão
  r := public.rast_save_record(v_rec1, v_li_farinha, 1, jsonb_build_object('product_name', 'Farinha Tipo 1', 'manufacturer_name', 'Fabricante A',
        'manufacturer_lot', 'FT001', 'manufacturing_date', v_today - 30, 'expiration_date', v_today + 90, 'quantity', '75', 'unit', 'kg'));
  begin
    perform public.rast_save_record(v_rec1, v_li_farinha, 1, jsonb_build_object('product_name', 'Farinha Tipo 1', 'manufacturer_name', 'Fabricante A',
        'manufacturer_lot', 'FT001', 'expiration_date', v_today + 90, 'quantity', '70', 'unit', 'kg'));
    raise exception 'FALHOU: conflito de versão não detectado';
  exception when raise_exception then
    if sqlerrm like 'FALHOU%' then raise; end if;
  end;
  ok := array_append(ok, '22 salvamento progressivo com controle de versão');

  -- líder 2 não edita lote do líder 1
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider2, 'role', 'authenticated')::text, true);
  begin
    perform public.rast_delete_record(v_rec1);
    raise exception 'FALHOU: líder 2 editou lote do líder 1';
  exception when insufficient_privilege then null; end;
  -- líder 2 cria seu próprio lote em seguida: número seguinte, sem repetição
  r := public.rast_create_lot(gen_random_uuid());
  v_lot2 := (r ->> 'id')::uuid;
  if r ->> 'lot_number' <> '000126' then raise exception 'FALHOU: segundo lote %', r ->> 'lot_number'; end if;
  ok := array_append(ok, '11 dois líderes: números distintos e sequenciais (a trava de linha serializa a geração)');

  -- de volta ao líder 1
  perform set_config('request.jwt.claims', json_build_object('sub', v_lider1, 'role', 'authenticated')::text, true);
  select count(*) into v_cnt from public.rast_production_lots where id = v_lot and status = 'EM_ABERTO';
  if v_cnt <> 1 then raise exception 'FALHOU: lote em aberto não encontrado'; end if;
  ok := array_append(ok, '23 retomada: lote em aberto e registros permanecem no servidor');

  select version into v_ver from public.rast_production_lots where id = v_lot;
  begin
    perform public.rast_finalize_lot_v2(v_lot, v_ver, '{}'::jsonb);
    raise exception 'FALHOU: finalizou incompleto';
  exception when raise_exception then
    if sqlerrm like 'FALHOU%' then raise; end if;
    if sqlerrm not like '%Água TESTE%' then raise exception 'FALHOU: pendência não citada: %', sqlerrm; end if;
  end;
  ok := array_append(ok, '25 bloqueio de finalização incompleta');

  -- V1.1: todos os ingredientes comuns exigem fabricante, lote e validade
  begin
    perform public.rast_save_record(v_rec5, v_li_agua, 0, jsonb_build_object('product_name', 'Rede pública de abastecimento', 'quantity', '40', 'unit', 'L'));
    raise exception 'FALHOU: registro sem fabricante/lote/validade aceito';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  r := public.rast_save_record(v_rec5, v_li_agua, 0, jsonb_build_object('product_name', 'Água mineral TESTE', 'manufacturer_name', 'Fonte X',
    'manufacturer_lot', 'AG1', 'expiration_date', v_today + 30, 'quantity', '40', 'unit', 'L'));
  ok := array_append(ok, '14b ingredientes comuns sem dispensa: produto, fabricante, lote, validade e quantidade obrigatórios');

  -- versão desatualizada impede finalizar
  begin
    perform public.rast_finalize_lot_v2(v_lot, v_ver, '{}'::jsonb);
    raise exception 'FALHOU: finalizou com versão antiga';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  select version into v_ver from public.rast_production_lots where id = v_lot;
  r := public.rast_finalize_lot_v2(v_lot, v_ver, jsonb_build_object('produced_quantity_kg', 1500, 'shelf_life_days', 30, 'notes', 'teste'));
  r2 := public.rast_finalize_lot_v2(v_lot, v_ver, jsonb_build_object('produced_quantity_kg', 1500, 'shelf_life_days', 30, 'notes', 'teste'));
  if not (r2 ->> 'already')::boolean then raise exception 'FALHOU: finalização não idempotente'; end if;
  if (select status from public.rast_production_lots where id = v_lot) <> 'CONCLUIDO'
     or (select finalized_by from public.rast_production_lots where id = v_lot) <> v_lider1 then
    raise exception 'FALHOU: status após finalizar';
  end if;
  ok := array_append(ok, '26 finalização correta e idempotente');

  begin
    perform public.rast_save_record(v_rec1, v_li_farinha, 2, jsonb_build_object('product_name', 'Farinha Tipo 1', 'manufacturer_name', 'Fabricante A',
        'manufacturer_lot', 'FT001', 'expiration_date', v_today + 90, 'quantity', '70', 'unit', 'kg'));
    raise exception 'FALHOU: editou concluído';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin
    perform public.rast_correct_record(v_rec1, v_li_farinha, '{}'::jsonb, 'líder tentando corrigir');
    raise exception 'FALHOU: líder corrigiu';
  exception when insufficient_privilege then null; end;
  ok := array_append(ok, '28 bloqueio de edição direta de lote concluído');

  -- ===== Administrador: receita alterada não muda lote antigo; correção; cancelamento =====
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform public.rast_save_recipe(v_receita, 'T-R1', 'Massa TESTE v2', null, null, true, jsonb_build_array(
    jsonb_build_object('ingredient_id', v_farinha, 'reference_quantity', 120, 'unit', 'kg', 'required', true)));
  select count(*) into v_cnt from public.rast_production_lot_ingredients where production_lot_id = v_lot;
  select reference_quantity into v_sum from public.rast_production_lot_ingredients where id = v_li_farinha;
  if v_cnt <> 4 or v_sum <> 100 or (select recipe_name_snapshot from public.rast_production_lots where id = v_lot) <> 'Massa TESTE' then
    raise exception 'FALHOU: histórico da receita alterado';
  end if;
  ok := array_append(ok, '27 preservação da receita histórica após edição do cadastro');

  begin
    perform public.rast_correct_record(v_rec1, v_li_farinha, jsonb_build_object('product_name', 'Farinha Tipo 1', 'manufacturer_name', 'Fabricante A',
        'manufacturer_lot', 'FT001-A', 'expiration_date', v_today + 90, 'quantity', '75', 'unit', 'kg'), 'curta');
    raise exception 'FALHOU: correção sem justificativa';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  r := public.rast_correct_record(v_rec1, v_li_farinha, jsonb_build_object('product_name', 'Farinha Tipo 1', 'manufacturer_name', 'Fabricante A',
        'manufacturer_lot', 'FT001-A', 'manufacturing_date', v_today - 30, 'expiration_date', v_today + 90, 'quantity', '75', 'unit', 'kg'),
        'Lote do fabricante digitado errado na etiqueta');
  select count(*) into v_cnt from public.rast_audit_logs where production_lot_id = v_lot and action = 'CORRECAO'
    and previous_data ->> 'manufacturer_lot' = 'FT001' and new_data ->> 'manufacturer_lot' = 'FT001-A' and performed_by = v_admin and reason is not null;
  if v_cnt <> 1 or (select correction_count from public.rast_production_lots where id = v_lot) <> 1 then
    raise exception 'FALHOU: auditoria da correção';
  end if;
  begin
    delete from public.rast_audit_logs where production_lot_id = v_lot;
    raise exception 'FALHOU: auditoria apagada';
  exception when insufficient_privilege then null; end;
  ok := array_append(ok, '29 correção administrativa auditada (valor anterior, novo, usuário, data e motivo)');

  begin
    perform public.rast_cancel_lot(v_lot2, 'curto');
    raise exception 'FALHOU: cancelou sem justificativa';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  r := public.rast_cancel_lot(v_lot2, 'Lote aberto por engano durante o turno');
  if (select status from public.rast_production_lots where id = v_lot2) <> 'CANCELADO' then raise exception 'FALHOU: cancelamento'; end if;
  r := public.rast_create_lot(gen_random_uuid());
  v_lot3 := (r ->> 'id')::uuid;
  if r ->> 'lot_number' <> '000127' then raise exception 'FALHOU: número cancelado reutilizado (%).', r ->> 'lot_number'; end if;
  begin
    perform public.rast_update_settings('', 126, 6, 'retrocesso');
    raise exception 'FALHOU: retrocesso aceito';
  exception when raise_exception then if sqlerrm like 'FALHOU%' then raise; end if; end;
  ok := array_append(ok, '30 cancelamento com justificativa, sem reutilizar número e sem retrocesso da sequência');

  -- ===== consultas =====
  select count(*) into v_cnt from public.rast_production_lots where lot_number ilike '%0125%';
  if v_cnt <> 1 then raise exception 'FALHOU: pesquisa por lote produzido'; end if;
  ok := array_append(ok, '31 pesquisa por lote produzido');
  select count(distinct lot_id) into v_cnt from public.rast_trace_material(null, null, 'fabricante b', 'ft002', null, null);
  if v_cnt <> 1 then raise exception 'FALHOU: pesquisa por lote de matéria-prima (%)', v_cnt; end if;
  select count(distinct lot_id) into v_cnt from public.rast_trace_material(null, null, 'fabricante z', 'ft002', null, null);
  if v_cnt <> 0 then raise exception 'FALHOU: filtro combinado de fabricante'; end if;
  ok := array_append(ok, '32 pesquisa por lote de matéria-prima (fabricante + lote)');
  select count(distinct lot_id) into v_cnt from public.rast_trace_material(null, null, 'Fabricante A', null, v_today, v_today);
  if v_cnt <> 1 then raise exception 'FALHOU: lotes afetados (%)', v_cnt; end if;
  ok := array_append(ok, '33 todos os lotes afetados por uma matéria-prima');

  -- ===== bloqueios de acesso =====
  perform set_config('request.jwt.claims', json_build_object('sub', v_inativo, 'role', 'authenticated')::text, true);
  select count(*) into v_cnt from public.rast_production_lots;
  if v_cnt <> 0 then raise exception 'FALHOU: inativo leu lotes'; end if;
  begin
    perform public.rast_create_lot(gen_random_uuid());
    raise exception 'FALHOU: inativo criou lote';
  exception when insufficient_privilege then null; end;
  ok := array_append(ok, '04 usuário inativo sem acesso');

  perform set_config('request.jwt.claims', json_build_object('sub', v_semperfil, 'role', 'authenticated')::text, true);
  select count(*) into v_cnt from public.rast_ingredients;
  if v_cnt <> 0 then raise exception 'FALHOU: usuário sem perfil leu ingredientes'; end if;
  begin
    perform public.rast_create_lot(gen_random_uuid());
    raise exception 'FALHOU: sem perfil criou lote';
  exception when insufficient_privilege then null; end;
  ok := array_append(ok, '05 usuário do Auth sem perfil de rastreabilidade bloqueado');

  execute 'reset role';
  execute 'set local role anon';
  begin
    select count(*) into v_cnt from public.rast_production_lots;
    raise exception 'FALHOU: anon leu lotes';
  exception when insufficient_privilege then null; end;
  begin
    perform public.rast_create_lot(gen_random_uuid());
    raise exception 'FALHOU: anon executou função';
  exception when insufficient_privilege then null; end;
  begin
    perform rast_private.create_lot(gen_random_uuid());
    raise exception 'FALHOU: anon executou função privada';
  exception when insufficient_privilege then null; end;
  ok := array_append(ok, '37 acesso direto não autorizado à API (anon) negado');
  execute 'reset role';

  select md5(string_agg(t || ':' || md5(coalesce(j::text, '')), ',' order by t)) into v_fp_after from (
    select schemaname || '.' || tablename t,
      ((xpath('/row/j/text()', query_to_xml(format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]'') j from %I.%I t', schemaname, tablename), false, true, '')))[1])::text j
    from pg_tables where schemaname in ('public', 'purezza_private') and tablename not like 'rast\_%') x;
  if v_fp_before <> v_fp_after then raise exception 'FALHOU: dados do ERP mudaram'; end if;
  ok := array_append(ok, '38 dados do ERP intactos durante os testes');

  raise exception 'RAST_TESTES_OK (%): %', cardinality(ok), array_to_string(ok, ' | ');
end
$test$;
