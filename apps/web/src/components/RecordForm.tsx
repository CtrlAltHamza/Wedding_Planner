import { useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import {
  eventCreateSchema,
  guestCreateSchema,
  taskCreateSchema,
  vendorCreateSchema,
} from '@wedding-planner/shared';
import type {
  Collection,
  DomainRecord,
  EventRecord,
  MemberRecord,
  Page,
  Wedding,
} from '../lib/types';
import { api } from '../lib/api';
import { localTime, offsetOptions, zonedInstant } from '../lib/time';
import { Button } from './ui';
const statuses = ['pending', 'accepted', 'declined', 'tentative'];
const categories = ['food', 'hall', 'decor', 'photography', 'transport', 'attire', 'other'];
function values(
  kind: Collection,
  record: DomainRecord | null,
  wedding: Wedding,
): Record<string, unknown> {
  const row = (record ?? {}) as unknown as Record<string, unknown>;
  if (kind === 'events')
    return {
      name: row.name ?? '',
      type: row.type ?? 'other',
      timezone: row.timezone ?? wedding.timezone,
      startsLocal: row.startsAt ? localTime(String(row.startsAt), String(row.timezone)) : '',
      endsLocal: row.endsAt ? localTime(String(row.endsAt), String(row.timezone)) : '',
      venue: row.venue ?? '',
      address: row.address ?? '',
      startOffset: '',
      endOffset: '',
    };
  if (kind === 'guests')
    return {
      name: row.name ?? '',
      phone: row.phone ?? '',
      partySize: row.partySize ?? 1,
      rsvpStatus: row.rsvpStatus ?? 'pending',
      consent: !!row.consentGivenAt,
      consentSource: row.consentSource ?? '',
    };
  if (kind === 'tasks')
    return {
      title: row.title ?? '',
      status: row.status ?? 'todo',
      eventId: row.eventId ?? '',
      assignedTo: row.assignedTo ?? '',
      dueLocal: row.dueAt ? localTime(String(row.dueAt), wedding.timezone) : '',
      dueOffset: '',
    };
  return {
    name: row.name ?? '',
    category: row.category ?? 'other',
    phone: row.phone ?? '',
    email: row.email ?? '',
    notes: row.notes ?? '',
  };
}
export function RecordForm({
  kind,
  record,
  wedding,
  pending,
  onSave,
  onClose,
}: {
  kind: Collection;
  record: DomainRecord | null;
  wedding: Wedding;
  pending: boolean;
  onSave: (value: Record<string, unknown>) => void;
  onClose: () => void;
}) {
  const id = useId(),
    form = useForm<Record<string, unknown>>({ defaultValues: values(kind, record, wedding) }),
    [error, setError] = useState('');
  const events = useQuery({
    queryKey: ['event-options', wedding.id],
    queryFn: ({ signal }) =>
      api<Page<EventRecord>>(
        '/api/weddings/' + wedding.id + '/events?sort=startsAt&direction=asc&limit=100',
        { signal },
      ),
    enabled: kind === 'tasks',
  });
  const members = useQuery({
    queryKey: ['member-options', wedding.id],
    queryFn: ({ signal }) =>
      api<Page<MemberRecord>>('/api/weddings/' + wedding.id + '/members?limit=100', { signal }),
    enabled: kind === 'tasks',
  });
  const field = (name: string, label: string, type = 'text', options?: string[]) => {
    const invalid = !!form.formState.errors[name],
      inputId = id + '-' + name;
    return (
      <label htmlFor={inputId} key={name}>
        {label}
        {options ? (
          <select id={inputId} {...form.register(name)} aria-invalid={invalid}>
            {options.map((option) => (
              <option key={option} value={option}>
                {option.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        ) : type === 'textarea' ? (
          <textarea id={inputId} {...form.register(name)} aria-invalid={invalid} />
        ) : (
          <input
            id={inputId}
            type={type}
            {...form.register(
              name,
              type === 'number'
                ? { valueAsNumber: true }
                : name === 'phone' && kind === 'guests'
                  ? {
                      onChange: () => {
                        form.setValue('consent', false);
                        form.setValue('consentSource', '');
                      },
                    }
                  : {},
            )}
            aria-invalid={invalid}
          />
        )}
      </label>
    );
  };
  const choice = (localName: string, zone: string, offsetName: string) => {
    const local = String(form.watch(localName) ?? ''),
      options = offsetOptions(local, zone);
    return options.length > 1 ? (
      <label htmlFor={id + '-' + offsetName}>
        This time occurs twice: choose its UTC offset
        <select id={id + '-' + offsetName} {...form.register(offsetName)}>
          <option value="">Choose offset</option>
          {options.map((option) => (
            <option key={option.offset} value={option.offset}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    ) : null;
  };
  const submit = form.handleSubmit((raw) => {
    setError('');
    form.clearErrors();
    let candidate: Record<string, unknown> = {};
    const chosen = (local: string, zone: string, key: string) =>
      offsetOptions(local, zone).length > 1 && raw[key] !== '' && raw[key] !== undefined
        ? Number(raw[key])
        : undefined;
    try {
      if (kind === 'events') {
        const zone = String(raw.timezone);
        candidate = {
          name: raw.name,
          type: raw.type,
          timezone: zone,
          venue: raw.venue,
          address: raw.address,
          startsAt: zonedInstant(
            String(raw.startsLocal),
            zone,
            chosen(String(raw.startsLocal), zone, 'startOffset'),
          ),
          endsAt: raw.endsLocal
            ? zonedInstant(
                String(raw.endsLocal),
                zone,
                chosen(String(raw.endsLocal), zone, 'endOffset'),
              )
            : null,
        };
      } else if (kind === 'guests')
        candidate = {
          name: raw.name,
          phone: raw.phone,
          partySize: raw.partySize,
          rsvpStatus: raw.rsvpStatus,
          consent: !!raw.consent,
          consentSource: raw.consent ? String(raw.consentSource ?? '') : null,
        };
      else if (kind === 'tasks')
        candidate = {
          title: raw.title,
          status: raw.status,
          eventId: raw.eventId || null,
          assignedTo: raw.assignedTo || null,
          dueAt: raw.dueLocal
            ? zonedInstant(
                String(raw.dueLocal),
                wedding.timezone,
                chosen(String(raw.dueLocal), wedding.timezone, 'dueOffset'),
              )
            : null,
        };
      else
        candidate = {
          name: raw.name,
          category: raw.category,
          phone: raw.phone || null,
          email: raw.email || null,
          notes: raw.notes,
        };
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check the selected local time.');
      return;
    }
    const schema = {
        events: eventCreateSchema,
        guests: guestCreateSchema,
        tasks: taskCreateSchema,
        vendors: vendorCreateSchema,
      }[kind],
      result = schema.safeParse(candidate);
    if (!result.success) {
      for (const issue of result.error.issues) {
        const rawKey = String(issue.path[0] ?? (kind === 'events' ? 'endsLocal' : 'name')),
          key =
            (
              { startsAt: 'startsLocal', endsAt: 'endsLocal', dueAt: 'dueLocal' } as Record<
                string,
                string
              >
            )[rawKey] ?? rawKey;
        form.setError(key, { message: 'Check this field.' });
      }
      setError(
        kind === 'events'
          ? 'Check the event details and make sure its end follows its start.'
          : kind === 'guests'
            ? 'Check the highlighted fields. Use a phone starting with +, a party size of 1–20, and a source if consent is granted.'
            : kind === 'tasks'
              ? 'Check the task title, status and selected member.'
              : 'Check the vendor name, category, phone and email.',
      );
      return;
    }
    const data: Record<string, unknown> = { ...result.data };
    if (record) {
      const old = record as unknown as Record<string, unknown>;
      for (const key of Object.keys(data)) {
        if (['consent', 'consentSource'].includes(key)) continue;
        const same =
          ['startsAt', 'endsAt', 'dueAt'].includes(key) && data[key] && old[key]
            ? Date.parse(String(data[key])) === Date.parse(String(old[key]))
            : data[key] === old[key];
        if (same) delete data[key];
      }
      if (
        kind === 'guests' &&
        Boolean(candidate.consent) === Boolean(old.consentGivenAt) &&
        candidate.consentSource === (old.consentSource ?? null) &&
        candidate.phone === old.phone
      ) {
        delete data.consent;
        delete data.consentSource;
      }
      if (!Object.keys(data).length) {
        onClose();
        return;
      }
    }
    onSave(data);
  });
  const zone = String(form.watch('timezone') ?? wedding.timezone);
  return (
    <form className="stack-form" onSubmit={submit} noValidate>
      {kind === 'events' && (
        <>
          {field('name', 'Event name')}
          {field('type', 'Celebration type', 'text', [
            'mehndi',
            'barat',
            'walima',
            'reception',
            'other',
          ])}
          <div className="form-grid">
            {field('startsLocal', 'Starts at', 'datetime-local')}
            {field('endsLocal', 'Ends at (optional)', 'datetime-local')}
          </div>
          {field('timezone', 'IANA timezone')}
          <p className="field-hint">
            These date/time fields use {zone}, not the browser’s timezone.
          </p>
          {choice('startsLocal', zone, 'startOffset')}
          {choice('endsLocal', zone, 'endOffset')}
          {field('venue', 'Venue')}
          {field('address', 'Address', 'textarea')}
        </>
      )}
      {kind === 'guests' && (
        <>
          {field('name', 'Guest name')}
          {field('phone', 'Phone (E.164, starting with +)')}
          <div className="form-grid">
            {field('partySize', 'Party size', 'number')}
            {field('rsvpStatus', 'RSVP status', 'text', statuses)}
          </div>
          <label className="checkbox-label">
            <input type="checkbox" {...form.register('consent')} />
            This guest has explicitly agreed to WhatsApp reminders
          </label>
          <p className="field-hint">
            Consent is optional and starts off. Changing the phone resets it.
          </p>
          {!!form.watch('consent') && field('consentSource', 'How and when did they opt in?')}
        </>
      )}
      {kind === 'tasks' && (
        <>
          {field('title', 'Task title')}
          {field('status', 'Status', 'text', ['todo', 'in_progress', 'done', 'blocked'])}
          <label htmlFor={id + '-event'}>
            Event (optional)
            <select id={id + '-event'} {...form.register('eventId')}>
              <option value="">Wedding-wide task</option>
              {events.data?.items.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={id + '-assignee'}>
            Assign to (optional)
            <select id={id + '-assignee'} {...form.register('assignedTo')}>
              <option value="">Unassigned</option>
              {members.data?.items.map((item) => (
                <option value={item.userId} key={item.userId}>
                  {item.displayName}
                </option>
              ))}
            </select>
          </label>
          {field('dueLocal', 'Due at (optional)', 'datetime-local')}
          <p className="field-hint">Due time uses {wedding.timezone}.</p>
          {choice('dueLocal', wedding.timezone, 'dueOffset')}
        </>
      )}
      {kind === 'vendors' && (
        <>
          {field('name', 'Vendor name')}
          {field('category', 'Category', 'text', categories)}
          <div className="form-grid">
            {field('phone', 'Phone (optional, E.164)', 'tel')}
            {field('email', 'Email (optional)', 'email')}
          </div>
          {field('notes', 'Notes', 'textarea')}
        </>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : record ? 'Save changes' : 'Add ' + kind.slice(0, -1)}
        </Button>
      </div>
    </form>
  );
}
