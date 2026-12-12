import { lazy, Suspense } from 'react';
const AcceptInvitationPage = lazy(() =>
  import('./pages/SettingsPage').then((module) => ({ default: module.AcceptInvitationPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage })),
);
const CollectionPage = lazy(() =>
  import('./pages/CollectionPage').then((module) => ({ default: module.CollectionPage })),
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((module) => ({ default: module.DashboardPage })),
);
const ExpensesPage = lazy(() =>
  import('./pages/ExpensesPage').then((module) => ({ default: module.ExpensesPage })),
);
const ChatPage = lazy(() =>
  import('./pages/ChatPage').then((module) => ({ default: module.ChatPage })),
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((module) => ({ default: module.ReportsPage })),
);
const RemindersPage = lazy(() =>
  import('./pages/RemindersPage').then((module) => ({ default: module.RemindersPage })),
);
const WeddingsPage = lazy(() =>
  import('./pages/WeddingsPage').then((module) => ({ default: module.WeddingsPage })),
);
const VerifyPage = lazy(() =>
  import('./pages/AuthPages').then((module) => ({ default: module.VerifyPage })),
);
const SignupPage = lazy(() =>
  import('./pages/AuthPages').then((module) => ({ default: module.SignupPage })),
);
const LoginPage = lazy(() =>
  import('./pages/AuthPages').then((module) => ({ default: module.LoginPage })),
);
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { Spinner, Button } from './components/ui';
import { AppShell } from './components/AppShell';
import { WeddingLayout } from './components/WeddingLayout';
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
export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<Spinner label="Opening your planner…" />}>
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
                <Route path="reminders" element={<RemindersPage />} />
                <Route path="reports" element={<ReportsPage />} />
              </Route>
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
