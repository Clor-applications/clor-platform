/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  // Component classes in @layer components are purged when the class name never
  // appears literally in the scanned source. These variants are composed at
  // runtime (`ui-pill-${tone}`), so they must be kept explicitly.
  safelist: [
    'ui-pill-pos',
    'ui-pill-neg',
    'ui-pill-warn',
    'ui-pill-info',
    'ui-pill-outline',
    'ui-not-allowed',
    'ui-pill-neutral',
    'ui-amount-pos',
    'ui-amount-neg',
    'ui-btn-primary',
    'ui-btn-secondary',
    'ui-btn-ghost',
    'ui-btn-danger',
  ],
  theme: {
    extend: {
      // Match utility-sized text to the same scale as shared forms and tables.
      fontSize: {
        xs: ['var(--type-support)', { lineHeight: '1rem' }],
        sm: ['var(--type-body)', { lineHeight: '1.125rem' }],
        base: ['var(--type-body)', { lineHeight: '1.2375rem' }],
      },
      fontFamily: {
        sans: ['Figtree Variable', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
