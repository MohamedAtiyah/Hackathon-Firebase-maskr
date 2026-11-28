import { DEFAULT_POLICY, t, type Policy } from '@maskr/core';
import { ensureTeam, loadPolicy } from '@maskr/core/firebase';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Admin } from './Admin';
import { app, auth, db, logOut, signIn } from './fb';
import { Landing } from './Landing';
import './styles.css';
import { Logo } from './ui';
import { NanoStatusBadge, Workspace } from './Workspace';

function useHash() {
  const [hash, setHash] = useState(location.hash || '#/');
  useEffect(() => {
    const on = () => setHash(location.hash || '#/');
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return hash;
}

function App() {
  const hash = useHash();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [role, setRole] = useState<'admin' | 'member' | null>(null);
  const [policy, setPolicy] = useState<Policy>(DEFAULT_POLICY);

  useEffect(() => onAuthStateChanged(auth, async (u) => {
    setUser(u);
    setRole(u ? (await ensureTeam(db, u.uid).catch((e) => (console.warn('maskr: team', e), null)))?.role ?? null : null);
    setPolicy(await loadPolicy(app, u ? db : null));
  }), []);

  const page = hash.startsWith('#/admin') ? 'admin' : hash.startsWith('#/app') ? 'app' : 'home';
  return (
    <>
      <nav className="nav">
        <Logo />
        <a className={`link ${page === 'app' ? 'on' : ''}`} href="#/app">{t('nav.workspace')}</a>
        {role === 'admin' && <a className={`link ${page === 'admin' ? 'on' : ''}`} href="#/admin">{t('nav.admin')}</a>}
        <span className="spacer" />
        {page !== 'home' && <NanoStatusBadge />}
        {user ? <button onClick={logOut}>{t('nav.signOut')}</button> : user === null && <button onClick={signIn}>{t('nav.signIn')}</button>}
      </nav>
      {page === 'home' && <Landing />}
      {page === 'app' && (user ? <Workspace policy={policy} signedIn /> : <SignInGate />)}
      {page === 'admin' && (role === 'admin' ? <Admin policy={policy} onPublished={setPolicy} /> : <p className="section muted">{t('admin.notAdmin')}</p>)}
    </>
  );
}

const SignInGate = () => (
  <div className="hero"><p className="muted">{t('landing.sub')}</p><button className="primary" onClick={signIn}>{t('nav.signIn')}</button></div>
);

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
