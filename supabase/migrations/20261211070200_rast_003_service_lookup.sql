-- Busca de conta existente no Auth por e-mail, usada apenas pela Edge Function rast-admin-users (service_role).
create or replace function public.rast_find_auth_user(p_email text)
returns uuid language sql stable security invoker set search_path = ''
as $$ select rast_private.find_auth_user(p_email) $$;
revoke execute on function public.rast_find_auth_user(text) from public, anon, authenticated;
grant execute on function public.rast_find_auth_user(text) to service_role;
