import { describe, expect, it } from 'vitest';
import { fromReceipt, validateSpiritForm } from '../../src/lib/spiritValidation';
import { buildSpiritLabel, labelFileName } from '../../src/lib/labelPdf';
import { draftStorageKey } from '../../src/lib/useLotDrafts';
import type { SpiritReceipt } from '../../src/lib/types';

const today = '2026-12-11';
const full = {
  ...fromReceipt(null),
  product_name: 'Aguardente de cana',
  manufacturer_name: 'Alambique Teste',
  supplier_name: 'Distribuidora Teste',
  invoice_number: '12345',
  received_date: '10/12/2026',
  quantity_liters: '200,5',
  barrel_id: 'T-07',
  manufacturer_lot: 'AL-9',
  manufacturing_date: '01/10/2026',
  expiration_date: '01/10/2028',
};

describe('recebimento de aguardente: validação do formulário', () => {
  it('aceita recebimento completo e converte datas e litros', () => {
    const { payload } = validateSpiritForm(full, today);
    expect(payload?.received_date).toBe('2026-12-10');
    expect(payload?.quantity_liters).toBe('200.5');
    expect(payload?.missing_info_justification).toBeNull();
    expect(payload?.release_status).toBe('PENDENTE');
  });
  it('exige os campos do recebimento', () => {
    for (const k of ['manufacturer_name', 'supplier_name', 'invoice_number', 'barrel_id', 'received_date', 'quantity_liters', 'product_name'] as const) {
      expect(validateSpiritForm({ ...full, [k]: '' }, today).errors[k], k).toBeTruthy();
    }
  });
  it('não inventa datas: sem lote, fabricação ou validade exige justificativa', () => {
    const noDates = { ...full, manufacturing_date: '', expiration_date: '', manufacturer_lot: '' };
    expect(validateSpiritForm(noDates, today).errors.missing_info_justification).toBeTruthy();
    const ok = validateSpiritForm({ ...noDates, missing_info_justification: 'Fabricante não informa no tonel.' }, today);
    expect(ok.payload?.manufacturing_date).toBeNull();
    expect(ok.payload?.expiration_date).toBeNull();
    expect(ok.payload?.manufacturer_lot).toBeNull();
  });
  it('bloqueia recebimento futuro, fabricação após recebimento e validade antes da fabricação', () => {
    expect(validateSpiritForm({ ...full, received_date: '12/12/2026' }, today).errors.received_date).toMatch(/futura/);
    expect(validateSpiritForm({ ...full, manufacturing_date: '11/12/2026' }, today).errors.manufacturing_date).toBeTruthy();
    expect(validateSpiritForm({ ...full, expiration_date: '01/09/2026' }, today).errors.expiration_date).toBeTruthy();
  });
  it('bloqueia quantidade inválida', () => {
    for (const q of ['0', '-3', 'abc', '1,2345']) expect(validateSpiritForm({ ...full, quantity_liters: q }, today).payload, q).toBeNull();
  });
});

describe('etiqueta do tonel', () => {
  const r: SpiritReceipt = {
    id: 'x', internal_lot: 'AG-000001', numeric_sequence: 1, product_name: 'Aguardente de cana', manufacturer_name: 'Alambique Teste',
    supplier_name: 'Distribuidora Teste', invoice_number: '12345', received_date: '2026-12-10', quantity_liters: '200.5', barrel_id: 'T-07',
    manufacturer_lot: null, manufacturing_date: null, expiration_date: null, missing_info_justification: 'Sem dados no tonel.', notes: null,
    release_status: 'LIBERADO', release_reason: null, released_at: null, released_by_name: null, version: 1, created_at: '2026-12-10T10:00:00Z',
    created_by: 'u1', created_by_name: 'Líder Teste', updated_at: '2026-12-10T10:00:00Z',
  };
  it('mostra lote interno, tonel, situação e "Não informado" para dados ausentes', async () => {
    const { doc, fileName } = await buildSpiritLabel(r, { now: new Date('2026-12-11T12:00:00Z') });
    expect(fileName).toBe(labelFileName(r));
    expect(fileName).toBe('ETIQUETA_AG-000001.pdf');
    const out = doc.output();
    expect(out).toContain('AG-000001');
    expect(out).toContain('TONEL T-07');
    expect(out).toContain('Informado'.slice(1)); // "Não informado"
    expect(out).toContain('LIBERADO');
    expect(doc.getNumberOfPages()).toBe(1);
  });
});

describe('rascunhos locais', () => {
  it('a chave do rascunho é ligada ao usuário e ao lote', () => {
    expect(draftStorageKey('u1', 'L1')).not.toBe(draftStorageKey('u2', 'L1'));
    expect(draftStorageKey('u1', 'L1')).not.toBe(draftStorageKey('u1', 'L2'));
  });
});
