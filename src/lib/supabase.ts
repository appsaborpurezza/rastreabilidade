import { createClient } from '@supabase/supabase-js';

// Projeto: Sabor Purezza SMART - Homologação (vooyoomskkaivlluioeq), região São Paulo.
// Somente a chave publishable fica no navegador. Ela é pública por definição; a segurança
// dos dados é feita pelas políticas RLS e pelas funções protegidas no banco.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://vooyoomskkaivlluioeq.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_pSa7CBD95_JIh7PqX32Igw_RBKnKHxi';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    flowType: 'pkce',
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: 'sp-rastreabilidade-auth',
  },
});

/** Endereço público do app (usado nos links de recuperação de senha). */
export function appBaseUrl(): string {
  return `${window.location.origin}${import.meta.env.BASE_URL}`;
}
