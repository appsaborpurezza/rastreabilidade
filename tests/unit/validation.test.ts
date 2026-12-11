import { describe, expect, it } from 'vitest';
import { emptyDraft, validateDraft, findDuplicateIds, isNearExpiry } from '../../src/lib/validation';

const prod = '2026-12-11';
const ok = { ...emptyDraft('Farinha', 'kg'), manufacturer_name: 'Fab A', manufacturer_lot: '00FT1', expiration_date: '10/03/2027', quantity: '75' };

describe('validação de registros', () => {
  it('aceita registro completo e preserva o lote como texto', () => {
    const r = validateDraft(ok, 'PADRAO', prod);
    expect(r.payload?.manufacturer_lot).toBe('00FT1');
    expect(r.payload?.quantity).toBe('75');
    expect(r.payload?.expiration_date).toBe('2027-03-10');
  });
  it('aceita registro sem fabricação (cenário 18)', () => {
    expect(validateDraft({ ...ok, manufacturing_date: '' }, 'PADRAO', prod).payload).not.toBeNull();
  });
  it('bloqueia validade ausente (cenário 19)', () => {
    expect(validateDraft({ ...ok, expiration_date: '' }, 'PADRAO', prod).errors.expiration_date).toMatch(/validade/i);
  });
  it('bloqueia ingrediente vencido (cenário 20)', () => {
    expect(validateDraft({ ...ok, expiration_date: '10/12/2026' }, 'PADRAO', prod).errors.expiration_date).toMatch(/vencida/i);
    expect(validateDraft({ ...ok, expiration_date: '11/12/2026' }, 'PADRAO', prod).payload).not.toBeNull();
  });
  it('bloqueia quantidade inválida (cenário 21)', () => {
    for (const q of ['0', '0,000', '-1', 'abc', '1,2345']) {
      expect(validateDraft({ ...ok, quantity: q }, 'PADRAO', prod).payload, q).toBeNull();
    }
    expect(validateDraft({ ...ok, quantity: '0,5' }, 'PADRAO', prod).payload?.quantity).toBe('0.5');
  });
  it('bloqueia fabricação futura e validade antes da fabricação', () => {
    expect(validateDraft({ ...ok, manufacturing_date: '12/12/2026' }, 'PADRAO', prod).errors.manufacturing_date).toBeTruthy();
    expect(validateDraft({ ...ok, manufacturing_date: '01/12/2026', expiration_date: '30/11/2026' }, 'PADRAO', prod).errors.expiration_date).toBeTruthy();
  });
  it('V1.1: ingrediente comum exige produto, fabricante, lote, validade e quantidade (sem dispensa)', () => {
    const water = { ...emptyDraft('Rede pública', 'L'), quantity: '40' };
    const r = validateDraft(water, 'PADRAO', prod);
    expect(r.payload).toBeNull();
    expect(r.errors.manufacturer_name).toBeTruthy();
    expect(r.errors.manufacturer_lot).toBeTruthy();
    expect(r.errors.expiration_date).toBeTruthy();
    expect(validateDraft({ ...ok, product_name: '' }, 'PADRAO', prod).errors.product_name).toBeTruthy();
  });
  it('V1.1: aguardente exige o lote interno e a quantidade; dados vêm do recebimento', () => {
    const base = { ...emptyDraft('', 'L'), quantity: '12,5' };
    expect(validateDraft(base, 'AGUARDENTE', prod).errors.spirit_receipt_id).toMatch(/lote interno/i);
    const r = validateDraft({ ...base, spirit_receipt_id: 'rec-1' }, 'AGUARDENTE', prod);
    expect(r.payload?.spirit_receipt_id).toBe('rec-1');
    expect(r.payload?.quantity).toBe('12.5');
    expect(r.payload?.manufacturer_name).toBeNull();
    expect(r.payload?.expiration_date).toBeNull();
    expect(validateDraft({ ...base, spirit_receipt_id: 'rec-1', quantity: '' }, 'AGUARDENTE', prod).payload).toBeNull();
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
  it('V1.1: duplicidade de aguardente considera o lote interno', () => {
    const base = { product_name: '', manufacturer_name: null, manufacturer_lot: null, manufacturing_date: null, expiration_date: null };
    const ids = findDuplicateIds([
      { id: 'a', ...base, spirit_receipt_id: 'r1' },
      { id: 'b', ...base, spirit_receipt_id: 'r1' },
      { id: 'c', ...base, spirit_receipt_id: 'r2' },
    ]);
    expect([...ids].sort()).toEqual(['a', 'b']);
  });
  it('sinaliza validade próxima', () => {
    expect(isNearExpiry('2026-12-15', prod)).toBe(true);
    expect(isNearExpiry('2027-01-30', prod)).toBe(false);
  });
});
