/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        background: 'var(--color-bg)',
        'bg-secondary': 'var(--color-bg-secondary)',
        surface: 'var(--color-surface)',
        'surface-hover': 'var(--color-surface-hover)',
        'surface-active': 'var(--color-surface-active)',
        border: 'var(--color-border)',
        'border-subtle': 'var(--color-border-subtle)',
        'border-faint': 'var(--color-border-faint)',
        accent: {
          DEFAULT: 'var(--color-accent)',
          light: 'var(--color-accent-light)',
          dark: 'var(--color-accent-dark)',
          cta: 'var(--color-accent-cta)',
          'cta-hover': 'var(--color-accent-cta-hover)',
          bg: 'var(--color-accent-bg)',
          border: 'var(--color-accent-border)',
        },
        brand: {
          silver: {
            DEFAULT: 'var(--color-brand-silver)',
            text: 'var(--color-brand-silver-text)',
            bg: 'var(--color-brand-silver-bg)',
            border: 'var(--color-brand-silver-border)',
          },
          purple: {
            DEFAULT: 'var(--color-brand-purple)',
            text: 'var(--color-brand-purple-text)',
            bg: 'var(--color-brand-purple-bg)',
            border: 'var(--color-brand-purple-border)',
          },
          teal: {
            DEFAULT: 'var(--color-brand-teal)',
            text: 'var(--color-brand-teal-text)',
            bg: 'var(--color-brand-teal-bg)',
            border: 'var(--color-brand-teal-border)',
          },
          spring: {
            DEFAULT: 'var(--color-brand-spring)',
            text: 'var(--color-brand-spring-text)',
            bg: 'var(--color-brand-spring-bg)',
            border: 'var(--color-brand-spring-border)',
          },
          orange: {
            DEFAULT: 'var(--color-brand-orange)',
            text: 'var(--color-brand-orange-text)',
            bg: 'var(--color-brand-orange-bg)',
            border: 'var(--color-brand-orange-border)',
          },
        },
        danger: {
          DEFAULT: 'var(--color-danger)',
          bg: 'var(--color-danger-bg)',
          border: 'var(--color-danger-border)',
        },
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        'card-hover': 'var(--shadow-card-hover)',
      },
      textColor: {
        primary: 'var(--color-text-primary)',
        secondary: 'var(--color-text-secondary)',
        tertiary: 'var(--color-text-tertiary)',
        muted: 'var(--color-text-muted)',
        faint: 'var(--color-text-faint)',
      },
      fontFamily: {
        sans: [
          '"SF Pro Text"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Noto Sans SC"',
          '"Microsoft YaHei"',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'system-ui',
          'sans-serif',
        ],
        mono: [
          '"SF Mono"',
          '"Fira Code"',
          '"JetBrains Mono"',
          'Menlo',
          'Monaco',
          'monospace',
        ],
      },
    },
  },
  plugins: [],
}
