// Ficha de Rastreabilidade do Lote (A4). jsPDF e jspdf-autotable são carregados sob demanda.
import { formatDateBR, formatDateTimeBR, formatQuantity, pdfFileName } from './format';
import { indicators } from './lotCalc';
import type { AuditLog, Lot } from './types';
import { STATUS_LABEL } from './types';

const BLUE: [number, number, number] = [7, 85, 139];
const DARK: [number, number, number] = [23, 43, 61];
const GREY: [number, number, number] = [100, 116, 139];

export interface PdfOptions {
  logoDataUrl?: string | null;
  now?: Date;
}

function na(exempt: string[], field: string, value: string | null | undefined): string {
  if (value) return value;
  return exempt.includes(field) ? 'Não aplicável' : '—';
}

export async function buildLotPdf(lot: Lot, history: AuditLog[], opts: PdfOptions = {}) {
  const [{ jsPDF }, autoTableMod] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const autoTable = autoTableMod.default;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;
  const now = opts.now ?? new Date();
  const corrections = history.filter((h) => h.action.startsWith('CORRECAO'));

  const drawHeader = () => {
    let x = margin;
    if (opts.logoDataUrl) {
      try {
        doc.addImage(opts.logoDataUrl, 'PNG', margin, 8, 20, 22);
        x = margin + 24;
      } catch {
        /* sem logo */
      }
    }
    doc.setTextColor(...BLUE);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text('Sabor Purezza Massas', x, 15);
    doc.setFontSize(12);
    doc.setTextColor(...DARK);
    doc.text('Ficha de Rastreabilidade do Lote', x, 21.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...GREY);
    doc.text(`Lote ${lot.lot_number}  ·  ${STATUS_LABEL[lot.status]}`, x, 27);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, 32, pageW - margin, 32);
  };

  // Bloco de identificação (somente na primeira página)
  drawHeader();
  const v2 = (lot.rules_version ?? 1) >= 2;
  const batches = lot.batch_count ?? 1;
  const kg = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? '—' : `${formatQuantity(v)} kg`);
  const info: [string, string][] = [
    ['Número do lote', lot.lot_number],
    ['Receita', lot.recipe_name_snapshot ?? '—'],
    ['Data e hora de abertura', formatDateTimeBR(lot.created_at)],
    ['Responsável', lot.created_by_name],
    ['Status', STATUS_LABEL[lot.status]],
  ];
  if (v2) {
    info.push(
      ['Data de fabricação', formatDateBR(lot.manufacturing_date) || '—'],
      ['Data de validade', formatDateBR(lot.expiration_date) || '—'],
      ['Prazo de validade', lot.shelf_life_days ? `${lot.shelf_life_days} dias` : '—'],
      ['Quantidade de massadas', String(batches)],
      ['Produção prevista', kg(lot.planned_production_kg)],
      ['Quantidade produzida', lot.produced_quantity ? `${formatQuantity(lot.produced_quantity)} ${lot.produced_unit ?? 'kg'}` : '—'],
    );
  }
  autoTable(doc, {
    startY: 36,
    theme: 'plain',
    body: info,
    styles: { fontSize: 9.5, cellPadding: 1.2, textColor: DARK },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 48, textColor: GREY } },
    margin: { left: margin, right: margin },
  });

  const rows: string[][] = [];
  const packRows: string[][] = [];
  const spiritLines: string[] = [];
  for (const li of lot.rast_production_lot_ingredients ?? []) {
    const exempt = li.tracking_requirements_snapshot?.exempt ?? [];
    if (li.is_packaging) {
      // Embalagem: sem quantidade (não integra o peso da massa).
      if (li.rast_ingredient_records.length === 0) {
        packRows.push([li.ingredient_name_snapshot, li.required ? 'Sem registro' : 'Não utilizada', '', '', '', '']);
      }
      for (const r of li.rast_ingredient_records) {
        packRows.push([
          li.ingredient_name_snapshot,
          r.product_name,
          r.manufacturer_name || '—',
          r.manufacturer_lot || '—',
          r.expiration_date ? formatDateBR(r.expiration_date) : 'Não informada',
          r.notes || '',
        ]);
      }
      continue;
    }
    if (li.rast_ingredient_records.length === 0) {
      rows.push([li.ingredient_name_snapshot, li.required ? 'Sem registro' : 'Não utilizado', '', '', '', '', '']);
      continue;
    }
    for (const r of li.rast_ingredient_records) {
      if (r.spirit_receipt_id) {
        // Aguardente: identificada pelo lote interno do recebimento; dados ausentes aparecem como "Não informado".
        rows.push([
          `${li.ingredient_name_snapshot}\nLote interno ${r.internal_lot_snapshot ?? ''}`,
          r.product_name || '—',
          r.manufacturer_name || 'Não informado',
          r.manufacturer_lot || 'Não informado',
          formatDateBR(r.manufacturing_date) || 'Não informado',
          formatDateBR(r.expiration_date) || 'Não informado',
          r.quantity == null ? '—' : `${formatQuantity(r.quantity)} ${r.unit ?? ''}`,
        ]);
        spiritLines.push(
          `${r.internal_lot_snapshot ?? ''}: tonel ${r.barrel_id_snapshot ?? '—'} · fornecedor ${r.supplier_name_snapshot ?? '—'} · NF ${r.invoice_number_snapshot ?? '—'}`,
        );
        continue;
      }
      rows.push([
        li.ingredient_name_snapshot,
        r.product_name,
        na(exempt, 'manufacturer', r.manufacturer_name),
        na(exempt, 'manufacturer_lot', r.manufacturer_lot),
        formatDateBR(r.manufacturing_date) || '—',
        r.expiration_date ? formatDateBR(r.expiration_date) : na(exempt, 'expiration_date', null),
        r.quantity == null ? '—' : `${formatQuantity(r.quantity)} ${r.unit ?? ''}`,
      ]);
    }
  }

  const lastY = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY ?? 60;
  const sectionTitle = (title: string) => {
    let ty = lastY() + 7;
    if (ty > pageH - 40) {
      doc.addPage();
      drawHeader();
      ty = 42;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...BLUE);
    doc.text(title, margin, ty);
    return ty + 2;
  };
  autoTable(doc, {
    startY: sectionTitle('Ingredientes da massa'),
    head: [['Ingrediente', 'Produto', 'Fabricante', 'Lote do fabricante', 'Fabricação', 'Validade', 'Quantidade']],
    body: rows,
    showHead: 'everyPage',
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 1.6, textColor: DARK, lineColor: [226, 232, 240], overflow: 'linebreak' },
    headStyles: { fillColor: BLUE, textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [243, 246, 249] },
    columnStyles: { 4: { cellWidth: 20 }, 5: { cellWidth: 20 }, 6: { cellWidth: 24, halign: 'right' } },
    margin: { left: margin, right: margin, top: 36, bottom: 18 },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) drawHeader();
    },
  });

  const tableBase = {
    showHead: 'everyPage' as const,
    theme: 'grid' as const,
    styles: { fontSize: 8.5, cellPadding: 1.6, textColor: DARK, lineColor: [226, 232, 240] as [number, number, number], overflow: 'linebreak' as const },
    headStyles: { fillColor: BLUE, textColor: [255, 255, 255] as [number, number, number], fontStyle: 'bold' as const },
    alternateRowStyles: { fillColor: [243, 246, 249] as [number, number, number] },
    margin: { left: margin, right: margin, top: 36, bottom: 18 },
    didDrawPage: (data: { pageNumber: number }) => {
      if (data.pageNumber > 1) drawHeader();
    },
  };
  if (packRows.length) {
    autoTable(doc, {
      ...tableBase,
      startY: sectionTitle('Embalagens em contato com o alimento'),
      head: [['Embalagem', 'Produto', 'Fabricante', 'Lote da embalagem', 'Validade', 'Observação']],
      body: packRows,
      columnStyles: { 4: { cellWidth: 22 } },
    });
  }
  if (v2) {
    const ind = indicators(lot.produced_quantity, lot.planned_production_kg, batches);
    const summary: [string, string][] = [
      ['Massadas', String(batches)],
      ['Rendimento previsto por massada', kg(lot.yield_kg_per_batch_snapshot)],
      ['Produção prevista', kg(lot.planned_production_kg)],
      [
        'Peso teórico dos ingredientes',
        lot.theoretical_weight_kg == null
          ? 'Não calculado (falta fator de conversão)'
          : `${kg(lot.theoretical_weight_kg)}${lot.theoretical_weight_complete === false ? ' (incompleto)' : ''}`,
      ],
      ['Quantidade produzida', lot.produced_quantity ? kg(lot.produced_quantity) : '—'],
      ['Rendimento real por massada', kg(ind.yieldPerBatchKg)],
      ['Diferença em relação ao previsto', kg(ind.differenceKg)],
      ['Produzido / previsto', ind.percentOfPlanned ? `${ind.percentOfPlanned.replace('.', ',')}%` : '—'],
    ];
    if (lot.shelf_life_reason) summary.push(['Justificativa do prazo de validade', lot.shelf_life_reason]);
    autoTable(doc, {
      ...tableBase,
      startY: sectionTitle('Resumo da produção'),
      theme: 'plain',
      body: summary,
      styles: { fontSize: 9, cellPadding: 1.2, textColor: DARK },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 70, textColor: GREY } },
    });
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(...GREY);
    doc.text('Diferenças entre previsto e produzido são indicadores e não representam perda.', margin, lastY() + 4);
  }

  // Rodapé de informações
  let y = lastY() + (v2 ? 11 : 6);
  const lines: string[] = [];
  if (spiritLines.length) {
    lines.push('Aguardente (recebimento):');
    for (const l of spiritLines) lines.push(`  • ${l}`);
  }
  if (lot.status === 'CONCLUIDO' || lot.finalized_at) {
    lines.push(`Finalizado em: ${formatDateTimeBR(lot.finalized_at)}${lot.finalized_by_name ? ` por ${lot.finalized_by_name}` : ''}`);
  }
  if (!v2 && lot.produced_quantity) lines.push(`Quantidade produzida: ${formatQuantity(lot.produced_quantity)} ${lot.produced_unit ?? ''}`);
  if (lot.notes) lines.push(`Observações: ${lot.notes}`);
  if (lot.status === 'CANCELADO') {
    lines.push(`Lote CANCELADO em ${formatDateTimeBR(lot.cancelled_at)} por ${lot.cancelled_by_name ?? ''}. Motivo: ${lot.cancellation_reason ?? ''}`);
  }
  if (corrections.length) {
    lines.push(`Este lote possui ${corrections.length} correção(ões) administrativa(s) após a conclusão:`);
    for (const c of corrections) {
      lines.push(`  • ${formatDateTimeBR(c.performed_at)} — ${c.performed_by_name ?? ''}: ${c.reason ?? ''}`);
    }
  } else {
    lines.push('Sem correções posteriores à conclusão.');
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...DARK);
  for (const l of lines) {
    const wrapped = doc.splitTextToSize(l, pageW - margin * 2) as string[];
    for (const w of wrapped) {
      if (y > pageH - 22) {
        doc.addPage();
        drawHeader();
        y = 40;
      }
      doc.text(w, margin, y);
      y += 4.8;
    }
  }

  // Número de página e emissão em todas as páginas
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(...GREY);
    doc.text(`Emitido em ${formatDateTimeBR(now)} (horário de Brasília)`, margin, pageH - 8);
    doc.text(`Página ${i} de ${total}`, pageW - margin, pageH - 8, { align: 'right' });
  }

  return { doc, fileName: pdfFileName(lot.lot_number), pages: total };
}

export async function loadLogoDataUrl(): Promise<string | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}logo.png`);
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => resolve(null);
      r.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export type PdfAction = 'view' | 'download' | 'print';

export async function lotPdfAction(lot: Lot, history: AuditLog[], action: PdfAction) {
  const logo = await loadLogoDataUrl();
  const { doc, fileName } = await buildLotPdf(lot, history, { logoDataUrl: logo });
  if (action === 'download') {
    doc.save(fileName);
    return;
  }
  if (action === 'print') doc.autoPrint();
  const blob = doc.output('blob');
  const url = URL.createObjectURL(new File([blob], fileName, { type: 'application/pdf' }));
  const w = window.open(url, '_blank');
  if (!w) doc.save(fileName); // bloqueador de pop-up: baixa o arquivo
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
