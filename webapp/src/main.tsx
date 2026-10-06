import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/tektur/400.css'
import '@fontsource/tektur/600.css'
import '@fontsource/tektur/700.css'
import './index.css'
import './styles/tablo.css'
import './styles/home.css'
import './styles/screens.css'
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
