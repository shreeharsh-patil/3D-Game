import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import ReactDOM from 'react-dom/client';
import { EarthApp } from './earth/ui/EarthApp';
import './earth/ui/earth.css';

// The older driving game keeps its own styles and fonts; none of it loads until someone opens it.
const Drive = lazy(async () => {
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = 'https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800&family=DM+Sans:wght@400;500;700&display=swap';
  document.head.appendChild(l);
  await import('./index.css');
  return { default: (await import('./App')).App };
});

class Guard extends Component<{ children: ReactNode; onBack: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.error(e); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="ea"><div className="ea-load" role="alert"><div>
        <h1>This page stopped working</h1>
        <p>Reload to start again. If it keeps happening, check your connection and update your browser.</p>
        <button className="ea-btn go" onClick={this.props.onBack}>Reload the map</button>
      </div></div></div>
    );
  }
}

function Root() {
  const [drive, setDrive] = useState(() => location.hash === '#drive');
  useEffect(() => { document.title = drive ? 'Drive Goa in 3D' : 'Goem: all of Goa in 3D'; }, [drive]);
  // Drive is a page of its own in the browser history, so Back returns to the view on the map it was opened from
  const opened = useRef(false);
  useEffect(() => {
    const go = () => { const d = location.hash === '#drive'; if (!d) opened.current = false; setDrive(d); };
    window.addEventListener('popstate', go); return () => window.removeEventListener('popstate', go);
  }, []);
  const back = () => { if (opened.current) { history.back(); return; } history.replaceState(null, '', location.pathname); setDrive(false); };
  if (!drive) return <EarthApp onDrive={() => { history.pushState(null, '', '#drive'); opened.current = true; setDrive(true); }} />;
  return (
    <Suspense fallback={<div className="ea"><div className="ea-load" role="status"><p>Opening the driving game…</p></div></div>}>
      <Drive initialTab="drive" onExit={back} />
    </Suspense>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(<Guard onBack={() => { history.replaceState(null, '', location.pathname); location.reload(); }}><Root /></Guard>);
