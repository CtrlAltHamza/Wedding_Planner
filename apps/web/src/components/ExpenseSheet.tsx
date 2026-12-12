import { useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { EventRecord, ExpenseRecord, Wedding } from '../lib/types';
import { amountInput, amountMinor } from '../lib/money';
import { money } from '../lib/time';
import { expensePatchSchema } from '@wedding-planner/shared';
import { Button } from './ui';
const fields = ['description', 'eventId', 'category', 'amountMinor', 'incurredOn'] as const;
type Field = (typeof fields)[number];
export interface UndoEntry {
  id: string;
  before: Record<string, unknown>;
  revision: number;
}
export function ExpenseSheet({
  rows,
  events,
  wedding,
  pending,
  onPatch,
  onDetails,
  onEdit,
  onDelete,
  onUndo,
  canUndo,
}: {
  rows: ExpenseRecord[];
  events: EventRecord[];
  wedding: Wedding;
  pending: boolean;
  onPatch: (row: ExpenseRecord, patch: Record<string, unknown>) => Promise<void>;
  onDetails: (row: ExpenseRecord) => void;
  onEdit: (row: ExpenseRecord) => void;
  onDelete: (row: ExpenseRecord) => void;
  onUndo: () => void;
  canUndo: boolean;
}) {
  const [active, setActive] = useState([0, 0]),
    [editing, setEditing] = useState<string | null>(null),
    [draft, setDraft] = useState(''),
    [error, setError] = useState('');
  const table = useRef<HTMLTableElement>(null),
    busy = useRef(false);
  const focus = (r: number, c: number) => {
    const row = Math.max(0, Math.min(rows.length - 1, r)),
      column = Math.max(0, Math.min(fields.length - 1, c));
    setActive([row, column]);
    requestAnimationFrame(() =>
      table.current
        ?.querySelector<HTMLTableCellElement>('[data-cell="' + row + '-' + column + '"]')
        ?.focus(),
    );
  };
  const begin = (row: ExpenseRecord, key: Field) => {
    if (editing || wedding.role === 'viewer' || pending || busy.current) return;
    setError('');
    setDraft(
      key === 'amountMinor'
        ? amountInput(row.amountMinor, wedding.currency)
        : String(row[key] ?? '').slice(0, key === 'incurredOn' ? 10 : undefined),
    );
    setEditing(row.id + key);
  };
  const commit = async (row: ExpenseRecord, key: Field, r: number, c: number, next?: number) => {
    if (busy.current) return;
    let value: unknown = draft;
    try {
      if (key === 'amountMinor') value = amountMinor(draft, wedding.currency);
      const parsed = expensePatchSchema.safeParse({ [key]: value, expectedRevision: row.revision });
      if (!parsed.success) throw new Error('Enter a valid value before saving.');
      if (value === row[key]) {
        setEditing(null);
        focus(r, c + (next ?? 0));
        return;
      }
      busy.current = true;
      await onPatch(row, parsed.data);
      setEditing(null);
      focus(r, c + (next ?? 0));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The change could not be saved.');
    } finally {
      busy.current = false;
    }
  };
  const navigate = (
    event: KeyboardEvent<HTMLTableCellElement>,
    r: number,
    c: number,
    row: ExpenseRecord,
    key: Field,
  ) => {
    if (editing) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (canUndo && !pending) onUndo();
      return;
    }
    const move: Record<string, number[]> = {
      ArrowUp: [r - 1, c],
      ArrowDown: [r + 1, c],
      ArrowLeft: [r, c - 1],
      ArrowRight: [r, c + 1],
      Home: [r, 0],
      End: [r, 4],
    };
    if (move[event.key]) {
      event.preventDefault();
      focus(move[event.key]![0]!, move[event.key]![1]!);
    } else if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      begin(row, key);
    }
  };
  return (
    <section className="surface expense-sheet">
      <div className="table-toolbar">
        <p id="sheet-help" className="muted">
          Use arrow keys to move. Enter to edit, Enter or Tab to save, Escape to cancel.
        </p>
        {wedding.role !== 'viewer' && (
          <Button variant="ghost" disabled={!canUndo || pending || !!editing} onClick={onUndo}>
            Undo last cell edit
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      <div className="table-scroll" role="region" aria-label="Expense sheet" tabIndex={0}>
        <table ref={table} aria-describedby="sheet-help">
          <caption className="sr-only">
            Expenses in {wedding.currency}; editable columns first
          </caption>
          <thead>
            <tr>
              {[
                'Description',
                'Event',
                'Category',
                'Amount (' + wedding.currency + ')',
                'Incurred on',
                'Paid',
                'Outstanding',
                'Status',
                'Actions',
              ].map((label) => (
                <th scope="col" key={label}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={row.id}>
                {fields.map((key, c) => (
                  <td
                    key={key}
                    data-cell={r + '-' + c}
                    tabIndex={active[0] === r && active[1] === c ? 0 : -1}
                    onFocus={() => setActive([r, c])}
                    onKeyDown={(event) => navigate(event, r, c, row, key)}
                    onDoubleClick={() => begin(row, key)}
                    aria-label={key + ': ' + String(row[key])}
                  >
                    {editing === row.id + key ? (
                      <div
                        className="sheet-editor"
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.preventDefault();
                            setEditing(null);
                            setError('');
                            focus(r, c);
                          }
                          if (event.key === 'Enter' || event.key === 'Tab') {
                            event.preventDefault();
                            void commit(
                              row,
                              key,
                              r,
                              c,
                              event.key === 'Tab' ? (event.shiftKey ? -1 : 1) : 0,
                            );
                          }
                        }}
                      >
                        {key === 'eventId' || key === 'category' ? (
                          <select
                            autoFocus
                            aria-label={'Edit ' + key}
                            value={draft}
                            disabled={pending}
                            onChange={(event) => setDraft(event.target.value)}
                          >
                            {(key === 'eventId'
                              ? events.map((event) => ({ value: event.id, label: event.name }))
                              : [
                                  'food',
                                  'hall',
                                  'decor',
                                  'photography',
                                  'transport',
                                  'attire',
                                  'other',
                                ].map((value) => ({ value, label: value }))
                            ).map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            autoFocus
                            aria-label={'Edit ' + key}
                            type={key === 'incurredOn' ? 'date' : 'text'}
                            inputMode={key === 'amountMinor' ? 'decimal' : undefined}
                            value={draft}
                            disabled={pending}
                            onChange={(event) => setDraft(event.target.value)}
                          />
                        )}
                        <Button
                          variant="ghost"
                          disabled={pending}
                          onClick={() => void commit(row, key, r, c)}
                        >
                          Save
                        </Button>
                        <Button
                          variant="ghost"
                          disabled={pending}
                          onClick={() => {
                            setEditing(null);
                            focus(r, c);
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : key === 'amountMinor' ? (
                      money(row.amountMinor, wedding.currency)
                    ) : key === 'eventId' ? (
                      (events.find((event) => event.id === row.eventId)?.name ?? 'Event')
                    ) : key === 'incurredOn' ? (
                      row.incurredOn.slice(0, 10)
                    ) : (
                      String(row[key])
                    )}
                  </td>
                ))}
                <td>{money(row.paidMinor, wedding.currency)}</td>
                <td>{money(row.outstandingMinor, wedding.currency)}</td>
                <td>
                  <span className={'status-pill status-' + row.status}>{row.status}</span>
                </td>
                <td>
                  <div className="row-actions">
                    <Button variant="ghost" onClick={() => onDetails(row)}>
                      Details
                    </Button>
                    {wedding.role !== 'viewer' && (
                      <>
                        <Button variant="ghost" disabled={!!editing} onClick={() => onEdit(row)}>
                          Edit
                        </Button>
                        <Button variant="ghost" disabled={!!editing} onClick={() => onDelete(row)}>
                          Delete
                        </Button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="empty-state">No expenses match these filters.</p>}
    </section>
  );
}
