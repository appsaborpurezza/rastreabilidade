import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Eye, EyeOff, LogIn, Mail } from 'lucide-react';
import { appBaseUrl, supabase } from '../lib/supabase';
import { errorMessage } from '../lib/errors';
import { Alert, Field } from '../components/ui';

const schema = z.object({
  email: z.string().trim().min(1, 'Informe o e-mail.').email('E-mail inválido.'),
  password: z.string().min(1, 'Informe a senha.'),
});
type FormData = z.infer<typeof schema>;

export function LoginPage() {
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);
  const { register, handleSubmit, formState, getValues, setFocus } = useForm<FormData>({ resolver: zodResolver(schema) });

  const onSubmit = handleSubmit(async ({ email, password }) => {
    setError(null);
    setInfo(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email, password }).catch((e) => ({ error: e }));
    if (err) setError(errorMessage(err));
  });

  const sendReset = async () => {
    setError(null);
    setInfo(null);
    const email = getValues('email')?.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError('Digite seu e-mail no campo acima para receber o link de recuperação.');
      setFocus('email');
      return;
    }
    const { error: err } = await supabase.auth
      .resetPasswordForEmail(email, { redirectTo: `${appBaseUrl()}?recuperar=1` })
      .catch((e) => ({ error: e }));
    if (err) setError(errorMessage(err));
    else setInfo('Se este e-mail estiver cadastrado, você receberá um link para criar uma nova senha. Verifique também o spam.');
  };

  return (
    <main className="login">
      <div className="card stack">
        <img className="logo" src={`${import.meta.env.BASE_URL}logo.png`} alt="Sabor Purezza Massas" />
        <h1>Rastreabilidade</h1>
        <form className="stack" onSubmit={onSubmit} noValidate>
          <Field label="E-mail" htmlFor="email" error={formState.errors.email?.message}>
            <input id="email" className="input" type="email" autoComplete="username" inputMode="email" {...register('email')} aria-invalid={!!formState.errors.email || undefined} />
          </Field>
          {!forgot && (
            <Field label="Senha" htmlFor="password" error={formState.errors.password?.message}>
              <div className="input-wrap">
                <input id="password" className="input" type={show ? 'text' : 'password'} autoComplete="current-password" style={{ paddingRight: 48 }} {...register('password')} aria-invalid={!!formState.errors.password || undefined} />
                <button type="button" className="btn btn-icon" onClick={() => setShow((s) => !s)} aria-label={show ? 'Ocultar senha' : 'Mostrar senha'}>
                  {show ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
            </Field>
          )}
          {error && <Alert kind="error">{error}</Alert>}
          {info && <Alert kind="success">{info}</Alert>}
          {!forgot ? (
            <>
              <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={formState.isSubmitting}>
                <LogIn size={20} /> {formState.isSubmitting ? 'Entrando…' : 'Entrar'}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => { setForgot(true); setError(null); }}>
                Esqueci minha senha
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-primary btn-lg btn-block" onClick={sendReset}>
                <Mail size={20} /> Enviar link de recuperação
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => { setForgot(false); setInfo(null); setError(null); }}>
                Voltar para o login
              </button>
              <p className="muted small">Se o e-mail não chegar, peça ao Administrador uma senha temporária.</p>
            </>
          )}
        </form>
      </div>
    </main>
  );
}
