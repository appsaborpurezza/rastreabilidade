import { describe, expect, it } from 'vitest';
import { calcLot, expectedQuantity, expirationDate, indicators, toKg } from '../../src/lib/lotCalc';
import { validateDraft, emptyDraft } from '../../src/lib/validation';

const recipe = [
  { name: 'Farinha', reference_quantity: '100', unit: 'kg' },
  { name: 'Açúcar', reference_quantity: '2500', unit: 'g' },
  { name: 'Óleo', reference_quantity: '10', unit: 'L', density_kg_per_l_snapshot: '0.92' },
  { name: 'Água', reference_quantity: '20', unit: 'L', density_kg_per_l_snapshot: null },
  { name: 'Saco', is_packaging: true, reference_quantity: null, unit: null },
];

describe('massadas e peso teórico (V1.2)', () => {
  it('13 multiplicação na unidade original, sem erro de ponto flutuante', () => {
    expect(expectedQuantity('0.1', 3)).toBe('0.3');
    expect(expectedQuantity('2500', 5)).toBe('12500');
    expect(expectedQuantity('1.333', 3)).toBe('3.999');
    expect(expectedQuantity(null, 3)).toBeNull();
    expect(expectedQuantity('1', 0)).toBeNull();
  });
  it('16 g→kg e 17 L→kg com densidade validada; mL e un somente com fator', () => {
    expect(toKg('2500', 'g')).toBe('2.5');
    expect(toKg('10', 'L', '0.92')).toBe('9.2');
    expect(toKg('500', 'mL', '0.92')).toBe('0.46');
    expect(toKg('12', 'un', null, '0.05')).toBe('0.6');
    expect(toKg('12', 'un')).toBeNull();
  });
  it('18 sem densidade não converte: nunca 1 L = 1 kg', () => {
    expect(toKg('1', 'L')).toBeNull();
    expect(toKg('1', 'L', null)).toBeNull();
  });
  it('19 peso incompleto: parcial não vira total; 10 embalagem fora do peso', () => {
    const c = calcLot(recipe, 1, '135');
    expect(c.complete).toBe(false);
    expect(c.theoreticalWeightKg).toBeNull();
    expect(c.partialWeightKg).toBe('111.7');
    expect(c.missingConversion).toEqual(['Água']);
  });
  it('11/12/20 uma e cinco massadas; produção prevista = rendimento × massadas', () => {
    const full = recipe.map((r) => (r.name === 'Água' ? { ...r, density_kg_per_l_snapshot: '1' } : r));
    expect(calcLot(full, 1, '135').theoreticalWeightKg).toBe('131.7');
    const c5 = calcLot(full, 5, '135');
    expect(c5.theoreticalWeightKg).toBe('658.5');
    expect(c5.plannedProductionKg).toBe('675');
    expect(calcLot(full, 5, null).plannedProductionKg).toBeNull();
  });
});

describe('validade do produto (dias corridos)', () => {
  it('23 exemplo do documento: 11/12/2026 + 30 = 10/01/2027', () => {
    expect(expirationDate('2026-12-11', 30)).toBe('2027-01-10');
  });
  it('24 virada de mês', () => {
    expect(expirationDate('2027-01-31', 30)).toBe('2027-03-02');
    expect(expirationDate('2026-04-15', 20)).toBe('2026-05-05');
  });
  it('25 virada de ano', () => {
    expect(expirationDate('2026-12-20', 15)).toBe('2027-01-04');
  });
  it('26 ano bissexto', () => {
    expect(expirationDate('2028-02-28', 1)).toBe('2028-02-29');
    expect(expirationDate('2027-02-28', 1)).toBe('2027-03-01');
  });
  it('prazo ausente ou inválido não gera validade', () => {
    expect(expirationDate('2026-12-11', null)).toBeNull();
    expect(expirationDate('2026-12-11', 0)).toBeNull();
  });
});

describe('indicadores', () => {
  it('22 rendimento por massada, diferença e percentual', () => {
    const i = indicators('401.5', '405', 3);
    expect(i.yieldPerBatchKg).toBe('133.833');
    expect(i.differenceKg).toBe('-3.5');
    expect(i.percentOfPlanned).toBe('99.14');
  });
  it('sem dados válidos não mostra indicador', () => {
    expect(indicators(null, '405', 3).yieldPerBatchKg).toBeNull();
    expect(indicators('400', null, 3).differenceKg).toBeNull();
  });
});

describe('registros de embalagem', () => {
  const prod = '2026-12-11';
  it('2/3/4 sem quantidade e sem validade obrigatória', () => {
    const d = { ...emptyDraft('Saco PE', null), manufacturer_name: 'Plastic', manufacturer_lot: 'S-1' };
    const { payload } = validateDraft(d, 'PADRAO', prod, true);
    expect(payload).not.toBeNull();
    expect(payload?.quantity).toBeNull();
    expect(payload?.unit).toBeNull();
    expect(payload?.expiration_date).toBeNull();
  });
  it('6/7 fabricante e lote obrigatórios', () => {
    const { errors } = validateDraft(emptyDraft('Saco PE', null), 'PADRAO', prod, true);
    expect(errors.manufacturer_name).toBeTruthy();
    expect(errors.manufacturer_lot).toBeTruthy();
  });
  it('validade informada é validada', () => {
    const d = { ...emptyDraft('Saco PE', null), manufacturer_name: 'P', manufacturer_lot: 'L', expiration_date: '10/12/2026' };
    expect(validateDraft(d, 'PADRAO', prod, true).errors.expiration_date).toMatch(/vencida/);
  });
  it('1 ingrediente convencional continua exigindo validade e quantidade', () => {
    const d = { ...emptyDraft('Farinha', 'kg'), manufacturer_name: 'M', manufacturer_lot: 'L' };
    const { errors } = validateDraft(d, 'PADRAO', prod);
    expect(errors.expiration_date).toBeTruthy();
    expect(errors.quantity).toBeTruthy();
  });
});
