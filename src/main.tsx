import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import '@fontsource-variable/onest';
import '@fontsource-variable/unbounded';
import './index.css';

registerSW({immediate: true});

createRoot(document.getElementById('root')!).render(<App />);
