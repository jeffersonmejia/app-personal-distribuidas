import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { applyColorScheme, initialColorScheme } from './shared/theme/theme'
import './shared/theme/global.css'

applyColorScheme(initialColorScheme())

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>,
)
