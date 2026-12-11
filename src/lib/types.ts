export type Role = 'ADMIN' | 'LIDER';
export type LotStatus = 'EM_ABERTO' | 'CONCLUIDO' | 'CANCELADO';
export type ExemptField = 'manufacturer' | 'manufacturer_lot' | 'expiration_date';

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
  default_unit: string;
  tracking_requirements: TrackingRequirements;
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
  unit: string;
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
  created_at: string;
  updated_at: string;
  rast_recipe_ingredients?: RecipeLine[];
}

export interface Settings {
  id: number;
  lot_prefix: string;
  next_lot_number: number;
  lot_padding: number;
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
  quantity: string | number;
  unit: string;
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
  unit: string;
  required: boolean;
  tracking_requirements_snapshot: TrackingRequirements;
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
  product_name: string;
  manufacturer_name: string | null;
  manufacturer_lot: string | null;
  manufacturing_date: string | null;
  expiration_date: string | null;
  quantity: string | number;
  unit: string;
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
