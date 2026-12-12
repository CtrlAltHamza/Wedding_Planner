import { useEffect, useState } from 'react';
import { Icon } from './ui';
export function ThemeToggle() {
  const [dark, setDark] = useState(() => {
    try {
      const saved = localStorage.getItem('wedding-planner-theme');
      return saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    try {
      localStorage.setItem('wedding-planner-theme', dark ? 'dark' : 'light');
    } catch {
      /* Theme preference is optional. */
    }
  }, [dark]);
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={'Switch to ' + (dark ? 'light' : 'dark') + ' mode'}
      onClick={() => setDark((value) => !value)}
    >
      <Icon name={dark ? 'sun' : 'moon'} />
    </button>
  );
}
