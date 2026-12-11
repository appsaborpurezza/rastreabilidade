import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { getLastLotNumber, getLastSpiritNumber, getSettings, updateSettings, updateSpiritSettings } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateTimeBR, formatLotNumber } from '../lib/format';
import { Alert, Field, Loading, Modal, useToast } from '../components/ui';

/** Numeração configurável (lotes produzidos ou recebimentos de aguardente). */
function NumberingCard({
  title,
  description,
  idPrefix,
  initial,
  last,
  updatedAt,
  prefixHint,
  saveLabel,
  onSave,
}: {
  title: string;
  description: string;
  idPrefix: string;
  initial: { prefix: string; next: number; padding: number };
  last: { label: string; seq: number } | null;
  updatedAt?: string;
  prefixHint: string;
  saveLabel: string;
  onSave: (prefix: string, next: number, padding: number, reason: string | null) => Promise<unknown>;
}) {
  const toast = useToast();
  const [prefix, setPrefix] = useState(initial.prefix);
  const [next, setNext] = useState(String(initial.next));
  const [padding, setPadding] = useState(String(initial.padding));
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPrefix(initial.prefix);
    setNext(String(initial.next));
    setPadding(String(initial.padding));
  }, [initial.prefix, initial.next, initial.padding]);

  const nextN = Number(next);
  const padN = Number(padding);
  const prefixOk = /^[A-Z0-9/-]{0,10}$/.test(prefix);
  const nextOk = Number.isInteger(nextN) && nextN >= 1 && nextN <= 999999999999;
  const minNext = (last?.seq ?? 0) + 1;
  const regress = nextOk && !!last && nextN < minNext;
  const preview = nextOk && Number.isInteger(padN) && padN >= 1 && padN <= 12 ? formatLotNumber(prefix, nextN, padN) : '—';
  const valid = prefixOk && nextOk && !regress && padN >= 1 && padN <= 12;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave(prefix, nextN, padN, reason.trim() || null);
      toast('Numeração atualizada.');
      setConfirm(false);
      setReason('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card stack">
      <h2>{title}</h2>
      <p className="muted small">{description}</p>
      <div className="grid grid-3">
        <Field label="Prefixo (opcional)" htmlFor={`${idPrefix}-prefix`} error={!prefixOk ? 'Até 10 caracteres: letras maiúsculas, números, hífen ou barra.' : undefined} hint={prefixHint}>
          <input id={`${idPrefix}-prefix`} className="input" value={prefix} maxLength={10} onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
        </Field>
        <Field label="Próximo número" required htmlFor={`${idPrefix}-next`} error={!nextOk ? 'Informe um número inteiro maior que zero.' : regress ? `Precisa ser pelo menos ${minNext} (último gerado: ${last?.label}).` : undefined}>
          <input id={`${idPrefix}-next`} className="input" inputMode="numeric" value={next} onChange={(e) => setNext(e.target.value.replace(/\D/g, ''))} />
        </Field>
        <Field label="Mínimo de dígitos" required htmlFor={`${idPrefix}-pad`}>
          <select id={`${idPrefix}-pad`} className="select" value={padding} onChange={(e) => setPadding(e.target.value)}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
      </div>
      <div className="row-between card card-tight" style={{ boxShadow: 'none', background: 'var(--blue-soft)' }}>
        <span>Próximo número a ser gerado:</span>
        <span className="lot-no" style={{ fontSize: '1.6rem' }} data-testid={`${idPrefix}-preview`}>{preview}</span>
      </div>
      <p className="muted small">
        Último gerado: {last ? <strong>{last.label}</strong> : 'nenhum'} · Última alteração das configurações: {formatDateTimeBR(updatedAt)}
      </p>
      <div>
        <button className="btn btn-primary" disabled={!valid} onClick={() => setConfirm(true)}><Save size={18} /> {saveLabel}</button>
      </div>
      {confirm && (
        <Modal title="Confirmar alteração da numeração" onClose={() => setConfirm(false)} footer={<><button className="btn" onClick={() => setConfirm(false)}>Cancelar</button><button className="btn btn-primary" onClick={save} disabled={busy}>Confirmar</button></>}>
          <p>O próximo número será <strong className="lot-no">{preview}</strong>. A alteração fica registrada no histórico de auditoria.</p>
          <Field label="Motivo (opcional)" htmlFor={`${idPrefix}-reason`}><input id={`${idPrefix}-reason`} className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          {error && <Alert kind="error">{error}</Alert>}
        </Modal>
      )}
    </div>
  );
}

export default function SettingsPage() {
  const qc = useQueryClient();
  const s = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: 0 });
  const last = useQuery({ queryKey: ['last-lot'], queryFn: getLastLotNumber, staleTime: 0 });
  const lastAg = useQuery({ queryKey: ['last-spirit'], queryFn: getLastSpiritNumber, staleTime: 0 });

  if (s.isLoading) return <Loading />;
  if (s.error) return <div className="page"><Alert kind="error">{errorMessage(s.error)}</Alert></div>;
  const d = s.data!;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['settings'] });
  };

  return (
    <div className="page stack" style={{ maxWidth: 820 }}>
      <h1>Configurações</h1>
      <NumberingCard
        title="Numeração dos lotes"
        description="O número é gerado pelo servidor no momento em que o lote é iniciado. Números não são reutilizados, nem de lotes cancelados, e a sequência não reinicia na virada do ano."
        idPrefix="s"
        initial={{ prefix: d.lot_prefix, next: d.next_lot_number, padding: d.lot_padding }}
        last={last.data ? { label: last.data.lot_number, seq: last.data.numeric_sequence } : null}
        updatedAt={d.updated_at}
        prefixHint='Ex.: "SP-" gera SP-000125.'
        saveLabel="Salvar numeração"
        onSave={async (p, n, pad, r) => {
          await updateSettings(p, n, pad, r);
          refresh();
        }}
      />
      <NumberingCard
        title="Numeração dos recebimentos de aguardente"
        description="Numeração independente do lote interno de cada recebimento (tonel). Gerada pelo servidor, sem repetição nem retrocesso."
        idPrefix="ag"
        initial={{ prefix: d.spirit_prefix, next: d.spirit_next_number, padding: d.spirit_padding }}
        last={lastAg.data ? { label: lastAg.data.internal_lot, seq: lastAg.data.numeric_sequence } : null}
        updatedAt={d.updated_at}
        prefixHint='Padrão "AG-" gera AG-000001.'
        saveLabel="Salvar numeração da aguardente"
        onSave={async (p, n, pad, r) => {
          await updateSpiritSettings(p, n, pad, r);
          refresh();
        }}
      />
    </div>
  );
}
