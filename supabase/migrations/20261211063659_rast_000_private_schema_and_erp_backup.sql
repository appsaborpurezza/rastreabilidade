-- Rastreabilidade: schema privado (não exposto pela API) e backup lógico do ERP
-- antes de qualquer intervenção. Somente cria objetos novos; nada do ERP é alterado.
create schema if not exists rast_private;
revoke all on schema rast_private from public, anon, authenticated;

create table if not exists rast_private.erp_backups (
  id bigint generated always as identity primary key,
  taken_at timestamptz not null default now(),
  label text not null,
  table_name text not null,
  row_count integer not null,
  md5 text not null,
  data jsonb not null
);
revoke all on rast_private.erp_backups from public, anon, authenticated;

insert into rast_private.erp_backups(label, table_name, row_count, md5, data)
select 'antes_rastreabilidade_v1', s||'.'||n, jsonb_array_length(j), md5(j::text), j
from (
  select schemaname s, tablename n,
    ((xpath('/row/j/text()', query_to_xml(format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]'') j from %I.%I t', schemaname, tablename), false, true, '')))[1])::text::jsonb j
  from pg_tables where schemaname in ('public','purezza_private')
) x;
