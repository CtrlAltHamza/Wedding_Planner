import { useEffect, useState, Suspense } from 'react';
import { Link, NavLink, Outlet, useMatch, useNavigate, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { api, logout, ApiError } from '../lib/api';
import type { Wedding } from '../lib/types';
import { useToast } from '../lib/toast';
import { Button, Icon, Modal, Spinner } from './ui';
import { KeyboardHelp } from './KeyboardHelp';
import { ThemeToggle } from './ThemeToggle';
const links = [
  { path: '', icon: 'home', label: 'Overview' },
  { path: 'events', icon: 'calendar', label: 'Events' },
  { path: 'guests', icon: 'users', label: 'Guests' },
  { path: 'tasks', icon: 'check', label: 'Tasks' },
  { path: 'vendors', icon: 'heart', label: 'Vendors' },
  { path: 'expenses', icon: 'wallet', label: 'Expenses' },
  { path: 'chat', icon: 'chat', label: 'Event chat' },
  { path: 'reminders', icon: 'bell', label: 'Reminders' },
  { path: 'reports', icon: 'file', label: 'Reports' },
  { path: 'settings', icon: 'edit', label: 'People & details' },
];
export function AppShell() {
  const { user } = useAuth(),
    toast = useToast(),
    navigate = useNavigate(),
    location = useLocation(),
    match = useMatch('/app/weddings/:weddingId/*'),
    weddingId = match?.params.weddingId;
  const [menu, setMenu] = useState(false),
    [leaving, setLeaving] = useState(false);
  const wedding = useQuery({
    queryKey: ['wedding', weddingId],
    queryFn: ({ signal }) => api<Wedding>('/api/weddings/' + weddingId, { signal }),
    enabled: !!weddingId,
  });
  const active = location.pathname.split('/').at(-1),
    page = links.find((item) => item.path === active)?.label ?? 'Overview',
    base = '/app/weddings/' + weddingId;
  useEffect(() => {
    document.title = (weddingId ? page : 'Celebrations') + ' · Wedding Planner';
    document.getElementById('main-content')?.focus({ preventScroll: true });
  }, [location.pathname, weddingId, page]);
  const leave = async () => {
    setLeaving(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } catch (error) {
      toast(
        error instanceof ApiError
          ? error.message
          : 'Sign out could not reach the server. Please try again.',
        'error',
      );
    } finally {
      setLeaving(false);
    }
  };
  const nav = (
    <>
      <Link to="/app" className="brand" onClick={() => setMenu(false)}>
        <span className="brand-mark">
          <Icon name="heart" size={23} />
        </span>
        <span>
          Wedding Planner<small>CELEBRATE TOGETHER</small>
        </span>
      </Link>
      <p className="nav-label">YOUR PLANNING SPACE</p>
      <nav aria-label="Main navigation">
        <NavLink to="/app" end onClick={() => setMenu(false)}>
          <Icon name="home" />
          Celebrations
        </NavLink>
      </nav>
      {weddingId && (
        <>
          <div className="workspace-label">
            <span className="mini-flower">✦</span>
            <strong>{wedding.data?.name ?? 'Your celebration'}</strong>
            <small>{wedding.data?.role ?? 'Planning space'}</small>
          </div>
          <nav aria-label="Wedding navigation" className="wedding-navigation">
            {links.map((item) => (
              <NavLink
                key={item.path}
                to={base + (item.path ? '/' + item.path : '')}
                end={!item.path}
                onClick={() => setMenu(false)}
              >
                <Icon name={item.icon} size={18} />
                {item.label}
              </NavLink>
            ))}
          </nav>
        </>
      )}
      {!weddingId && (
        <div className="sidebar-note">
          <span className="mini-flower">✦</span>
          <p>
            Big days.
            <br />
            <em>Little details.</em>
          </p>
          <small>
            A calmer way to plan
            <br />
            every beautiful moment.
          </small>
        </div>
      )}
      <div className="sidebar-user">
        <span className="avatar">{Array.from(user?.displayName ?? 'P')[0]}</span>
        <div>
          <strong>{user?.displayName}</strong>
          <small>Your personal planner</small>
        </div>
      </div>
    </>
  );
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <aside className="sidebar">{nav}</aside>
      <div className="app-body">
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            type="button"
            aria-label="Open navigation"
            onClick={() => setMenu(true)}
          >
            <Icon name="menu" />
          </button>
          <span className="breadcrumb">
            <Link to="/app">Celebrations</Link>
            <Icon name="chevron" size={14} />
            <strong>{weddingId ? page : 'Your planning space'}</strong>
          </span>
          <div className="topbar-actions">
            <ThemeToggle />
            <Button variant="ghost" onClick={() => void leave()} disabled={leaving}>
              <Icon name="logout" />
              <span>{leaving ? 'Signing out…' : 'Sign out'}</span>
            </Button>
          </div>
        </header>
        <main id="main-content" className="main-content" tabIndex={-1}>
          <Suspense fallback={<Spinner label="Opening your planning tool…" />}>
            <Outlet />
          </Suspense>
        </main>
        <footer className="app-footer">
          Every celebration starts with a little planning. <Icon name="heart" size={14} />
          <KeyboardHelp />
        </footer>
      </div>
      <Modal open={menu} onClose={() => setMenu(false)} title="Your planner">
        <div className="mobile-nav">{nav}</div>
      </Modal>
    </div>
  );
}
