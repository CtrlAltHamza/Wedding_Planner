import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, json, download } from '../lib/api';
import { queryClient } from '../lib/query';
import type { Page, EventRecord, WeddingOutlet } from '../lib/types';
import { eventTime } from '../lib/time';
import { useToast } from '../lib/toast';
import { Button, ErrorPanel, Icon, Spinner } from '../components/ui';
interface Report {
  id: string;
  kind: string;
  format: string;
  eventId: string | null;
  status: string;
  attemptCount: number;
  expiresAt: string | null;
  filename: string | null;
  errorCode: string | null;
  createdAt: string;
  downloadUrl?: string;
}
export function ReportsPage() {
  const { wedding } = useOutletContext<WeddingOutlet>(),
    toast = useToast(),
    base = '/api/weddings/' + wedding.id,
    [kind, setKind] = useState('budget'),
    [format, setFormat] = useState('pdf'),
    [eventId, setEvent] = useState(''),
    [page, setPage] = useState(0),
    [status, setStatus] = useState(''),
    [busy, setBusy] = useState('');
  const events = useQuery({
    queryKey: ['report-events', wedding.id],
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
  const reports = useQuery({
    queryKey: ['reports', wedding.id, page, status],
    queryFn: ({ signal }) =>
      api<Page<Report>>(
        base + '/reports?limit=20&offset=' + page * 20 + (status ? '&status=' + status : ''),
        { signal },
      ),
    refetchInterval: 5000,
  });
  const generate = useMutation({
    mutationFn: () =>
      json<Report>(base + '/reports', 'POST', { kind, format, eventId: eventId || null }),
    onSuccess: () => {
      setPage(0);
      setStatus('');
      void queryClient.invalidateQueries({ queryKey: ['reports', wedding.id] });
      toast('Report queued. It will appear here when ready.', 'success');
    },
    onError: (e) => toast(e.message, 'error'),
  });
  const get = async (row: Report) => {
    setBusy(row.id);
    try {
      const result = await api<Report>(base + '/reports/' + row.id);
      if (!result.downloadUrl)
        throw new Error('This report has expired or is not ready. Generate a fresh report.');
      const blob = await download(result.downloadUrl),
        url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = result.filename ?? 'wedding-report.' + row.format;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Report could not be downloaded.', 'error');
    } finally {
      setBusy('');
    }
  };
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">THE PLAN, BEAUTIFULLY ON PAPER</p>
          <h1>Your reports.</h1>
          <p className="muted">
            Export a private snapshot of your budget, guests, or celebrations.
          </p>
        </div>
      </div>
      <section className="surface report-generator">
        <h2>Create a report</h2>
        <form
          className="stack-form"
          onSubmit={(event) => {
            event.preventDefault();
            generate.mutate();
          }}
        >
          <div className="form-grid">
            <label>
              Report type
              <select value={kind} onChange={(event) => setKind(event.target.value)}>
                <option value="budget">Budget & payments</option>
                <option value="guests">Guests & RSVPs</option>
                <option value="event">Event summary</option>
              </select>
            </label>
            <label>
              Format
              <select value={format} onChange={(event) => setFormat(event.target.value)}>
                <option value="pdf">PDF document</option>
                <option value="csv">CSV spreadsheet</option>
              </select>
            </label>
            <label>
              Event scope
              <select value={eventId} onChange={(event) => setEvent(event.target.value)}>
                <option value="">Entire wedding</option>
                {events.data?.map((event) => (
                  <option key={event.id} value={event.id}>
                    {event.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div>
            <Button disabled={generate.isPending}>
              <Icon name="file" />
              {generate.isPending ? 'Queueing…' : 'Generate report'}
            </Button>
          </div>
          <p className="field-hint">
            Reports are visible only to you and kept for 24 hours. Downloads require your current
            membership. Each download receives a fresh five-minute link. Large reports are limited
            to 2,000 records; select an event to narrow the scope.
          </p>
        </form>
      </section>
      <div className="list-filters">
        <label className="filter-select">
          <span className="sr-only">Report status</span>
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(0);
            }}
          >
            <option value="">All statuses</option>
            {['pending', 'processing', 'ready', 'failed'].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      </div>
      {reports.isPending ? (
        <Spinner label="Loading reports…" />
      ) : reports.isError ? (
        <ErrorPanel message="Reports could not be loaded." retry={() => void reports.refetch()} />
      ) : (
        <section className="surface report-list">
          {!reports.data.items.length ? (
            <p className="empty-state">Your reports will appear here.</p>
          ) : (
            reports.data.items.map((row) => {
              const expired = !!row.expiresAt && Date.parse(row.expiresAt) <= Date.now();
              return (
                <article key={row.id}>
                  <Icon name="file" size={24} />
                  <div>
                    <h3>
                      {row.kind === 'budget'
                        ? 'Budget & payments'
                        : row.kind === 'guests'
                          ? 'Guests & RSVPs'
                          : 'Event summary'}{' '}
                      <small>{row.format.toUpperCase()}</small>
                    </h3>
                    <p className="muted">
                      {eventTime(row.createdAt, wedding.timezone)} ·{' '}
                      {row.eventId
                        ? (events.data?.find((event) => event.id === row.eventId)?.name ?? 'Event')
                        : 'Entire wedding'}
                    </p>
                    {row.status === 'failed' && (
                      <p className="field-error">
                        Could not generate this report
                        {row.errorCode ? ' (' + row.errorCode + ')' : ''}. Try a smaller event
                        scope.
                      </p>
                    )}
                    {row.expiresAt && (
                      <small>
                        {expired
                          ? 'Expired'
                          : 'Available until ' + eventTime(row.expiresAt, wedding.timezone)}
                      </small>
                    )}
                  </div>
                  <span className={'status-pill status-' + row.status}>
                    {expired ? 'expired' : row.status}
                  </span>
                  <Button
                    variant="secondary"
                    disabled={row.status !== 'ready' || expired || !!busy}
                    onClick={() => void get(row)}
                  >
                    {busy === row.id ? 'Downloading…' : 'Download'}
                  </Button>
                </article>
              );
            })
          )}
          <div className="table-pagination">
            <span>{reports.data.total} reports</span>
            <Button variant="ghost" disabled={!page} onClick={() => setPage((old) => old - 1)}>
              Previous
            </Button>
            <Button
              variant="ghost"
              disabled={(page + 1) * 20 >= reports.data.total}
              onClick={() => setPage((old) => old + 1)}
            >
              Next
            </Button>
          </div>
        </section>
      )}
    </>
  );
}
