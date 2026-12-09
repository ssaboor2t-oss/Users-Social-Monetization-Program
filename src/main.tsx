import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Capacitor } from '@capacitor/core';
import { AuthProvider } from './context/AuthContext';
import { isPreviewOrDevEnvironment } from './services/otaService';
import { installDragToScroll } from './utils/dragScroll';
import './index.css';

installDragToScroll();

if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  !isPreviewOrDevEnvironment() &&
  !Capacitor.isNativePlatform() &&
  !window.location.protocol.startsWith('capacitor:')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore registration errors in restricted webviews
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <AuthProvider>
        <App />
      </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
