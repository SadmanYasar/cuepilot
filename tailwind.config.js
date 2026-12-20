/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        studio: {
          bg: '#09090b',
          surface: '#111114',
          panel: '#16161b',
          border: '#27272a',
          accent: '#6366f1',
          accentHover: '#818cf8',
        },
      },
    },
  },
  plugins: [],
};
