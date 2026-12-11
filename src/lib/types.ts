export type Role = 'ADMIN' | 'LIDER';
export type LotStatus = 'EM_ABERTO' | 'CONCLUIDO' | 'CANCELADO';
export type ExemptField = 'manufacturer' | 'manufacturer_lot' | 'expiration_date';
/** Somente a aguardente tem tratamento diferenciado (rastreada pelo lote interno de recebimento). */
export type IngredientKind = 'PADRAO' | 'AGUARDENTE';
export type ReleaseStatus = 'PENDENTE' | 'LIBERADO' | 'BLOQUEADO';

export interface TrackingRequirements {
  exempt: ExemptField[];
  justification?: string;
  origin_hint?: string;
}

export interface Profile {
  user_id: string;
  full_name: string;
  email: string;
  role: Role;
  active: boolean;
  must_change_password: boolean;
  created_at: string;
}

export interface Ingredient {
  id: string;
  code: string | null;
  name: string;
  /** Nulo somente para embalagens. */
  default_unit: string | null;
  tracking_requirements: TrackingRequirements;
  kind: IngredientKind;
  /** Embalagem em contato com o alimento: sem quantidade, fora do peso, validade opcional. */
  is_packaging: boolean;
  /** Densidade validada (kg/L) para converter L e mL em kg. Nunca presumida. */
  density_kg_per_l: string | number | null;
  /** Peso unitário validado (kg/un) para converter unidades em kg. */
  unit_weight_kg: string | number | null;
  notes: string | null;
  active: boolean;
  created_at: string;
  created_by: string | null;
}

export interface RecipeLine {
  id?: string;
  recipe_id?: string;
  ingredient_id: string;
  reference_quantity: string | number | null;
  unit: string | null;
  required: boolean;
  display_order: number;
}

export interface Recipe {
  id: string;
  code: string | null;
  name: string;
  description: string | null;
  notes: string | null;
  active: boolean;
  /** Rendimento previsto por massada, em kg (informado pelo Administrador). */
  yield_kg_per_batch: string | number | null;
  /** Prazo de validade padrão do produto, em dias. */
  shelf_life_days: number | null;
  created_at: string;
  updated_at: string;
  rast_recipe_ingredients?: RecipeLine[];
}

export interface Settings {
  id: number;
  lot_prefix: string;
  next_lot_number: number;
  lot_padding: number;
  spirit_prefix: string;
  spirit_next_number: number;
  spirit_padding: number;
  updated_at: string;
}

export interface SpiritReceipt {
  id: string;
  internal_lot: string;
  numeric_sequence: number;
  product_name: string;
  manufacturer_name: string;
  supplier_name: string;
  invoice_number: string;
  received_date: string;
  quantity_liters: string | number;
  barrel_id: string;
  manufacturer_lot: string | null;
  manufacturing_date: string | null;
  expiration_date: string | null;
  missing_info_justification: string | null;
  notes: string | null;
  release_status: ReleaseStatus;
  release_reason: string | null;
  released_at: string | null;
  released_by_name: string | null;
  version: number;
  created_at: string;
  created_by: string;
  created_by_name: string;
  updated_at: string;
}

export interface IngredientRecord {
  id: string;
  production_lot_ingredient_id: string;
  product_name: string;
  manufacturer_name: string | null;
  manufacturer_lot: string | null;
  manufacturing_date: string | null;
  expiration_date: string | null;
  /** Nulos somente em embalagens. */
  quantity: string | number | null;
  unit: string | null;
  notes?: string | null;
  spirit_receipt_id?: string | null;
  internal_lot_snapshot?: string | null;
  supplier_name_snapshot?: string | null;
  invoice_number_snapshot?: string | null;
  barrel_id_snapshot?: string | null;
  version: number;
  created_at: string;
  created_by: string;
  updated_at: string;
}

export interface LotIngredient {
  id: string;
  production_lot_id: string;
  ingredient_id: string;
  ingredient_name_snapshot: string;
  ingredient_code_snapshot: string | null;
  reference_quantity: string | number | null;
  unit: string | null;
  required: boolean;
  tracking_requirements_snapshot: TrackingRequirements;
  ingredient_kind?: IngredientKind;
  is_packaging?: boolean;
  density_kg_per_l_snapshot?: string | number | null;
  unit_weight_kg_snapshot?: string | number | null;
  display_order: number;
  rast_ingredient_records: IngredientRecord[];
}

export interface Lot {
  id: string;
  lot_number: string;
  numeric_sequence: number;
  recipe_id: string | null;
  recipe_name_snapshot: string | null;
  recipe_code_snapshot: string | null;
  status: LotStatus;
  production_date: string;
  created_at: string;
  created_by: string;
  created_by_name: string;
  finalized_at: string | null;
  finalized_by_name: string | null;
  produced_quantity: string | number | null;
  produced_unit: string | null;
  notes: string | null;
  version: number;
  correction_count: number;
  cancelled_at: string | null;
  cancelled_by_name: string | null;
  cancellation_reason: string | null;
  /** 1 = lote anterior à V1.2 (sem prazo e sem massadas); 2 = regras da V1.2. */
  rules_version?: number;
  batch_count?: number;
  yield_kg_per_batch_snapshot?: string | number | null;
  shelf_life_days_default_snapshot?: number | null;
  shelf_life_days?: number | null;
  shelf_life_reason?: string | null;
  manufacturing_date?: string | null;
  expiration_date?: string | null;
  planned_production_kg?: string | number | null;
  theoretical_weight_kg?: string | number | null;
  theoretical_weight_complete?: boolean | null;
  rast_production_lot_ingredients?: LotIngredient[];
}

export interface AuditLog {
  id: string;
  entity_type: string;
  entity_id: string;
  production_lot_id: string | null;
  action: string;
  previous_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  reason: string | null;
  performed_by_name: string | null;
  performed_at: string;
}

export interface TraceRow {
  lot_id: string;
  lot_number: string;
  production_date: string;
  status: LotStatus;
  recipe_name: string | null;
  created_by_name: string;
  ingredient_name: string;
  is_packaging?: boolean;
  product_name: string;
  manufacturer_name: string | null;
  manufacturer_lot: string | null;
  manufacturing_date: string | null;
  expiration_date: string | null;
  quantity: string | number | null;
  unit: string | null;
  record_notes?: string | null;
  batch_count?: number;
  internal_lot?: string | null;
  supplier_name?: string | null;
  invoice_number?: string | null;
  barrel_id?: string | null;
  total_rows?: number;
  total_lots?: number;
}

export const STATUS_LABEL: Record<LotStatus, string> = {
  EM_ABERTO: 'Em aberto',
  CONCLUIDO: 'Concluído',
  CANCELADO: 'Cancelado',
};

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: 'Administrador',
  LIDER: 'Líder',
};

export const EXEMPT_LABEL: Record<ExemptField, string> = {
  manufacturer: 'Fabricante',
  manufacturer_lot: 'Lote do fabricante',
  expiration_date: 'Data de validade',
};

export const RELEASE_LABEL: Record<ReleaseStatus, string> = {
  PENDENTE: 'Pendente',
  LIBERADO: 'Liberado',
  BLOQUEADO: 'Bloqueado',
};

export interface LabelPrint {
  id: string;
  production_lot_id: string;
  lot_number_snapshot: string;
  copies: number;
  mode: 'IDENTICAS' | 'POR_MASSADA';
  batch_numbers: number[] | null;
  method: 'NAVEGADOR' | 'PDF' | 'QZ_TRAY';
  status: 'SOLICITADA';
  requested_at: string;
  requested_by_name: string;
}

/** Cálculo do servidor (rast_lot_calc). */
export interface LotCalcResult {
  batch_count: number;
  yield_kg_per_batch: number | null;
  planned_production_kg: number | null;
  theoretical_weight_kg: number | null;
  theoretical_weight_partial_kg: number;
  theoretical_weight_complete: boolean;
  missing_conversion: string[];
}
