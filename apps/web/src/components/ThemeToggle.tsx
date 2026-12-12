import { useEffect, useState } from 'react';
import { applyTheme, preferredTheme } from '../lib/theme';
import { Icon } from './ui';
export function ThemeToggle() {
  const [dark, setDark] = useState(() => preferredTheme() === 'dark');
  useEffect(() => {
    applyTheme(dark ? 'dark' : 'light');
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
