'use client';
import { Moon, Sun } from 'lucide-react';
import { iconButtonCls } from './styles';

/**
 * Switches between the light and dark theme and remembers the choice. The icon is chosen by CSS
 * (`dark:` variant), so server and client render the same markup.
 */
export function ThemeToggle() {
  function toggle() {
    const root = document.documentElement;
    const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try {
      localStorage.setItem('theme', next);
    } catch {
      /* storage unavailable: the choice lasts for this page only */
    }
  }
  return (
    <button type="button" onClick={toggle} className={iconButtonCls} aria-label="Switch between light and dark theme" title="Switch theme">
      <Moon aria-hidden className="h-4 w-4 dark:hidden" />
      <Sun aria-hidden className="hidden h-4 w-4 dark:block" />
    </button>
  );
}
