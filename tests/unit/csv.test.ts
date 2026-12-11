import { describe, expect, it } from 'vitest';
import { toCsv } from '../../src/lib/csv';

describe('CSV para Excel', () => {
  it('usa BOM, ponto e vírgula e escapa campos', () => {
    const csv = toCsv(['Lote', 'Obs'], [['000125', 'tem; ponto e vírgula'], ['000126', '=SOMA(1)']]);
    expect(csv.startsWith('﻿Lote;Obs\r\n')).toBe(true);
    expect(csv).toContain('000125;"tem; ponto e vírgula"');
    expect(csv).toContain(`000126;"'=SOMA(1)"`);
  });
});
