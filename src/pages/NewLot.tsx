import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { PlusCircle } from 'lucide-react';
import { createLot } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { Alert } from '../components/ui';

const PENDING_KEY = 'sp-rast-create-request';

/**
 * Cria o lote no servidor. O identificador da requisição fica guardado até a resposta chegar:
 * duplo clique ou nova tentativa após falha de rede devolvem o MESMO lote, sem gerar outro número.
 */
export function NewLotPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const start = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    let requestId = sessionStorage.getItem(PENDING_KEY);
    if (!requestId) {
      requestId = crypto.randomUUID();
      sessionStorage.setItem(PENDING_KEY, requestId);
    }
    try {
      const res = await createLot(requestId);
      sessionStorage.removeItem(PENDING_KEY);
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['lots'] });
      nav(`/lotes/${res.id}`, { replace: true });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
      inFlight.current = false;
    }
  };

  return (
    <div className="page stack" style={{ maxWidth: 640 }}>
      <h1>Novo lote</h1>
      <div className="card stack">
        <p>
          Ao confirmar, o sistema gera automaticamente o <strong>número do lote</strong>, registra a data e a hora do servidor e
          você como responsável. Em seguida você escolhe a receita.
        </p>
        <button type="button" className="btn btn-primary btn-lg" onClick={start} disabled={busy}>
          <PlusCircle size={22} /> {busy ? 'Gerando número do lote…' : 'Iniciar novo lote'}
        </button>
        {error && (
          <Alert kind="error">
            {error} <br />
            Toque em <strong>Iniciar novo lote</strong> de novo: se o lote já tiver sido criado, o mesmo número será aberto.
          </Alert>
        )}
      </div>
    </div>
  );
}
