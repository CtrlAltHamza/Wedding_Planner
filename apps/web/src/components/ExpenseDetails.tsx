import { useId, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, download, json, upload, ApiError } from '../lib/api';
import type { ExpenseRecord, Page, PaymentRecord, ReceiptRecord, Wedding } from '../lib/types';
import { queryClient } from '../lib/query';
import { amountInput, amountMinor } from '../lib/money';
import { eventTime, localTime, offsetOptions, zonedInstant, money } from '../lib/time';
import { useToast } from '../lib/toast';
import { Button, Icon, Modal, Spinner } from './ui';
export function ExpenseDetails({
  expense,
  wedding,
  onClose,
  onChanged,
}: {
  expense: ExpenseRecord;
  wedding: Wedding;
  onClose: () => void;
  onChanged: () => void;
}) {
  const id = useId(),
    toast = useToast(),
    edit = wedding.role !== 'viewer',
    base = '/api/weddings/' + wedding.id + '/expenses/' + expense.id;
  const [amount, setAmount] = useState(amountInput(expense.outstandingMinor, wedding.currency)),
    [reference, setReference] = useState(''),
    [paidAt, setPaidAt] = useState(localTime(DateTime.now().toUTC().toISO()!, wedding.timezone)),
    [offset, setOffset] = useState(''),
    [paymentPage, setPaymentPage] = useState(0),
    [receiptPage, setReceiptPage] = useState(0),
    [file, setFile] = useState<File | null>(null),
    [error, setError] = useState(''),
    [downloading, setDownloading] = useState('');
  const detail = useQuery({
    queryKey: ['expense', wedding.id, expense.id],
    queryFn: ({ signal }) => api<ExpenseRecord>(base, { signal }),
  });
  const payments = useQuery({
    queryKey: ['payments', wedding.id, expense.id, paymentPage],
    queryFn: ({ signal }) =>
      api<Page<PaymentRecord>>(base + '/payments?limit=20&offset=' + paymentPage * 20, { signal }),
  });
  const receipts = useQuery({
    queryKey: ['receipts', wedding.id, expense.id, receiptPage],
    queryFn: ({ signal }) =>
      api<Page<ReceiptRecord>>(base + '/receipts?limit=20&offset=' + receiptPage * 20, { signal }),
  });
  const refresh = () => {
    onChanged();
    void queryClient.invalidateQueries({ queryKey: ['expense', wedding.id, expense.id] });
    void queryClient.invalidateQueries({ queryKey: ['payments', wedding.id, expense.id] });
    void queryClient.invalidateQueries({ queryKey: ['receipts', wedding.id, expense.id] });
  };
  const fail = (e: Error) =>
    toast(e instanceof ApiError ? e.message : 'The change could not be saved.', 'error');
  const pay = useMutation({
    mutationFn: (data: unknown) => json(base + '/payments', 'POST', data),
    onSuccess: () => {
      refresh();
      setReference('');
      toast('Payment recorded. No money was charged or transferred.', 'success');
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: ({ kind, item }: { kind: 'payments' | 'receipts'; item: string }) =>
      api(base + '/' + kind + '/' + item, { method: 'DELETE' }),
    onSuccess: () => {
      refresh();
      toast('Record removed.', 'success');
    },
    onError: fail,
  });
  const attach = useMutation({
    mutationFn: async () => {
      if (!file || !file.size || file.size > 5242880)
        throw new Error('Choose a receipt up to 5 MiB.');
      const extension = file.name.toLowerCase().split('.').at(-1),
        type =
          file.type ||
          (
            {
              pdf: 'application/pdf',
              png: 'image/png',
              jpg: 'image/jpeg',
              jpeg: 'image/jpeg',
            } as Record<string, string>
          )[extension ?? ''];
      if (!['application/pdf', 'image/png', 'image/jpeg'].includes(type ?? ''))
        throw new Error('Choose a PDF, PNG or JPEG receipt.');
      const stem =
          file.name
            .replace(/\.[^.]*$/, '')
            .replace(/[^a-zA-Z0-9 ._-]/g, '_')
            .replace(/^[^a-zA-Z0-9]+/, '')
            .slice(0, 100) || 'receipt',
        name =
          stem + (type === 'application/pdf' ? '.pdf' : type === 'image/png' ? '.png' : '.jpg');
      return upload(base + '/receipts', file, type!, name);
    },
    onSuccess: () => {
      refresh();
      setFile(null);
      toast('Receipt stored privately.', 'success');
    },
    onError: (e) => toast(e instanceof ApiError ? e.message : e.message, 'error'),
  });
  const getFile = async (receipt: ReceiptRecord) => {
    setDownloading(receipt.id);
    try {
      const blob = await download(base + '/receipts/' + receipt.id),
        url = URL.createObjectURL(blob),
        anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = receipt.filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast('The receipt could not be downloaded.', 'error');
    } finally {
      setDownloading('');
    }
  };
  const choices = offsetOptions(paidAt, wedding.timezone),
    current = detail.data ?? expense;
  return (
    <Modal open onClose={onClose} title="Payments & receipts" description={expense.description}>
      <div className="expense-detail-summary">
        <span>
          <small>Expense</small>
          <strong>{money(current.amountMinor, wedding.currency)}</strong>
        </span>
        <span>
          <small>Paid</small>
          <strong>{money(current.paidMinor, wedding.currency)}</strong>
        </span>
        <span>
          <small>Outstanding</small>
          <strong>{money(current.outstandingMinor, wedding.currency)}</strong>
        </span>
      </div>
      <h3 className="dialog-section-title">Payment history</h3>
      {payments.isPending ? (
        <Spinner label="Loading payments…" />
      ) : payments.isError ? (
        <p className="field-error">Payments could not be loaded.</p>
      ) : !payments.data.items.length ? (
        <p className="muted">No payments recorded yet.</p>
      ) : (
        <div className="payment-list">
          {payments.data.items.map((payment) => (
            <div key={payment.id}>
              <div>
                <strong>{money(payment.amountMinor, wedding.currency)}</strong>
                <small>
                  {eventTime(payment.paidAt, wedding.timezone)}
                  {payment.reference ? ' · ' + payment.reference : ''}
                </small>
              </div>
              {edit && (
                <button
                  className="icon-button"
                  type="button"
                  aria-label={'Remove payment ' + money(payment.amountMinor, wedding.currency)}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate({ kind: 'payments', item: payment.id })}
                >
                  <Icon name="trash" size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {payments.data && payments.data.total > 20 && (
        <div className="form-actions">
          <Button
            variant="ghost"
            disabled={!paymentPage}
            onClick={() => setPaymentPage((v) => v - 1)}
          >
            Previous
          </Button>
          <Button
            variant="ghost"
            disabled={(paymentPage + 1) * 20 >= payments.data.total}
            onClick={() => setPaymentPage((v) => v + 1)}
          >
            Next
          </Button>
        </div>
      )}
      {edit && current.outstandingMinor > 0 && (
        <form
          className="stack-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            setError('');
            try {
              const minor = amountMinor(amount, wedding.currency);
              if (!minor || minor > current.outstandingMinor) {
                setError('Use a positive amount within the outstanding balance.');
                return;
              }
              pay.mutate({
                amountMinor: minor,
                paidAt: zonedInstant(
                  paidAt,
                  wedding.timezone,
                  choices.length > 1 && offset !== '' ? Number(offset) : undefined,
                ),
                reference,
              });
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Check the payment details.');
            }
          }}
        >
          <div className="form-grid">
            <label htmlFor={id + '-amount'}>
              Payment ({wedding.currency})
              <input
                id={id + '-amount'}
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <label htmlFor={id + '-paid-at'}>
              Paid at ({wedding.timezone})
              <input
                id={id + '-paid-at'}
                type="datetime-local"
                value={paidAt}
                onChange={(event) => setPaidAt(event.target.value)}
              />
            </label>
          </div>
          {choices.length > 1 && (
            <label htmlFor={id + '-offset'}>
              Choose UTC offset
              <select
                id={id + '-offset'}
                value={offset}
                onChange={(event) => setOffset(event.target.value)}
              >
                <option value="">Choose offset</option>
                {choices.map((choice) => (
                  <option key={choice.offset} value={choice.offset}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label htmlFor={id + '-reference'}>
            Reference (optional)
            <input
              id={id + '-reference'}
              maxLength={120}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </label>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <Button disabled={pay.isPending}>
            {pay.isPending ? 'Recording…' : 'Record payment'}
          </Button>
          <p className="field-hint">
            This records a payment only. It does not charge or transfer funds.
          </p>
        </form>
      )}
      <h3 className="dialog-section-title">Private receipts</h3>
      {receipts.isPending ? (
        <Spinner label="Loading receipts…" />
      ) : receipts.isError ? (
        <p className="field-error">Receipts could not be loaded.</p>
      ) : !receipts.data.items.length ? (
        <p className="muted">No receipts attached.</p>
      ) : (
        <div className="receipt-list">
          {receipts.data.items.map((receipt) => (
            <div key={receipt.id}>
              <Icon name="file" size={18} />
              <span>
                <strong>{receipt.filename}</strong>
                <small>
                  {Math.ceil(receipt.size / 1024)} KiB · {receipt.mediaType}
                </small>
              </span>
              <button
                className="icon-button"
                type="button"
                disabled={downloading === receipt.id}
                aria-label={'Download ' + receipt.filename}
                onClick={() => void getFile(receipt)}
              >
                <Icon name="download" size={16} />
              </button>
              {edit && (
                <button
                  className="icon-button"
                  type="button"
                  disabled={remove.isPending}
                  aria-label={'Remove ' + receipt.filename}
                  onClick={() => remove.mutate({ kind: 'receipts', item: receipt.id })}
                >
                  <Icon name="trash" size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {receipts.data && receipts.data.total > 20 && (
        <div className="form-actions">
          <Button
            variant="ghost"
            disabled={!receiptPage}
            onClick={() => setReceiptPage((v) => v - 1)}
          >
            Previous
          </Button>
          <Button
            variant="ghost"
            disabled={(receiptPage + 1) * 20 >= receipts.data.total}
            onClick={() => setReceiptPage((v) => v + 1)}
          >
            Next
          </Button>
        </div>
      )}
      {edit && (
        <div className="stack-form">
          <label htmlFor={id + '-file'}>
            Add receipt · PDF, PNG or JPEG · up to 5 MiB
            <input
              id={id + '-file'}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <Button
            variant="secondary"
            disabled={!file || attach.isPending}
            onClick={() => attach.mutate()}
          >
            {attach.isPending ? 'Uploading…' : 'Upload receipt'}
          </Button>
        </div>
      )}
    </Modal>
  );
}
