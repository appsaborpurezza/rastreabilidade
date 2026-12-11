import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Pencil, Plus, Power, Search, Trash2 } from 'lucide-react';
import { catalogUsage, deleteIngredient, listIngredients, saveIngredient, setIngredientActive } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateBR, normalizeText, UNITS } from '../lib/format';
import type { Ingredient } from '../lib/types';
import { Alert, Field, Loading, Modal, useToast } from '../components/ui';

const schema = z.object({
  code: z.string().trim().max(30, 'Máximo de 30 caracteres.'),
  name: z.string().trim().min(2, 'Informe o nome do ingrediente.').max(120),
  default_unit: z.enum(UNITS, { message: 'Escolha a unidade.' }),
  notes: z.string().max(500),
  active: z.boolean(),
  kind: z.enum(['PADRAO', 'AGUARDENTE']),
});
type FormData = z.infer<typeof schema>;

function IngredientForm({ ing, all, onClose, onSaved }: { ing: Ingredient | null; all: Ingredient[]; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, watch, formState } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: {
      code: ing?.code ?? '',
      name: ing?.name ?? '',
      default_unit: (ing?.default_unit as FormData['default_unit']) ?? 'kg',
      notes: ing?.notes ?? '',
      active: ing?.active ?? true,
      kind: ing?.kind ?? 'PADRAO',
    },
  });
  const name = watch('name');
  const similar = all.find((o) => o.id !== ing?.id && normalizeText(o.name) === normalizeText(name));

  const submit = handleSubmit(async (d) => {
    setError(null);
    if (similar) return setError(`Já existe o ingrediente “${similar.name}”.`);
    try {
      await saveIngredient(ing?.id ?? null, {
        code: d.code.trim() || null,
        name: d.name.trim().replace(/\s+/g, ' '),
        default_unit: d.default_unit,
        notes: d.notes.trim() || null,
        active: d.active,
        kind: d.kind,
        ...(ing ? {} : { tracking_requirements: { exempt: [] } }),
      });
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    }
  });

  return (
    <Modal
      title={ing ? 'Editar ingrediente' : 'Novo ingrediente'}
      onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn btn-primary" onClick={submit} disabled={formState.isSubmitting}>Salvar</button></>}
    >
      <form className="stack" onSubmit={submit} noValidate>
        <div className="grid grid-2">
          <Field label="Nome do ingrediente" required htmlFor="i-name" error={formState.errors.name?.message ?? (similar ? 'Nome já cadastrado.' : undefined)}>
            <input id="i-name" className="input" {...register('name')} />
          </Field>
          <Field label="Código (opcional)" htmlFor="i-code" error={formState.errors.code?.message}>
            <input id="i-code" className="input" {...register('code')} />
          </Field>
          <Field label="Unidade padrão" required htmlFor="i-unit">
            <select id="i-unit" className="select" {...register('default_unit')}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select>
          </Field>
          <Field label="Situação" htmlFor="i-active">
            <label className="check"><input id="i-active" type="checkbox" {...register('active')} /> Ativo</label>
          </Field>
        </div>
        <Field label="Observação (opcional)" htmlFor="i-notes"><textarea id="i-notes" className="textarea" {...register('notes')} /></Field>
        <fieldset className="card card-tight stack-sm" style={{ boxShadow: 'none' }}>
          <legend className="label">Rastreabilidade</legend>
          <label className="check"><input type="radio" value="PADRAO" {...register('kind')} /> Padrão: produto, fabricante, lote do fabricante, validade e quantidade obrigatórios</label>
          <label className="check"><input type="radio" value="AGUARDENTE" {...register('kind')} /> Aguardente: o líder escolhe o lote interno do recebimento (AG) e informa a quantidade</label>
          <p className="muted small">Somente a aguardente tem tratamento diferenciado. Lotes já registrados não mudam.</p>
        </fieldset>
        {error && <Alert kind="error">{error}</Alert>}
      </form>
    </Modal>
  );
}

export default function IngredientsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['ingredients'], queryFn: listIngredients, staleTime: 5 * 60_000 });
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<Ingredient | null | 'new'>(null);
  const [deleting, setDeleting] = useState<Ingredient | null>(null);
  const [busy, setBusy] = useState(false);
  const usage = useQuery({ queryKey: ['catalog-usage'], queryFn: catalogUsage, staleTime: 30_000 });
  const use = deleting ? usage.data?.ingredients[deleting.id] : undefined;
  const inUse = !!use && (use.recipes > 0 || use.lots > 0);

  const doDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteIngredient(deleting.id);
      toast('Ingrediente excluído.');
      setDeleting(null);
      qc.invalidateQueries({ queryKey: ['ingredients'] });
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
    return (q.data ?? []).filter((i) => (showInactive || i.active) && (!t || normalizeText(i.name).includes(t) || normalizeText(i.code).includes(t)));
  }, [q.data, search, showInactive]);

  const toggle = async (i: Ingredient) => {
    try {
      await setIngredientActive(i.id, !i.active);
      toast(i.active ? 'Ingrediente inativado.' : 'Ingrediente reativado.');
      setDeleting(null);
      qc.invalidateQueries({ queryKey: ['ingredients'] });
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  return (
    <div className="page stack">
      <div className="page-head">
        <h1>Ingredientes</h1>
        <button className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={18} /> Novo ingrediente</button>
      </div>
      <div className="row">
        <div className="input-wrap" style={{ flex: '1 1 280px' }}>
          <input className="input" placeholder="Pesquisar por nome ou código" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Pesquisar ingrediente" />
        </div>
        <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Mostrar inativos</label>
      </div>
      {q.isLoading && <Loading />}
      {q.error && <Alert kind="error">{errorMessage(q.error)}</Alert>}
      {q.data && (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead><tr><th>Nome</th><th>Código</th><th>Unidade</th><th>Rastreabilidade</th><th>Situação</th><th>Criado em</th><th></th></tr></thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.id}>
                  <td data-label="Nome"><strong>{i.name}</strong>{i.notes && <div className="muted small">{i.notes}</div>}</td>
                  <td data-label="Código">{i.code ?? '—'}</td>
                  <td data-label="Unidade">{i.default_unit}</td>
                  <td data-label="Rastreabilidade">{i.kind === 'AGUARDENTE' ? <span className="badge badge-info">Aguardente (lote interno AG)</span> : 'Padrão'}</td>
                  <td data-label="Situação">{i.active ? <span className="badge badge-done">Ativo</span> : <span className="badge badge-cancel">Inativo</span>}</td>
                  <td data-label="Criado em">{formatDateBR(i.created_at.slice(0, 10))}</td>
                  <td className="actions nowrap">
                    <button className="btn btn-ghost" onClick={() => setEditing(i)}><Pencil size={16} /> Editar</button>
                    <button className="btn btn-ghost" onClick={() => toggle(i)}><Power size={16} /> {i.active ? 'Inativar' : 'Reativar'}</button>
                    <button className="btn btn-ghost" onClick={() => setDeleting(i)} aria-label={`Excluir ${i.name}`}><Trash2 size={16} /> Excluir</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <div className="empty"><Search size={20} /> Nenhum ingrediente encontrado.</div>}
        </div>
      )}
      {deleting && (
        <Modal
          title={`Excluir “${deleting.name}”?`}
          onClose={() => setDeleting(null)}
          footer={
            <>
              <button className="btn" onClick={() => setDeleting(null)}>Voltar</button>
              {inUse ? (
                deleting.active && <button className="btn btn-primary" onClick={() => toggle(deleting)}><Power size={18} /> Inativar</button>
              ) : (
                <button className="btn btn-danger" onClick={doDelete} disabled={busy || usage.isLoading}><Trash2 size={18} /> Excluir</button>
              )}
            </>
          }
        >
          {usage.isLoading ? (
            <p className="muted">Verificando se o ingrediente já foi usado…</p>
          ) : inUse ? (
            <Alert kind="warn">
              Não é possível excluir: está em {use!.recipes} receita(s) e {use!.lots} lote(s). O histórico precisa ser preservado.
              {deleting.active ? ' Inative o ingrediente para impedir novos usos.' : ' Ele já está inativo.'}
            </Alert>
          ) : (
            <p>Este ingrediente nunca foi usado em receitas nem lotes e pode ser excluído. A exclusão fica registrada na auditoria.</p>
          )}
        </Modal>
      )}
      {editing && (
        <IngredientForm
          ing={editing === 'new' ? null : editing}
          all={q.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); toast('Ingrediente salvo.'); qc.invalidateQueries({ queryKey: ['ingredients'] }); }}
        />
      )}
    </div>
  );
}
