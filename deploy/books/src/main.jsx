import { prepareSignupArrival } from '../../../packages/platform/signupArrival';
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import '@fontsource-variable/jetbrains-mono'
import '../../../packages/ui/src/platform-finish.css'
import App from './App.jsx'
import ErrorBoundary from './components/ui/ErrorBoundary.jsx'

document.documentElement.setAttribute('data-theme', 'light')
document.documentElement.style.colorScheme = 'light'
try { localStorage.removeItem('uiTheme') } catch { /* storage may be unavailable */ }

prepareSignupArrival(window.location, window.history, window.localStorage);
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

// Installable app + instant repeat loads. Registration is production-only:
// a service worker fighting Vite's dev server helps nobody.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* offline capability is progressive, never required */
    });
  });
}
