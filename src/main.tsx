import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {
  installAndroidApiShim,
  isAndroidAppEnvironment,
} from './android/androidApiShim';

installAndroidApiShim();

createRoot(document.getElementById('root')!).render(<App />);

if ('serviceWorker' in navigator && !isAndroidAppEnvironment()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

