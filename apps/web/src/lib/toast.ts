import { createContext, useContext } from 'react';
export type ToastType = 'success' | 'error' | 'info';
export const ToastContext = createContext<(message: string, type?: ToastType) => void>(
  () => undefined,
);
export const useToast = () => useContext(ToastContext);
