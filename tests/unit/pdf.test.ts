import { describe, expect, it } from 'vitest';
import { buildLotPdf } from '../../src/lib/pdf';
import { lot, lotIngredient } from '../fixtures/lot';

describe('Ficha de rastreabilidade em PDF', () => {
  it('gera ficha de uma página com nome padrão (cenário 34)', async () => {
    const l = lot([lotIngredient('Farinha', 2), lotIngredient('Sal', 1), lotIngredient('Água', 1, { tracking_requirements_snapshot: { exempt: ['manufacturer', 'manufacturer_lot', 'expiration_date'] } })]);
    const { doc, fileName, pages } = await buildLotPdf(l, [], { now: new Date('2026-12-11T15:00:00Z') });
    expect(fileName).toBe('RASTREABILIDADE_LOTE_000125.pdf');
    expect(pages).toBe(1);
    const out = doc.output();
    expect(out).toContain('Ficha de Rastreabilidade do Lote');
    expect(out).toContain('000125');
    expect(out).toContain('Página 1 de 1');
  });
  it('gera várias páginas e repete o cabeçalho (cenário 35)', async () => {
    const many = Array.from({ length: 12 }, (_, i) => lotIngredient(`Ingrediente ${i + 1}`, 6));
    const { doc, pages } = await buildLotPdf(lot(many), [
      { id: 'h', entity_type: 'registro', entity_id: 'x', production_lot_id: 'lot', action: 'CORRECAO', previous_data: {}, new_data: {}, reason: 'Lote digitado errado', performed_by_name: 'Admin', performed_at: '2026-12-11T16:00:00Z' },
    ]);
    expect(pages).toBeGreaterThan(1);
    const out = doc.output();
    // cabeçalho da tabela aparece em todas as páginas
    const heads = out.split('Lote do fabricante').length - 1;
    expect(heads).toBeGreaterThanOrEqual(pages);
    expect(out).toContain(`Página ${pages} de ${pages}`);
    expect(out).toContain('corre');
  });
});
