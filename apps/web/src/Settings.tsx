import { t } from '@maskr/core';
import { Settings as Icon } from 'lucide-react';
import { useState } from 'react';
import { useApp } from './ctx';
import { logOut, signIn } from './fb';
import { clearSessions, clearVaults } from './store';
import { PageHead, Toast, useToast } from './ui';

export function Settings() {
  const { user, team } = useApp();
  const [theme, setTheme] = useState(localStorage.getItem('maskr.theme') ?? 'system');
  const { toast, show } = useToast();
  function pick(v: string) {
    setTheme(v);
    if (v === 'system') { localStorage.removeItem('maskr.theme'); delete document.documentElement.dataset.theme; }
    else { localStorage.setItem('maskr.theme', v); document.documentElement.dataset.theme = v; }
  }
  return (
    <div className="page">
      <PageHead icon={<Icon size={20} />} title="Settings" />
      <section className="card stack">
        <strong>Account</strong>
        {user ? <div className="row">{user.email}<span className="spacer" /><button onClick={logOut}>{t('nav.signOut')}</button></div>
          : <div className="row"><span className="muted">Guest mode: everything stays on this device. Sign in to get your team policy and sync counts.</span><button className="primary" onClick={signIn}>{t('nav.signIn')}</button></div>}
        <div className="dim">Team policy: {team.name} · threshold {team.risk_threshold}</div>
      </section>
      <section className="card stack">
        <strong>Theme</strong>
        <div className="row" role="radiogroup" aria-label="Theme">
          {['system', 'light', 'dark'].map((v) => <label key={v}><input type="radio" name="theme" checked={theme === v} onChange={() => pick(v)} />{v[0].toUpperCase() + v.slice(1)}</label>)}
        </div>
      </section>
      <section className="card stack">
        <strong>Your data on this device</strong>
        <div className="muted">History keeps masked text only. Real values sit in this tab's vault and vanish when the tab closes.</div>
        <div className="row">
          <button onClick={() => { clearVaults(); show('Vault cleared'); }}>Clear vault</button>
          <button className="danger" onClick={() => confirm('Delete all history on this device?') && clearSessions().then(() => show('History deleted'))}>Clear all history</button>
        </div>
      </section>
      {toast && <Toast text={toast} />}
    </div>
  );
}
