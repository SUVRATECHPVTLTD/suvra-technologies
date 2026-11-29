import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

interface ThemeToggleProps {
  showLabel?: boolean;
  compact?: boolean;
  responsiveHeader?: boolean;
}

export function ThemeToggle({
  showLabel = false,
  compact = false,
  responsiveHeader = false,
}: ThemeToggleProps) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';

  const sizeClass = showLabel
    ? 'h-10 px-3.5 rounded-full gap-2'
    : responsiveHeader
      ? 'w-8 h-8 min-[375px]:w-9 min-[375px]:h-9 sm:w-10 sm:h-10 rounded-full'
      : compact
        ? 'w-8 h-8 min-[375px]:w-9 min-[375px]:h-9 rounded-full'
        : 'w-10 h-10 rounded-full';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      aria-pressed={isDark}
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      className={`group relative inline-flex items-center justify-center border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[#2563EB]/45 dark:hover:border-[#06B6D4]/55 hover:bg-[var(--bg-elevated)] transition-all duration-150 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${sizeClass}`}
    >
      {isDark ? (
        <Sun
          className="w-4 h-4 text-[#06B6D4] transition-transform duration-200 group-hover:rotate-12"
          aria-hidden="true"
        />
      ) : (
        <Moon
          className="w-4 h-4 text-[#071426] transition-transform duration-200 group-hover:-rotate-12"
          aria-hidden="true"
        />
      )}
      {showLabel && (
        <span className="text-xs font-medium whitespace-nowrap">
          {isDark ? 'Light Mode' : 'Dark Mode'}
        </span>
      )}
    </button>
  );
}
