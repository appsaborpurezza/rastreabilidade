import { describe, expect, it } from 'vitest';
import { buildLotPdf } from '../../src/lib/pdf';
import { lot, lotIngredient } from '../fixtures/lot';

describe('Ficha de rastreabilidade em PDF', () => {
  it('gera ficha de uma página com nome padrão, inclusive registro histórico com dispensa (cenário 34)', async () => {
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
  it('V1.1: mostra lote interno, tonel, fornecedor e NF da aguardente', async () => {
    const ag = lotIngredient('Aguardente', 0, { ingredient_kind: 'AGUARDENTE', unit: 'L' });
    ag.rast_ingredient_records = [{
      id: 'r', production_lot_ingredient_id: ag.id, product_name: 'Aguardente de cana', manufacturer_name: 'Alambique Teste', manufacturer_lot: null,
      manufacturing_date: null, expiration_date: null, quantity: '12.5', unit: 'L', spirit_receipt_id: 'rec', internal_lot_snapshot: 'AG-000001',
      supplier_name_snapshot: 'Distribuidora Teste', invoice_number_snapshot: '12345', barrel_id_snapshot: 'T-07', version: 1,
      created_at: '2026-12-11T10:00:00Z', created_by: 'u1', updated_at: '2026-12-11T10:00:00Z',
    }];
    const { doc } = await buildLotPdf(lot([lotIngredient('Sal', 1), ag]), []);
    const out = doc.output();
    expect(out).toContain('AG-000001');
    expect(out).toContain('tonel T-07');
    expect(out).toContain('NF 12345');
  });
});
