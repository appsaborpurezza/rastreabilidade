// Configuração da impressão de etiquetas — guardada SOMENTE neste computador/navegador.
import { useMemo, useState } from 'react';
import { Printer, Save } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { errorMessage } from '../lib/errors';
import { todayISO } from '../lib/format';
import {
  buildLabelsPdf,
  canvasMeasure,
  DEFAULT_LABEL_CONFIG,
  dots,
  labelsDocumentHTML,
  layoutMassLabel,
  loadLabelConfig,
  pdfMeasure,
  printLabelsInBrowser,
  sanitizeConfig,
  saveLabelConfig,
  type LabelConfig,
} from '../lib/massLabel';
import { LabelPreview } from './LabelPrintDialog';
import { Alert, Field, useToast } from './ui';

const num = (v: string) => Number(v.replace(',', '.'));

export function LabelSettingsCard() {
  const toast = useToast();
  const { profile } = useAuth();
  const [cfg, setCfg] = useState<LabelConfig>(() => loadLabelConfig());
  const [text, setText] = useState(() => toText(loadLabelConfig()));
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const draft = useMemo(
    () =>
      sanitizeConfig({
        ...cfg,
        widthMm: num(text.widthMm),
        heightMm: num(text.heightMm),
        offsetXmm: num(text.offsetXmm),
        offsetYmm: num(text.offsetYmm),
        gapMm: num(text.gapMm),
        marginMm: num(text.marginMm),
      }),
    [cfg, text],
  );
  const measure = useMemo(() => canvasMeasure(), []);
  const testData = {
    lotNumber: '000000',
    recipeName: 'ETIQUETA DE TESTE 40 x 25 mm',
    productionDate: todayISO(),
    responsible: profile?.full_name ?? 'Teste',
    batchLabel: '01/01',
  };
  const preview = layoutMassLabel(testData, draft, measure, { frame: true });
  const d = dots(draft);

  const save = () => {
    saveLabelConfig(draft);
    setCfg(draft);
    setText(toText(draft));
    toast('Configuração de impressão salva neste computador.');
  };

  const test = async (method: 'NAVEGADOR' | 'PDF') => {
    setBusy(true);
    setMsg(null);
    try {
      if (method === 'NAVEGADOR') {
        await printLabelsInBrowser(labelsDocumentHTML([preview], 'Etiqueta de teste'));
        setMsg({ kind: 'info', text: 'Etiqueta de teste enviada para a janela de impressão. Confira no papel se o contorno e os textos ficaram dentro da etiqueta e ajuste os deslocamentos se necessário.' });
      } else {
        const m = await pdfMeasure();
        (await buildLabelsPdf([layoutMassLabel(testData, draft, m, { frame: true })])).save('ETIQUETA_TESTE_40x25.pdf');
        setMsg({ kind: 'info', text: 'PDF de teste gerado. Imprima em tamanho real (100%).' });
      }
    } catch (e) {
      setMsg({ kind: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const set = (k: keyof typeof text) => (e: React.ChangeEvent<HTMLInputElement>) => setText((t) => ({ ...t, [k]: e.target.value.replace(/[^\d,.-]/g, '') }));

  return (
    <section className="card stack" aria-label="Impressão de etiquetas">
      <div>
        <h2>Impressão de etiquetas</h2>
        <p className="muted small">
          Estas opções ficam guardadas <strong>somente neste computador</strong> (neste navegador) e não alteram os outros computadores.
        </p>
      </div>
      <div className="grid grid-3">
        <Field label="Método de impressão" htmlFor="lc-method">
          <select id="lc-method" className="select" value={cfg.method} onChange={(e) => setCfg({ ...cfg, method: e.target.value as LabelConfig['method'] })}>
            <option value="NAVEGADOR">Navegador (janela de impressão)</option>
            <option value="PDF">PDF (baixar arquivo)</option>
            <option value="QZ_TRAY">Impressão direta — QZ Tray (ainda não habilitada)</option>
          </select>
        </Field>
        <Field label="Impressora (referência)" htmlFor="lc-printer" hint="No navegador, a impressora é escolhida na janela de impressão.">
          <input id="lc-printer" className="input" maxLength={120} value={cfg.printerName} onChange={(e) => setCfg({ ...cfg, printerName: e.target.value })} placeholder="Ex.: Zebra ZD220 / Elgin L42" />
        </Field>
        <Field label="Resolução" htmlFor="lc-dpi" hint={`${d.w} × ${d.h} pontos por etiqueta`}>
          <select id="lc-dpi" className="select" value={cfg.dpi} onChange={(e) => setCfg({ ...cfg, dpi: Number(e.target.value) === 300 ? 300 : 203 })}>
            <option value={203}>203 DPI</option>
            <option value={300}>300 DPI</option>
          </select>
        </Field>
        <Field label="Largura (mm)" htmlFor="lc-w"><input id="lc-w" className="input" inputMode="decimal" value={text.widthMm} onChange={set('widthMm')} /></Field>
        <Field label="Altura (mm)" htmlFor="lc-h"><input id="lc-h" className="input" inputMode="decimal" value={text.heightMm} onChange={set('heightMm')} /></Field>
        <Field label="Espaço entre etiquetas — gap (mm)" htmlFor="lc-gap" hint="Configure o mesmo valor no driver da impressora.">
          <input id="lc-gap" className="input" inputMode="decimal" value={text.gapMm} onChange={set('gapMm')} />
        </Field>
        <Field label="Deslocamento horizontal (mm)" htmlFor="lc-ox" hint="Positivo move para a direita (−5 a 5).">
          <input id="lc-ox" className="input" inputMode="decimal" value={text.offsetXmm} onChange={set('offsetXmm')} />
        </Field>
        <Field label="Deslocamento vertical (mm)" htmlFor="lc-oy" hint="Positivo move para baixo (−5 a 5).">
          <input id="lc-oy" className="input" inputMode="decimal" value={text.offsetYmm} onChange={set('offsetYmm')} />
        </Field>
        <Field label="Margem interna (mm)" htmlFor="lc-m"><input id="lc-m" className="input" inputMode="decimal" value={text.marginMm} onChange={set('marginMm')} /></Field>
      </div>
      {cfg.method === 'QZ_TRAY' && (
        <Alert kind="warn">
          A impressão direta pelo QZ Tray ainda não está habilitada: depende do modelo da impressora e de um certificado de assinatura guardado com segurança no servidor.
          Enquanto isso, as etiquetas são impressas pela janela do navegador.
        </Alert>
      )}
      <div className="label-dialog">
        <LabelPreview layout={preview} />
        <div className="stack-sm">
          <span className="small muted">Prévia da etiqueta de teste (contorno = borda do papel). Imprima e confira se nada ficou cortado.</span>
          {preview.overflow && <Alert kind="error">{preview.overflow}</Alert>}
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={save}><Save size={18} /> Salvar neste computador</button>
            <button type="button" className="btn" disabled={busy} onClick={() => test(draft.method === 'PDF' ? 'PDF' : 'NAVEGADOR')}>
              <Printer size={18} /> Imprimir etiqueta de teste
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => { setCfg({ ...DEFAULT_LABEL_CONFIG }); setText(toText(DEFAULT_LABEL_CONFIG)); }}>Restaurar padrão</button>
          </div>
          {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        </div>
      </div>
    </section>
  );
}

function toText(c: LabelConfig) {
  const f = (n: number) => String(n).replace('.', ',');
  return { widthMm: f(c.widthMm), heightMm: f(c.heightMm), offsetXmm: f(c.offsetXmm), offsetYmm: f(c.offsetYmm), gapMm: f(c.gapMm), marginMm: f(c.marginMm) };
}
