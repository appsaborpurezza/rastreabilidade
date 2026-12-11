// Dados FICTÍCIOS usados somente nos testes automatizados (não são receitas reais da empresa).
import type { Lot, LotIngredient, IngredientRecord } from '../../src/lib/types';

let seq = 0;
const uid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

export function record(liId: string, over: Partial<IngredientRecord> = {}): IngredientRecord {
  return {
    id: uid(),
    production_lot_ingredient_id: liId,
    product_name: 'Produto Teste',
    manufacturer_name: 'Fabricante Teste',
    manufacturer_lot: 'LT-001',
    manufacturing_date: '2026-11-01',
    expiration_date: '2027-05-01',
    quantity: '10',
    unit: 'kg',
    version: 1,
    created_at: '2026-12-11T10:00:00Z',
    created_by: 'u1',
    updated_at: '2026-12-11T10:00:00Z',
    ...over,
  };
}

export function lotIngredient(name: string, records: number, over: Partial<LotIngredient> = {}): LotIngredient {
  const id = uid();
  return {
    id,
    production_lot_id: 'lot',
    ingredient_id: uid(),
    ingredient_name_snapshot: name,
    ingredient_code_snapshot: null,
    reference_quantity: '100',
    unit: 'kg',
    required: true,
    tracking_requirements_snapshot: { exempt: [] },
    display_order: seq,
    rast_ingredient_records: Array.from({ length: records }, (_, i) => record(id, { manufacturer_lot: `LT-${i + 1}` })),
    ...over,
  };
}

export function lot(ingredients: LotIngredient[], over: Partial<Lot> = {}): Lot {
  return {
    id: 'lot',
    lot_number: '000125',
    numeric_sequence: 125,
    recipe_id: 'r1',
    recipe_name_snapshot: 'Receita Teste',
    recipe_code_snapshot: null,
    status: 'CONCLUIDO',
    production_date: '2026-12-11',
    created_at: '2026-12-11T10:00:00Z',
    created_by: 'u1',
    created_by_name: 'Líder Teste',
    finalized_at: '2026-12-11T12:00:00Z',
    finalized_by_name: 'Líder Teste',
    produced_quantity: '1500',
    produced_unit: 'un',
    notes: null,
    version: 5,
    correction_count: 0,
    cancelled_at: null,
    cancelled_by_name: null,
    cancellation_reason: null,
    rast_production_lot_ingredients: ingredients,
    ...over,
  };
}
