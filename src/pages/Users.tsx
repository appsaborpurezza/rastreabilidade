import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Copy, KeyRound, Pencil, UserPlus } from 'lucide-react';
import { createUser, listProfiles, resetUserPassword, updateProfile } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateBR } from '../lib/format';
import { ROLE_LABEL, type Profile, type Role } from '../lib/types';
import { useAuth } from '../auth/AuthProvider';
import { Alert, Field, Loading, Modal, useToast } from '../components/ui';

const schema = z.object({
  full_name: z.string().trim().min(3, 'Informe o nome completo.').max(120),
  email: z.string().trim().email('E-mail inválido.'),
  role: z.enum(['ADMIN', 'LIDER']),
  active: z.boolean(),
});
type FormData = z.infer<typeof schema>;

function TempPassword({ email, password, onClose }: { email: string; password: string; onClose: () => void }) {
  const toast = useToast();
  return (
    <Modal title="Senha temporária" onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>Concluir</button>}>
      <p>Entregue esta senha pessoalmente para <strong>{email}</strong>. Ela aparece só agora. No primeiro acesso, o sistema pede para criar uma senha pessoal.</p>
      <div className="password-box" data-testid="temp-password">{password}</div>
      <button className="btn" onClick={() => navigator.clipboard?.writeText(password).then(() => toast('Senha copiada.'))}><Copy size={18} /> Copiar senha</button>
    </Modal>
  );
}

function UserForm({ user, onClose, onSaved }: { user: Profile | null; onClose: () => void; onSaved: (temp?: { email: string; password: string }) => void }) {
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { full_name: user?.full_name ?? '', email: user?.email ?? '', role: user?.role ?? 'LIDER', active: user?.active ?? true },
  });
  const submit = handleSubmit(async (d) => {
    setError(null);
    try {
      if (user) {
        await updateProfile(user.user_id, d.full_name, d.role, d.active);
        onSaved();
      } else {
        const res = await createUser(d.full_name, d.email.toLowerCase(), d.role);
        onSaved(res.temporary_password ? { email: d.email, password: res.temporary_password } : undefined);
      }
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  return (
    <Modal title={user ? 'Editar usuário' : 'Novo usuário'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn btn-primary" onClick={submit} disabled={formState.isSubmitting}>{formState.isSubmitting ? 'Salvando…' : 'Salvar'}</button></>}>
      <form className="stack" onSubmit={submit} noValidate>
        <Field label="Nome completo" required htmlFor="u-name" error={formState.errors.full_name?.message}><input id="u-name" className="input" {...register('full_name')} /></Field>
        <Field label="E-mail" required htmlFor="u-email" error={formState.errors.email?.message} hint={user ? 'O e-mail não pode ser alterado aqui.' : 'Se o e-mail já tiver conta no Supabase (ERP), ela só recebe o acesso à Rastreabilidade.'}>
          <input id="u-email" className="input" type="email" disabled={!!user} {...register('email')} />
        </Field>
        <div className="grid grid-2">
          <Field label="Perfil" required htmlFor="u-role">
            <select id="u-role" className="select" {...register('role')}>
              <option value="LIDER">Líder</option>
              <option value="ADMIN">Administrador</option>
            </select>
          </Field>
          {user && <Field label="Situação" htmlFor="u-active"><label className="check"><input id="u-active" type="checkbox" {...register('active')} /> Ativo</label></Field>}
        </div>
        {error && <Alert kind="error">{error}</Alert>}
      </form>
    </Modal>
  );
}

export default function UsersPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { profile } = useAuth();
  const q = useQuery({ queryKey: ['profiles'], queryFn: listProfiles });
  const [editing, setEditing] = useState<Profile | null | 'new'>(null);
  const [temp, setTemp] = useState<{ email: string; password: string } | null>(null);
  const [resetting, setResetting] = useState<Profile | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);

  const doReset = async () => {
    if (!resetting) return;
    setResetError(null);
    try {
      const r = await resetUserPassword(resetting.user_id);
      setTemp({ email: resetting.email, password: r.temporary_password! });
      setResetting(null);
      qc.invalidateQueries({ queryKey: ['profiles'] });
    } catch (e) {
      setResetError(errorMessage(e));
    }
  };

  return (
    <div className="page stack">
      <div className="page-head">
        <h1>Usuários</h1>
        <button className="btn btn-primary" onClick={() => setEditing('new')}><UserPlus size={18} /> Novo usuário</button>
      </div>
      <Alert kind="info">Somente quem tem perfil aqui acessa a Rastreabilidade. O perfil do ERP não dá acesso automático.</Alert>
      {q.isLoading && <Loading />}
      {q.error && <Alert kind="error">{errorMessage(q.error)}</Alert>}
      {q.data && (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Situação</th><th>Desde</th><th></th></tr></thead>
            <tbody>
              {q.data.map((u) => (
                <tr key={u.user_id}>
                  <td data-label="Nome"><strong>{u.full_name}</strong>{u.user_id === profile?.user_id && <span className="muted small"> (você)</span>}</td>
                  <td data-label="E-mail">{u.email}</td>
                  <td data-label="Perfil">{ROLE_LABEL[u.role as Role]}</td>
                  <td data-label="Situação">
                    {u.active ? <span className="badge badge-done">Ativo</span> : <span className="badge badge-cancel">Inativo</span>}
                    {u.must_change_password && <span className="badge badge-warn" style={{ marginLeft: 4 }}>Senha temporária</span>}
                  </td>
                  <td data-label="Desde">{formatDateBR(u.created_at.slice(0, 10))}</td>
                  <td className="actions nowrap">
                    <button className="btn btn-ghost" onClick={() => setEditing(u)}><Pencil size={16} /> Editar</button>
                    {u.user_id !== profile?.user_id && <button className="btn btn-ghost" onClick={() => setResetting(u)}><KeyRound size={16} /> Nova senha</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <UserForm
          user={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(t) => {
            setEditing(null);
            qc.invalidateQueries({ queryKey: ['profiles'] });
            qc.invalidateQueries({ queryKey: ['responsibles'] });
            if (t) setTemp(t);
            else toast('Usuário salvo.');
          }}
        />
      )}
      {resetting && (
        <Modal title="Gerar nova senha temporária?" onClose={() => setResetting(null)} footer={<><button className="btn" onClick={() => setResetting(null)}>Cancelar</button><button className="btn btn-primary" onClick={doReset}><KeyRound size={18} /> Gerar senha</button></>}>
          <p>A senha atual de <strong>{resetting.full_name}</strong> deixa de funcionar. Se esta conta também for usada no ERP, a senha do ERP muda junto.</p>
          {resetError && <Alert kind="error">{resetError}</Alert>}
        </Modal>
      )}
      {temp && <TempPassword email={temp.email} password={temp.password} onClose={() => setTemp(null)} />}
    </div>
  );
}
