import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { signupSchema, loginSchema } from '@wedding-planner/shared';
import { login, publicApi, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Icon, Spinner } from '../components/ui';
import { ThemeToggle } from '../components/ThemeToggle';

interface VerificationResponse {
  message: string;
  developmentVerificationUrl?: string;
}
function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main className="auth-layout">
      <section className="auth-story" aria-label="Wedding Planner">
        <Link to="/login" className="brand">
          <span className="brand-mark">
            <Icon name="heart" size={25} />
          </span>
          <span>
            Wedding Planner<small>FOR EVERY BEAUTIFUL BEGINNING</small>
          </span>
        </Link>
        <div className="story-content">
          <p className="eyebrow">THE JOY IS IN THE MOMENTS</p>
          <h1>
            Plan the day.
            <br />
            <em>Enjoy the journey.</em>
          </h1>
          <p>
            Bring your people, plans, and celebrations together. Everything in its place, so you can
            be in the moment.
          </p>
        </div>
        <svg className="botanical" viewBox="0 0 400 400" fill="none" aria-hidden="true">
          <path
            d="M190 390C255 275 160 170 230 25M213 300c-80 10-124-34-126-73 72-5 112 25 126 73ZM220 240c79 7 123-35 123-76-71-1-112 29-123 76ZM210 178c-72 2-100-40-95-75 61 4 88 32 95 75ZM221 126c59 0 90-38 87-70-56 3-80 27-87 70Z"
            stroke="currentColor"
            strokeWidth="1.2"
          />
          <circle cx="295" cy="320" r="58" stroke="currentColor" strokeWidth=".7" />
          <path d="M43 355h300M55 365h275" stroke="currentColor" strokeWidth=".6" />
        </svg>
        <p className="story-note">
          <span>✦</span> A little more organised. A lot more yours.
        </p>
      </section>
      <section className="auth-form-side">
        <div className="auth-tools">
          <ThemeToggle />
        </div>
        <div className="auth-card">{children}</div>
        <p className="auth-footer">Made for your people. Designed around your plans.</p>
      </section>
    </main>
  );
}
function Preview({ result }: { result: VerificationResponse }) {
  return (
    <div className="success-panel" role="status">
      <h2>One more little step</h2>
      <p>{result.message}</p>
      {result.developmentVerificationUrl && (
        <div className="dev-preview">
          <strong>Development email preview</strong>
          <p>No email was sent. Use this verification link to finish your local account.</p>
          <Link
            className="button button-primary"
            to={
              new URL(result.developmentVerificationUrl).pathname +
              new URL(result.developmentVerificationUrl).hash
            }
          >
            Verify my email <Icon name="arrow" />
          </Link>
        </div>
      )}
      <Link to="/login" className="text-link">
        Back to sign in
      </Link>
    </div>
  );
}
export function LoginPage() {
  const auth = useAuth(),
    navigate = useNavigate(),
    location = useLocation();
  const [error, setError] = useState(''),
    [unverified, setUnverified] = useState(false),
    [preview, setPreview] = useState<VerificationResponse | null>(null),
    [resending, setResending] = useState(false),
    [show, setShow] = useState(false);
  const form = useForm<z.input<typeof loginSchema>, unknown, z.output<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
  });
  if (auth.loading) return <Spinner label="Getting your planner ready…" />;
  if (auth.user) return <Navigate to="/app" replace />;
  const submit = form.handleSubmit(async (data) => {
    setError('');
    setUnverified(false);
    try {
      await login(data);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from?.startsWith('/app') || from?.startsWith('/accept-invitation') ? from : '/app', {
        replace: true,
      });
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : 'We couldn’t reach the planner. Please try again.',
      );
      setUnverified(e instanceof ApiError && e.code === 'EMAIL_UNVERIFIED');
    }
  });
  const resend = async () => {
    setResending(true);
    try {
      setPreview(
        await publicApi<VerificationResponse>('/api/auth/resend-verification', {
          email: form.getValues('email'),
        }),
      );
    } catch {
      setError('The verification request could not be completed. Try again shortly.');
    } finally {
      setResending(false);
    }
  };
  return (
    <AuthFrame>
      {preview ? (
        <Preview result={preview} />
      ) : (
        <>
          <p className="eyebrow">WELCOME BACK</p>
          <h1>
            Your plans,
            <br />
            <em>all together.</em>
          </h1>
          <p className="muted">Sign in and pick up where you left off.</p>
          {auth.unavailable && (
            <div className="error-panel" role="alert">
              The API is unavailable.{' '}
              <button type="button" className="text-link" onClick={auth.retry}>
                Retry connection
              </button>
            </div>
          )}
          <form onSubmit={submit} className="stack-form" noValidate>
            <label htmlFor="login-email">
              Email address
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                {...form.register('email')}
                aria-invalid={!!form.formState.errors.email}
                aria-describedby={form.formState.errors.email ? 'login-email-error' : undefined}
              />
            </label>
            {form.formState.errors.email && (
              <p id="login-email-error" className="field-error">
                Enter a valid email address.
              </p>
            )}
            <div className="password-group">
              <label htmlFor="login-password">Password</label>
              <div className="password-field">
                <input
                  id="login-password"
                  type={show ? 'text' : 'password'}
                  autoComplete="current-password"
                  {...form.register('password')}
                  aria-invalid={!!form.formState.errors.password}
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  aria-controls="login-password"
                  aria-label={show ? 'Hide password' : 'Show password'}
                >
                  {show ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>
            {form.formState.errors.password && <p className="field-error">Enter your password.</p>}
            {error && (
              <p className="field-error" role="alert">
                {error}
              </p>
            )}
            {unverified && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => void resend()}
                disabled={resending}
              >
                {resending ? 'Requesting…' : 'Resend verification email'}
              </Button>
            )}
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? 'Signing in…' : 'Sign in to your planner'}
              <Icon name="arrow" />
            </Button>
          </form>
          <p className="auth-switch">
            Starting a new chapter?{' '}
            <Link to="/signup" className="text-link">
              Create an account
            </Link>
          </p>
        </>
      )}
    </AuthFrame>
  );
}
export function SignupPage() {
  const auth = useAuth(),
    [result, setResult] = useState<VerificationResponse | null>(null),
    [error, setError] = useState(''),
    [show, setShow] = useState(false);
  const form = useForm<z.input<typeof signupSchema>, unknown, z.output<typeof signupSchema>>({
    resolver: zodResolver(signupSchema),
  });
  if (auth.user) return <Navigate to="/app" replace />;
  const submit = form.handleSubmit(async (data) => {
    setError('');
    try {
      setResult(await publicApi<VerificationResponse>('/api/auth/signup', data));
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : 'The account could not be created. Please try again.',
      );
    }
  });
  return (
    <AuthFrame>
      {result ? (
        <Preview result={result} />
      ) : (
        <>
          <p className="eyebrow">A BEAUTIFUL BEGINNING</p>
          <h1>
            Let’s make
            <br />
            <em>room for joy.</em>
          </h1>
          <p className="muted">Create your account. Bring your celebrations to life.</p>
          <form className="stack-form" onSubmit={submit} noValidate>
            <label htmlFor="signup-name">
              Your name
              <input
                id="signup-name"
                autoComplete="name"
                {...form.register('displayName')}
                aria-invalid={!!form.formState.errors.displayName}
              />
            </label>
            {form.formState.errors.displayName && (
              <p className="field-error">Tell us your name (up to 120 characters).</p>
            )}
            <label htmlFor="signup-email">
              Email address
              <input
                id="signup-email"
                type="email"
                autoComplete="email"
                {...form.register('email')}
                aria-invalid={!!form.formState.errors.email}
              />
            </label>
            {form.formState.errors.email && (
              <p className="field-error">Enter a valid email address.</p>
            )}
            <div className="password-group">
              <label htmlFor="signup-password">Password</label>
              <div className="password-field">
                <input
                  id="signup-password"
                  type={show ? 'text' : 'password'}
                  autoComplete="new-password"
                  {...form.register('password')}
                  aria-describedby="signup-password-help"
                  aria-invalid={!!form.formState.errors.password}
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  aria-controls="signup-password"
                  aria-label={show ? 'Hide password' : 'Show password'}
                >
                  {show ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>
            <p
              id="signup-password-help"
              className={form.formState.errors.password ? 'field-error' : 'field-hint'}
            >
              At least 12 characters, with an uppercase letter, lowercase letter, number and symbol.
            </p>
            {error && (
              <p className="field-error" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? 'Creating your account…' : 'Create my account'}
              <Icon name="arrow" />
            </Button>
          </form>
          <p className="auth-switch">
            Already planning with us?{' '}
            <Link to="/login" className="text-link">
              Sign in
            </Link>
          </p>
        </>
      )}
    </AuthFrame>
  );
}
export function VerifyPage() {
  const [token] = useState(
      () => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '',
    ),
    [status, setStatus] = useState<'idle' | 'pending' | 'done'>('idle'),
    [error, setError] = useState('');
  useEffect(() => {
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }, []);
  const verify = async () => {
    setStatus('pending');
    setError('');
    try {
      await publicApi('/api/auth/verify-email', { token });
      setStatus('done');
    } catch (e) {
      setStatus('idle');
      setError(
        e instanceof ApiError ? e.message : 'Verification is unavailable. Please try again.',
      );
    }
  };
  return (
    <AuthFrame>
      <p className="eyebrow">YOU’RE ALMOST HERE</p>
      <h1>
        {status === 'done' ? 'All set.' : 'A little'}
        <br />
        <em>{status === 'done' ? 'Let’s celebrate.' : 'confirmation.'}</em>
      </h1>
      {status === 'done' ? (
        <>
          <p className="muted">Your email is verified. Your planner is ready when you are.</p>
          <Link className="button button-primary" to="/login">
            Continue to sign in
            <Icon name="arrow" />
          </Link>
        </>
      ) : (
        <>
          <p className="muted">Confirm your email to start planning safely.</p>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <Button onClick={() => void verify()} disabled={!token || status === 'pending'}>
            {status === 'pending' ? 'Verifying…' : 'Verify my email'}
          </Button>
          {!token && (
            <p className="field-error">Open the full link from your verification email.</p>
          )}
          <Link className="text-link" to="/login">
            Back to sign in
          </Link>
        </>
      )}
    </AuthFrame>
  );
}
