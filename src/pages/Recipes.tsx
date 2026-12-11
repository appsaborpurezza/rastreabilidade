import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { catalogUsage, deleteRecipe, duplicateRecipe, listRecipes, setRecipeActive } from '../lib/api';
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
  const [deleting, setDeleting] = useState<Recipe | null>(null);
  const [busy, setBusy] = useState(false);
  const usage = useQuery({ queryKey: ['catalog-usage'], queryFn: catalogUsage, staleTime: 30_000 });
  const lotsUsing = deleting ? usage.data?.recipes[deleting.id]?.lots ?? 0 : 0;

  const doDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteRecipe(deleting.id);
      toast('Receita excluída.');
      setDeleting(null);
      qc.invalidateQueries({ queryKey: ['recipes'] });
      qc.invalidateQueries({ queryKey: ['catalog-usage'] });
    } catch (e) {
      toast(errorMessage(e), 'error');
      qc.invalidateQueries({ queryKey: ['catalog-usage'] });
    } finally {
      setBusy(false);
    }
  };

  const rows = useMemo(() => {
    const t = normalizeText(search);
    return (q.data ?? []).filter((r) => (showInactive || r.active) && (!t || normalizeText(r.name).includes(t) || normalizeText(r.code).includes(t)));
  }, [q.data, search, showInactive]);

  const toggle = async (r: Recipe) => {
    try {
      await setRecipeActive(r.id, !r.active);
      toast(r.active ? 'Receita inativada.' : 'Receita reativada.');
      setDeleting(null);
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
                    <button className="btn btn-ghost" onClick={() => setDeleting(r)} aria-label={`Excluir ${r.name}`}><Trash2 size={16} /> Excluir</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <div className="empty">Nenhuma receita encontrada.</div>}
        </div>
      )}
      {deleting && (
        <Modal
          title={`Excluir “${deleting.name}”?`}
          onClose={() => setDeleting(null)}
          footer={
            <>
              <button className="btn" onClick={() => setDeleting(null)}>Voltar</button>
              {lotsUsing > 0 ? (
                deleting.active && <button className="btn btn-primary" onClick={() => toggle(deleting)}><Power size={18} /> Inativar</button>
              ) : (
                <button className="btn btn-danger" onClick={doDelete} disabled={busy || usage.isLoading}><Trash2 size={18} /> Excluir</button>
              )}
            </>
          }
        >
          {usage.isLoading ? (
            <p className="muted">Verificando se a receita já foi usada…</p>
          ) : lotsUsing > 0 ? (
            <Alert kind="warn">
              Não é possível excluir: a receita foi usada em {lotsUsing} lote(s) e o histórico precisa ser preservado.
              {deleting.active ? ' Inative a receita para impedir novos usos.' : ' Ela já está inativa.'}
            </Alert>
          ) : (
            <p>Esta receita nunca foi usada em lotes e pode ser excluída, junto com a lista de ingredientes dela. A exclusão fica registrada na auditoria.</p>
          )}
        </Modal>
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
