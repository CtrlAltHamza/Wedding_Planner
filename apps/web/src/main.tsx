import React from 'react';
import ReactDOM from 'react-dom/client';
import { applicationName } from '@wedding-planner/shared';
import './style.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <main>
      <p className="eyebrow">EVERY CELEBRATION, TOGETHER</p>
      <h1>{applicationName}</h1>
      <p>The foundation for your next beautiful beginning.</p>
    </main>
  </React.StrictMode>,
);
