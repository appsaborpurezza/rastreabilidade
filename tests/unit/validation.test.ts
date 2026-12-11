import { describe, expect, it } from 'vitest';
import { emptyDraft, validateDraft, findDuplicateIds, isNearExpiry } from '../../src/lib/validation';

const prod = '2026-12-11';
const ok = { ...emptyDraft('Farinha', 'kg'), manufacturer_name: 'Fab A', manufacturer_lot: '00FT1', expiration_date: '10/03/2027', quantity: '75' };

describe('validação de registros', () => {
  it('aceita registro completo e preserva o lote como texto', () => {
    const r = validateDraft(ok, [], prod);
    expect(r.payload?.manufacturer_lot).toBe('00FT1');
    expect(r.payload?.quantity).toBe('75');
    expect(r.payload?.expiration_date).toBe('2027-03-10');
  });
  it('aceita registro sem fabricação (cenário 18)', () => {
    expect(validateDraft({ ...ok, manufacturing_date: '' }, [], prod).payload).not.toBeNull();
  });
  it('bloqueia validade ausente (cenário 19)', () => {
    expect(validateDraft({ ...ok, expiration_date: '' }, [], prod).errors.expiration_date).toMatch(/validade/i);
  });
  it('bloqueia ingrediente vencido (cenário 20)', () => {
    expect(validateDraft({ ...ok, expiration_date: '10/12/2026' }, [], prod).errors.expiration_date).toMatch(/vencida/i);
    expect(validateDraft({ ...ok, expiration_date: '11/12/2026' }, [], prod).payload).not.toBeNull();
  });
  it('bloqueia quantidade inválida (cenário 21)', () => {
    for (const q of ['0', '0,000', '-1', 'abc', '1,2345']) {
      expect(validateDraft({ ...ok, quantity: q }, [], prod).payload, q).toBeNull();
    }
    expect(validateDraft({ ...ok, quantity: '0,5' }, [], prod).payload?.quantity).toBe('0.5');
  });
  it('bloqueia fabricação futura e validade antes da fabricação', () => {
    expect(validateDraft({ ...ok, manufacturing_date: '12/12/2026' }, [], prod).errors.manufacturing_date).toBeTruthy();
    expect(validateDraft({ ...ok, manufacturing_date: '01/12/2026', expiration_date: '30/11/2026' }, [], prod).errors.expiration_date).toBeTruthy();
  });
  it('exige fabricante e lote, salvo dispensa configurada', () => {
    const water = { ...emptyDraft('Rede pública', 'L'), quantity: '40' };
    expect(validateDraft(water, [], prod).payload).toBeNull();
    const r = validateDraft(water, ['manufacturer', 'manufacturer_lot', 'expiration_date'], prod);
    expect(r.payload).not.toBeNull();
    expect(r.payload?.manufacturer_name).toBeNull();
  });
  it('detecta possíveis duplicidades', () => {
    const base = { product_name: 'Farinha', manufacturer_name: 'Fab A', manufacturer_lot: 'L1', manufacturing_date: null, expiration_date: '2027-01-01' };
    const ids = findDuplicateIds([
      { id: 'a', ...base },
      { id: 'b', ...base, manufacturer_name: ' fab  a ' },
      { id: 'c', ...base, manufacturer_lot: 'L2' },
    ]);
    expect([...ids].sort()).toEqual(['a', 'b']);
  });
  it('sinaliza validade próxima', () => {
    expect(isNearExpiry('2026-12-15', prod)).toBe(true);
    expect(isNearExpiry('2027-01-30', prod)).toBe(false);
  });
});
