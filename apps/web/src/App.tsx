import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { Spinner, Button } from './components/ui';
import { LoginPage, SignupPage, VerifyPage } from './pages/AuthPages';
import { AppShell } from './components/AppShell';
import { WeddingsPage, WeddingLanding } from './pages/WeddingsPage';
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
      <Routes>
        <Route path="/" element={<Navigate to="/app" replace />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/verify-email" element={<VerifyPage />} />
        <Route element={<Protected />}>
          <Route path="/app" element={<AppShell />}>
            <Route index element={<WeddingsPage />} />
            <Route path="weddings/:weddingId/*" element={<WeddingLanding />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
