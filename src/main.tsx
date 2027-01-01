import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { initVisualProfile } from './utils/visualProfile'

// Arm lossless low-memory cache budgets and background trimmers before first paint
initVisualProfile();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
