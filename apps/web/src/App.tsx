import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { Spinner, Button } from './components/ui';
import { LoginPage, SignupPage, VerifyPage } from './pages/AuthPages';
import { AppShell } from './components/AppShell';
import { WeddingLayout } from './components/WeddingLayout';
import { WeddingsPage } from './pages/WeddingsPage';
import { ChatPage } from './pages/ChatPage';
import { ExpensesPage } from './pages/ExpensesPage';
import { DashboardPage } from './pages/DashboardPage';
import { CollectionPage } from './pages/CollectionPage';
import { SettingsPage, AcceptInvitationPage } from './pages/SettingsPage';
function Protected() {
  const auth = useAuth(),
    location = useLocation();
  if (auth.loading) return <Spinner label="Getting your planner ready…" />;
  if (auth.unavailable)
    return (
      <main className="fatal-error">
        <h1>Your planner is taking a moment.</h1>
        <p>We couldn’t reach the API. Please check the connection and try again.</p>
        <Button onClick={auth.retry}>Try again</Button>
      </main>
    );
  return auth.user ? (
    <Outlet />
  ) : (
    <Navigate to="/login" replace state={{ from: location.pathname + location.hash }} />
  );
}
function PendingPage() {
  return (
    <section className="surface">
      <p className="eyebrow">YOUR PLANNING TOOLS</p>
      <h1>Bringing the details together.</h1>
      <p className="muted">This planning tool is being connected to its verified API.</p>
    </section>
  );
}
export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/app" replace />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/verify-email" element={<VerifyPage />} />
        <Route element={<Protected />}>
          <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
          <Route path="/app" element={<AppShell />}>
            <Route index element={<WeddingsPage />} />
            <Route path="weddings/:weddingId" element={<WeddingLayout />}>
              <Route index element={<DashboardPage />} />
              <Route path="events" element={<CollectionPage key="events" kind="events" />} />
              <Route path="guests" element={<CollectionPage key="guests" kind="guests" />} />
              <Route path="tasks" element={<CollectionPage key="tasks" kind="tasks" />} />
              <Route path="vendors" element={<CollectionPage key="vendors" kind="vendors" />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="expenses" element={<ExpensesPage />} />
              <Route path="chat" element={<ChatPage />} />
              {['reminders', 'reports'].map((path) => (
                <Route path={path} key={path} element={<PendingPage />} />
              ))}
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
