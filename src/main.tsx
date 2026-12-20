import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './app/App';
import { adoptLaptopPrinter } from './features/print/browserPrint';
import './styles/index.css';

adoptLaptopPrinter();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
