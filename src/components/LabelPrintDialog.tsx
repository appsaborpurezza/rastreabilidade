// Impressão da etiqueta de massa em processo (40 × 25 mm), com prévia, cópias e modo por massada.
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Minus, Plus, Printer, Tag } from 'lucide-react';
import { labelPrints, logLabelPrint } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateTimeBR } from '../lib/format';
import {
  buildLabelList,
  buildLabelsPdf,
  canvasMeasure,
  effectiveMethod,
  labelBodyHTML,
  labelsDocumentHTML,
  layoutMassLabel,
  loadLabelConfig,
  massLabelFileName,
  MAX_LABELS,
  pad2,
  pdfMeasure,
  printLabelsInBrowser,
  type LabelLayout,
  type LabelMode,
} from '../lib/massLabel';
import type { Lot } from '../lib/types';
import { Alert, Modal } from './ui';

export function LabelPreview({ layout, scale = 2.6 }: { layout: LabelLayout; scale?: number }) {
  return (
    <div className="lp-box" style={{ width: `${layout.widthMm * scale}mm`, height: `${layout.heightMm * scale}mm` }}>
      <div className="lp-wrap" style={{ transform: `scale(${scale})` }}>
        <div
          className="lp-label"
          role="img"
          aria-label={`Prévia da etiqueta: ${layout.texts.map((t) => t.text).join(' ')}`}
          style={{ width: `${layout.widthMm}mm`, height: `${layout.heightMm}mm` }}
          dangerouslySetInnerHTML={{ __html: labelBodyHTML(layout) }}
        />
      </div>
    </div>
  );
}

export function LabelPrintDialog({ lot, onClose }: { lot: Lot; onClose: () => void }) {
  const qc = useQueryClient();
  const cfg = useMemo(() => loadLabelConfig(), []);
  const eff = effectiveMethod(cfg);
  const batchCount = Math.max(1, lot.batch_count ?? 1);
  const [mode, setMode] = useState<LabelMode>('IDENTICAS');
  const [copies, setCopies] = useState(Math.min(batchCount, MAX_LABELS));
  const [batches, setBatches] = useState<number[]>(() => Array.from({ length: batchCount }, (_, i) => i + 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const history = useQuery({ queryKey: ['label-prints', lot.id], queryFn: () => labelPrints(lot.id), staleTime: 0 });

  const base = {
    lotNumber: lot.lot_number,
    recipeName: lot.recipe_name_snapshot ?? '',
    productionDate: lot.production_date,
    responsible: lot.created_by_name,
  };
  const list = buildLabelList(base, mode, copies, batches, batchCount);
  const measure = useMemo(() => canvasMeasure(), []);
  const layouts = useMemo(() => list.map((d) => layoutMassLabel(d, cfg, measure)), [list, cfg, measure]);
  const preview = layouts[0] ?? layoutMassLabel({ ...base, batchLabel: mode === 'POR_MASSADA' ? `${pad2(1, batchCount)}/${pad2(batchCount, batchCount)}` : null }, cfg, measure);
  const overflow = layouts.find((l) => l.overflow)?.overflow ?? preview.overflow;
  const blocked = lot.status === 'CANCELADO' ? 'Lote cancelado: a etiqueta não pode ser impressa.' : !lot.recipe_id ? 'Escolha a receita antes de imprimir a etiqueta.' : null;
  const count = list.length;
  const selectedBatches = [...new Set(batches)].filter((b) => b >= 1 && b <= batchCount).sort((x, y) => x - y);
  const reprint = (history.data?.length ?? 0) > 0;

  const run = async (method: 'NAVEGADOR' | 'PDF') => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      // Registra a solicitação antes de imprimir (lote, usuário, data e hora, quantidade, método).
      await logLabelPrint(lot.id, count, mode, mode === 'POR_MASSADA' ? selectedBatches : null, method);
      qc.invalidateQueries({ queryKey: ['label-prints', lot.id] });
      if (method === 'NAVEGADOR') {
        await printLabelsInBrowser(labelsDocumentHTML(layouts, `Etiquetas lote ${lot.lot_number}`));
        setResult(
          `${count} etiqueta(s) enviada(s) para a janela de impressão. Confira na impressora se saíram corretas: o sistema não consegue confirmar a impressão física.`,
        );
      } else {
        const m = await pdfMeasure();
        const doc = await buildLabelsPdf(list.map((d) => layoutMassLabel(d, cfg, m)));
        doc.save(massLabelFileName(lot.lot_number));
        setResult(`PDF com ${count} etiqueta(s) gerado. Abra o arquivo e imprima em tamanho real (100%), papel 40 × 25 mm.`);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleBatch = (b: number) => setBatches((s) => (s.includes(b) ? s.filter((x) => x !== b) : [...s, b]));
  const canPrint = !blocked && !overflow && count > 0 && !busy;

  return (
    <Modal
      title="Imprimir etiqueta de massa em processo"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn" disabled={!canPrint} onClick={() => run('PDF')}>
            <Download size={18} /> Baixar PDF
          </button>
          <button type="button" className="btn btn-primary btn-lg" disabled={!canPrint} onClick={() => run(eff.method === 'PDF' ? 'PDF' : 'NAVEGADOR')}>
            <Printer size={20} /> {busy ? 'Preparando…' : `Imprimir ${count} etiqueta(s)`}
          </button>
        </>
      }
    >
      {blocked && <Alert kind="error">{blocked}</Alert>}
      <div className="label-dialog">
        <div className="stack-sm" style={{ alignItems: 'center' }}>
          <LabelPreview layout={preview} />
          <span className="muted small">
            Prévia em tamanho ampliado · {cfg.widthMm} × {cfg.heightMm} mm · {cfg.dpi} DPI
          </span>
        </div>
        <div className="stack">
          <fieldset className="stack-sm" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="small" style={{ fontWeight: 700, marginBottom: 6 }}>Tipo de etiqueta</legend>
            <label className="check">
              <input type="radio" name="lmode" checked={mode === 'IDENTICAS'} onChange={() => setMode('IDENTICAS')} />
              Etiquetas iguais
            </label>
            <label className="check">
              <input type="radio" name="lmode" checked={mode === 'POR_MASSADA'} onChange={() => setMode('POR_MASSADA')} />
              Uma por massada (MASSADA: 01/{pad2(batchCount, batchCount)})
            </label>
          </fieldset>

          {mode === 'IDENTICAS' ? (
            <div className="field">
              <label htmlFor="lcopies">Quantidade de etiquetas</label>
              <div className="stepper">
                <button type="button" className="btn btn-icon" aria-label="Diminuir etiquetas" disabled={copies <= 1} onClick={() => setCopies((c) => Math.max(1, c - 1))}>
                  <Minus size={20} />
                </button>
                <input
                  id="lcopies"
                  className="input"
                  inputMode="numeric"
                  value={copies}
                  onChange={(e) => {
                    const n = Number(e.target.value.replace(/\D/g, '') || '0');
                    setCopies(Math.min(MAX_LABELS, n));
                  }}
                  onBlur={() => setCopies((c) => Math.max(1, c))}
                />
                <button type="button" className="btn btn-icon" aria-label="Aumentar etiquetas" disabled={copies >= MAX_LABELS} onClick={() => setCopies((c) => Math.min(MAX_LABELS, c + 1))}>
                  <Plus size={20} />
                </button>
              </div>
              <span className="muted small">Sugestão: uma por massada ({batchCount}). Mudar a quantidade de etiquetas não altera as massadas do lote. Limite: {MAX_LABELS}.</span>
            </div>
          ) : (
            <div className="field">
              <span style={{ fontWeight: 600 }}>Massadas a imprimir</span>
              <div className="batch-grid" role="group" aria-label="Massadas">
                {Array.from({ length: batchCount }, (_, i) => i + 1).map((b) => (
                  <label key={b} className="check batch-chip">
                    <input type="checkbox" checked={batches.includes(b)} onChange={() => toggleBatch(b)} />
                    {pad2(b, batchCount)}
                  </label>
                ))}
              </div>
              <div className="row">
                <button type="button" className="btn btn-ghost" onClick={() => setBatches(Array.from({ length: batchCount }, (_, i) => i + 1))}>Todas</button>
                <button type="button" className="btn btn-ghost" onClick={() => setBatches([])}>Nenhuma</button>
              </div>
              <span className="muted small">Para reimprimir a etiqueta de uma massada, deixe marcada só ela.</span>
            </div>
          )}

          <Alert kind="info">
            A identificação por massada é apenas um auxílio físico. A rastreabilidade é do lote inteiro: em uma investigação, todo o lote {lot.lot_number} é considerado.
          </Alert>
          {eff.notice && <Alert kind="warn">{eff.notice}</Alert>}
          {reprint && (
            <p className="small muted">
              <Tag size={14} /> Reimpressão: usa os dados já registrados do lote, sem gerar novo número. Última solicitação em{' '}
              {formatDateTimeBR(history.data![history.data!.length - 1].requested_at)} por {history.data![history.data!.length - 1].requested_by_name}.
            </p>
          )}
          {overflow && <Alert kind="error">{overflow}</Alert>}
          {error && <Alert kind="error">{error}</Alert>}
          {result && <Alert kind="success">{result}</Alert>}
        </div>
      </div>
    </Modal>
  );
}
