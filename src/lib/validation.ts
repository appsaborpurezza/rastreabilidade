// Regras de validação dos registros de ingredientes — espelham as do banco (rast_private.validate_record).
// O banco valida de novo; aqui servem para avisar o líder antes de enviar.
import { daysBetween, decimalPlaces, normalizeText, parseDateBR, parseQuantity, UNITS } from './format';
import type { ExemptField } from './types';

/** Valores como o líder digita (datas DD/MM/AAAA, quantidade com vírgula). */
export interface RecordDraft {
  product_name: string;
  manufacturer_name: string;
  manufacturer_lot: string;
  manufacturing_date: string;
  expiration_date: string;
  quantity: string;
  unit: string;
}

export type RecordField = keyof RecordDraft;
export type RecordErrors = Partial<Record<RecordField, string>>;

export interface RecordPayload {
  product_name: string;
  manufacturer_name: string | null;
  manufacturer_lot: string | null;
  manufacturing_date: string | null;
  expiration_date: string | null;
  quantity: string;
  unit: string;
}

export const NEAR_EXPIRY_DAYS = 7;

export function emptyDraft(productName: string, unit: string): RecordDraft {
  return {
    product_name: productName,
    manufacturer_name: '',
    manufacturer_lot: '',
    manufacturing_date: '',
    expiration_date: '',
    quantity: '',
    unit,
  };
}

/** Valida e converte. Devolve erros por campo, ou o payload pronto para o servidor. */
export function validateDraft(
  d: RecordDraft,
  exempt: ExemptField[],
  productionDate: string,
): { errors: RecordErrors; payload: RecordPayload | null } {
  const errors: RecordErrors = {};
  const is = (f: ExemptField) => exempt.includes(f);

  if (!d.product_name.trim()) errors.product_name = is('manufacturer') ? 'Informe a origem ou identificação.' : 'Informe o produto.';
  if (!is('manufacturer') && !d.manufacturer_name.trim()) errors.manufacturer_name = 'Informe o fabricante.';
  if (!is('manufacturer_lot') && !d.manufacturer_lot.trim()) errors.manufacturer_lot = 'Informe o lote do fabricante.';

  let mfg: string | null = null;
  if (d.manufacturing_date.trim()) {
    mfg = parseDateBR(d.manufacturing_date);
    if (!mfg) errors.manufacturing_date = 'Data inválida. Use DD/MM/AAAA.';
    else if (mfg > productionDate) errors.manufacturing_date = 'A fabricação não pode ser depois da produção.';
  }
  let exp: string | null = null;
  if (d.expiration_date.trim()) {
    exp = parseDateBR(d.expiration_date);
    if (!exp) errors.expiration_date = 'Data inválida. Use DD/MM/AAAA.';
    else if (mfg && exp < mfg) errors.expiration_date = 'A validade não pode ser antes da fabricação.';
    else if (exp < productionDate) errors.expiration_date = 'Matéria-prima vencida. Não é permitido usar.';
  } else if (!is('expiration_date')) {
    errors.expiration_date = 'Informe a validade.';
  }

  const q = parseQuantity(d.quantity);
  if (!d.quantity.trim()) errors.quantity = 'Informe a quantidade.';
  else if (q === null) errors.quantity = 'Quantidade inválida.';
  else if (q.startsWith('-') || /^0+(\.0+)?$/.test(q)) errors.quantity = 'A quantidade deve ser maior que zero.';
  else if (decimalPlaces(q) > 3) errors.quantity = 'Use no máximo 3 casas decimais.';
  else if (q.split('.')[0].length > 11) errors.quantity = 'Quantidade muito grande.';

  if (!(UNITS as readonly string[]).includes(d.unit)) errors.unit = 'Escolha a unidade.';

  if (Object.keys(errors).length) return { errors, payload: null };
  return {
    errors,
    payload: {
      product_name: d.product_name.trim(),
      manufacturer_name: d.manufacturer_name.trim() || null,
      manufacturer_lot: d.manufacturer_lot.trim() || null,
      manufacturing_date: mfg,
      expiration_date: exp,
      quantity: q as string,
      unit: d.unit,
    },
  };
}

export function isNearExpiry(expirationISO: string | null, productionDate: string, days = NEAR_EXPIRY_DAYS): boolean {
  if (!expirationISO) return false;
  const diff = daysBetween(productionDate, expirationISO);
  return diff >= 0 && diff <= days;
}

/** Chave usada para detectar possíveis registros duplicados dentro do mesmo ingrediente. */
export function duplicateKey(r: {
  product_name: string | null;
  manufacturer_name: string | null;
  manufacturer_lot: string | null;
  manufacturing_date: string | null;
  expiration_date: string | null;
}): string {
  return [r.product_name, r.manufacturer_name, r.manufacturer_lot, r.manufacturing_date, r.expiration_date]
    .map((v) => normalizeText(v ?? ''))
    .join('|');
}

/** Devolve os ids que têm outro registro idêntico (produto, fabricante, lote e datas). */
export function findDuplicateIds<T extends { id: string } & Parameters<typeof duplicateKey>[0]>(records: T[]): Set<string> {
  const groups = new Map<string, string[]>();
  for (const r of records) {
    const k = duplicateKey(r);
    if (k.replace(/\|/g, '') === '') continue;
    groups.set(k, [...(groups.get(k) ?? []), r.id]);
  }
  const out = new Set<string>();
  for (const ids of groups.values()) if (ids.length > 1) ids.forEach((id) => out.add(id));
  return out;
}
