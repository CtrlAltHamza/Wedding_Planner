import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { logout, ApiError } from '../lib/api';
import { useToast } from '../lib/toast';
import { Button, Icon, Modal } from './ui';
import { ThemeToggle } from './ThemeToggle';
export function AppShell() {
  const { user } = useAuth(),
    toast = useToast(),
    navigate = useNavigate(),
    [menu, setMenu] = useState(false),
    [leaving, setLeaving] = useState(false);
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
            Your planning space <Icon name="chevron" size={14} />
            <strong>Celebrations</strong>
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
          <Outlet />
        </main>
        <footer className="app-footer">
          Every celebration starts with a little planning. <Icon name="heart" size={14} />
        </footer>
      </div>
      <Modal open={menu} onClose={() => setMenu(false)} title="Your planner">
        <div className="mobile-nav">{nav}</div>
      </Modal>
    </div>
  );
}
