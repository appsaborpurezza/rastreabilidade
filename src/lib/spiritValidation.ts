// Validação do formulário de recebimento de aguardente (espelha rast_private.validate_receipt no banco).
import { decimalPlaces, formatDateBR, formatQuantity, parseDateBR, parseQuantity, todayISO } from './format';
import type { ReleaseStatus, SpiritReceipt } from './types';
import type { SpiritInput } from './api';

export interface FormState {
  product_name: string;
  manufacturer_name: string;
  supplier_name: string;
  invoice_number: string;
  received_date: string;
  quantity_liters: string;
  barrel_id: string;
  manufacturer_lot: string;
  manufacturing_date: string;
  expiration_date: string;
  missing_info_justification: string;
  notes: string;
  release_status: ReleaseStatus;
}
export type FormErrors = Partial<Record<keyof FormState, string>>;

export function fromReceipt(r: SpiritReceipt | null): FormState {
  return {
    product_name: r?.product_name ?? 'Aguardente de cana',
    manufacturer_name: r?.manufacturer_name ?? '',
    supplier_name: r?.supplier_name ?? '',
    invoice_number: r?.invoice_number ?? '',
    received_date: formatDateBR(r?.received_date ?? todayISO()),
    quantity_liters: r ? formatQuantity(r.quantity_liters).replace(/\./g, '') : '',
    barrel_id: r?.barrel_id ?? '',
    manufacturer_lot: r?.manufacturer_lot ?? '',
    manufacturing_date: formatDateBR(r?.manufacturing_date),
    expiration_date: formatDateBR(r?.expiration_date),
    missing_info_justification: r?.missing_info_justification ?? '',
    notes: r?.notes ?? '',
    release_status: r?.release_status ?? 'PENDENTE',
  };
}

export function validateSpiritForm(f: FormState, today = todayISO()): { errors: FormErrors; payload: SpiritInput | null } {
  const e: FormErrors = {};
  const req = (k: keyof FormState, msg: string) => { if (!String(f[k]).trim()) e[k] = msg; };
  req('product_name', 'Informe o produto.');
  req('manufacturer_name', 'Informe o fabricante.');
  req('supplier_name', 'Informe o fornecedor.');
  req('invoice_number', 'Informe a nota fiscal.');
  req('barrel_id', 'Informe o tonel.');
  const received = parseDateBR(f.received_date);
  if (!f.received_date.trim()) e.received_date = 'Informe a data de recebimento.';
  else if (!received) e.received_date = 'Data inválida.';
  else if (received > today) e.received_date = 'A data de recebimento não pode ser futura.';
  const qty = parseQuantity(f.quantity_liters);
  if (!f.quantity_liters.trim()) e.quantity_liters = 'Informe a quantidade em litros.';
  else if (!qty || Number(qty) <= 0 || decimalPlaces(qty) > 3) e.quantity_liters = 'Quantidade inválida (até 3 casas decimais).';
  const mfg = f.manufacturing_date.trim() ? parseDateBR(f.manufacturing_date) : null;
  const exp = f.expiration_date.trim() ? parseDateBR(f.expiration_date) : null;
  if (f.manufacturing_date.trim() && !mfg) e.manufacturing_date = 'Data inválida.';
  if (f.expiration_date.trim() && !exp) e.expiration_date = 'Data inválida.';
  if (mfg && received && mfg > received) e.manufacturing_date = 'A fabricação não pode ser posterior ao recebimento.';
  if (mfg && exp && exp < mfg) e.expiration_date = 'A validade não pode ser anterior à fabricação.';
  const missing = !f.manufacturer_lot.trim() || !f.manufacturing_date.trim() || !f.expiration_date.trim();
  if (missing && f.missing_info_justification.trim().length < 10) {
    e.missing_info_justification = 'Explique por que lote, fabricação ou validade não foram informados (mínimo de 10 caracteres).';
  }
  if (Object.keys(e).length) return { errors: e, payload: null };
  return {
    errors: e,
    payload: {
      product_name: f.product_name.trim(),
      manufacturer_name: f.manufacturer_name.trim(),
      supplier_name: f.supplier_name.trim(),
      invoice_number: f.invoice_number.trim(),
      received_date: received!,
      quantity_liters: qty!,
      barrel_id: f.barrel_id.trim(),
      manufacturer_lot: f.manufacturer_lot.trim() || null,
      manufacturing_date: mfg,
      expiration_date: exp,
      missing_info_justification: missing ? f.missing_info_justification.trim() : null,
      notes: f.notes.trim() || null,
      release_status: f.release_status,
    },
  };
}

