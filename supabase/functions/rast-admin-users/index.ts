// Sabor Purezza | Rastreabilidade — cadastro administrativo de usuários.
// Roda no servidor do Supabase. A chave service_role vem do ambiente da função e nunca vai ao navegador.
// Somente um Administrador ativo da Rastreabilidade pode chamar.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

function tempPassword(): string {
  // 12 caracteres sem ambiguidade (sem 0/O, 1/l/I), com letra maiúscula, minúscula e número.
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnpqrstuvwxyz";
  const digits = "23456789";
  const all = upper + lower + digits;
  const bytes = new Uint32Array(12);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b, i) => {
    const set = i === 0 ? upper : i === 1 ? lower : i === 2 ? digits : all;
    return set[b % set.length];
  });
  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "Método não permitido." });

  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return json(401, { error: "Sessão expirada. Entre novamente." });

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // Quem está chamando?
  const { data: caller, error: callerErr } = await admin.auth.getUser(token);
  if (callerErr || !caller?.user) return json(401, { error: "Sessão expirada. Entre novamente." });
  const { data: me } = await admin
    .from("rast_profiles")
    .select("user_id, role, active")
    .eq("user_id", caller.user.id)
    .maybeSingle();
  if (!me || !me.active || me.role !== "ADMIN") {
    return json(403, { error: "Somente o Administrador pode gerenciar usuários." });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Requisição inválida." });
  }
  const action = String(body.action ?? "");

  if (action === "create") {
    const email = String(body.email ?? "").trim().toLowerCase();
    const fullName = String(body.full_name ?? "").trim();
    const role = String(body.role ?? "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(400, { error: "Informe um e-mail válido." });
    if (fullName.length < 3) return json(400, { error: "Informe o nome completo." });
    if (role !== "ADMIN" && role !== "LIDER") return json(400, { error: "Perfil inválido." });

    const { data: existingId, error: findErr } = await admin.rpc("rast_find_auth_user", { p_email: email });
    if (findErr) return json(500, { error: "Não foi possível verificar o e-mail." });

    let userId = existingId as string | null;
    let password: string | null = null;
    if (userId) {
      const { data: prof } = await admin.from("rast_profiles").select("user_id").eq("user_id", userId).maybeSingle();
      if (prof) return json(409, { error: "Este e-mail já tem acesso à Rastreabilidade." });
    } else {
      password = tempPassword();
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });
      if (createErr || !created?.user) return json(400, { error: "Não foi possível criar a conta: " + (createErr?.message ?? "erro") });
      userId = created.user.id;
    }

    const { error: insErr } = await admin.from("rast_profiles").insert({
      user_id: userId,
      full_name: fullName,
      email,
      role,
      active: true,
      must_change_password: password !== null,
      created_by: caller.user.id,
    });
    if (insErr) return json(500, { error: "Conta criada, mas o perfil não foi gravado. Tente novamente." });
    await admin.from("rast_audit_logs").insert({
      entity_type: "usuario",
      entity_id: userId,
      action: "CRIADO",
      new_data: { full_name: fullName, role, existing_account: password === null },
      performed_by: caller.user.id,
    });
    return json(200, { user_id: userId, temporary_password: password, existing_account: password === null });
  }

  if (action === "reset_password") {
    const userId = String(body.user_id ?? "");
    const { data: prof } = await admin.from("rast_profiles").select("user_id").eq("user_id", userId).maybeSingle();
    if (!prof) return json(404, { error: "Usuário não encontrado." });
    const password = tempPassword();
    const { error: updErr } = await admin.auth.admin.updateUserById(userId, { password });
    if (updErr) return json(400, { error: "Não foi possível redefinir a senha." });
    await admin.from("rast_profiles").update({ must_change_password: true, updated_at: new Date().toISOString(), updated_by: caller.user.id }).eq("user_id", userId);
    await admin.from("rast_audit_logs").insert({
      entity_type: "usuario",
      entity_id: userId,
      action: "SENHA_TEMPORARIA",
      performed_by: caller.user.id,
    });
    return json(200, { temporary_password: password });
  }

  return json(400, { error: "Ação desconhecida." });
});
