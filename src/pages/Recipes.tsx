import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Pencil, Plus, Power } from 'lucide-react';
import { duplicateRecipe, listRecipes, setRecipeActive } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateBR, normalizeText } from '../lib/format';
import type { Recipe } from '../lib/types';
import { Alert, Field, Loading, Modal, useToast } from '../components/ui';

export default function RecipesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['recipes'], queryFn: listRecipes, staleTime: 5 * 60_000 });
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [dup, setDup] = useState<Recipe | null>(null);
  const [dupName, setDupName] = useState('');
  const [dupError, setDupError] = useState<string | null>(null);

  const rows = useMemo(() => {
    const t = normalizeText(search);
    return (q.data ?? []).filter((r) => (showInactive || r.active) && (!t || normalizeText(r.name).includes(t) || normalizeText(r.code).includes(t)));
  }, [q.data, search, showInactive]);

  const toggle = async (r: Recipe) => {
    try {
      await setRecipeActive(r.id, !r.active);
      toast(r.active ? 'Receita inativada.' : 'Receita reativada.');
      qc.invalidateQueries({ queryKey: ['recipes'] });
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const doDuplicate = async () => {
    if (!dup) return;
    setDupError(null);
    try {
      const r = await duplicateRecipe(dup.id, dupName.trim() || null);
      qc.invalidateQueries({ queryKey: ['recipes'] });
      toast('Receita duplicada. Revise e salve.');
      setDup(null);
      nav(`/receitas/${r.id}`);
    } catch (e) {
      setDupError(errorMessage(e));
    }
  };

  return (
    <div className="page stack">
      <div className="page-head">
        <h1>Receitas</h1>
        <Link className="btn btn-primary" to="/receitas/nova"><Plus size={18} /> Nova receita</Link>
      </div>
      <div className="row">
        <input className="input" style={{ flex: '1 1 280px' }} placeholder="Pesquisar por nome ou código" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Pesquisar receita" />
        <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Mostrar inativas</label>
      </div>
      <Alert kind="info">Alterar uma receita não muda os lotes já registrados: cada lote guarda uma cópia da receita usada.</Alert>
      {q.isLoading && <Loading />}
      {q.error && <Alert kind="error">{errorMessage(q.error)}</Alert>}
      {q.data && (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead><tr><th>Receita</th><th>Código</th><th className="num">Ingredientes</th><th>Situação</th><th>Atualizada em</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td data-label="Receita"><strong>{r.name}</strong>{r.description && <div className="muted small">{r.description}</div>}</td>
                  <td data-label="Código">{r.code ?? '—'}</td>
                  <td data-label="Ingredientes" className="num">{r.rast_recipe_ingredients?.length ?? 0}</td>
                  <td data-label="Situação">{r.active ? <span className="badge badge-done">Ativa</span> : <span className="badge badge-cancel">Inativa</span>}</td>
                  <td data-label="Atualizada em">{formatDateBR(r.updated_at.slice(0, 10))}</td>
                  <td className="actions nowrap">
                    <Link className="btn btn-ghost" to={`/receitas/${r.id}`}><Pencil size={16} /> Editar</Link>
                    <button className="btn btn-ghost" onClick={() => { setDup(r); setDupName(`${r.name} (cópia)`); }}><Copy size={16} /> Duplicar</button>
                    <button className="btn btn-ghost" onClick={() => toggle(r)}><Power size={16} /> {r.active ? 'Inativar' : 'Reativar'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <div className="empty">Nenhuma receita encontrada.</div>}
        </div>
      )}
      {dup && (
        <Modal title="Duplicar receita" onClose={() => setDup(null)} footer={<><button className="btn" onClick={() => setDup(null)}>Cancelar</button><button className="btn btn-primary" onClick={doDuplicate}><Copy size={18} /> Duplicar</button></>}>
          <Field label="Nome da nova receita" htmlFor="dup-name"><input id="dup-name" className="input" value={dupName} onChange={(e) => setDupName(e.target.value)} /></Field>
          {dupError && <Alert kind="error">{dupError}</Alert>}
        </Modal>
      )}
    </div>
  );
}
