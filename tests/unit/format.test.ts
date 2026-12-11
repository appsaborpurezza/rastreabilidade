import { describe, expect, it } from 'vitest';
import {
  formatDateBR, parseDateBR, maskDateInput, formatQuantity, parseQuantity, sumByUnit, formatTotals,
  formatLotNumber, todayISO, formatDateTimeBR, pdfFileName, addDaysISO,
} from '../../src/lib/format';

describe('datas', () => {
  it('formata e interpreta DD/MM/AAAA', () => {
    expect(formatDateBR('2026-12-01')).toBe('01/12/2026');
    expect(parseDateBR('01/12/2026')).toBe('2026-12-01');
    expect(parseDateBR('31/02/2026')).toBeNull();
    expect(parseDateBR('29/02/2028')).toBe('2028-02-29');
    expect(parseDateBR('2026-12-01')).toBeNull();
  });
  it('aplica máscara ao digitar', () => {
    expect(maskDateInput('0112')).toBe('01/12');
    expect(maskDateInput('01122026')).toBe('01/12/2026');
    expect(maskDateInput('01/12/20269')).toBe('01/12/2026');
  });
  it('usa o horário de Brasília', () => {
    // 02:30 UTC = 23:30 do dia anterior em Brasília
    expect(formatDateTimeBR('2026-12-11T02:30:00Z')).toBe('10/12/2026 23:30');
    expect(todayISO(new Date('2026-12-11T02:30:00Z'))).toBe('2026-12-10');
    expect(addDaysISO('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('quantidades', () => {
  it('aceita vírgula decimal e separador de milhar', () => {
    expect(parseQuantity('1.250,5')).toBe('1250.5');
    expect(parseQuantity('25,50')).toBe('25.5');
    expect(parseQuantity('0,750')).toBe('0.75');
    expect(parseQuantity('abc')).toBeNull();
    expect(formatQuantity('1250.5')).toBe('1.250,5');
    expect(formatQuantity(100)).toBe('100');
  });
  it('soma sem erro de ponto flutuante, por unidade (cenário 17)', () => {
    const t = sumByUnit([
      { quantity: '75', unit: 'kg' },
      { quantity: '25.5', unit: 'kg' },
      { quantity: '0.1', unit: 'L' },
      { quantity: '0.2', unit: 'L' },
    ]);
    expect(t).toEqual({ kg: '100.5', L: '0.3' });
    expect(formatTotals(t)).toBe('100,5 kg + 0,3 L');
  });
});

describe('numeração', () => {
  it('formata conforme configuração', () => {
    expect(formatLotNumber('', 125, 6)).toBe('000125');
    expect(formatLotNumber('SP-', 125, 6)).toBe('SP-000125');
    expect(formatLotNumber('', 1234567, 6)).toBe('1234567');
    expect(pdfFileName('000125')).toBe('RASTREABILIDADE_LOTE_000125.pdf');
    expect(pdfFileName('SP/000125')).toBe('RASTREABILIDADE_LOTE_SP_000125.pdf');
  });
});
