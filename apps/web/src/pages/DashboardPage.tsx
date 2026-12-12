import { useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'framer-motion';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, Cell } from 'recharts';
import { api, json, ApiError } from '../lib/api';
import type { DashboardData, FinanceSummary, WeddingOutlet, Wedding } from '../lib/types';
import { calendarDay, countdown, eventTime, money } from '../lib/time';
import { queryClient } from '../lib/query';
import { useToast } from '../lib/toast';
import { ErrorPanel, Icon, Spinner } from '../components/ui';
const labels: Record<string, string> = {
  accepted: 'Accepted',
  tentative: 'Tentative',
  pending: 'Awaiting reply',
  declined: 'Declined',
};
const colors: Record<string, string> = {
  accepted: '#658766',
  tentative: '#bd9e63',
  pending: '#9eaca0',
  declined: '#b77b70',
};
function CountdownBanner({ wedding }: { wedding: Wedding }) {
  const [now, setNow] = useState(Date.now()),
    reduce = useReducedMotion();
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const remaining = countdown(wedding.weddingDate, wedding.timezone, now);
  return (
    <motion.section
      className="countdown-banner"
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
    >
      <div>
        <p className="eyebrow">
          {remaining.finished ? 'THE CELEBRATION IS HERE' : 'COUNTING DOWN TO YOUR DAY'}
        </p>
        <h2>
          {remaining.finished ? 'Here’s to your' : 'A little closer to'}
          <br />
          <em>{remaining.finished ? 'beautiful beginning.' : 'forever, every day.'}</em>
        </h2>
        <p>
          <Icon name="calendar" size={15} />
          {calendarDay(wedding.weddingDate)}
          <span>· {wedding.timezone}</span>
        </p>
      </div>
      <div
        className="countdown-clock"
        aria-label={
          remaining.finished
            ? 'Your wedding day has arrived'
            : remaining.days +
              ' days, ' +
              remaining.hours +
              ' hours and ' +
              remaining.minutes +
              ' minutes until your wedding'
        }
      >
        {[
          ['days', remaining.days],
          ['hours', remaining.hours],
          ['minutes', remaining.minutes],
          ['seconds', remaining.seconds],
        ].map(([unit, value]) => (
          <div key={unit}>
            <strong aria-hidden="true">{String(value).padStart(2, '0')}</strong>
            <span>{unit}</span>
          </div>
        ))}
      </div>
    </motion.section>
  );
}
export function DashboardPage() {
  const { wedding } = useOutletContext<WeddingOutlet>(),
    toast = useToast(),
    reduce = useReducedMotion(),
    base = '/app/weddings/' + wedding.id,
    edit = wedding.role !== 'viewer';
  const dashboard = useQuery({
    queryKey: ['dashboard', wedding.id],
    queryFn: ({ signal }) =>
      api<DashboardData>('/api/weddings/' + wedding.id + '/dashboard', { signal }),
  });
  const finance = useQuery({
    queryKey: ['finance', wedding.id],
    queryFn: ({ signal }) =>
      api<FinanceSummary>('/api/weddings/' + wedding.id + '/financial-summary', { signal }),
  });
  const complete = useMutation({
    mutationFn: ({ id, checked }: { id: string; checked: boolean }) =>
      json('/api/weddings/' + wedding.id + '/tasks/' + id, 'PATCH', {
        status: checked ? 'done' : 'todo',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['dashboard', wedding.id] });
      void queryClient.invalidateQueries({ queryKey: ['tasks', wedding.id] });
    },
    onError: (error) =>
      toast(error instanceof ApiError ? error.message : 'The task could not be updated.', 'error'),
  });
  const d = dashboard.data,
    f = finance.data,
    raw = f && f.budgetMinor ? Math.round((f.committedMinor / f.budgetMinor) * 100) : 0,
    percentage = Math.max(0, Math.min(100, raw));
  const rsvp = ['accepted', 'tentative', 'pending', 'declined'].map((status) => ({
    status,
    label: labels[status],
    value: d?.guests.byStatus.find((row) => row.status === status)?.guests ?? 0,
  }));
  if (dashboard.isPending) return <Spinner label="Gathering the little details…" />;
  if (dashboard.isError)
    return (
      <ErrorPanel
        message="Your dashboard could not be loaded."
        retry={() => void dashboard.refetch()}
      />
    );
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">YOUR BEAUTIFUL BEGINNING</p>
          <h1>{wedding.name}</h1>
          <p className="muted">Every little detail. One lovely celebration.</p>
        </div>
        {edit && (
          <Link to={base + '/events?create=1'} className="button button-primary">
            <Icon name="plus" />
            Add an event
          </Link>
        )}
      </div>
      <CountdownBanner wedding={wedding} />
      <div className="metric-grid">
        {[
          {
            icon: 'calendar',
            label: 'Celebrations',
            value: d?.events.total ?? 0,
            note: 'moments to look forward to',
            path: '/events',
          },
          {
            icon: 'users',
            label: 'People invited',
            value: d?.guests.people ?? 0,
            note: (d?.guests.total ?? 0) + ' guest records, including parties',
            path: '/guests',
          },
          {
            icon: 'wallet',
            label: 'Committed expenses',
            value: f ? money(f.committedMinor, wedding.currency) : '—',
            note: f ? money(f.paidMinor, wedding.currency) + ' paid so far' : 'Loading budget…',
            path: '/expenses',
          },
          {
            icon: 'check',
            label: 'Tasks completed',
            value: (d?.tasks.done ?? 0) + ' / ' + (d?.tasks.total ?? 0),
            note: 'one little thing at a time',
            path: '/tasks',
          },
        ].map((metric) => (
          <Link className="metric-card" to={base + metric.path} key={metric.label}>
            <span className="metric-icon">
              <Icon name={metric.icon} />
            </span>
            <p>{metric.label}</p>
            <strong>{metric.value}</strong>
            <small>{metric.note}</small>
          </Link>
        ))}
      </div>
      <div className="dashboard-grid">
        <section className="surface budget-panel">
          <div className="section-heading">
            <h2>A thoughtful budget</h2>
            <Link to={base + '/settings'} className="text-link">
              Manage <Icon name="chevron" size={12} />
            </Link>
          </div>
          {finance.isError ? (
            <p className="muted">Your budget summary is temporarily unavailable.</p>
          ) : (
            <>
              <div className="budget-gauge">
                <svg
                  viewBox="0 0 160 160"
                  role="img"
                  aria-label={raw + ' percent of the wedding budget committed'}
                >
                  <circle
                    cx="80"
                    cy="80"
                    r="63"
                    fill="none"
                    stroke="var(--line)"
                    strokeWidth="12"
                  />
                  <circle
                    cx="80"
                    cy="80"
                    r="63"
                    pathLength="100"
                    fill="none"
                    stroke={raw > 100 ? '#b77b70' : '#7d9874'}
                    strokeWidth="12"
                    strokeLinecap="round"
                    strokeDasharray="100"
                    strokeDashoffset={100 - percentage}
                    transform="rotate(-90 80 80)"
                  />
                  <text x="80" y="78" textAnchor="middle" fill="var(--ink)">
                    {f?.budgetMinor ? (raw > 999 ? '999%+' : raw + '%') : '—'}
                  </text>
                  <text
                    x="80"
                    y="101"
                    textAnchor="middle"
                    className="gauge-caption"
                    fill="var(--muted)"
                  >
                    {f?.budgetMinor ? 'committed' : 'set a budget'}
                  </text>
                </svg>
              </div>
              <div className="budget-totals">
                <div>
                  <span>Total budget</span>
                  <strong>{money(wedding.totalBudgetMinor, wedding.currency)}</strong>
                </div>
                <div>
                  <span>Committed</span>
                  <strong>{f ? money(f.committedMinor, wedding.currency) : '—'}</strong>
                </div>
                <div>
                  <span>Still to pay</span>
                  <strong>{f ? money(f.outstandingMinor, wedding.currency) : '—'}</strong>
                </div>
              </div>
              {raw > 100 && (
                <p className="field-error">Commitments are above your current wedding budget.</p>
              )}
            </>
          )}
        </section>
        <section className="surface rsvp-panel">
          <div className="section-heading">
            <h2>Your people, together</h2>
            <Link to={base + '/guests'} className="text-link">
              Guest list <Icon name="chevron" size={12} />
            </Link>
          </div>
          <p className="muted panel-subtitle">
            Wedding-wide RSVP · {d?.guests.total ?? 0} guest records
          </p>
          <div
            className="rsvp-chart"
            role="img"
            aria-label={rsvp.map((row) => row.label + ': ' + row.value).join(', ')}
          >
            <ResponsiveContainer width="100%" height={170}>
              <BarChart
                data={rsvp}
                layout="vertical"
                margin={{ left: 0, right: 20, top: 10, bottom: 5 }}
                accessibilityLayer
              >
                <XAxis type="number" hide allowDecimals={false} />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={100}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                />
                <Tooltip
                  cursor={{ fill: 'var(--soft)' }}
                  contentStyle={{
                    background: 'var(--panel)',
                    border: '1px solid var(--line)',
                    borderRadius: 8,
                  }}
                  formatter={(value) => [String(value ?? 0), 'Guests']}
                />
                <Bar dataKey="value" radius={[0, 5, 5, 0]} barSize={14} isAnimationActive={!reduce}>
                  {rsvp.map((row) => (
                    <Cell key={row.status} fill={colors[row.status]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="rsvp-legend">
            {rsvp.map((row) => (
              <Link key={row.status} to={base + '/guests?status=' + row.status}>
                <span style={{ background: colors[row.status] }} />
                <small>{row.label}</small>
                <strong>{row.value}</strong>
              </Link>
            ))}
          </div>
          <p className="field-hint">
            {d?.guests.consented ?? 0} guests have given reminder consent. Event RSVPs are managed
            separately.
          </p>
        </section>
        <section className="surface timeline-panel">
          <div className="section-heading">
            <h2>Coming up beautifully</h2>
            <Link to={base + '/events'} className="text-link">
              All events <Icon name="chevron" size={12} />
            </Link>
          </div>
          {d?.events.upcoming.length ? (
            <div className="event-timeline">
              {d.events.upcoming.map((event, index) => (
                <div className="timeline-row" key={event.id}>
                  <span className="timeline-dot">{index + 1}</span>
                  <div>
                    <span className="badge">{event.type}</span>
                    <h3>{event.name}</h3>
                    <p>{eventTime(event.startsAt, event.timezone)}</p>
                    <small>
                      {event.venue || 'Venue to be decided'} · {event.timezone}
                    </small>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="quiet-empty">
              <Icon name="calendar" size={26} />
              <p>No upcoming events yet.</p>
              <Link to={base + '/events' + (edit ? '?create=1' : '')} className="text-link">
                {edit ? 'Plan your first event' : 'View events'}
              </Link>
            </div>
          )}
        </section>
        <section className="surface task-panel">
          <div className="section-heading">
            <h2>The little things</h2>
            <Link to={base + '/tasks'} className="text-link">
              All tasks <Icon name="chevron" size={12} />
            </Link>
          </div>
          {d?.tasks.upcoming.length ? (
            <div className="task-preview">
              {d.tasks.upcoming.map((task) => (
                <label key={task.id}>
                  <input
                    type="checkbox"
                    aria-label={'Complete ' + task.title}
                    disabled={!edit || complete.isPending}
                    onChange={(event) =>
                      complete.mutate({ id: task.id, checked: event.target.checked })
                    }
                  />
                  <span>
                    <strong>{task.title}</strong>
                    <small>
                      {task.dueAt
                        ? eventTime(task.dueAt, wedding.timezone)
                        : 'No due date — take your time'}
                    </small>
                  </span>
                  <span className={'status-pill status-' + task.status}>
                    {task.status.replaceAll('_', ' ')}
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <div className="quiet-empty">
              <Icon name="check" size={26} />
              <p>
                {d?.tasks.total
                  ? 'All caught up. Enjoy this little win.'
                  : 'A little list makes a calmer plan.'}
              </p>
              {edit && (
                <Link to={base + '/tasks?create=1'} className="text-link">
                  Add a task
                </Link>
              )}
            </div>
          )}
          <div className="panel-note">
            <Icon name="heart" size={15} />
            <span>You don’t have to do it all at once.</span>
          </div>
        </section>
      </div>
    </>
  );
}
