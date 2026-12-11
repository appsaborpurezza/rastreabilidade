// Converte erros do Supabase/PostgREST em mensagens claras em português.

export interface AppErrorInfo {
  message: string;
  code?: string;
  hint?: string;
  offline?: boolean;
  conflict?: boolean;
}

export class AppError extends Error {
  code?: string;
  hint?: string;
  offline?: boolean;
  conflict?: boolean;
  constructor(info: AppErrorInfo) {
    super(info.message);
    Object.assign(this, info);
  }
}

interface PgLike {
  message?: string;
  code?: string;
  hint?: string | null;
  details?: string | null;
  status?: number;
  name?: string;
}

export function isOfflineError(e: unknown): boolean {
  const msg = String((e as PgLike)?.message ?? e ?? '');
  return (
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    /Failed to fetch|NetworkError|Load failed|network|fetch failed|ERR_INTERNET/i.test(msg)
  );
}

export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  if (isOfflineError(e)) {
    return new AppError({ message: 'Sem conexão com o servidor. Verifique a internet e tente novamente.', offline: true });
  }
  const err = (e ?? {}) as PgLike;
  const code = err.code;
  const hint = err.hint ?? undefined;
  const raw = err.message ?? 'Erro inesperado.';
  // Mensagens de negócio geradas pelo banco já vêm em português (códigos P0001 e 42501 com hint).
  if (code === 'P0001' || (code === '42501' && hint)) {
    return new AppError({ message: raw, code, hint, conflict: hint === 'CONFLITO' });
  }
  if (code === '42501') return new AppError({ message: 'Você não tem permissão para esta ação.', code });
  if (code === '23505') return new AppError({ message: 'Já existe um cadastro com este nome ou código.', code });
  if (code === '23503')
    return new AppError({
      message: 'Este cadastro está vinculado a receitas ou lotes e não pode ser excluído. Use a opção Inativar.',
      code,
    });
  if (code === '23514') return new AppError({ message: 'Algum dado informado não é válido. Revise os campos.', code });
  if (code === 'PGRST301' || err.status === 401 || /JWT/i.test(raw))
    return new AppError({ message: 'Sua sessão expirou. Entre novamente.', code });
  if (/Invalid login credentials/i.test(raw)) return new AppError({ message: 'E-mail ou senha incorretos.' });
  if (/Email not confirmed/i.test(raw)) return new AppError({ message: 'E-mail ainda não confirmado.' });
  if (/rate limit|too many/i.test(raw))
    return new AppError({ message: 'Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente de novo.' });
  if (/Password should be|weak/i.test(raw))
    return new AppError({ message: 'Senha fraca. Use pelo menos 8 caracteres, com letras e números.' });
  if (/New password should be different/i.test(raw))
    return new AppError({ message: 'A nova senha precisa ser diferente da atual.' });
  return new AppError({ message: raw, code, hint });
}

export function errorMessage(e: unknown): string {
  return toAppError(e).message;
}
