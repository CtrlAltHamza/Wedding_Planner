import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { weddingCreateSchema } from '@wedding-planner/shared';
import { api, json, ApiError } from '../lib/api';
import type { Page, Wedding } from '../lib/types';
import { queryClient } from '../lib/query';
import { useAuth } from '../lib/auth';
import { useToast } from '../lib/toast';
import { Button, EmptyState, ErrorPanel, Icon, Modal, Spinner } from '../components/ui';
export function WeddingsPage() {
  const { user } = useAuth(),
    navigate = useNavigate(),
    toast = useToast(),
    [open, setOpen] = useState(false);
  const weddings = useQuery({
    queryKey: ['weddings'],
    queryFn: ({ signal }) => api<Page<Wedding>>('/api/weddings?limit=100', { signal }),
  });
  const form = useForm<
    z.input<typeof weddingCreateSchema>,
    unknown,
    z.output<typeof weddingCreateSchema>
  >({
    resolver: zodResolver(weddingCreateSchema),
    defaultValues: {
      name: '',
      weddingDate: '',
      timezone: 'Asia/Karachi',
      currency: 'PKR',
      totalBudgetMinor: 0,
    },
  });
  const create = useMutation({
    mutationFn: (value: z.output<typeof weddingCreateSchema>) =>
      json<Wedding>('/api/weddings', 'POST', value),
    onSuccess: (wedding) => {
      void queryClient.invalidateQueries({ queryKey: ['weddings'] });
      setOpen(false);
      form.reset();
      toast('Your celebration is ready. Let’s make it yours.', 'success');
      navigate('/app/weddings/' + wedding.id);
    },
    onError: (error) =>
      toast(
        error instanceof ApiError
          ? error.message
          : 'Your wedding could not be saved. Please try again.',
        'error',
      ),
  });
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">EVERYTHING STARTS HERE</p>
          <h1>
            Hello, {user?.displayName.split(' ')[0] ?? 'planner'}
            <span className="heading-flower">✦</span>
          </h1>
          <p className="muted">A little planning today. Beautiful memories tomorrow.</p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Icon name="plus" />
          New celebration
        </Button>
      </div>
      <section className="welcome-banner">
        <div>
          <p className="eyebrow">A SPACE FOR EVERY CELEBRATION</p>
          <h2>
            From the first idea
            <br />
            to the <em>last happy moment.</em>
          </h2>
          <p>Keep your events, people and plans together in one thoughtful place.</p>
        </div>
        <div className="banner-art" aria-hidden="true">
          <span className="art-arch" />
          <span className="art-ring">✦</span>
          <span className="art-leaf">⌇</span>
        </div>
      </section>
      <div className="section-heading">
        <h2>Your celebrations</h2>
        <span className="muted">{weddings.data?.total ?? 0} in your planning space</span>
      </div>
      {weddings.isPending ? (
        <Spinner label="Gathering your celebrations…" />
      ) : weddings.isError ? (
        <ErrorPanel
          message="Your celebrations could not be loaded."
          retry={() => void weddings.refetch()}
        />
      ) : !weddings.data.items.length ? (
        <EmptyState
          title="Your next chapter starts here"
          description="Create your wedding, add your celebrations, and invite your people to plan with you."
          action={
            <Button onClick={() => setOpen(true)}>
              <Icon name="plus" />
              Create your first wedding
            </Button>
          }
        />
      ) : (
        <div className="wedding-grid">
          {weddings.data.items.map((wedding, index) => (
            <Link
              to={'/app/weddings/' + wedding.id}
              className={'wedding-card wedding-tone-' + (index % 3)}
              key={wedding.id}
            >
              <div className="wedding-card-art" aria-hidden="true">
                <span>✦</span>
                <div className="card-arch" />
              </div>
              <div className="wedding-card-body">
                <span className="badge">{wedding.role}</span>
                <h3>{wedding.name}</h3>
                <p className="muted">
                  <Icon name="calendar" size={16} />
                  {new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(
                    new Date(wedding.weddingDate.slice(0, 10) + 'T12:00:00Z'),
                  )}
                </p>
                <div className="wedding-card-bottom">
                  <span>Open your planner</span>
                  <Icon name="arrow" />
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
      <Modal
        open={open}
        onClose={() => {
          if (!create.isPending) setOpen(false);
        }}
        title="A new celebration"
        description="Start with the big picture. You can add every little detail along the way."
      >
        <form
          className="stack-form"
          onSubmit={form.handleSubmit((value) => create.mutate(value))}
          noValidate
        >
          <label htmlFor="wedding-name">
            Wedding name
            <input
              id="wedding-name"
              placeholder="e.g. Our wedding celebrations"
              {...form.register('name')}
              aria-invalid={!!form.formState.errors.name}
            />
          </label>
          {form.formState.errors.name && (
            <p className="field-error">Choose a name (up to 160 characters).</p>
          )}
          <div className="form-grid">
            <label htmlFor="wedding-date">
              Wedding date
              <input
                id="wedding-date"
                type="date"
                {...form.register('weddingDate')}
                aria-invalid={!!form.formState.errors.weddingDate}
              />
            </label>
            <label htmlFor="wedding-currency">
              Currency
              <select id="wedding-currency" {...form.register('currency')}>
                <option>PKR</option>
                <option>USD</option>
                <option>GBP</option>
                <option>EUR</option>
                <option>AED</option>
                <option>SAR</option>
                <option>INR</option>
              </select>
            </label>
          </div>
          {form.formState.errors.weddingDate && (
            <p className="field-error">Choose a valid wedding date.</p>
          )}
          <label htmlFor="wedding-timezone">
            Timezone
            <input
              id="wedding-timezone"
              {...form.register('timezone')}
              aria-invalid={!!form.formState.errors.timezone}
            />
          </label>
          {form.formState.errors.timezone && (
            <p className="field-error">Use an IANA timezone such as Asia/Karachi.</p>
          )}
          <p className="field-hint">
            Your budget starts at zero. Set it in the expense planner when you’re ready.
          </p>
          <div className="form-actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOpen(false)}
              disabled={create.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? 'Creating…' : 'Create celebration'}
              <Icon name="arrow" />
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
export function WeddingLanding() {
  return (
    <section className="surface">
      <p className="eyebrow">YOUR PLANNING SPACE</p>
      <h1>A place for every detail.</h1>
      <p className="muted">
        Your celebration is saved. The event dashboard is being connected to the planning tools.
      </p>
      <Link to="/app" className="button button-secondary">
        Back to celebrations
      </Link>
    </section>
  );
}
