import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { tg, applyTheme } from './lib/telegram'

tg?.ready()
tg?.expand()
try { tg?.requestFullscreen?.() } catch { /* unsupported on older clients */ }
try { tg?.disableVerticalSwipes?.() } catch { /* unsupported on older clients */ }
applyTheme()
tg?.onEvent('themeChanged', applyTheme)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
