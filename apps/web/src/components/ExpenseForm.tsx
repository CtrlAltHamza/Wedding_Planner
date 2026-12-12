import { useId, useState } from 'react';
import { DateTime } from 'luxon';
import { expenseCreateSchema } from '@wedding-planner/shared';
import type { EventRecord, ExpenseRecord, VendorRecord, Wedding } from '../lib/types';
import { amountInput, amountMinor } from '../lib/money';
import { Button } from './ui';
export function ExpenseForm({
  expense,
  wedding,
  events,
  vendors,
  pending,
  onSave,
  onClose,
}: {
  expense: ExpenseRecord | null;
  wedding: Wedding;
  events: EventRecord[];
  vendors: VendorRecord[];
  pending: boolean;
  onSave: (value: Record<string, unknown>) => void;
  onClose: () => void;
}) {
  const id = useId(),
    [description, setDescription] = useState(expense?.description ?? ''),
    [eventId, setEvent] = useState(expense?.eventId ?? ''),
    [vendorId, setVendor] = useState(expense?.vendorId ?? ''),
    [amount, setAmount] = useState(amountInput(expense?.amountMinor ?? 0, wedding.currency)),
    [category, setCategory] = useState(expense?.category ?? 'other'),
    [date, setDate] = useState(
      expense?.incurredOn.slice(0, 10) ??
        DateTime.now().setZone(wedding.timezone).toISODate() ??
        '',
    ),
    [error, setError] = useState('');
  const submit = () => {
    setError('');
    try {
      const result = expenseCreateSchema.safeParse({
        description,
        eventId,
        vendorId: vendorId || null,
        amountMinor: amountMinor(amount, wedding.currency),
        category,
        incurredOn: date,
        currency: wedding.currency,
      });
      if (!result.success) {
        setError(
          'Choose an event, a description, category, valid date and an amount greater than zero.',
        );
        return;
      }
      const data: Record<string, unknown> = { ...result.data };
      if (expense) {
        for (const key of Object.keys(data))
          if (data[key] === (expense as unknown as Record<string, unknown>)[key]) delete data[key];
        if (!Object.keys(data).length) {
          onClose();
          return;
        }
        data.expectedRevision = expense.revision;
      }
      onSave(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check the expense amount.');
    }
  };
  return (
    <form
      className="stack-form"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      noValidate
    >
      <label htmlFor={id + '-description'}>
        Description
        <input
          id={id + '-description'}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={240}
          required
        />
      </label>
      <div className="form-grid">
        <label htmlFor={id + '-event'}>
          Event
          <select
            id={id + '-event'}
            aria-label="Event"
            value={eventId}
            onChange={(e) => setEvent(e.target.value)}
            required
          >
            <option value="">Choose an event</option>
            {events.map((event) => (
              <option value={event.id} key={event.id}>
                {event.name}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={id + '-category'}>
          Category
          <select
            id={id + '-category'}
            aria-label="Category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            {['food', 'hall', 'decor', 'photography', 'transport', 'attire', 'other'].map(
              (item) => (
                <option key={item}>{item}</option>
              ),
            )}
          </select>
        </label>
      </div>
      <div className="form-grid">
        <label htmlFor={id + '-amount'}>
          Amount ({wedding.currency})
          <input
            id={id + '-amount'}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label htmlFor={id + '-date'}>
          Incurred on
          <input
            id={id + '-date'}
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
      </div>
      <label htmlFor={id + '-vendor'}>
        Vendor (optional)
        <select id={id + '-vendor'} value={vendorId} onChange={(e) => setVendor(e.target.value)}>
          <option value="">No vendor assigned</option>
          {vendors.map((vendor) => (
            <option value={vendor.id} key={vendor.id}>
              {vendor.name}
            </option>
          ))}
        </select>
      </label>
      <p className="field-hint">
        Enter the amount in {wedding.currency}. The planner stores exact integer minor units.
      </p>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" variant="secondary" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : expense ? 'Save expense' : 'Add expense'}
        </Button>
      </div>
    </form>
  );
}
