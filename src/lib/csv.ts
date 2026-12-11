// CSV compatível com o Excel em português: separador ";", BOM UTF-8 e quebras CRLF.

function cell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[";\r\n]/.test(s) || /^[=+\-@]/.test(s)) {
    // Prefixo ' evita que o Excel interprete o conteúdo como fórmula.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(cell).join(';'), ...rows.map((r) => r.map(cell).join(';'))];
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export function downloadText(content: string, fileName: string, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
