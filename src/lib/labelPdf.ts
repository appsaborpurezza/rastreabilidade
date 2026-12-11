// Etiqueta de identificação do tonel de aguardente (100 × 150 mm). jsPDF é carregado sob demanda.
import { formatDateBR, formatDateTimeBR, formatQuantity } from './format';
import { RELEASE_LABEL, type SpiritReceipt } from './types';
import { loadLogoDataUrl } from './pdf';

const DARK: [number, number, number] = [23, 43, 61];
const GREY: [number, number, number] = [100, 116, 139];
const BLUE: [number, number, number] = [7, 85, 139];

export function labelFileName(r: Pick<SpiritReceipt, 'internal_lot'>) {
  return `ETIQUETA_${r.internal_lot.replace(/[^A-Za-z0-9-]/g, '_')}.pdf`;
}

export async function buildSpiritLabel(r: SpiritReceipt, opts: { logoDataUrl?: string | null; now?: Date } = {}) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: [100, 150], orientation: 'portrait' });
  const W = 100;
  const m = 6;
  const ni = 'Não informado';

  doc.setDrawColor(...DARK);
  doc.setLineWidth(0.6);
  doc.rect(3, 3, W - 6, 144);

  let x = m;
  if (opts.logoDataUrl) {
    try {
      doc.addImage(opts.logoDataUrl, 'PNG', m, 7, 13, 14);
      x = m + 16;
    } catch {
      /* sem logo */
    }
  }
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...BLUE);
  doc.setFontSize(11);
  doc.text('Sabor Purezza Massas', x, 12);
  doc.setTextColor(...DARK);
  doc.setFontSize(9);
  doc.text('IDENTIFICAÇÃO DE TONEL · AGUARDENTE', x, 17.5);

  doc.setFontSize(8);
  doc.setTextColor(...GREY);
  doc.setFont('helvetica', 'normal');
  doc.text('LOTE INTERNO', W / 2, 30, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...DARK);
  doc.setFontSize(r.internal_lot.length > 10 ? 26 : 34);
  doc.text(r.internal_lot, W / 2, 43, { align: 'center' });

  doc.setFontSize(13);
  doc.text(`TONEL ${r.barrel_id}`, W / 2, 52, { align: 'center' });

  const rows: [string, string][] = [
    ['Produto', r.product_name],
    ['Fabricante', r.manufacturer_name],
    ['Fornecedor', r.supplier_name],
    ['Nota fiscal', r.invoice_number],
    ['Recebimento', formatDateBR(r.received_date)],
    ['Quantidade', `${formatQuantity(r.quantity_liters)} L`],
    ['Lote fabricante', r.manufacturer_lot ?? ni],
    ['Fabricação', formatDateBR(r.manufacturing_date) || ni],
    ['Validade', formatDateBR(r.expiration_date) || ni],
  ];
  let y = 62;
  doc.setLineWidth(0.2);
  doc.setDrawColor(203, 213, 225);
  for (const [k, v] of rows) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...GREY);
    doc.text(k, m, y);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...DARK);
    const lines = doc.splitTextToSize(v, W - m * 2 - 28) as string[];
    doc.text(lines.slice(0, 2), m + 28, y);
    y += lines.length > 1 ? 9.5 : 6.5;
    doc.line(m, y - 4, W - m, y - 4);
  }

  // Situação de liberação em destaque
  const st = RELEASE_LABEL[r.release_status].toUpperCase();
  const fill: [number, number, number] = r.release_status === 'LIBERADO' ? [22, 128, 61] : r.release_status === 'BLOQUEADO' ? [185, 28, 28] : [180, 83, 9];
  doc.setFillColor(...fill);
  doc.rect(m, 126, W - m * 2, 10, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.text(`SITUAÇÃO: ${st}`, W / 2, 133, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(...GREY);
  doc.text(`Registrado por ${r.created_by_name} · Emitida em ${formatDateTimeBR(opts.now ?? new Date())}`, W / 2, 142, { align: 'center' });

  return { doc, fileName: labelFileName(r) };
}

export async function spiritLabelAction(r: SpiritReceipt, action: 'print' | 'download') {
  const logo = await loadLogoDataUrl();
  const { doc, fileName } = await buildSpiritLabel(r, { logoDataUrl: logo });
  if (action === 'download') return doc.save(fileName);
  doc.autoPrint();
  const url = URL.createObjectURL(new File([doc.output('blob')], fileName, { type: 'application/pdf' }));
  const w = window.open(url, '_blank');
  if (!w) doc.save(fileName);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
