import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from 'lucide-react';
import { getRecipe, listIngredients, saveRecipe } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { decimalPlaces, formatQuantity, parseQuantity, UNITS } from '../lib/format';
import { Alert, Field, Loading, useToast } from '../components/ui';

const line = z.object({
  ingredient_id: z.string().min(1, 'Escolha o ingrediente.'),
  reference_quantity: z.string().refine((v) => {
    if (!v.trim()) return true;
    const q = parseQuantity(v);
    return !!q && Number(q) > 0 && decimalPlaces(q) <= 3;
  }, 'Quantidade inválida.'),
  unit: z.enum(UNITS),
  required: z.boolean(),
});
const schema = z
  .object({
    code: z.string().trim().max(30),
    name: z.string().trim().min(2, 'Informe o nome da receita.').max(120),
    description: z.string().max(500),
    notes: z.string().max(1000),
    active: z.boolean(),
    lines: z.array(line).min(1, 'Adicione pelo menos um ingrediente.'),
  })
  .refine((d) => new Set(d.lines.map((l) => l.ingredient_id)).size === d.lines.length, {
    path: ['lines'],
    message: 'O mesmo ingrediente aparece mais de uma vez.',
  });
type FormData = z.infer<typeof schema>;

export default function RecipeFormPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const ingredients = useQuery({ queryKey: ['ingredients'], queryFn: listIngredients, staleTime: 5 * 60_000 });
  const recipe = useQuery({ queryKey: ['recipe', id], queryFn: () => getRecipe(id!), enabled: !!id, staleTime: 0 });
  const [error, setError] = useState<string | null>(null);
  const { register, control, handleSubmit, reset, watch, setValue, formState } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { code: '', name: '', description: '', notes: '', active: true, lines: [] },
  });
  const { fields, append, remove, move } = useFieldArray({ control, name: 'lines' });

  useEffect(() => {
    if (recipe.data) {
      const r = recipe.data;
      reset({
        code: r.code ?? '',
        name: r.name,
        description: r.description ?? '',
        notes: r.notes ?? '',
        active: r.active,
        lines: [...(r.rast_recipe_ingredients ?? [])]
          .sort((a, b) => a.display_order - b.display_order)
          .map((l) => ({
            ingredient_id: l.ingredient_id,
            reference_quantity: l.reference_quantity !== null ? formatQuantity(l.reference_quantity).replace(/\./g, '') : '',
            unit: l.unit as FormData['lines'][number]['unit'],
            required: l.required,
          })),
      });
    }
  }, [recipe.data, reset]);

  const lines = watch('lines');
  const ingById = new Map((ingredients.data ?? []).map((i) => [i.id, i]));
  const available = (ingredients.data ?? []).filter((i) => i.active);

  const submit = handleSubmit(async (d) => {
    setError(null);
    try {
      const saved = await saveRecipe(id ?? null, {
        code: d.code,
        name: d.name.trim().replace(/\s+/g, ' '),
        description: d.description,
        notes: d.notes,
        active: d.active,
        lines: d.lines.map((l) => ({ ingredient_id: l.ingredient_id, reference_quantity: l.reference_quantity.trim() ? parseQuantity(l.reference_quantity) : null, unit: l.unit, required: l.required })),
      });
      toast('Receita salva.');
      qc.invalidateQueries({ queryKey: ['recipes'] });
      qc.invalidateQueries({ queryKey: ['recipe', saved.id] });
      nav('/receitas');
    } catch (e) {
      setError(errorMessage(e));
    }
  });

  if (id && recipe.isLoading) return <Loading />;
  if (recipe.error) return <div className="page"><Alert kind="error">{errorMessage(recipe.error)}</Alert></div>;

  return (
    <form className="page stack" onSubmit={submit} noValidate>
      <div className="page-head">
        <h1>{id ? 'Editar receita' : 'Nova receita'}</h1>
        <div className="row">
          <button type="button" className="btn" onClick={() => nav('/receitas')}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={formState.isSubmitting}><Save size={18} /> Salvar receita</button>
        </div>
      </div>
      <div className="card stack">
        <div className="grid grid-3">
          <Field label="Nome da receita" required htmlFor="r-name" error={formState.errors.name?.message}><input id="r-name" className="input" {...register('name')} /></Field>
          <Field label="Código (opcional)" htmlFor="r-code"><input id="r-code" className="input" {...register('code')} /></Field>
          <Field label="Situação" htmlFor="r-active"><label className="check"><input id="r-active" type="checkbox" {...register('active')} /> Ativa</label></Field>
        </div>
        <Field label="Descrição (opcional)" htmlFor="r-desc"><input id="r-desc" className="input" {...register('description')} /></Field>
        <Field label="Observações" htmlFor="r-notes"><textarea id="r-notes" className="textarea" {...register('notes')} /></Field>
      </div>

      <div className="card stack">
        <div className="row-between">
          <h2>Ingredientes da receita</h2>
          <button type="button" className="btn" onClick={() => append({ ingredient_id: '', reference_quantity: '', unit: 'kg', required: true })}><Plus size={18} /> Adicionar ingrediente</button>
        </div>
        <p className="muted small">A quantidade de referência é só um auxílio para o líder: diferenças geram aviso, sem bloquear o registro.</p>
        {available.length === 0 && ingredients.data && <Alert kind="warn">Cadastre os ingredientes antes de montar a receita.</Alert>}
        {fields.map((f, i) => {
          const err = formState.errors.lines?.[i];
          return (
            <div key={f.id} className="record">
              <div className="record-head">
                <strong>{i + 1}.</strong>
                <div className="row">
                  <button type="button" className="btn btn-ghost btn-icon" aria-label="Mover para cima" disabled={i === 0} onClick={() => move(i, i - 1)}><ArrowUp size={18} /></button>
                  <button type="button" className="btn btn-ghost btn-icon" aria-label="Mover para baixo" disabled={i === fields.length - 1} onClick={() => move(i, i + 1)}><ArrowDown size={18} /></button>
                  <button type="button" className="btn btn-ghost btn-icon" aria-label="Remover ingrediente" onClick={() => remove(i)}><Trash2 size={18} /></button>
                </div>
              </div>
              <div className="grid grid-4">
                <Field label="Ingrediente" required htmlFor={`l-${i}-ing`} error={err?.ingredient_id?.message}>
                  <select
                    id={`l-${i}-ing`}
                    className="select"
                    {...register(`lines.${i}.ingredient_id`, {
                      onChange: (e) => {
                        const ing = ingById.get(e.target.value);
                        if (ing) setValue(`lines.${i}.unit`, ing.default_unit as FormData['lines'][number]['unit']);
                      },
                    })}
                  >
                    <option value="">Escolha…</option>
                    {(ingredients.data ?? [])
                      .filter((ing) => ing.active || ing.id === lines[i]?.ingredient_id)
                      .map((ing) => (
                        <option key={ing.id} value={ing.id} disabled={lines.some((l, j) => j !== i && l.ingredient_id === ing.id)}>
                          {ing.name}{!ing.active ? ' (inativo)' : ''}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="Quantidade de referência" htmlFor={`l-${i}-q`} error={err?.reference_quantity?.message}>
                  <input id={`l-${i}-q`} className="input" inputMode="decimal" placeholder="Opcional" {...register(`lines.${i}.reference_quantity`)} />
                </Field>
                <Field label="Unidade" htmlFor={`l-${i}-u`}>
                  <select id={`l-${i}-u`} className="select" {...register(`lines.${i}.unit`)}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select>
                </Field>
                <Field label="Obrigatório" htmlFor={`l-${i}-r`}>
                  <label className="check"><input id={`l-${i}-r`} type="checkbox" {...register(`lines.${i}.required`)} /> Registro obrigatório</label>
                </Field>
              </div>
            </div>
          );
        })}
        {(formState.errors.lines?.message || formState.errors.lines?.root?.message) && (
          <Alert kind="error">{formState.errors.lines?.message ?? formState.errors.lines?.root?.message}</Alert>
        )}
      </div>
      {error && <Alert kind="error">{error}</Alert>}
    </form>
  );
}
