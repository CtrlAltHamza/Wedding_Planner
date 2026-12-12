import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import { useOutletContext } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, json } from '../lib/api';
import { queryClient } from '../lib/query';
import type { Page, EventRecord, WeddingOutlet } from '../lib/types';
import { eventTime, localTime, offsetOptions, zonedInstant } from '../lib/time';
import { useToast } from '../lib/toast';
import { Button, ErrorPanel, Icon, Modal, Spinner } from '../components/ui';
interface Reminder {
  id: string;
  eventId: string;
  scheduledAt: string;
  provider: string;
  status: string;
  templateName: string;
  templateVersion: string;
}
interface Delivery {
  id: string;
  guestId: string;
  guestName: string;
  consentGivenAt: string | null;
  consentSource: string | null;
  provider: string;
  providerMessageId: string | null;
  status: string;
  attemptCount: number;
  errorCode: string | null;
  updatedAt: string;
}
interface Preview {
  provider: string;
  simulated: boolean;
  templateName: string;
  templateVersion: string;
  eligibleGuests: number;
  message: string;
}
export function RemindersPage() {
  const { wedding } = useOutletContext<WeddingOutlet>(),
    toast = useToast(),
    base = '/api/weddings/' + wedding.id,
    edit = wedding.role !== 'viewer';
  const [eventId, setEvent] = useState(''),
    [mode, setMode] = useState('offsets'),
    [offsets, setOffsets] = useState([10080, 1440, 120]),
    [scheduled, setScheduled] = useState(
      localTime(DateTime.now().plus({ hours: 1 }).toUTC().toISO()!, wedding.timezone),
    ),
    [zoneOffset, setZoneOffset] = useState(''),
    [error, setError] = useState(''),
    [page, setPage] = useState(0),
    [status, setStatus] = useState(''),
    [selected, setSelected] = useState<Reminder | null>(null),
    [deliveryPage, setDeliveryPage] = useState(0),
    [deliveryStatus, setDeliveryStatus] = useState(''),
    [cancelling, setCancelling] = useState<Reminder | null>(null);
  const events = useQuery({
    queryKey: ['reminder-events', wedding.id],
    queryFn: async ({ signal }) => {
      const rows: EventRecord[] = [];
      for (let offset = 0; offset < 10000; offset += 100) {
        const result = await api<Page<EventRecord>>(base + '/events?limit=100&offset=' + offset, {
          signal,
        });
        rows.push(...result.items);
        if (rows.length >= result.total) break;
      }
      return rows;
    },
  });
  useEffect(() => {
    if (!eventId && events.data?.length) setEvent(events.data[0]!.id);
  }, [events.data, eventId]);
  const preview = useQuery({
    queryKey: ['reminder-preview', wedding.id, eventId],
    queryFn: ({ signal }) =>
      api<Preview>(base + '/events/' + eventId + '/reminder-preview', { signal }),
    enabled: edit && !!eventId,
  });
  const reminders = useQuery({
    queryKey: ['reminders', wedding.id, page, status],
    queryFn: ({ signal }) =>
      api<Page<Reminder> & { simulated: boolean }>(
        base + '/reminders?limit=20&offset=' + page * 20 + (status ? '&status=' + status : ''),
        { signal },
      ),
    refetchInterval: 10000,
  });
  const deliveries = useQuery({
    queryKey: ['deliveries', wedding.id, selected?.id, deliveryPage, deliveryStatus],
    queryFn: ({ signal }) =>
      api<Page<Delivery>>(
        base +
          '/reminders/' +
          selected!.id +
          '/deliveries?limit=20&offset=' +
          deliveryPage * 20 +
          (deliveryStatus ? '&status=' + deliveryStatus : ''),
        { signal },
      ),
    enabled: !!selected,
    refetchInterval: 5000,
  });
  const save = useMutation({
    mutationFn: (data: unknown) =>
      json<{ items: Reminder[]; simulated: boolean }>(base + '/reminders', 'POST', data),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['reminders', wedding.id] });
      setPage(0);
      setStatus('');
      toast(
        result.items.length +
          ' reminder(s) scheduled' +
          (result.simulated ? ' in mock mode.' : '.'),
        'success',
      );
    },
    onError: (e) => setError(e.message),
  });
  const cancel = useMutation({
    mutationFn: (row: Reminder) => api(base + '/reminders/' + row.id, { method: 'DELETE' }),
    onSuccess: () => {
      setCancelling(null);
      void queryClient.invalidateQueries({ queryKey: ['reminders', wedding.id] });
      void queryClient.invalidateQueries({ queryKey: ['deliveries', wedding.id] });
      toast('Pending reminder work cancelled.', 'success');
    },
    onError: (e) => toast(e.message, 'error'),
  });
  const choices = offsetOptions(scheduled, wedding.timezone);
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">A THOUGHTFUL LITTLE NUDGE</p>
          <h1>Reminders, made easy.</h1>
          <p className="muted">Schedule event reminders for guests who have given consent.</p>
        </div>
      </div>
      {reminders.data?.simulated && (
        <div className="notice-banner">
          <Icon name="bell" />
          <p>
            <strong>Mock mode is active.</strong> Deliveries are simulated and logged. No WhatsApp
            messages are sent.
          </p>
        </div>
      )}
      {edit && (
        <section className="surface reminder-generator">
          <h2>Schedule a reminder</h2>
          <form
            className="stack-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              setError('');
              try {
                if (!eventId) throw new Error('Choose an event first.');
                if (mode === 'offsets' && !offsets.length)
                  throw new Error('Choose at least one reminder time.');
                save.mutate(
                  mode === 'offsets'
                    ? { eventId, offsetMinutes: offsets }
                    : {
                        eventId,
                        scheduledAt: zonedInstant(
                          scheduled,
                          wedding.timezone,
                          choices.length > 1 && zoneOffset !== '' ? Number(zoneOffset) : undefined,
                        ),
                      },
                );
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Check the schedule.');
              }
            }}
          >
            <label>
              Event
              <select value={eventId} onChange={(event) => setEvent(event.target.value)}>
                <option value="">Choose an event</option>
                {events.data?.map((event) => (
                  <option key={event.id} value={event.id}>
                    {event.name} · {eventTime(event.startsAt, event.timezone)}
                  </option>
                ))}
              </select>
            </label>
            {events.isError && <p className="field-error">Events could not be loaded.</p>}
            <fieldset>
              <legend>When should it be sent?</legend>
              <div className="radio-row">
                <label>
                  <input
                    type="radio"
                    name="reminder-mode"
                    checked={mode === 'offsets'}
                    onChange={() => setMode('offsets')}
                  />
                  Before the event
                </label>
                <label>
                  <input
                    type="radio"
                    name="reminder-mode"
                    checked={mode === 'custom'}
                    onChange={() => setMode('custom')}
                  />
                  Choose a time
                </label>
              </div>
              {mode === 'offsets' ? (
                <>
                  <div className="radio-row">
                    {[
                      [10080, '7 days before'],
                      [1440, '1 day before'],
                      [120, '2 hours before'],
                    ].map(([value, label]) => (
                      <label key={value}>
                        <input
                          type="checkbox"
                          checked={offsets.includes(Number(value))}
                          onChange={(event) =>
                            setOffsets((old) =>
                              event.target.checked
                                ? [...old, Number(value)]
                                : old.filter((item) => item !== value),
                            )
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  <p className="field-hint">
                    Only future times before the event are scheduled. Times that have already passed
                    are skipped.
                  </p>
                </>
              ) : (
                <>
                  <label>
                    Send at ({wedding.timezone})
                    <input
                      type="datetime-local"
                      value={scheduled}
                      onChange={(event) => setScheduled(event.target.value)}
                    />
                  </label>
                  {choices.length > 1 && (
                    <label>
                      Choose UTC offset
                      <select
                        value={zoneOffset}
                        onChange={(event) => setZoneOffset(event.target.value)}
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
                </>
              )}
            </fieldset>
            {preview.isPending && eventId ? (
              <Spinner label="Loading message preview…" />
            ) : preview.isError ? (
              <ErrorPanel
                message="The preview could not be loaded."
                retry={() => void preview.refetch()}
              />
            ) : (
              preview.data && (
                <div className="message-preview">
                  <p className="eyebrow">MESSAGE PREVIEW</p>
                  <p>{preview.data.message}</p>
                  <small>
                    {preview.data.eligibleGuests} eligible guest(s) · {preview.data.templateName} v
                    {preview.data.templateVersion} · {preview.data.provider}
                  </small>
                  <p className="field-hint">
                    “Guest” is replaced with each recipient’s name. Eligibility is checked again at
                    delivery time. Declined RSVPs and guests without consent are skipped.
                  </p>
                </div>
              )
            )}
            {error && (
              <p className="field-error" role="alert">
                {error}
              </p>
            )}
            <div>
              <Button disabled={save.isPending || !eventId || !preview.data}>
                {save.isPending
                  ? 'Scheduling…'
                  : preview.data?.simulated
                    ? 'Schedule mock reminders'
                    : 'Schedule WhatsApp reminders'}
              </Button>
            </div>
          </form>
        </section>
      )}
      <div className="list-filters">
        <label className="filter-select">
          <span className="sr-only">Reminder status</span>
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(0);
            }}
          >
            <option value="">All reminders</option>
            {['pending', 'processing', 'complete', 'cancelled', 'dead_letter'].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      </div>
      {reminders.isPending ? (
        <Spinner label="Loading reminders…" />
      ) : reminders.isError ? (
        <ErrorPanel
          message="Reminders could not be loaded."
          retry={() => void reminders.refetch()}
        />
      ) : (
        <section className="surface reminder-list">
          {!reminders.data.items.length ? (
            <p className="empty-state">No reminders scheduled yet.</p>
          ) : (
            reminders.data.items.map((row) => (
              <article key={row.id}>
                <Icon name="bell" size={22} />
                <div>
                  <h3>
                    {events.data?.find((event) => event.id === row.eventId)?.name ??
                      'Event reminder'}
                  </h3>
                  <p>{eventTime(row.scheduledAt, wedding.timezone)}</p>
                  <small>
                    {row.provider === 'mock' ? 'Simulated delivery' : row.provider} · template v
                    {row.templateVersion}
                  </small>
                </div>
                <span className={'status-pill status-' + row.status}>
                  {row.status.replaceAll('_', ' ')}
                </span>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSelected(row);
                    setDeliveryPage(0);
                    setDeliveryStatus('');
                  }}
                >
                  Delivery details
                </Button>
                {edit && ['pending', 'processing'].includes(row.status) && (
                  <Button variant="ghost" onClick={() => setCancelling(row)}>
                    Cancel
                  </Button>
                )}
              </article>
            ))
          )}
          <div className="table-pagination">
            <span>{reminders.data.total} reminders</span>
            <Button variant="ghost" disabled={!page} onClick={() => setPage((old) => old - 1)}>
              Previous
            </Button>
            <Button
              variant="ghost"
              disabled={(page + 1) * 20 >= reminders.data.total}
              onClick={() => setPage((old) => old + 1)}
            >
              Next
            </Button>
          </div>
        </section>
      )}
      <Modal
        open={!!cancelling}
        onClose={() => {
          if (!cancel.isPending) setCancelling(null);
        }}
        title="Cancel pending reminder?"
        description="Queued work will be cancelled. Messages already accepted by a provider cannot be recalled."
      >
        <div className="form-actions">
          <Button
            variant="secondary"
            disabled={cancel.isPending}
            onClick={() => setCancelling(null)}
          >
            Keep reminder
          </Button>
          <Button
            variant="danger"
            disabled={cancel.isPending}
            onClick={() => {
              if (cancelling) cancel.mutate(cancelling);
            }}
          >
            Cancel reminder
          </Button>
        </div>
      </Modal>
      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title="Guest delivery status"
        description="Current consent is shown alongside the delivery result. Consent is checked again before every send."
      >
        <label className="filter-select">
          Delivery filter
          <select
            value={deliveryStatus}
            onChange={(event) => {
              setDeliveryStatus(event.target.value);
              setDeliveryPage(0);
            }}
          >
            <option value="">All deliveries</option>
            {[
              'pending',
              'processing',
              'sent',
              'delivered',
              'read',
              'failed',
              'skipped',
              'dead_letter',
            ].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        {deliveries.isPending ? (
          <Spinner label="Loading delivery status…" />
        ) : deliveries.isError ? (
          <ErrorPanel
            message="Delivery details could not be loaded."
            retry={() => void deliveries.refetch()}
          />
        ) : (
          <>
            <div className="delivery-list">
              {!deliveries.data?.items.length ? (
                <p className="empty-state">
                  Delivery records appear when the scheduled reminder runs.
                </p>
              ) : (
                deliveries.data.items.map((row) => (
                  <article key={row.id}>
                    <div>
                      <strong>{row.guestName}</strong>
                      <p className={row.consentGivenAt ? 'consent-yes' : 'muted'}>
                        {row.consentGivenAt
                          ? 'Consent granted · ' + eventTime(row.consentGivenAt, wedding.timezone)
                          : 'Consent not granted'}
                      </p>
                      {row.consentSource && <small>Source: {row.consentSource}</small>}
                      <small>
                        {row.provider} · attempts: {row.attemptCount}
                        {row.errorCode ? ' · ' + row.errorCode : ''}
                      </small>
                      {row.providerMessageId && (
                        <small className="provider-reference">
                          Provider reference: {row.providerMessageId}
                        </small>
                      )}
                    </div>
                    <span className={'status-pill status-' + row.status}>
                      {row.status.replaceAll('_', ' ')}
                    </span>
                  </article>
                ))
              )}
            </div>
            {deliveries.data && (
              <div className="table-pagination">
                <span>{deliveries.data.total} guests</span>
                <Button
                  variant="ghost"
                  disabled={!deliveryPage}
                  onClick={() => setDeliveryPage((old) => old - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="ghost"
                  disabled={(deliveryPage + 1) * 20 >= deliveries.data.total}
                  onClick={() => setDeliveryPage((old) => old + 1)}
                >
                  Next
                </Button>
              </div>
            )}
          </>
        )}
      </Modal>
    </>
  );
}
