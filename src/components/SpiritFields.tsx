// Registro de aguardente no lote: o líder escolhe o lote interno (recebimento liberado) e informa a quantidade.
// Produto, fabricante, fornecedor, nota fiscal, tonel, lote e datas vêm do recebimento: nada é digitado nem inventado.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, Search } from 'lucide-react';
import { searchSpiritReceipts } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateBR, formatQuantity, UNITS } from '../lib/format';
import { RELEASE_LABEL, type SpiritReceipt } from '../lib/types';
import type { RecordDraft, RecordErrors, RecordField } from '../lib/validation';
import { isNearExpiry } from '../lib/validation';
import { Alert, useDebounced } from './ui';

export function ReleaseBadge({ status }: { status: SpiritReceipt['release_status'] }) {
  const cls = status === 'LIBERADO' ? 'badge-done' : status === 'BLOQUEADO' ? 'badge-cancel' : 'badge-open';
  return <span className={`badge ${cls}`}>{RELEASE_LABEL[status]}</span>;
}

export function spiritSummary(r: Pick<SpiritReceipt, 'internal_lot' | 'barrel_id' | 'manufacturer_name' | 'invoice_number'>) {
  return `${r.internal_lot} · Tonel ${r.barrel_id} · ${r.manufacturer_name} · NF ${r.invoice_number}`;
}

/** Lista pesquisável de recebimentos liberados e dentro da validade. */
export function SpiritPicker({ idPrefix, onPick, autoFocus }: { idPrefix: string; onPick: (r: SpiritReceipt) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 250);
  const list = useQuery({
    queryKey: ['spirit-selectable', dq],
    queryFn: () => searchSpiritReceipts(dq, '', true, 20, 0),
    staleTime: 30_000,
  });
  const rows = list.data?.rows ?? [];
  return (
    <div className="stack-sm">
      <label htmlFor={`${idPrefix}-ag-search`}>
        Lote interno da aguardente<span className="req" aria-hidden> *</span>
      </label>
      <div className="input-icon">
        <Search size={18} aria-hidden />
        <input
          id={`${idPrefix}-ag-search`}
          className="input"
          value={q}
          autoFocus={autoFocus}
          autoComplete="off"
          placeholder="Digite AG, tonel, fabricante ou nota fiscal"
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      {list.error && <Alert kind="error">{errorMessage(list.error)}</Alert>}
      {list.data && rows.length === 0 && (
        <Alert kind="warn">Nenhum recebimento de aguardente liberado{dq ? ` com “${dq}”` : ''}. Registre o recebimento em Aguardente e peça a liberação ao Administrador.</Alert>
      )}
      <div className="pick-list" role="listbox" aria-label="Lotes internos liberados">
        {rows.map(({ receipt: r }) => (
          <button key={r.id} type="button" role="option" aria-selected={false} className="pick-option" onClick={() => onPick(r)}>
            <span className="lot-no">{r.internal_lot}</span>
            <span>Tonel <strong>{r.barrel_id}</strong> · {r.product_name}</span>
            <span className="muted small">{r.manufacturer_name} · {r.supplier_name} · NF {r.invoice_number} · recebido em {formatDateBR(r.received_date)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Dados do recebimento, somente leitura. */
export function SpiritInfo({ r }: { r: SpiritReceipt }) {
  const ni = <em className="muted">Não informado</em>;
  return (
    <dl className="spirit-info">
      <div><dt>Lote interno</dt><dd><strong className="lot-no">{r.internal_lot}</strong> <ReleaseBadge status={r.release_status} /></dd></div>
      <div><dt>Tonel</dt><dd>{r.barrel_id}</dd></div>
      <div><dt>Produto</dt><dd>{r.product_name}</dd></div>
      <div><dt>Fabricante</dt><dd>{r.manufacturer_name}</dd></div>
      <div><dt>Fornecedor</dt><dd>{r.supplier_name}</dd></div>
      <div><dt>Nota fiscal</dt><dd>{r.invoice_number}</dd></div>
      <div><dt>Lote do fabricante</dt><dd>{r.manufacturer_lot ?? ni}</dd></div>
      <div><dt>Fabricação</dt><dd>{formatDateBR(r.manufacturing_date) || ni}</dd></div>
      <div><dt>Validade</dt><dd>{formatDateBR(r.expiration_date) || ni}</dd></div>
      <div><dt>Recebido</dt><dd>{formatDateBR(r.received_date)} · {formatQuantity(r.quantity_liters)} L</dd></div>
    </dl>
  );
}

export function SpiritFields({
  idPrefix,
  draft,
  errors,
  showErrorsFor,
  receipt,
  productionDate,
  disabled,
  onChange,
  onPick,
}: {
  idPrefix: string;
  draft: RecordDraft;
  errors: RecordErrors;
  showErrorsFor: (f: RecordField) => boolean;
  receipt: SpiritReceipt | undefined;
  productionDate: string;
  disabled?: boolean;
  onChange: (field: RecordField, value: string) => void;
  onPick: (r: SpiritReceipt) => void;
}) {
  const [changing, setChanging] = useState(false);
  const err = (f: RecordField) => (showErrorsFor(f) ? errors[f] : undefined);
  const id = (f: string) => `${idPrefix}-${f}`;
  const picking = !draft.spirit_receipt_id || changing;

  return (
    <div className="stack-sm">
      {picking ? (
        <>
          <SpiritPicker
            idPrefix={idPrefix}
            autoFocus={changing}
            onPick={(r) => {
              onPick(r);
              onChange('spirit_receipt_id', r.id);
              setChanging(false);
            }}
          />
          {err('spirit_receipt_id') && <span className="field-error">{err('spirit_receipt_id')}</span>}
          {changing && <button type="button" className="btn btn-ghost" onClick={() => setChanging(false)}>Manter o lote interno escolhido</button>}
        </>
      ) : receipt ? (
        <>
          <SpiritInfo r={receipt} />
          {receipt.release_status !== 'LIBERADO' && (
            <Alert kind="error">O lote interno {receipt.internal_lot} está {RELEASE_LABEL[receipt.release_status].toLowerCase()}. Escolha outro lote interno.</Alert>
          )}
          {receipt.expiration_date && receipt.expiration_date < productionDate && <Alert kind="error">Lote interno vencido. Escolha outro.</Alert>}
          {receipt.expiration_date && isNearExpiry(receipt.expiration_date, productionDate) && <Alert kind="warn">Validade próxima: vence em até 7 dias.</Alert>}
          {!disabled && (
            <div>
              <button type="button" className="btn btn-ghost" onClick={() => setChanging(true)}><RefreshCw size={16} /> Trocar lote interno</button>
            </div>
          )}
        </>
      ) : (
        <p className="muted">Carregando dados do recebimento…</p>
      )}
      <div className="record-grid-2">
        <div className="field">
          <label htmlFor={id('quantity')}>Quantidade usada<span className="req" aria-hidden> *</span></label>
          <input
            id={id('quantity')}
            className="input"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0,000"
            value={draft.quantity}
            disabled={disabled}
            aria-invalid={!!err('quantity') || undefined}
            onChange={(e) => onChange('quantity', e.target.value.replace(/[^\d.,]/g, ''))}
          />
          {err('quantity') && <span className="field-error">{err('quantity')}</span>}
        </div>
        <div className="field">
          <label htmlFor={id('unit')}>Unidade<span className="req" aria-hidden> *</span></label>
          <select id={id('unit')} className="select" value={draft.unit} disabled={disabled} onChange={(e) => onChange('unit', e.target.value)}>
            {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </div>
      </div>
    </div>
  );
}
