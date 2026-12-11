-- Ativar/inativar receita sem regravar a lista de ingredientes.
create or replace function rast_private.set_recipe_active(p_id uuid, p_active boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare r public.rast_recipes;
begin
  perform rast_private.require_member(true);
  update public.rast_recipes set active = p_active where id = p_id returning * into r;
  if not found then
    raise exception using errcode = 'P0001', hint = 'NAO_ENCONTRADO', message = 'Receita não encontrada.';
  end if;
  return to_jsonb(r);
end $$;
create or replace function public.rast_set_recipe_active(p_id uuid, p_active boolean)
returns jsonb language sql security invoker set search_path = ''
as $$ select rast_private.set_recipe_active(p_id, p_active) $$;
revoke execute on function rast_private.set_recipe_active(uuid, boolean) from public, anon;
revoke execute on function public.rast_set_recipe_active(uuid, boolean) from public, anon;
grant execute on function rast_private.set_recipe_active(uuid, boolean) to authenticated;
grant execute on function public.rast_set_recipe_active(uuid, boolean) to authenticated;
