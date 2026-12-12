import { createContext, useContext } from 'react';
import type { User } from './api';
export interface AuthState {
  user: User | null;
  loading: boolean;
  unavailable: boolean;
  retry: () => void;
}
export const AuthContext = createContext<AuthState | undefined>(undefined);
export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('Authentication provider is missing');
  return value;
}
