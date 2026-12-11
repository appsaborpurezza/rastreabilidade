// Formatação no padrão brasileiro e utilidades de quantidades (sem ponto flutuante nas somas).

export const UNITS = ['kg', 'g', 'L', 'mL', 'un'] as const;
export type Unit = (typeof UNITS)[number];

export const TZ = 'America/Sao_Paulo';

/** 'YYYY-MM-DD' -> 'DD/MM/AAAA' */
export function formatDateBR(iso: string | null | undefined): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/** 'DD/MM/AAAA' -> 'YYYY-MM-DD' (ou null se inválida) */
export function parseDateBR(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  const y = Number(m[3]);
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > last) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

/** Aplica a máscara DD/MM/AAAA enquanto o usuário digita. */
export function maskDateInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/** Data e hora no horário de Brasília. */
export function formatDateTimeBR(ts: string | Date | null | undefined): string {
  if (!ts) return '';
  const d = typeof ts === 'string' ? new Date(ts) : ts;
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(d)
    .replace(',', '');
}

/** Data de hoje em Brasília, 'YYYY-MM-DD'. */
export function todayISO(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return parts; // en-CA => YYYY-MM-DD
}

export function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function firstDayOfMonthISO(iso: string): string {
  return `${iso.slice(0, 8)}01`;
}

/** Diferença em dias entre duas datas ISO (b - a). */
export function daysBetween(a: string, b: string): number {
  const ta = Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)) - 1, Number(a.slice(8, 10)));
  const tb = Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1, Number(b.slice(8, 10)));
  return Math.round((tb - ta) / 86400000);
}

// ---------------------------------------------------------------------------
// Quantidades: guardadas como string decimal com ponto ("25.5"); exibidas como "25,5".
// ---------------------------------------------------------------------------

/** Converte o que o usuário digitou ("1.250,5", "1250.5", "3,75") em string decimal canônica, ou null. */
export function parseQuantity(input: string | number | null | undefined): string | null {
  if (input === null || input === undefined) return null;
  let s = String(input).trim().replace(/\s/g, '');
  if (!s) return null;
  if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.');
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const neg = s.startsWith('-');
  let [int, dec = ''] = s.replace('-', '').split('.');
  int = int.replace(/^0+(?=\d)/, '');
  dec = dec.replace(/0+$/, '');
  return (neg ? '-' : '') + int + (dec ? `.${dec}` : '');
}

export function decimalPlaces(q: string): number {
  const i = q.indexOf('.');
  return i < 0 ? 0 : q.length - i - 1;
}

/** Inteiro em milésimos (numeric(14,3)) — evita erro de ponto flutuante nas somas. */
export function toMillis(q: string | number): bigint {
  const s = parseQuantity(q);
  if (s === null) return 0n;
  const neg = s.startsWith('-');
  const [int, dec = ''] = s.replace('-', '').split('.');
  const v = BigInt(int) * 1000n + BigInt((dec + '000').slice(0, 3));
  return neg ? -v : v;
}

export function fromMillis(m: bigint): string {
  const neg = m < 0n;
  const abs = neg ? -m : m;
  const int = abs / 1000n;
  const dec = (abs % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return (neg ? '-' : '') + int.toString() + (dec ? `.${dec}` : '');
}

/** "1250.5" -> "1.250,5" */
export function formatQuantity(q: string | number | null | undefined): string {
  if (q === null || q === undefined || q === '') return '';
  const s = parseQuantity(q);
  if (s === null) return String(q);
  const neg = s.startsWith('-');
  const [int, dec] = s.replace('-', '').split('.');
  const intFmt = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (neg ? '-' : '') + intFmt + (dec ? `,${dec}` : '');
}

/** Soma por unidade: [{quantity:'75',unit:'kg'},{quantity:'25.5',unit:'kg'}] -> {kg:'100.5'} */
export function sumByUnit(items: { quantity: string | number | null; unit: string | null }[]): Record<string, string> {
  const acc = new Map<string, bigint>();
  for (const it of items) {
    if (it.quantity === null || it.unit === null || parseQuantity(it.quantity) === null) continue;
    acc.set(it.unit, (acc.get(it.unit) ?? 0n) + toMillis(it.quantity));
  }
  const out: Record<string, string> = {};
  for (const [u, v] of acc) out[u] = fromMillis(v);
  return out;
}

export function formatTotals(totals: Record<string, string>): string {
  const parts = Object.entries(totals).map(([u, v]) => `${formatQuantity(v)} ${u}`);
  return parts.length ? parts.join(' + ') : '—';
}

export function formatLotNumber(prefix: string, n: number, padding: number): string {
  const s = String(n);
  return (prefix ?? '') + (s.length >= padding ? s : s.padStart(padding, '0'));
}

export function normalizeText(s: string | null | undefined): string {
  return (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function pdfFileName(lotNumber: string): string {
  return `RASTREABILIDADE_LOTE_${lotNumber.replace(/[^A-Za-z0-9-]/g, '_')}.pdf`;
}
