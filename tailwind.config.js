/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        studio: {
          bg: 'var(--app-bg)',
          canvas: 'var(--viewer-bg)',
          panel: 'var(--panel-bg)',
          elevated: 'var(--panel-elevated)',
          hover: 'var(--surface-hover)',
          border: 'var(--border)',
          borderStrong: 'var(--border-strong)',
          text: 'var(--text-primary)',
          secondary: 'var(--text-secondary)',
          muted: 'var(--text-muted)',
          accent: 'var(--accent)',
          accentHover: 'var(--accent-hover)',
          ai: 'var(--ai-accent)',
          aiHover: 'var(--ai-accent-hover)',
          success: 'var(--success)',
          warning: 'var(--warning)',
          error: 'var(--danger)',
        },
      },
      fontFamily: {
        sans: ['"Be Vietnam Pro"', '"Segoe UI"', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
