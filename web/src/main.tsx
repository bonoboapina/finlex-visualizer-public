import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const base = import.meta.env.BASE_URL ?? '/'
    const normalized = base.endsWith('/') ? base : `${base}/`
    navigator.serviceWorker.register(`${normalized}sw.js`).catch(() => {
      // Non-fatal in environments without SW support
    })
  })
}
