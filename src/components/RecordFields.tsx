import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { suggestions } from '../lib/api';
import { UNITS } from '../lib/format';
import type { ExemptField } from '../lib/types';
import type { RecordDraft, RecordErrors, RecordField } from '../lib/validation';
import { DateInput, SuggestInput } from './ui';

function useSuggestions(field: 'manufacturer' | 'product', ingredientId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['suggest', field, ingredientId],
    queryFn: () => suggestions(field, ingredientId, ''),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** Campos de um registro de ingrediente (produto, fabricante, lote, datas, quantidade, unidade). */
export function RecordFields({
  idPrefix,
  ingredientId,
  draft,
  errors,
  showErrorsFor,
  exempt,
  originHint,
  disabled,
  onChange,
}: {
  idPrefix: string;
  ingredientId: string;
  draft: RecordDraft;
  errors: RecordErrors;
  showErrorsFor: (f: RecordField) => boolean;
  exempt: ExemptField[];
  originHint?: string;
  disabled?: boolean;
  onChange: (field: RecordField, value: string) => void;
}) {
  const [wantMfr, setWantMfr] = useState(false);
  const [wantProd, setWantProd] = useState(false);
  const mfr = useSuggestions('manufacturer', ingredientId, wantMfr);
  const prod = useSuggestions('product', ingredientId, wantProd);
  const err = (f: RecordField) => (showErrorsFor(f) ? errors[f] : undefined);
  const id = (f: string) => `${idPrefix}-${f}`;
  const noOrigin = exempt.includes('manufacturer');

  const label = (text: string, f: RecordField, required: boolean) => (
    <label htmlFor={id(f)}>
      {text}
      {required && <span className="req" aria-hidden> *</span>}
    </label>
  );

  return (
    <>
      <div className="record-grid">
        <div className="field">
          {label(noOrigin ? 'Origem / identificação' : 'Produto', 'product_name', true)}
          <SuggestInput
            id={id('product_name')}
            value={draft.product_name}
            onChange={(v) => onChange('product_name', v)}
            options={prod.data ?? []}
            onFocus={() => setWantProd(true)}
            invalid={!!err('product_name')}
            disabled={disabled}
            placeholder={noOrigin ? originHint || 'Ex.: rede pública de abastecimento' : 'Nome comercial da matéria-prima'}
          />
          {err('product_name') && <span className="field-error">{err('product_name')}</span>}
        </div>
        <div className="field">
          {label('Fabricante', 'manufacturer_name', !exempt.includes('manufacturer'))}
          {exempt.includes('manufacturer') && !draft.manufacturer_name ? (
            <div className="na-field">Não aplicável</div>
          ) : (
            <SuggestInput
              id={id('manufacturer_name')}
              value={draft.manufacturer_name}
              onChange={(v) => onChange('manufacturer_name', v)}
              options={mfr.data ?? []}
              onFocus={() => setWantMfr(true)}
              invalid={!!err('manufacturer_name')}
              disabled={disabled}
              placeholder="Digite ou escolha"
            />
          )}
          {err('manufacturer_name') && <span className="field-error">{err('manufacturer_name')}</span>}
        </div>
        <div className="field">
          {label('Lote do fabricante', 'manufacturer_lot', !exempt.includes('manufacturer_lot'))}
          {exempt.includes('manufacturer_lot') && !draft.manufacturer_lot ? (
            <div className="na-field">Não aplicável</div>
          ) : (
            <input
              id={id('manufacturer_lot')}
              className="input"
              value={draft.manufacturer_lot}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={60}
              disabled={disabled}
              aria-invalid={!!err('manufacturer_lot') || undefined}
              onChange={(e) => onChange('manufacturer_lot', e.target.value)}
            />
          )}
          {err('manufacturer_lot') && <span className="field-error">{err('manufacturer_lot')}</span>}
        </div>
      </div>
      <div className="record-grid-2">
        <div className="field">
          {label('Fabricação', 'manufacturing_date', false)}
          <DateInput id={id('manufacturing_date')} value={draft.manufacturing_date} onChange={(v) => onChange('manufacturing_date', v)} invalid={!!err('manufacturing_date')} disabled={disabled} />
          {err('manufacturing_date') && <span className="field-error">{err('manufacturing_date')}</span>}
        </div>
        <div className="field">
          {label('Validade', 'expiration_date', !exempt.includes('expiration_date'))}
          {exempt.includes('expiration_date') && !draft.expiration_date ? (
            <div className="na-field">Não aplicável</div>
          ) : (
            <DateInput id={id('expiration_date')} value={draft.expiration_date} onChange={(v) => onChange('expiration_date', v)} invalid={!!err('expiration_date')} disabled={disabled} />
          )}
          {err('expiration_date') && <span className="field-error">{err('expiration_date')}</span>}
        </div>
        <div className="field">
          {label('Quantidade usada', 'quantity', true)}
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
          {label('Unidade', 'unit', true)}
          <select id={id('unit')} className="select" value={draft.unit} disabled={disabled} onChange={(e) => onChange('unit', e.target.value)} aria-invalid={!!err('unit') || undefined}>
            {UNITS.map((u) => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
        </div>
      </div>
    </>
  );
}
