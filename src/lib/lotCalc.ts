// Cálculos da V1.2 (espelham rast_private.to_kg, lot_calc e expiration_from no banco).
// Sem ponto flutuante: valores decimais em inteiros escalados (bigint). O servidor recalcula e grava;
// aqui servem para mostrar as previsões na tela enquanto o líder trabalha.
import { addDaysISO, parseQuantity } from './format';

const SCALE = 10; // casas decimais internas
const ONE = 10n ** BigInt(SCALE);

/** "2.5" -> 25000000000n (escala 10). Null se inválido. */
export function toScaled(v: string | number | null | undefined): bigint | null {
  const s = parseQuantity(v ?? null);
  if (s === null) return null;
  const neg = s.startsWith('-');
  const [int, dec = ''] = s.replace('-', '').split('.');
  const r = BigInt(int) * ONE + BigInt((dec + '0'.repeat(SCALE)).slice(0, SCALE));
  return neg ? -r : r;
}

/** Arredonda (meio para cima) para `places` casas e devolve string decimal canônica. */
export function fromScaled(v: bigint, places = 3): string {
  const neg = v < 0n;
  let abs = neg ? -v : v;
  const drop = 10n ** BigInt(SCALE - places);
  abs = (abs + drop / 2n) / drop;
  const base = 10n ** BigInt(places);
  const int = abs / base;
  const dec = places ? (abs % base).toString().padStart(places, '0').replace(/0+$/, '') : '';
  const out = int.toString() + (dec ? `.${dec}` : '');
  return neg && out !== '0' ? `-${out}` : out;
}

const mul = (a: bigint, b: bigint) => (a * b) / ONE;
const div = (a: bigint, b: bigint) => (a * ONE) / b;

/** Quantidade × massadas, na unidade original (sem conversão). */
export function expectedQuantity(reference: string | number | null | undefined, batches: number): string | null {
  const r = toScaled(reference);
  if (r === null || !Number.isInteger(batches) || batches < 1) return null;
  return fromScaled(r * BigInt(batches), 3);
}

/** Converte para kg. Null quando falta fator validado: nunca presume 1 L = 1 kg nem densidade fictícia. */
export function toKgScaled(
  qty: string | number | null | undefined,
  unit: string | null | undefined,
  density: string | number | null | undefined,
  unitWeight: string | number | null | undefined,
): bigint | null {
  const q = toScaled(qty);
  if (q === null || !unit) return null;
  const d = toScaled(density);
  const w = toScaled(unitWeight);
  switch (unit) {
    case 'kg':
      return q;
    case 'g':
      return div(q, 1000n * ONE);
    case 'L':
      return d === null || d <= 0n ? null : mul(q, d);
    case 'mL':
      return d === null || d <= 0n ? null : mul(div(q, 1000n * ONE), d);
    case 'un':
      return w === null || w <= 0n ? null : mul(q, w);
    default:
      return null;
  }
}

export function toKg(
  qty: string | number | null | undefined,
  unit: string | null | undefined,
  density?: string | number | null,
  unitWeight?: string | number | null,
): string | null {
  const v = toKgScaled(qty, unit, density, unitWeight);
  return v === null ? null : fromScaled(v, 3);
}

export interface CalcItem {
  name: string;
  is_packaging?: boolean;
  reference_quantity: string | number | null;
  unit: string | null;
  density_kg_per_l_snapshot?: string | number | null;
  unit_weight_kg_snapshot?: string | number | null;
}

export interface LotCalc {
  batchCount: number;
  plannedProductionKg: string | null;
  /** Somente quando todos os ingredientes da massa convertem para kg. */
  theoreticalWeightKg: string | null;
  partialWeightKg: string;
  complete: boolean;
  missingConversion: string[];
}

/** Peso teórico (ingredientes × massadas, convertidos para kg; embalagens fora) e produção prevista. */
export function calcLot(items: CalcItem[], batchCount: number, yieldKgPerBatch: string | number | null | undefined): LotCalc {
  const mass = items.filter((i) => !i.is_packaging);
  let sum = 0n;
  const missing: string[] = [];
  for (const it of mass) {
    const expected = expectedQuantity(it.reference_quantity, batchCount);
    const kg = toKgScaled(expected, it.unit, it.density_kg_per_l_snapshot, it.unit_weight_kg_snapshot);
    if (kg === null) missing.push(it.name);
    else sum += kg;
  }
  missing.sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const complete = mass.length > 0 && missing.length === 0;
  const y = toScaled(yieldKgPerBatch ?? null);
  return {
    batchCount,
    plannedProductionKg: y === null ? null : fromScaled(y * BigInt(batchCount), 3),
    theoreticalWeightKg: complete ? fromScaled(sum, 3) : null,
    partialWeightKg: fromScaled(sum, 3),
    complete,
    missingConversion: missing,
  };
}

/** Validade = fabricação + prazo em dias corridos (datas puras, sem fuso). */
export function expirationDate(manufacturingISO: string | null | undefined, days: number | null | undefined): string | null {
  if (!manufacturingISO || days === null || days === undefined || !Number.isInteger(days) || days < 1) return null;
  return addDaysISO(manufacturingISO, days);
}

export interface Indicators {
  yieldPerBatchKg: string | null;
  differenceKg: string | null;
  percentOfPlanned: string | null;
}

/** Indicadores só quando os dados são válidos. Diferença não é perda. */
export function indicators(producedKg: string | number | null | undefined, plannedKg: string | number | null | undefined, batches: number): Indicators {
  const p = toScaled(producedKg ?? null);
  const plan = toScaled(plannedKg ?? null);
  const valid = p !== null && p > 0n;
  return {
    yieldPerBatchKg: valid && batches >= 1 ? fromScaled(p / BigInt(batches), 3) : null,
    differenceKg: valid && plan !== null ? fromScaled(p - plan, 3) : null,
    percentOfPlanned: valid && plan !== null && plan > 0n ? fromScaled(div(p * 100n, plan), 2) : null,
  };
}
