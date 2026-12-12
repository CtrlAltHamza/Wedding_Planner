import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { api, json, ApiError } from '../lib/api';
import type { Collection, DomainRecord, EventRecord, Page, WeddingOutlet } from '../lib/types';
import { queryClient } from '../lib/query';
import { eventTime } from '../lib/time';
import { useToast } from '../lib/toast';
import { Button, Icon, Modal } from '../components/ui';
import { DataTable } from '../components/DataTable';
import { RecordForm } from '../components/RecordForm';
import { EventGuestPanel } from '../components/EventGuestPanel';
const copy = {
  events: {
    eyebrow: 'EVERY REASON TO CELEBRATE',
    title: 'Your events',
    description: 'From the mehndi to the last goodnight. Give every celebration a little space.',
    add: 'Add event',
    empty: 'Your celebrations will appear here. Add your first event.',
  },
  guests: {
    eyebrow: 'YOUR FAVOURITE PEOPLE',
    title: 'The guest list',
    description: 'Keep your people close, their RSVPs organised, and their consent clear.',
    add: 'Add guest',
    empty: 'A celebration is better together. Add your first guest.',
  },
  tasks: {
    eyebrow: 'ONE LITTLE STEP AT A TIME',
    title: 'Your to-do list',
    description: 'Clear the small things, make space for the moments that matter.',
    add: 'Add task',
    empty: 'A calmer plan starts with one small task. Add yours.',
  },
  vendors: {
    eyebrow: 'THE PEOPLE BEHIND THE DAY',
    title: 'Your vendors',
    description: 'Your trusted team, with every contact and detail in one place.',
    add: 'Add vendor',
    empty: 'Build your celebration team. Add a vendor to get started.',
  },
};
const field = (row: DomainRecord, key: string) => (row as unknown as Record<string, unknown>)[key];
export function CollectionPage({ kind }: { kind: Collection }) {
  const { wedding } = useOutletContext<WeddingOutlet>(),
    toast = useToast(),
    [params, setParams] = useSearchParams(),
    [search, setSearch] = useState(''),
    [debounced, setDebounced] = useState(''),
    [filter, setFilter] = useState(() =>
      kind === 'guests' &&
      ['pending', 'accepted', 'declined', 'tentative'].includes(params.get('status') ?? '')
        ? params.get('status')!
        : '',
    ),
    [page, setPage] = useState(0),
    [sorting, setSorting] = useState<SortingState>([
      { id: kind === 'events' ? 'startsAt' : kind === 'tasks' ? 'dueAt' : 'name', desc: false },
    ]);
  const [editing, setEditing] = useState<DomainRecord | null>(null),
    [open, setOpen] = useState(false),
    [deleting, setDeleting] = useState<DomainRecord | null>(null),
    [guestEvent, setGuestEvent] = useState<EventRecord | null>(null),
    edit = wedding.role !== 'viewer',
    text = copy[kind],
    base = '/api/weddings/' + wedding.id + '/' + kind;
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search);
      setPage(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (params.get('create') === '1' && edit) {
      setEditing(null);
      setOpen(true);
      setParams({}, { replace: true });
    }
  }, [params, setParams, edit]);
  const sort = sorting[0],
    query = new URLSearchParams({
      limit: '20',
      offset: String(page * 20),
      search: debounced,
      sort: sort?.id ?? 'createdAt',
      direction: sort?.desc ? 'desc' : 'asc',
      ...(filter ? { status: filter } : {}),
    });
  const list = useQuery({
    queryKey: [kind, wedding.id, page, debounced, sorting, filter],
    queryFn: ({ signal }) => api<Page<DomainRecord>>(base + '?' + query, { signal }),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: [kind, wedding.id] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard', wedding.id] });
    void queryClient.invalidateQueries({
      queryKey: [
        kind === 'events'
          ? 'event-options'
          : kind === 'guests'
            ? 'guest-options'
            : 'planning-options',
        wedding.id,
      ],
    });
  };
  const save = useMutation({
    mutationFn: (value: Record<string, unknown>) =>
      json(base + (editing ? '/' + editing.id : ''), editing ? 'PATCH' : 'POST', value),
    onSuccess: () => {
      refresh();
      setOpen(false);
      setEditing(null);
      toast(editing ? 'Changes saved.' : 'Added to your plan.', 'success');
    },
    onError: (error) =>
      toast(error instanceof ApiError ? error.message : 'The record could not be saved.', 'error'),
  });
  const remove = useMutation({
    mutationFn: (record: DomainRecord) => api(base + '/' + record.id, { method: 'DELETE' }),
    onSuccess: () => {
      refresh();
      setDeleting(null);
      toast('Removed from your plan.', 'success');
    },
    onError: (error) =>
      toast(
        error instanceof ApiError ? error.message : 'The record could not be removed.',
        'error',
      ),
  });
  const columns = useMemo<ColumnDef<DomainRecord, unknown>[]>(() => {
    const value = (
      key: string,
      label: string,
      cell?: (value: unknown, row: DomainRecord) => ReactNode,
      sortable = false,
    ): ColumnDef<DomainRecord, unknown> => ({
      id: key,
      accessorFn: (row) => field(row, key),
      header: label,
      enableSorting: sortable,
      cell: (info) =>
        cell ? cell(info.getValue(), info.row.original) : String(info.getValue() ?? '—'),
      enableHiding: key !== 'name' && key !== 'title',
    });
    let items: ColumnDef<DomainRecord, unknown>[];
    if (kind === 'events')
      items = [
        value('name', 'Event', (v) => <strong>{String(v)}</strong>, true),
        value('type', 'Type', (v) => <span className="badge">{String(v)}</span>),
        value(
          'startsAt',
          'When',
          (_v, row) => (
            <div className="cell-stack">
              <span>
                {eventTime(String(field(row, 'startsAt')), String(field(row, 'timezone')))}
              </span>
              <small>{String(field(row, 'timezone'))}</small>
            </div>
          ),
          true,
        ),
        value('venue', 'Venue'),
      ];
    else if (kind === 'guests')
      items = [
        value('name', 'Guest', (v) => <strong>{String(v)}</strong>, true),
        value('phone', 'Phone'),
        value('partySize', 'Party size'),
        value('rsvpStatus', 'Wedding RSVP', (v) => (
          <span className={'status-pill status-' + v}>{String(v)}</span>
        )),
        {
          id: 'consent',
          accessorFn: (row) => (field(row, 'consentGivenAt') ? 'Granted' : 'Not granted'),
          header: 'Reminder consent',
          enableSorting: false,
          cell: (info) => (
            <span className={info.getValue() === 'Granted' ? 'consent-yes' : 'muted'}>
              {String(info.getValue())}
            </span>
          ),
        },
      ];
    else if (kind === 'tasks')
      items = [
        value('title', 'Task', (v) => <strong>{String(v)}</strong>, true),
        value('status', 'Status', (v) => (
          <span className={'status-pill status-' + v}>{String(v).replaceAll('_', ' ')}</span>
        )),
        value(
          'dueAt',
          'Due',
          (v) => (v ? eventTime(String(v), wedding.timezone) : 'No due date'),
          true,
        ),
      ];
    else
      items = [
        value('name', 'Vendor', (v) => <strong>{String(v)}</strong>, true),
        value('category', 'Category', (v) => <span className="badge">{String(v)}</span>),
        value('phone', 'Phone'),
        value('email', 'Email'),
        value('notes', 'Notes'),
      ];
    items.push(
      value(
        'createdAt',
        'Created',
        (v) => (v ? eventTime(String(v), wedding.timezone) : '—'),
        true,
      ),
    );
    if (edit || kind === 'events')
      items.push({
        id: 'actions',
        header: 'Actions',
        enableHiding: false,
        enableSorting: false,
        cell: (info) => (
          <div className="row-actions">
            {kind === 'events' && (
              <button
                type="button"
                className="icon-button"
                aria-label={'Guest list for ' + String(field(info.row.original, 'name'))}
                onClick={() => setGuestEvent(info.row.original as EventRecord)}
              >
                <Icon name="users" size={17} />
              </button>
            )}
            {edit && (
              <>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={
                    'Edit ' + String(field(info.row.original, kind === 'tasks' ? 'title' : 'name'))
                  }
                  onClick={() => {
                    setEditing(info.row.original);
                    setOpen(true);
                  }}
                >
                  <Icon name="edit" size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={
                    'Delete ' +
                    String(field(info.row.original, kind === 'tasks' ? 'title' : 'name'))
                  }
                  onClick={() => setDeleting(info.row.original)}
                >
                  <Icon name="trash" size={16} />
                </button>
              </>
            )}
          </div>
        ),
      });
    return items;
  }, [kind, edit, wedding.timezone]);
  const loadAll = async (signal: AbortSignal) => {
    const rows: DomainRecord[] = [];
    for (let offset = 0; offset < 10000; offset += 100) {
      const q = new URLSearchParams(query);
      q.set('limit', '100');
      q.set('offset', String(offset));
      const result = await api<Page<DomainRecord>>(base + '?' + q, { signal });
      if (result.total > 10000) throw new Error('Export limit');
      rows.push(...result.items);
      if (rows.length >= result.total || !result.items.length) return rows;
    }
    return rows;
  };
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">{text.eyebrow}</p>
          <h1>{text.title}</h1>
          <p className="muted">{text.description}</p>
        </div>
        {edit && (
          <Button
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Icon name="plus" />
            {text.add}
          </Button>
        )}
      </div>
      <div className="list-filters">
        <label className="search-field">
          <Icon name="search" size={18} />
          <span className="sr-only">Search {kind}</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={'Search ' + kind + '…'}
          />
        </label>
        {kind !== 'events' && (
          <label className="filter-select">
            <span className="sr-only">{kind === 'vendors' ? 'Category' : 'Status'} filter</span>
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="">All {kind === 'vendors' ? 'categories' : 'statuses'}</option>
              {(kind === 'guests'
                ? ['pending', 'accepted', 'declined', 'tentative']
                : kind === 'tasks'
                  ? ['todo', 'in_progress', 'done', 'blocked']
                  : ['food', 'hall', 'decor', 'photography', 'transport', 'attire', 'other']
              ).map((status) => (
                <option value={status} key={status}>
                  {status.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <DataTable
        columns={columns}
        page={list.data}
        loading={list.isFetching}
        error={list.isError}
        pageIndex={page}
        pageSize={20}
        sorting={sorting}
        onSort={(updater) => {
          setSorting((old) => (typeof updater === 'function' ? updater(old) : updater));
          setPage(0);
        }}
        onPage={setPage}
        loadAll={loadAll}
        name={kind}
        empty={text.empty}
      />
      <Modal
        open={open}
        onClose={() => {
          if (!save.isPending) setOpen(false);
        }}
        title={(editing ? 'Edit ' : 'Add ') + kind.slice(0, -1)}
        description={
          kind === 'guests'
            ? 'A guest’s phone stays encrypted at rest. Reminder consent is always optional.'
            : undefined
        }
      >
        {open && (
          <RecordForm
            key={editing?.id ?? 'new'}
            kind={kind}
            record={editing}
            wedding={wedding}
            pending={save.isPending}
            onSave={(value) => save.mutate(value)}
            onClose={() => setOpen(false)}
          />
        )}
      </Modal>
      <Modal
        open={!!deleting}
        onClose={() => {
          if (!remove.isPending) setDeleting(null);
        }}
        title={'Remove ' + kind.slice(0, -1) + '?'}
        description={
          'This removes ' +
          String(deleting ? field(deleting, kind === 'tasks' ? 'title' : 'name') : 'this record') +
          ' from your wedding plan. Referenced events may need their expenses handled first.'
        }
      >
        <div className="form-actions">
          <Button variant="secondary" disabled={remove.isPending} onClick={() => setDeleting(null)}>
            Keep it
          </Button>
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() => {
              if (deleting) remove.mutate(deleting);
            }}
          >
            {remove.isPending ? 'Removing…' : 'Remove'}
          </Button>
        </div>
      </Modal>
      {guestEvent && (
        <EventGuestPanel event={guestEvent} wedding={wedding} onClose={() => setGuestEvent(null)} />
      )}
    </>
  );
}
