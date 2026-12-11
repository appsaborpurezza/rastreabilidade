import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Eye, EyeOff, KeyRound, LogOut } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { passwordChanged } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { useAuth } from '../auth/AuthProvider';
import { Alert, Field, useToast } from '../components/ui';

const schema = z
  .object({
    password: z
      .string()
      .min(8, 'Use pelo menos 8 caracteres.')
      .regex(/[A-Za-z]/, 'Use pelo menos uma letra.')
      .regex(/\d/, 'Use pelo menos um número.'),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { path: ['confirm'], message: 'As senhas não conferem.' });
type FormData = z.infer<typeof schema>;

export function ChangePasswordPage({ mode }: { mode: 'first' | 'recovery' | 'voluntary' }) {
  const { refreshProfile, clearRecovery, signOut } = useAuth();
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const nav = useNavigate();
  const { register, handleSubmit, formState } = useForm<FormData>({ resolver: zodResolver(schema) });

  const onSubmit = handleSubmit(async ({ password }) => {
    setError(null);
    const { error: err } = await supabase.auth.updateUser({ password }).catch((e) => ({ error: e }));
    if (err) {
      setError(errorMessage(err));
      return;
    }
    try {
      await passwordChanged();
    } catch {
      /* sem perfil: segue */
    }
    toast('Senha alterada com sucesso.');
    if (mode === 'recovery') clearRecovery();
    await refreshProfile();
    if (mode === 'voluntary') nav('/');
  });

  const title = mode === 'first' ? 'Crie sua senha pessoal' : mode === 'recovery' ? 'Defina uma nova senha' : 'Alterar senha';
  const body = (
    <div className="card stack" style={{ maxWidth: 460, width: '100%' }}>
      {mode !== 'voluntary' && <img className="logo" src={`${import.meta.env.BASE_URL}logo.png`} alt="Sabor Purezza" style={{ width: 110, margin: '0 auto' }} />}
      <h1 style={{ textAlign: mode === 'voluntary' ? 'left' : 'center' }}>{title}</h1>
      {mode === 'first' && <Alert kind="info">Você entrou com uma senha temporária. Para continuar, crie uma senha que só você saiba.</Alert>}
      <form className="stack" onSubmit={onSubmit} noValidate>
        <Field label="Nova senha" htmlFor="np" error={formState.errors.password?.message} hint="Mínimo de 8 caracteres, com letras e números.">
          <div className="input-wrap">
            <input id="np" className="input" type={show ? 'text' : 'password'} autoComplete="new-password" style={{ paddingRight: 48 }} {...register('password')} />
            <button type="button" className="btn btn-icon" onClick={() => setShow((s) => !s)} aria-label={show ? 'Ocultar senha' : 'Mostrar senha'}>
              {show ? <EyeOff size={20} /> : <Eye size={20} />}
            </button>
          </div>
        </Field>
        <Field label="Repita a nova senha" htmlFor="cp" error={formState.errors.confirm?.message}>
          <input id="cp" className="input" type={show ? 'text' : 'password'} autoComplete="new-password" {...register('confirm')} />
        </Field>
        {error && <Alert kind="error">{error}</Alert>}
        <button type="submit" className="btn btn-primary btn-lg" disabled={formState.isSubmitting}>
          <KeyRound size={20} /> {formState.isSubmitting ? 'Salvando…' : 'Salvar nova senha'}
        </button>
        {mode !== 'voluntary' && (
          <button type="button" className="btn btn-ghost" onClick={() => { clearRecovery(); signOut(); }}>
            <LogOut size={18} /> Sair
          </button>
        )}
      </form>
    </div>
  );
  if (mode === 'voluntary') return <div className="page">{body}</div>;
  return <main className="login">{body}</main>;
}
