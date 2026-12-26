/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        studio: {
          bg: '#F7F8FA',
          panel: '#FFFFFF',
          subtle: '#F1F3F6',
          border: '#E5E7EB',
          text: '#111827',
          muted: '#6B7280',
          accent: '#2563EB',
          accentHover: '#1D4ED8',
        },
      },
      fontFamily: {
        sans: ['"Be Vietnam Pro"', '"Segoe UI"', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
