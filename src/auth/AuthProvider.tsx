import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { fetchMyProfile } from '../lib/api';
import type { Profile } from '../lib/types';
import { errorMessage } from '../lib/errors';

interface AuthState {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  profileError: string | null;
  recovery: boolean;
  isAdmin: boolean;
  refreshProfile: () => Promise<void>;
  clearRecovery: () => void;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  // Link de recuperação de senha: ?recuperar=1 (o Supabase troca o código pela sessão).
  const [recovery, setRecovery] = useState(() => new URLSearchParams(window.location.search).has('recuperar'));

  const loadProfile = useCallback(async (s: Session | null) => {
    if (!s) {
      setProfile(null);
      setProfileError(null);
      return;
    }
    try {
      setProfile(await fetchMyProfile(s.user.id));
      setProfileError(null);
    } catch (e) {
      setProfileError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      setSession(data.session);
      await loadProfile(data.session);
      if (active) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        setSession(s);
        // Evita chamar o Supabase dentro do callback (recomendação da biblioteca).
        setTimeout(() => loadProfile(s), 0);
      } else if (event === 'TOKEN_REFRESHED') {
        setSession(s);
      }
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [loadProfile]);

  const value: AuthState = {
    session,
    profile,
    loading,
    profileError,
    recovery,
    isAdmin: !!profile && profile.active && profile.role === 'ADMIN',
    refreshProfile: () => loadProfile(session),
    clearRecovery: () => {
      setRecovery(false);
      const url = new URL(window.location.href);
      url.searchParams.delete('recuperar');
      window.history.replaceState(null, '', url.toString());
    },
    signOut: async () => {
      await supabase.auth.signOut();
      setProfile(null);
      setSession(null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('AuthProvider ausente');
  return v;
}
