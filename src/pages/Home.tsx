import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ClipboardList, PlayCircle, PlusCircle, Search } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { fetchDashboard } from '../lib/api';
import { formatDateTimeBR } from '../lib/format';
import { errorMessage } from '../lib/errors';
import { Alert, Loading, StatusBadge } from '../components/ui';

export function HomePage() {
  const { profile } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: fetchDashboard, staleTime: 15_000, refetchOnMount: 'always' });
  const firstName = profile?.full_name.split(' ')[0] ?? '';

  return (
    <div className="page stack">
      <div>
        <h1>Olá, {firstName}</h1>
        <p className="muted">{profile?.full_name}</p>
      </div>

      <section className="hero-new">
        <div>
          <h2 style={{ fontSize: '1.3rem' }}>Registrar a produção</h2>
          <p style={{ opacity: 0.9 }}>Gere o número do lote e preencha os ingredientes usados.</p>
        </div>
        <Link to="/novo-lote" className="btn btn-lg">
          <PlusCircle size={24} /> Iniciar novo lote
        </Link>
      </section>

      {q.isLoading && <Loading />}
      {q.error && <Alert kind="error">{errorMessage(q.error)}</Alert>}
      {q.data && (
        <>
          {q.data.my_open.length > 0 && (
            <section className="card card-tight stack-sm" aria-label="Seus lotes em aberto">
              <h2>Continue de onde parou</h2>
              {q.data.my_open.map((l) => (
                <Link key={l.id} to={`/lotes/${l.id}`} className="shortcut" style={{ boxShadow: 'none' }}>
                  <PlayCircle size={22} />
                  <span style={{ flex: 1 }}>
                    Lote <span className="lot-no">{l.lot_number}</span>
                    <span className="muted small"> · {l.recipe_name ?? 'receita não escolhida'} · {formatDateTimeBR(l.created_at)}</span>
                  </span>
                  <ArrowRight size={18} />
                </Link>
              ))}
            </section>
          )}

          <section className="kpis" aria-label="Indicadores de hoje">
            <div className="kpi"><div className="v">{q.data.started_today}</div><div className="l">Lotes iniciados hoje</div></div>
            <div className="kpi"><div className="v">{q.data.open}</div><div className="l">Lotes em aberto</div></div>
            <div className="kpi"><div className="v">{q.data.finished_today}</div><div className="l">Concluídos hoje</div></div>
          </section>

          <section className="shortcuts">
            <Link to="/rastreabilidade" className="shortcut"><Search size={24} /> Consultar rastreabilidade</Link>
            <Link to="/lotes" className="shortcut"><ClipboardList size={24} /> Lotes registrados</Link>
          </section>

          <section className="stack-sm">
            <h2>Últimos lotes registrados</h2>
            {q.data.latest.length === 0 ? (
              <div className="card empty">Nenhum lote registrado ainda.</div>
            ) : (
              <div className="table-wrap">
                <table className="table table-cards">
                  <thead>
                    <tr><th>Lote</th><th>Receita</th><th>Início</th><th>Responsável</th><th>Status</th></tr>
                  </thead>
                  <tbody>
                    {q.data.latest.map((l) => (
                      <tr key={l.id}>
                        <td data-label="Lote"><Link className="lot-no" to={`/lotes/${l.id}`}>{l.lot_number}</Link></td>
                        <td data-label="Receita">{l.recipe_name ?? '—'}</td>
                        <td data-label="Início">{formatDateTimeBR(l.created_at)}</td>
                        <td data-label="Responsável">{l.created_by_name}</td>
                        <td data-label="Status"><StatusBadge status={l.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
