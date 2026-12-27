import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.js';
import AskMatchVoice from './AskMatchVoice.jsx';
import WicketNotification from './WicketNotification.jsx';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <>
      <App />
      <WicketNotification />
      <AskMatchVoice />
    </>
  </React.StrictMode>,
);
