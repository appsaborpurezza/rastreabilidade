import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { getLastLotNumber, getSettings, updateSettings } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateTimeBR, formatLotNumber } from '../lib/format';
import { Alert, Field, Loading, Modal, useToast } from '../components/ui';

export default function SettingsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const s = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: 0 });
  const last = useQuery({ queryKey: ['last-lot'], queryFn: getLastLotNumber, staleTime: 0 });
  const [prefix, setPrefix] = useState('');
  const [next, setNext] = useState('');
  const [padding, setPadding] = useState('6');
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (s.data) {
      setPrefix(s.data.lot_prefix);
      setNext(String(s.data.next_lot_number));
      setPadding(String(s.data.lot_padding));
    }
  }, [s.data]);

  const nextN = Number(next);
  const padN = Number(padding);
  const prefixOk = /^[A-Z0-9/-]{0,10}$/.test(prefix);
  const nextOk = Number.isInteger(nextN) && nextN >= 1 && nextN <= 999999999999;
  const minNext = (last.data?.numeric_sequence ?? 0) + 1;
  const regress = nextOk && last.data && nextN < minNext;
  const preview = nextOk && Number.isInteger(padN) && padN >= 1 && padN <= 12 ? formatLotNumber(prefix, nextN, padN) : '—';
  const valid = prefixOk && nextOk && !regress && padN >= 1 && padN <= 12;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await updateSettings(prefix, nextN, padN, reason.trim() || null);
      toast('Numeração atualizada.');
      setConfirm(false);
      setReason('');
      qc.invalidateQueries({ queryKey: ['settings'] });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (s.isLoading) return <Loading />;
  if (s.error) return <div className="page"><Alert kind="error">{errorMessage(s.error)}</Alert></div>;

  return (
    <div className="page stack" style={{ maxWidth: 820 }}>
      <h1>Configurações</h1>
      <div className="card stack">
        <h2>Numeração dos lotes</h2>
        <p className="muted small">O número é gerado pelo servidor no momento em que o lote é iniciado. Números não são reutilizados, nem de lotes cancelados, e a sequência não reinicia na virada do ano.</p>
        <div className="grid grid-3">
          <Field label="Prefixo (opcional)" htmlFor="s-prefix" error={!prefixOk ? 'Até 10 caracteres: letras maiúsculas, números, hífen ou barra.' : undefined} hint='Ex.: "SP-" gera SP-000125.'>
            <input id="s-prefix" className="input" value={prefix} maxLength={10} onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
          </Field>
          <Field label="Próximo número" required htmlFor="s-next" error={!nextOk ? 'Informe um número inteiro maior que zero.' : regress ? `Precisa ser pelo menos ${minNext} (último lote gerado: ${last.data?.lot_number}).` : undefined}>
            <input id="s-next" className="input" inputMode="numeric" value={next} onChange={(e) => setNext(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <Field label="Mínimo de dígitos" required htmlFor="s-pad">
            <select id="s-pad" className="select" value={padding} onChange={(e) => setPadding(e.target.value)}>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
        </div>
        <div className="row-between card card-tight" style={{ boxShadow: 'none', background: 'var(--blue-soft)' }}>
          <span>Próximo lote a ser gerado:</span>
          <span className="lot-no" style={{ fontSize: '1.6rem' }} data-testid="next-preview">{preview}</span>
        </div>
        <p className="muted small">
          Último lote gerado: {last.data ? <strong>{last.data.lot_number}</strong> : 'nenhum'} · Última alteração: {formatDateTimeBR(s.data?.updated_at)}
        </p>
        <div>
          <button className="btn btn-primary" disabled={!valid} onClick={() => setConfirm(true)}><Save size={18} /> Salvar numeração</button>
        </div>
      </div>
      {confirm && (
        <Modal title="Confirmar alteração da numeração" onClose={() => setConfirm(false)} footer={<><button className="btn" onClick={() => setConfirm(false)}>Cancelar</button><button className="btn btn-primary" onClick={save} disabled={busy}>Confirmar</button></>}>
          <p>O próximo lote será <strong className="lot-no">{preview}</strong>. A alteração fica registrada no histórico de auditoria.</p>
          <Field label="Motivo (opcional)" htmlFor="s-reason"><input id="s-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          {error && <Alert kind="error">{error}</Alert>}
        </Modal>
      )}
    </div>
  );
}
