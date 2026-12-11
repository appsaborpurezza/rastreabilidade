import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Navigate, Route, Routes } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useAuth } from './auth/AuthProvider';
import { Layout } from './components/Layout';
import { Alert, Loading } from './components/ui';
import { LoginPage } from './pages/Login';
import { ChangePasswordPage } from './pages/ChangePassword';
import { HomePage } from './pages/Home';
import { NewLotPage } from './pages/NewLot';

// Telas de uso menos frequente são carregadas sob demanda (carregamento inicial leve).
const LotPage = lazy(() => import('./pages/LotPage'));
const LotsPage = lazy(() => import('./pages/Lots'));
const TracePage = lazy(() => import('./pages/Trace'));
const IngredientsPage = lazy(() => import('./pages/Ingredients'));
const RecipesPage = lazy(() => import('./pages/Recipes'));
const RecipeFormPage = lazy(() => import('./pages/RecipeForm'));
const UsersPage = lazy(() => import('./pages/Users'));
const SettingsPage = lazy(() => import('./pages/Settings'));
const LabelSettingsPage = lazy(() => import('./pages/LabelSettings'));
const ManualPage = lazy(() => import('./pages/Manual'));
const SpiritsPage = lazy(() => import('./pages/Spirits'));
const SpiritFormPage = lazy(() => import('./pages/Spirits').then((m) => ({ default: m.SpiritFormPage })));
const SpiritDetailPage = lazy(() => import('./pages/Spirits').then((m) => ({ default: m.SpiritDetailPage })));

function AdminOnly({ children }: { children: ReactNode }) {
  const { isAdmin } = useAuth();
  if (!isAdmin) return <div className="page"><Alert kind="error">Somente o Administrador pode acessar esta área.</Alert></div>;
  return <>{children}</>;
}

export function App() {
  const { session, profile, loading, profileError, recovery, signOut } = useAuth();
  const qc = useQueryClient();
  const lastUser = useRef<string | null | undefined>(undefined);
  const userId = session?.user.id ?? null;
  // Troca de usuário no mesmo aparelho: descarta todos os dados em memória do usuário anterior.
  useEffect(() => {
    if (lastUser.current !== undefined && lastUser.current !== userId) qc.clear();
    lastUser.current = userId;
  }, [userId, qc]);

  if (loading) return <Loading label="Abrindo a Rastreabilidade…" />;
  if (!session) return <LoginPage />;
  if (recovery) return <ChangePasswordPage mode="recovery" />;

  if (profileError) {
    return (
      <div className="login">
        <div className="card stack">
          <Alert kind="error">{profileError}</Alert>
          <button className="btn" onClick={() => window.location.reload()}>Tentar novamente</button>
          <button className="btn btn-ghost" onClick={() => signOut()}><LogOut size={18} /> Sair</button>
        </div>
      </div>
    );
  }
  if (!profile || !profile.active) {
    return (
      <div className="login">
        <div className="card stack">
          <img className="logo" src={`${import.meta.env.BASE_URL}logo.png`} alt="Sabor Purezza" />
          <Alert kind="error">
            {!profile
              ? 'Seu usuário não tem acesso à Rastreabilidade. Peça ao Administrador para liberar o seu perfil.'
              : 'Seu usuário está inativo na Rastreabilidade. Procure o Administrador.'}
          </Alert>
          <button className="btn btn-primary" onClick={() => signOut()}><LogOut size={18} /> Sair</button>
        </div>
      </div>
    );
  }
  if (profile.must_change_password) return <ChangePasswordPage mode="first" />;

  return (
    <Layout>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/novo-lote" element={<NewLotPage />} />
          <Route path="/lotes" element={<LotsPage />} />
          <Route path="/lotes/:id" element={<LotPage />} />
          <Route path="/rastreabilidade" element={<TracePage />} />
          <Route path="/aguardente" element={<SpiritsPage />} />
          <Route path="/aguardente/novo" element={<SpiritFormPage />} />
          <Route path="/aguardente/:id" element={<SpiritDetailPage />} />
          <Route path="/aguardente/:id/editar" element={<SpiritFormPage />} />
          <Route path="/ingredientes" element={<AdminOnly><IngredientsPage /></AdminOnly>} />
          <Route path="/receitas" element={<AdminOnly><RecipesPage /></AdminOnly>} />
          <Route path="/receitas/nova" element={<AdminOnly><RecipeFormPage /></AdminOnly>} />
          <Route path="/receitas/:id" element={<AdminOnly><RecipeFormPage /></AdminOnly>} />
          <Route path="/usuarios" element={<AdminOnly><UsersPage /></AdminOnly>} />
          <Route path="/configuracoes" element={<AdminOnly><SettingsPage /></AdminOnly>} />
          <Route path="/impressao-etiquetas" element={<LabelSettingsPage />} />
          <Route path="/minha-senha" element={<ChangePasswordPage mode="voluntary" />} />
          <Route path="/manual" element={<ManualPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </Layout>
  );
}
