import { t } from '@maskr/core';
import { Tokens } from './ui';

const STEPS = [1, 2, 3];
const FEATURES = [1, 2, 3, 4];

export function Landing() {
  return (
    <>
      <header className="hero">
        <h1>{t('landing.hero')}</h1>
        <p className="muted" style={{ fontSize: 18 }}>{t('landing.sub')}</p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <a href="https://github.com/MohamedAtiyah/Hackathon-Firebase-maskr#load-the-extension"><button className="primary">{t('landing.addChrome')}</button></a>
          <a href="#/app"><button>{t('landing.try')}</button></a>
        </div>
      </header>
      <section className="section">
        <div className="card">
          <div className="demo-row"><span className="muted">{t('landing.youType')}</span><span>Draft a warning for <mark className="hl">Jordan Ellis</mark> (ID <mark className="hl">EMP-48213</mark>, salary <mark className="hl">$72,400</mark>).</span></div>
          <div className="demo-row"><span style={{ color: 'var(--cloud)' }}>{t('landing.cloudSees')}</span><span><Tokens text="Draft a warning for [PERSON_1] (ID [ID_1], salary [MONEY_1])." /></span></div>
          <div className="demo-row"><span style={{ color: 'var(--device)' }}>{t('landing.youGet')}</span><span>Dear <span className="restored">Jordan Ellis</span>, this letter concerns your attendance…</span></div>
        </div>
      </section>
      <section className="section">
        <h2>{t('landing.how')}</h2>
        <div className="grid4">
          {STEPS.map((n) => (
            <div key={n} className="card"><div className="dim">0{n}</div><strong>{t(`landing.step${n}`)}</strong><p className="muted">{t(`landing.step${n}d`)}</p></div>
          ))}
        </div>
      </section>
      <section className="section">
        <div className="grid4">
          {FEATURES.map((n) => (
            <div key={n} className="card"><strong>{t(`landing.f${n}`)}</strong><p className="muted">{t(`landing.f${n}d`)}</p></div>
          ))}
        </div>
      </section>
      <footer className="section dim">{t('tagline')} · Apache 2.0</footer>
    </>
  );
}
