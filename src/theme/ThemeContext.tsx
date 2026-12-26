import { createContext, useContext, useEffect, type ReactNode } from 'react';

export type ThemeMode = 'dark';

interface ThemeContextValue {
  theme: ThemeMode;
  isLight: boolean;
  isDark: boolean;
  setTheme: (_theme: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.style.colorScheme = 'dark';
    try {
      window.localStorage.setItem('arena_theme', 'dark');
    } catch {
      // ignore storage issues
    }
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        theme: 'dark',
        isLight: false,
        isDark: true,
        setTheme: () => {},
        toggleTheme: () => {},
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}
