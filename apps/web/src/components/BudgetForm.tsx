import { useId, useState } from 'react';
import type { BudgetRecord, Wedding } from '../lib/types';
import { amountInput, amountMinor } from '../lib/money';
import { Button } from './ui';
export function BudgetForm({
  budgets,
  wedding,
  pending,
  onSave,
  onClose,
}: {
  budgets: BudgetRecord[];
  wedding: Wedding;
  pending: boolean;
  onSave: (items: { category: string; amountMinor: number }[]) => void;
  onClose: () => void;
}) {
  const id = useId(),
    categories = ['food', 'hall', 'decor', 'photography', 'transport', 'attire', 'other'],
    [values, setValues] = useState<Record<string, string>>(() =>
      Object.fromEntries(
        categories.map((category) => [
          category,
          amountInput(
            budgets.find((row) => row.category === category)?.amountMinor ?? 0,
            wedding.currency,
          ),
        ]),
      ),
    ),
    [error, setError] = useState('');
  return (
    <form
      className="stack-form"
      onSubmit={(event) => {
        event.preventDefault();
        setError('');
        try {
          onSave(
            categories.map((category) => ({
              category,
              amountMinor: amountMinor(values[category] ?? '', wedding.currency),
            })),
          );
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Check all amounts.');
        }
      }}
    >
      <p className="muted">
        Set category limits in {wedding.currency}. Your overall wedding budget is managed in
        Settings.
      </p>
      <div className="form-grid">
        {categories.map((category) => (
          <label key={category} htmlFor={id + category}>
            {category}
            <input
              id={id + category}
              inputMode="decimal"
              value={values[category]}
              onChange={(event) => setValues((old) => ({ ...old, [category]: event.target.value }))}
            />
          </label>
        ))}
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" variant="secondary" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={pending}>{pending ? 'Saving…' : 'Save all budgets'}</Button>
      </div>
    </form>
  );
}
