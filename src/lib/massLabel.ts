// Etiqueta de massa em processo (40 × 25 mm, uma coluna, paisagem, monocromática).
// Um único cálculo de layout alimenta a impressão pelo navegador (HTML + @page) e o PDF alternativo,
// para que a prévia, o papel e o PDF fiquem iguais.
// A etiqueta é apenas um auxílio físico de identificação: a rastreabilidade continua sendo do lote inteiro.
import { formatDateBR } from './format';

// ---------------------------------------------------------------------------
// Configuração por computador (fica neste navegador; não afeta outros computadores)
// ---------------------------------------------------------------------------
export type PrintMethod = 'NAVEGADOR' | 'PDF' | 'QZ_TRAY';

export interface LabelConfig {
  method: PrintMethod;
  /** Nome da impressora, para referência (no navegador a escolha é feita na janela de impressão). */
  printerName: string;
  widthMm: number;
  heightMm: number;
  dpi: 203 | 300;
  /** Ajuste fino (calibração) da posição do conteúdo, em mm. Positivo = direita / para baixo. */
  offsetXmm: number;
  offsetYmm: number;
  /** Espaço entre etiquetas (gap) informado no driver da impressora. Guardado para referência. */
  gapMm: number;
  /** Margem interna de segurança, em mm. */
  marginMm: number;
}

export const DEFAULT_LABEL_CONFIG: LabelConfig = {
  method: 'NAVEGADOR',
  printerName: '',
  widthMm: 40,
  heightMm: 25,
  dpi: 203,
  offsetXmm: 0,
  offsetYmm: 0,
  gapMm: 3,
  marginMm: 1.5,
};

export const LABEL_CONFIG_KEY = 'sp-rast-etiqueta-config';
/** Limite seguro de etiquetas por impressão (o servidor aceita até 500 por registro). */
export const MAX_LABELS = 100;

const clamp = (v: unknown, min: number, max: number, def: number) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

export function sanitizeConfig(raw: Partial<LabelConfig> | null | undefined): LabelConfig {
  const d = DEFAULT_LABEL_CONFIG;
  const r = raw ?? {};
  return {
    method: r.method === 'PDF' || r.method === 'QZ_TRAY' ? r.method : 'NAVEGADOR',
    printerName: typeof r.printerName === 'string' ? r.printerName.slice(0, 120) : '',
    widthMm: clamp(r.widthMm, 20, 120, d.widthMm),
    heightMm: clamp(r.heightMm, 10, 120, d.heightMm),
    dpi: r.dpi === 300 ? 300 : 203,
    offsetXmm: clamp(r.offsetXmm, -5, 5, 0),
    offsetYmm: clamp(r.offsetYmm, -5, 5, 0),
    gapMm: clamp(r.gapMm, 0, 20, d.gapMm),
    marginMm: clamp(r.marginMm, 0, 5, d.marginMm),
  };
}

export function loadLabelConfig(storage: Pick<Storage, 'getItem'> | null = safeStorage()): LabelConfig {
  try {
    return sanitizeConfig(JSON.parse(storage?.getItem(LABEL_CONFIG_KEY) ?? 'null'));
  } catch {
    return { ...DEFAULT_LABEL_CONFIG };
  }
}

export function saveLabelConfig(cfg: LabelConfig, storage: Pick<Storage, 'setItem'> | null = safeStorage()) {
  storage?.setItem(LABEL_CONFIG_KEY, JSON.stringify(sanitizeConfig(cfg)));
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Pontos de impressão (dots) da etiqueta na resolução escolhida. 40 × 25 mm a 203 DPI ≈ 320 × 200. */
export function dots(cfg: Pick<LabelConfig, 'widthMm' | 'heightMm' | 'dpi'>) {
  return { w: Math.round((cfg.widthMm / 25.4) * cfg.dpi), h: Math.round((cfg.heightMm / 25.4) * cfg.dpi) };
}

// ---------------------------------------------------------------------------
// Conteúdo
// ---------------------------------------------------------------------------
export interface MassLabelData {
  lotNumber: string;
  recipeName: string;
  /** Data de fabricação/produção do lote, ISO. */
  productionDate: string;
  responsible: string;
  /** "01/05" no modo por massada. */
  batchLabel?: string | null;
}

export type LabelMode = 'IDENTICAS' | 'POR_MASSADA';

export function pad2(n: number, total: number) {
  const width = Math.max(2, String(total).length);
  return String(n).padStart(width, '0');
}

/** Lista de etiquetas a imprimir. Por massada: uma etiqueta para cada massada escolhida ("MASSADA: 01/05"). */
export function buildLabelList(base: Omit<MassLabelData, 'batchLabel'>, mode: LabelMode, copies: number, batches: number[], batchCount: number): MassLabelData[] {
  if (mode === 'POR_MASSADA') {
    return [...new Set(batches)]
      .filter((b) => Number.isInteger(b) && b >= 1 && b <= batchCount)
      .sort((a, b) => a - b)
      .map((b) => ({ ...base, batchLabel: `${pad2(b, batchCount)}/${pad2(batchCount, batchCount)}` }));
  }
  const n = Math.max(0, Math.min(MAX_LABELS, Math.floor(copies)));
  return Array.from({ length: n }, () => ({ ...base, batchLabel: null }));
}

// ---------------------------------------------------------------------------
// Layout (mm, origem no canto superior esquerdo; y = linha de base do texto)
// ---------------------------------------------------------------------------
export type Measure = (text: string, sizePt: number, bold: boolean) => number; // largura em mm

const PT = 0.3528; // mm por ponto tipográfico

/** Medida aproximada (Helvetica/Arial) para ambientes sem canvas. */
export const approxMeasure: Measure = (text, sizePt, bold) => {
  let units = 0;
  for (const ch of text) {
    if ('il.,:;|!\'1 '.includes(ch)) units += 0.3;
    else if ('MWmw@'.includes(ch)) units += 0.85;
    else if (ch >= 'A' && ch <= 'Z') units += 0.68;
    else units += 0.56;
  }
  return units * sizePt * PT * (bold ? 1.06 : 1);
};

export interface LabelText {
  text: string;
  x: number;
  y: number;
  size: number;
  bold: boolean;
  align: 'left' | 'right' | 'center';
}
export interface LabelLayout {
  widthMm: number;
  heightMm: number;
  texts: LabelText[];
  rules: { x1: number; x2: number; y: number }[];
  frame: boolean;
  /** Preenchido quando o conteúdo não coube: a impressão deve ser bloqueada (nunca cortar em silêncio). */
  overflow: string | null;
  recipeLines: number;
}

/** Quebra em palavras; palavras maiores que a linha são divididas (sem perder caracteres). */
export function wrapText(text: string, maxMm: number, sizePt: number, bold: boolean, measure: Measure): string[] {
  const words = text.trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  const push = (w: string) => {
    const tryLine = cur ? `${cur} ${w}` : w;
    if (measure(tryLine, sizePt, bold) <= maxMm) {
      cur = tryLine;
      return;
    }
    if (cur) lines.push(cur);
    cur = '';
    if (measure(w, sizePt, bold) <= maxMm) {
      cur = w;
      return;
    }
    let piece = '';
    for (const ch of w) {
      if (measure(piece + ch, sizePt, bold) > maxMm && piece) {
        lines.push(piece);
        piece = ch;
      } else piece += ch;
    }
    cur = piece;
  };
  words.forEach(push);
  if (cur) lines.push(cur);
  return lines;
}

/** Ajusta o tamanho da fonte para caber na largura (até o mínimo). Devolve null se não couber. */
function fitSize(text: string, maxMm: number, start: number, min: number, bold: boolean, measure: Measure): number | null {
  for (let s = start; s >= min - 1e-9; s -= 0.25) if (measure(text, s, bold) <= maxMm) return Math.round(s * 100) / 100;
  return null;
}

/** Abrevia nomes do meio ("Ana Maria Souza Lima" -> "Ana M. S. Lima") quando o nome completo não cabe. */
export function shortName(name: string): string {
  const p = name.trim().split(/\s+/);
  if (p.length <= 2) return name.trim();
  return [p[0], ...p.slice(1, -1).map((x) => (/^(da|de|do|das|dos|e)$/i.test(x) ? '' : `${x[0].toUpperCase()}.`)).filter(Boolean), p[p.length - 1]].join(' ');
}

export function layoutMassLabel(d: MassLabelData, cfg: LabelConfig, measure: Measure = approxMeasure, opts: { frame?: boolean } = {}): LabelLayout {
  const W = cfg.widthMm;
  const H = cfg.heightMm;
  const sx = W / 40;
  const sy = H / 25;
  const sf = Math.min(sx, sy);
  const m = cfg.marginMm;
  const ox = cfg.offsetXmm;
  const oy = cfg.offsetYmm;
  const left = m + ox;
  const right = W - m + ox;
  const inner = right - left;
  const texts: LabelText[] = [];
  const Y = (v: number) => v * sy + oy;
  let overflow: string | null = null;

  // Cabeçalho: SABOR PUREZZA (esquerda) e MASSA EM PROCESSO (direita)
  let hs = 6 * sf;
  while (hs > 4 && measure('SABOR PUREZZA', hs, true) + measure('MASSA EM PROCESSO', hs * 0.9, true) + 1.5 > inner) hs -= 0.25;
  texts.push({ text: 'SABOR PUREZZA', x: left, y: Y(3.4), size: hs, bold: true, align: 'left' });
  texts.push({ text: 'MASSA EM PROCESSO', x: right, y: Y(3.4), size: hs * 0.9, bold: true, align: 'right' });
  const rules = [{ x1: left, x2: right, y: Y(4.4) }];

  // Lote em destaque (+ massada à direita)
  const batch = d.batchLabel ? `MASSADA: ${d.batchLabel}` : null;
  const batchSize = 7 * sf;
  const batchW = batch ? measure(batch, batchSize, true) + 1 : 0;
  texts.push({ text: 'LOTE', x: left, y: Y(6.6), size: 5 * sf, bold: false, align: 'left' });
  const lotSize = fitSize(d.lotNumber, inner - batchW, 15 * sf, 8 * sf, true, measure);
  if (lotSize === null) overflow = 'O número do lote não cabe na etiqueta.';
  texts.push({ text: d.lotNumber, x: left, y: Y(11.4), size: lotSize ?? 8 * sf, bold: true, align: 'left' });
  if (batch) texts.push({ text: batch, x: right, y: Y(11.2), size: batchSize, bold: true, align: 'right' });

  // Receita: quebra de linha, nunca corte silencioso
  texts.push({ text: 'RECEITA', x: left, y: Y(13.8), size: 4.6 * sf, bold: false, align: 'left' });
  let lines: string[] = [];
  let rs = 7 * sf;
  const options: [number, number][] = [
    [7, 2], [6.5, 2], [6, 2], [5.5, 2], [5.5, 3], [5, 3],
  ];
  let ok = false;
  for (const [size, max] of options) {
    rs = size * sf;
    lines = wrapText(d.recipeName || '—', inner, rs, true, measure);
    if (lines.length <= max) {
      ok = true;
      break;
    }
  }
  if (!ok) overflow = overflow ?? 'O nome da receita é longo demais para a etiqueta de 40 × 25 mm. Cadastre um nome mais curto para impressão.';
  const lineH = rs * PT * 1.12;
  const recipeTop = Y(13.8) + lineH;
  lines.slice(0, 3).forEach((ln, i) => texts.push({ text: ln, x: left, y: recipeTop + i * lineH, size: rs, bold: true, align: 'left' }));

  // Rodapé: fabricação e responsável
  const fab = `FABRICAÇÃO: ${formatDateBR(d.productionDate)}`;
  const fs = 5.4 * sf;
  let resp = `RESPONSÁVEL: ${d.responsible.trim()}`;
  let rsz = fitSize(resp, inner, fs, 4.2 * sf, false, measure);
  if (rsz === null) {
    resp = `RESPONSÁVEL: ${shortName(d.responsible)}`;
    rsz = fitSize(resp, inner, fs, 4.2 * sf, false, measure);
  }
  if (rsz === null) overflow = overflow ?? 'O nome do responsável não cabe na etiqueta.';
  const footer1 = Y(21.3);
  const footer2 = Y(23.4);
  const lastRecipe = recipeTop + (Math.min(lines.length, 3) - 1) * lineH;
  if (lastRecipe > footer1 - fs * PT * 0.9) overflow = overflow ?? 'O conteúdo não coube na altura da etiqueta.';
  texts.push({ text: fab, x: left, y: footer1, size: fs, bold: false, align: 'left' });
  texts.push({ text: resp, x: left, y: footer2, size: rsz ?? 4.2 * sf, bold: false, align: 'left' });

  return { widthMm: W, heightMm: H, texts, rules, frame: !!opts.frame, overflow, recipeLines: lines.length };
}

// ---------------------------------------------------------------------------
// HTML para impressão pelo navegador (uma página por etiqueta, sem páginas em branco)
// ---------------------------------------------------------------------------
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const mm = (v: number) => `${Math.round(v * 100) / 100}mm`;

export function labelBodyHTML(l: LabelLayout): string {
  const parts: string[] = [];
  if (l.frame) parts.push(`<div class="frame"></div>`);
  for (const r of l.rules) parts.push(`<div class="rule" style="left:${mm(r.x1)};width:${mm(r.x2 - r.x1)};top:${mm(r.y)}"></div>`);
  for (const t of l.texts) {
    const top = t.y - t.size * PT * 0.8; // linha de base -> topo da caixa (ascendente ≈ 0,8 em)
    const pos =
      t.align === 'right'
        ? `right:${mm(l.widthMm - t.x)}`
        : t.align === 'center'
          ? `left:0;width:${mm(l.widthMm)};text-align:center`
          : `left:${mm(t.x)}`;
    parts.push(`<span style="${pos};top:${mm(top)};font-size:${t.size}pt;font-weight:${t.bold ? 700 : 400}">${esc(t.text)}</span>`);
  }
  return parts.join('');
}

export function labelCss(widthMm: number, heightMm: number) {
  return `@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.label { position: relative; width: ${widthMm}mm; height: ${heightMm}mm; overflow: hidden; break-after: page; page-break-after: always; }
.label:last-child { break-after: auto; page-break-after: auto; }
.label span { position: absolute; white-space: pre; font-family: Arial, Helvetica, sans-serif; color: #000; line-height: 1; }
.label .rule { position: absolute; border-top: 0.25mm solid #000; height: 0; }
.label .frame { position: absolute; inset: 0; border: 0.25mm solid #000; }`;
}

export function labelsDocumentHTML(layouts: LabelLayout[], title = 'Etiquetas'): string {
  const w = layouts[0]?.widthMm ?? 40;
  const h = layouts[0]?.heightMm ?? 25;
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${labelCss(w, h)}</style></head><body>${layouts
    .map((l) => `<div class="label">${labelBodyHTML(l)}</div>`)
    .join('')}</body></html>`;
}

/** Medida real com canvas (navegador). Cai na aproximação quando não há canvas. */
export function canvasMeasure(): Measure {
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return approxMeasure;
    return (text, sizePt, bold) => {
      ctx.font = `${bold ? 700 : 400} ${sizePt}pt Arial, Helvetica, sans-serif`;
      const w = ctx.measureText(text).width; // px a 96 DPI
      return w > 0 ? (w / 96) * 25.4 : approxMeasure(text, sizePt, bold);
    };
  } catch {
    return approxMeasure;
  }
}

/**
 * Abre a janela de impressão do navegador com as etiquetas (iframe oculto, sem sair da tela).
 * Resolve quando a janela de impressão foi aberta e fechada. NÃO confirma impressão física.
 */
export function printLabelsInBrowser(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.title = 'Impressão de etiquetas';
    Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      setTimeout(() => frame.remove(), 1000);
      resolve();
    };
    frame.onload = () => {
      const w = frame.contentWindow;
      if (!w) {
        frame.remove();
        reject(new Error('Não foi possível preparar a impressão neste navegador.'));
        return;
      }
      w.addEventListener('afterprint', cleanup);
      try {
        w.focus();
        w.print(); // bloqueia até a janela fechar na maioria dos navegadores
        setTimeout(cleanup, 500);
      } catch (e) {
        frame.remove();
        reject(e);
      }
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}

// ---------------------------------------------------------------------------
// PDF alternativo (mesmo layout). jsPDF carregado sob demanda.
// ---------------------------------------------------------------------------
export async function buildLabelsPdf(layouts: LabelLayout[]) {
  const { jsPDF } = await import('jspdf');
  const w = layouts[0]?.widthMm ?? 40;
  const h = layouts[0]?.heightMm ?? 25;
  const doc = new jsPDF({ unit: 'mm', format: [w, h], orientation: w > h ? 'landscape' : 'portrait' });
  layouts.forEach((l, i) => {
    if (i > 0) doc.addPage([w, h], w > h ? 'landscape' : 'portrait');
    doc.setTextColor(0, 0, 0);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.25);
    if (l.frame) doc.rect(0.15, 0.15, w - 0.3, h - 0.3);
    l.rules.forEach((r) => doc.line(r.x1, r.y, r.x2, r.y));
    l.texts.forEach((t) => {
      doc.setFont('helvetica', t.bold ? 'bold' : 'normal');
      doc.setFontSize(t.size);
      doc.text(t.text, t.align === 'center' ? w / 2 : t.x, t.y, { align: t.align });
    });
  });
  return doc;
}

/** Medida com as métricas do jsPDF (Helvetica), para o PDF ficar idêntico ao cálculo. */
export async function pdfMeasure(): Promise<Measure> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: [40, 25], orientation: 'landscape' });
  return (text, sizePt, bold) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(sizePt);
    return doc.getTextWidth(text);
  };
}

export function massLabelFileName(lotNumber: string) {
  return `ETIQUETA_MASSA_${lotNumber.replace(/[^A-Za-z0-9-]/g, '_')}.pdf`;
}

// ---------------------------------------------------------------------------
// Abstração de impressão
// ---------------------------------------------------------------------------
/**
 * Métodos de impressão:
 * - NAVEGADOR: disponível agora. Abre a janela de impressão do sistema (o usuário escolhe a impressora e confirma).
 * - PDF: disponível agora. Baixa um PDF 40 × 25 mm para imprimir por outro programa.
 * - QZ_TRAY: impressão direta (sem janela) — NÃO habilitada nesta versão. Exige o QZ Tray instalado no
 *   computador e um certificado de assinatura guardado no servidor (a chave privada nunca vai para o
 *   navegador nem para o GitHub público). Linguagens nativas (ZPL/TSPL/EPL) só depois de identificado o
 *   modelo da impressora. Enquanto isso, a impressão cai no navegador.
 */
export function effectiveMethod(cfg: LabelConfig): { method: 'NAVEGADOR' | 'PDF'; notice: string | null } {
  if (cfg.method === 'QZ_TRAY') {
    return {
      method: 'NAVEGADOR',
      notice: 'Impressão direta (QZ Tray) ainda não está habilitada. A impressão será feita pela janela do navegador.',
    };
  }
  return { method: cfg.method, notice: null };
}
