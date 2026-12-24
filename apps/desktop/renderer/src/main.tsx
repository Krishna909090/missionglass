import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@xyflow/react/base.css';
import './styles.css';
import { api } from './api';
import { App } from './App';
import { applyTheme, savedTheme } from './theme';

// In VS Code the page follows the editor's theme and has no title bar of its own.
if (!window.missionglass.editor) {
  applyTheme(savedTheme());
  if (navigator.platform.startsWith('Mac')) document.documentElement.dataset.mac = '';
}
api.start();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
