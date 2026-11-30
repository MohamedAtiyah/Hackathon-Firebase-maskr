import { t } from '@maskr/core';
import { Logo, Tokens } from './ui';

const REPO = 'https://github.com/MohamedAtiyah/Hackathon-Firebase-maskr';
// Set VITE_DEMO_VIDEO_ID to the YouTube video id once the demo is uploaded.
const VIDEO = import.meta.env.VITE_DEMO_VIDEO_ID as string | undefined;

const Nav = () => (
  <header className="landing-nav">
    <Logo /><span className="spacer" />
    <a href="#/privacy">Privacy</a>
    <a href={REPO}>GitHub</a>
    <a className="btn primary" href="#/composer">{t('landing.try')}</a>
  </header>
);

export function Landing() {
  return (
    <>
      <Nav />
      <main>
        <section className="hero">
          <h1>{t('landing.hero')}</h1>
          <p className="muted" style={{ fontSize: 18 }}>{t('tagline')} {t('landing.sub')}</p>
          <div className="row" style={{ justifyContent: 'center' }}>
            <a className="btn primary" href="#/composer">Try the workspace, no sign-in</a>
            <a className="btn" href={`${REPO}#load-the-extension`}>{t('landing.addChrome')}</a>
          </div>
        </section>
        <section className="section">
          <div className="card">
            <div className="demo-row"><span className="muted">{t('landing.youType')}</span><span>Draft a warning for <mark className="hl">Jordan Ellis</mark> (ID <mark className="hl">EMP-48213</mark>, salary <mark className="hl">$72,400</mark>).</span></div>
            <div className="demo-row"><span style={{ color: 'var(--cloud-text)' }}>{t('landing.cloudSees')}</span><span><Tokens text="Draft a warning for [PERSON_1] (ID [ID_1], salary [MONEY_1])." /></span></div>
            <div className="demo-row"><span style={{ color: 'var(--device-text)' }}>{t('landing.youGet')}</span><span>Dear <span className="restored">Jordan Ellis</span>, this letter concerns…</span></div>
          </div>
        </section>
        <section className="section">
          <h2>Demo</h2>
          <div className="video">
            {VIDEO ? <iframe src={`https://www.youtube-nocookie.com/embed/${VIDEO}`} title="Maskr demo video" allowFullScreen loading="lazy" /> : <span>3-minute demo video</span>}
          </div>
        </section>
        <section className="section">
          <h2>{t('landing.how')}</h2>
          <table>
            <thead><tr><th>Step</th><th>Where it runs</th><th>Inference mode</th></tr></thead>
            <tbody>
              <tr><td>Find private items, score risk</td><td>Your device</td><td>Gemini Nano, on-device only (regex if Nano is missing)</td></tr>
              <tr><td>Risk at or under the threshold</td><td>Cloud</td><td>Gemini in the cloud sees placeholders only</td></tr>
              <tr><td>Risk over the threshold, or a forced type</td><td>Your device</td><td>Gemini Nano, on-device only</td></tr>
              <tr><td>Put real values back</td><td>Your device</td><td>Plain code, no model</td></tr>
            </tbody>
          </table>
        </section>
        <section className="section">
          <h2>Install the extension</h2>
          <ol className="stack" style={{ paddingInlineStart: 20 }}>
            <li>Use Chrome 138 or later. For Gemini Nano, have 22 GB free disk space.</li>
            <li>Download the repo and run <code>npm install && npm run build:ext</code>.</li>
            <li>Open <code>chrome://extensions</code>, turn on Developer mode, Load unpacked, pick <code>apps/extension/dist</code>.</li>
            <li>Open ChatGPT and paste a message with a name in it.</li>
          </ol>
        </section>
        <section className="section">
          <h2>Privacy promises</h2>
          <div className="grid4">
            <div className="card"><strong>No raw text to the cloud</strong><p className="muted">Detection runs on-device only. The cloud gets placeholders.</p></div>
            <div className="card"><strong>Real values stay here</strong><p className="muted">The token map lives in this tab's memory and is gone when you close it.</p></div>
            <div className="card"><strong>Counts, never content</strong><p className="muted">Firestore gets counts and types. No prompts, replies or names.</p></div>
            <div className="card"><strong>You review first</strong><p className="muted">Nothing is sent until you check the highlighted items.</p></div>
          </div>
        </section>
      </main>
      <footer className="section dim">{t('tagline')} · Apache 2.0 · <a href="#/privacy">Privacy</a></footer>
    </>
  );
}

export function Privacy() {
  return (
    <>
      <Nav />
      <main className="page">
        <h1>Privacy</h1>
        <p>Maskr is built so your private details stay on your device.</p>
        <h2>What stays on your device</h2>
        <ul>
          <li>Everything you type or paste, and every file you mask. Detection and risk scoring use Gemini Nano in on-device-only mode, or plain patterns when Nano is missing.</li>
          <li>The token map (which placeholder stands for which real value). It lives in memory or session storage and is cleared when the tab or browser session ends, or when you press Clear vault.</li>
          <li>Your history, as masked text only, in this browser's IndexedDB.</li>
        </ul>
        <h2>What goes to the cloud</h2>
        <ul>
          <li>When you choose to ask Gemini and the risk is within the threshold: the masked text, with placeholders like [PERSON_1], through Firebase AI Logic.</li>
          <li>When you sign in: counts and entity types per session (for example PERSON: 2), the route and the risk score. No text, no names, no values.</li>
        </ul>
        <h2>Extension permissions</h2>
        <p>The extension reads the prompt box only on the AI sites you turn on in its popup, and stores settings and daily counts in Chrome storage.</p>
        <h2>Contact</h2>
        <p>Open an issue on <a href={REPO}>GitHub</a>.</p>
      </main>
    </>
  );
}
