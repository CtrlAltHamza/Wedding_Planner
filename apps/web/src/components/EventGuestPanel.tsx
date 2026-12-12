import { useId, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, json, ApiError } from '../lib/api';
import type { EventRecord, GuestRecord, Page, Wedding } from '../lib/types';
import { queryClient } from '../lib/query';
import { useToast } from '../lib/toast';
import { Button, Icon, Modal, Spinner } from './ui';
export function EventGuestPanel({
  event,
  wedding,
  onClose,
}: {
  event: EventRecord;
  wedding: Wedding;
  onClose: () => void;
}) {
  const id = useId(),
    toast = useToast(),
    [search, setSearch] = useState(''),
    [selected, setSelected] = useState(''),
    [page, setPage] = useState(0),
    edit = wedding.role !== 'viewer';
  const base = '/api/weddings/' + wedding.id + '/events/' + event.id + '/guests',
    key = ['event-guests', wedding.id, event.id];
  const assigned = useQuery({
    queryKey: [...key, page],
    queryFn: ({ signal }) =>
      api<Page<GuestRecord>>(base + '?limit=20&offset=' + page * 20 + '&sort=name&direction=asc', {
        signal,
      }),
  });
  const choices = useQuery({
    queryKey: ['guest-options', wedding.id, search],
    queryFn: ({ signal }) =>
      api<Page<GuestRecord>>(
        '/api/weddings/' +
          wedding.id +
          '/guests?sort=name&direction=asc&limit=100&search=' +
          encodeURIComponent(search),
        { signal },
      ),
    enabled: edit,
  });
  const update = useMutation({
    mutationFn: ({
      guestId,
      status,
      remove,
    }: {
      guestId: string;
      status?: string;
      remove?: boolean;
    }) =>
      remove
        ? api(base + '/' + guestId, { method: 'DELETE' })
        : json(base + '/' + guestId, 'PUT', { rsvpStatus: status ?? 'pending' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: key });
      toast('Event guest list updated.', 'success');
    },
    onError: (error) =>
      toast(
        error instanceof ApiError ? error.message : 'The guest list could not be updated.',
        'error',
      ),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={event.name + ' · guest list'}
      description="Each event keeps its own RSVP. Reminder consent is managed on the guest’s main record."
    >
      {edit && (
        <form
          className="stack-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (selected) update.mutate({ guestId: selected });
          }}
        >
          <label htmlFor={id + '-search'}>
            Find a guest
            <input
              id={id + '-search'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search the wedding guest list"
            />
          </label>
          <label htmlFor={id + '-guest'}>
            Add to this event
            <select
              id={id + '-guest'}
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">Choose a guest</option>
              {choices.data?.items.map((guest) => (
                <option value={guest.id} key={guest.id}>
                  {guest.name}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" disabled={!selected || update.isPending}>
            <Icon name="plus" />
            Add guest to event
          </Button>
        </form>
      )}
      <div className="event-guests-list">
        {assigned.isPending ? (
          <Spinner label="Loading event guests…" />
        ) : assigned.isError ? (
          <p className="field-error" role="alert">
            The guest list could not be loaded.
          </p>
        ) : !assigned.data.items.length ? (
          <p className="muted">No guests assigned to this event yet.</p>
        ) : (
          assigned.data.items.map((guest) => (
            <div className="event-guest-row" key={guest.id}>
              <div>
                <strong>{guest.name}</strong>
                <small className={guest.consentGivenAt ? 'consent-yes' : 'muted'}>
                  {guest.consentGivenAt ? 'Reminder consent granted' : 'No reminder consent'}
                </small>
              </div>
              <select
                aria-label={'Event RSVP for ' + guest.name}
                disabled={!edit || update.isPending}
                value={guest.eventRsvpStatus}
                onChange={(e) => update.mutate({ guestId: guest.id, status: e.target.value })}
              >
                {['pending', 'accepted', 'declined', 'tentative'].map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
              {edit && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={'Remove ' + guest.name + ' from this event'}
                  disabled={update.isPending}
                  onClick={() => update.mutate({ guestId: guest.id, remove: true })}
                >
                  <Icon name="close" size={17} />
                </button>
              )}
            </div>
          ))
        )}
      </div>
      {assigned.data && assigned.data.total > 20 && (
        <div className="form-actions">
          <Button variant="ghost" disabled={!page} onClick={() => setPage((v) => v - 1)}>
            Previous
          </Button>
          <span className="muted">Page {page + 1}</span>
          <Button
            variant="ghost"
            disabled={(page + 1) * 20 >= assigned.data.total}
            onClick={() => setPage((v) => v + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </Modal>
  );
}
