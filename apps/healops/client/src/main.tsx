import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './shared/theme/tokens.css'
import './shared/theme/global.css'
import './features/shell/app.css'
import { initializeTheme } from './shared/theme/initializeTheme'
import App from './App.tsx'

initializeTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
