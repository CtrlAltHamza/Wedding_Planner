import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AuthContext } from '../lib/auth';
import { onSession, refreshSession, ApiError } from '../lib/api';
import type { User } from '../lib/api';
import { queryClient } from '../lib/query';
export function AuthProvider({ children }: { children: ReactNode }) {
  const previousUser = useRef<string | null>(null);
  const [user, setUser] = useState<User | null>(null),
    [loading, setLoading] = useState(true),
    [unavailable, setUnavailable] = useState(false),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const unsubscribe = onSession((value) => {
      if (!live) return;
      setUser(value);
      setLoading(false);
      setUnavailable(false);
      if (!value || (previousUser.current && previousUser.current !== value.id)) {
        void queryClient.cancelQueries();
        queryClient.clear();
      }
      previousUser.current = value?.id ?? null;
    });
    void refreshSession().catch((error) => {
      if (!live) return;
      setUnavailable(!(error instanceof ApiError && error.status === 401));
      setLoading(false);
    });
    return () => {
      live = false;
      unsubscribe();
    };
  }, [attempt]);
  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        unavailable,
        retry: () => {
          setLoading(true);
          setUnavailable(false);
          setAttempt((v) => v + 1);
        },
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
