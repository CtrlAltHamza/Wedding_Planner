import { FeatureFlagsSection } from '../components/FeatureFlagsSection';
import { useEffect, useId, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { weddingPatchSchema } from '@wedding-planner/shared';
import { api, json, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useToast } from '../lib/toast';
import { queryClient } from '../lib/query';
import { amountInput, amountMinor } from '../lib/money';
import type { MemberRecord, Page, WeddingOutlet } from '../lib/types';
import { Button, ErrorPanel, Icon, Modal, Spinner } from '../components/ui';
interface Invite {
  id: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string;
}
export function SettingsPage() {
  const { wedding } = useOutletContext<WeddingOutlet>(),
    { user } = useAuth(),
    toast = useToast(),
    navigate = useNavigate(),
    id = useId(),
    owner = wedding.role === 'owner',
    edit = wedding.role !== 'viewer',
    base = '/api/weddings/' + wedding.id;
  const [error, setError] = useState(''),
    [inviteEmail, setInviteEmail] = useState(''),
    [inviteRole, setInviteRole] = useState('editor'),
    [inviteUrl, setInviteUrl] = useState(''),
    [deleting, setDeleting] = useState(false),
    [confirmation, setConfirmation] = useState(''),
    [memberPage, setMemberPage] = useState(0);
  const form = useForm({
    defaultValues: {
      name: wedding.name,
      weddingDate: wedding.weddingDate.slice(0, 10),
      timezone: wedding.timezone,
      currency: wedding.currency,
      budget: amountInput(wedding.totalBudgetMinor, wedding.currency),
    },
  });
  const members = useQuery({
    queryKey: ['members', wedding.id, memberPage],
    queryFn: ({ signal }) =>
      api<Page<MemberRecord>>(
        base + '/members?limit=20&offset=' + memberPage * 20 + '&sort=name&direction=asc',
        { signal },
      ),
  });
  const invites = useQuery({
    queryKey: ['invitations', wedding.id],
    queryFn: ({ signal }) => api<Page<Invite>>(base + '/invitations?limit=100', { signal }),
    enabled: owner,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['wedding', wedding.id] });
    void queryClient.invalidateQueries({ queryKey: ['weddings'] });
    void queryClient.invalidateQueries({ queryKey: ['finance', wedding.id] });
  };
  const fail = (e: Error) =>
    toast(
      e instanceof ApiError ? e.message : e.message || 'The change could not be saved.',
      'error',
    );
  const save = useMutation({
    mutationFn: (value: unknown) => json(base, 'PATCH', value),
    onSuccess: () => {
      refresh();
      toast('Your celebration details are saved.', 'success');
    },
    onError: fail,
  });
  const memberChange = useMutation({
    mutationFn: ({ member, role }: { member: MemberRecord; role: string }) =>
      role === 'remove'
        ? api(base + '/members/' + member.userId, { method: 'DELETE' })
        : json(base + '/members/' + member.userId, 'PATCH', { role }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['members', wedding.id] });
      refresh();
      toast('Membership updated.', 'success');
    },
    onError: fail,
  });
  const invite = useMutation({
    mutationFn: () =>
      json<Invite & { invitationUrl: string }>(base + '/invitations', 'POST', {
        email: inviteEmail,
        role: inviteRole,
      }),
    onSuccess: (result) => {
      setInviteUrl(result.invitationUrl);
      void queryClient.invalidateQueries({ queryKey: ['invitations', wedding.id] });
      toast(
        'Invitation link created. Share it privately with the matching email address.',
        'success',
      );
    },
    onError: fail,
  });
  const revoke = useMutation({
    mutationFn: (inviteId: string) => api(base + '/invitations/' + inviteId, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['invitations', wedding.id] });
      setInviteUrl('');
      toast('Invitation revoked.', 'success');
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => api(base, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['weddings'] });
      toast('Wedding and its planning records removed.', 'success');
      navigate('/app', { replace: true });
    },
    onError: fail,
  });
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">MAKE IT YOURS</p>
          <h1>People & details</h1>
          <p className="muted">The big picture, and the people you’re sharing it with.</p>
        </div>
        <span className="badge">Your role: {wedding.role}</span>
      </div>
      <div className="settings-grid">
        <section className="surface">
          <h2>Celebration details</h2>
          <p className="muted">
            The budget is entered in {form.watch('currency')}, not minor units.
          </p>
          <form
            className="stack-form"
            noValidate
            onSubmit={form.handleSubmit((value) => {
              setError('');
              try {
                const dirty = form.formState.dirtyFields,
                  candidate: Record<string, unknown> = {};
                for (const key of ['name', 'weddingDate', 'timezone', 'currency'] as const)
                  if (dirty[key]) candidate[key] = value[key];
                if (dirty.budget || dirty.currency)
                  candidate.totalBudgetMinor = amountMinor(value.budget, value.currency);
                if (!Object.keys(candidate).length) {
                  toast('Your details are already up to date.', 'info');
                  return;
                }
                const result = weddingPatchSchema.safeParse(candidate);
                if (!result.success) {
                  setError('Check the name, date, timezone, currency and budget.');
                  return;
                }
                save.mutate(result.data);
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Check the budget amount.');
              }
            })}
          >
            <label htmlFor={id + '-name'}>
              Wedding name
              <input id={id + '-name'} {...form.register('name')} disabled={!edit} />
            </label>
            <div className="form-grid">
              <label htmlFor={id + '-date'}>
                Wedding date
                <input
                  id={id + '-date'}
                  type="date"
                  {...form.register('weddingDate')}
                  disabled={!edit}
                />
              </label>
              <label htmlFor={id + '-currency'}>
                Currency
                <select id={id + '-currency'} {...form.register('currency')} disabled={!edit}>
                  {['PKR', 'USD', 'GBP', 'EUR', 'AED', 'SAR', 'INR', 'JPY', 'KWD'].map(
                    (currency) => (
                      <option key={currency}>{currency}</option>
                    ),
                  )}
                </select>
              </label>
            </div>
            <label htmlFor={id + '-zone'}>
              IANA timezone
              <input id={id + '-zone'} {...form.register('timezone')} disabled={!edit} />
            </label>
            <label htmlFor={id + '-budget'}>
              Total wedding budget
              <input
                id={id + '-budget'}
                inputMode="decimal"
                {...form.register('budget')}
                disabled={!edit}
              />
            </label>
            <p className="field-hint">
              Use plain decimal amounts, without commas. Currency is locked once expenses exist.
            </p>
            {error && (
              <p className="field-error" role="alert">
                {error}
              </p>
            )}
            {edit && (
              <Button type="submit" disabled={save.isPending}>
                {save.isPending ? 'Saving…' : 'Save celebration details'}
              </Button>
            )}
          </form>
        </section>
        <FeatureFlagsSection weddingId={wedding.id} owner={owner} />
        <section className="surface">
          <h2>Your planning circle</h2>
          <p className="muted">Owners manage access. Editors plan. Viewers can read and export.</p>
          <div className="member-list">
            {members.isPending ? (
              <Spinner label="Loading members…" />
            ) : members.isError ? (
              <ErrorPanel
                message="Members could not be loaded."
                retry={() => void members.refetch()}
              />
            ) : (
              members.data.items.map((member) => (
                <div className="member-row" key={member.id}>
                  <span className="avatar">{Array.from(member.displayName)[0]}</span>
                  <div className="member-info">
                    <strong>
                      {member.displayName}
                      {member.userId === user?.id ? ' (you)' : ''}
                    </strong>
                    <small>{member.email}</small>
                  </div>
                  {owner ? (
                    <select
                      value={member.role}
                      disabled={memberChange.isPending}
                      aria-label={'Role for ' + member.displayName}
                      onChange={(event) =>
                        memberChange.mutate({ member, role: event.target.value })
                      }
                    >
                      <option value="owner">Owner</option>
                      <option value="editor">Editor</option>
                      <option value="viewer">Viewer</option>
                      <option value="remove">Remove access</option>
                    </select>
                  ) : (
                    <span className="badge">{member.role}</span>
                  )}
                </div>
              ))
            )}
          </div>
          {members.data && members.data.total > 20 && (
            <div className="form-actions">
              <Button
                variant="ghost"
                disabled={!memberPage}
                onClick={() => setMemberPage((v) => v - 1)}
              >
                Previous
              </Button>
              <Button
                variant="ghost"
                disabled={(memberPage + 1) * 20 >= members.data.total}
                onClick={() => setMemberPage((v) => v + 1)}
              >
                Next
              </Button>
            </div>
          )}
          <p className="field-hint">
            Every wedding keeps at least one owner, including when two people change roles at the
            same time.
          </p>
        </section>
      </div>
      {owner && (
        <section className="surface invitation-section">
          <div className="section-heading">
            <div>
              <h2>Make room at the planning table</h2>
              <p className="muted">
                Create a private link. The recipient must sign in with this exact verified email.
              </p>
            </div>
            <Icon name="users" size={28} />
          </div>
          <form
            className="invite-form"
            onSubmit={(event) => {
              event.preventDefault();
              setInviteUrl('');
              invite.mutate();
            }}
          >
            <label htmlFor={id + '-invite-email'}>
              Email address
              <input
                id={id + '-invite-email'}
                type="email"
                value={inviteEmail}
                required
                onChange={(event) => setInviteEmail(event.target.value)}
              />
            </label>
            <label htmlFor={id + '-invite-role'}>
              Role
              <select
                id={id + '-invite-role'}
                value={inviteRole}
                onChange={(event) => setInviteRole(event.target.value)}
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
            </label>
            <Button disabled={invite.isPending || !inviteEmail}>
              {invite.isPending ? 'Creating…' : 'Create invitation'}
            </Button>
          </form>
          {inviteUrl && (
            <div className="invite-link-box" role="status">
              <label htmlFor={id + '-invite-link'}>
                Share this link privately
                <input
                  id={id + '-invite-link'}
                  readOnly
                  value={inviteUrl}
                  onFocus={(event) => event.target.select()}
                />
              </label>
              <Button
                variant="secondary"
                onClick={() => {
                  if (!navigator.clipboard?.writeText) {
                    toast('Select the link and copy it manually.', 'info');
                    return;
                  }
                  void navigator.clipboard.writeText(inviteUrl).then(
                    () => toast('Invitation link copied.', 'success'),
                    () => toast('Select the link and copy it manually.', 'info'),
                  );
                }}
              >
                Copy link
              </Button>
              <p className="field-hint">
                It expires in seven days. No invitation email was sent automatically.
              </p>
            </div>
          )}
          <div className="invitation-list">
            {invites.data?.items.map((item) => (
              <div key={item.id}>
                <span>{item.email}</span>
                <span className="badge">{item.role}</span>
                <span className="muted">{item.status}</span>
                {item.status === 'pending' && (
                  <Button
                    variant="ghost"
                    disabled={revoke.isPending}
                    onClick={() => revoke.mutate(item.id)}
                  >
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      {owner && (
        <section className="danger-zone">
          <div>
            <h2>Remove this wedding</h2>
            <p>
              This permanently removes its events, guests, expenses, chat, reminders and reports.
            </p>
          </div>
          <Button variant="danger" onClick={() => setDeleting(true)}>
            Remove wedding
          </Button>
        </section>
      )}
      <Modal
        open={deleting}
        onClose={() => {
          if (!remove.isPending) setDeleting(false);
        }}
        title="Remove the whole wedding?"
        description="This action permanently removes all planning records and cannot be undone."
      >
        <label className="stack-form" htmlFor={id + '-confirm'}>
          Type {wedding.name} to confirm
          <input
            id={id + '-confirm'}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </label>
        <div className="form-actions">
          <Button
            variant="secondary"
            disabled={remove.isPending}
            onClick={() => setDeleting(false)}
          >
            Keep my wedding
          </Button>
          <Button
            variant="danger"
            disabled={confirmation !== wedding.name || remove.isPending}
            onClick={() => remove.mutate()}
          >
            {remove.isPending ? 'Removing…' : 'Permanently remove'}
          </Button>
        </div>
      </Modal>
    </>
  );
}
export function AcceptInvitationPage() {
  const [token] = useState(
      () => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '',
    ),
    { user } = useAuth(),
    toast = useToast(),
    navigate = useNavigate();
  useEffect(() => {
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }, []);
  const accept = useMutation({
    mutationFn: () => json<{ weddingId: string }>('/api/invitations/accept', 'POST', { token }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['weddings'] });
      toast('Welcome to the planning circle.', 'success');
      navigate('/app/weddings/' + result.weddingId, { replace: true });
    },
    onError: () =>
      toast(
        'This invitation is expired, already used, or belongs to another verified email address.',
        'error',
      ),
  });
  return (
    <main className="invitation-page surface">
      <span className="brand-mark">
        <Icon name="heart" size={30} />
      </span>
      <p className="eyebrow">YOU’RE PART OF THE PLAN</p>
      <h1>
        A celebration
        <br />
        <em>is better together.</em>
      </h1>
      <p className="muted">
        You’re signed in as {user?.email}. This invitation only works with its intended verified
        email.
      </p>
      <Button disabled={!token || accept.isPending} onClick={() => accept.mutate()}>
        {accept.isPending ? 'Joining…' : 'Join this celebration'}
        <Icon name="arrow" />
      </Button>
      {!token && <p className="field-error">Open the full invitation link you received.</p>}
      <Link to="/app" className="text-link">
        Back to your celebrations
      </Link>
    </main>
  );
}
