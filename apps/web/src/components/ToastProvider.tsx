import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ToastContext } from '../lib/toast';
import type { ToastType } from '../lib/toast';
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; message: string; type: ToastType }[]>([]),
    timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const add = useCallback((message: string, type: ToastType = 'info') => {
    const id = Date.now() + Math.random();
    setItems((old) => [...old.slice(-2), { id, message, type }]);
    const timer = setTimeout(
      () => {
        setItems((old) => old.filter((item) => item.id !== id));
        timers.current.delete(timer);
      },
      type === 'error' ? 8000 : 5000,
    );
    timers.current.add(timer);
  }, []);
  useEffect(
    () => () => {
      for (const timer of timers.current) clearTimeout(timer);
    },
    [],
  );
  return (
    <ToastContext.Provider value={add}>
      {children}
      <div className="toast-region" aria-live="polite" aria-atomic="false">
        {items.map((item) => (
          <div
            className={'toast toast-' + item.type}
            role={item.type === 'error' ? 'alert' : 'status'}
            key={item.id}
          >
            <span>{item.message}</span>
            <button
              type="button"
              className="icon-button"
              aria-label="Dismiss notification"
              onClick={() => setItems((old) => old.filter((v) => v.id !== item.id))}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
