import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(window.readerApi ? <App/>:
  <main className="launch-message"><h1>纸页阅读器</h1><p>请从 Windows 应用程序或 npm start 启动桌面版。</p></main>);
