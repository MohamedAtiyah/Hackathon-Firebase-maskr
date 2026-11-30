import '@fontsource-variable/inter';
import { applyProfile, DEFAULT_POLICY, t, type Policy } from '@maskr/core';
import { ensureTeam, loadPolicy } from '@maskr/core/firebase';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BookOpen, ChevronDown, ChevronRight, FileLock2, FileText, LayoutDashboard, Menu, MessageSquareLock, PanelLeft, Plus, Puzzle,
  Settings as SettingsIcon, ShieldCheck, SlidersHorizontal,
} from 'lucide-react';
import { StrictMode, useEffect, useState, type ReactNode } from 'react';
import { AppCtx, useApp, type Ctx } from './ctx';
import { createRoot } from 'react-dom/client';
import { Admin } from './Admin';
import { Composer } from './Composer';
import { Documents } from './Documents';
import { app, auth, db, pullProfiles } from './fb';
import { Landing, Privacy } from './Landing';
import { Report, Reports } from './Reports';
import { Rules } from './Rules';
import { Settings } from './Settings';
import { allProfiles, customProfiles, listSessions, onSessions, saveProfiles, type Session } from './store';
import './styles.css';

import { Logo, NanoStatusBadge } from './ui';

function useRoute() {
  const get = () => (location.hash.replace(/^#/, '') || '/').split('/').filter(Boolean);
  const [parts, setParts] = useState(get);
  useEffect(() => {
    const on = () => {
      const go = () => setParts(get());
      // View Transitions where supported; plain update elsewhere.
      (document as any).startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches ? (document as any).startViewTransition(go) : go();
    };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return parts;
}

function App() {
  const route = useRoute();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [role, setRole] = useState<'admin' | 'member' | null>(null);
  const [team, setTeam] = useState<Policy>(DEFAULT_POLICY);
  const [profiles, setProfiles] = useState(allProfiles);
  const [sessions, setSessions] = useState<Session[]>([]);

  useEffect(() => onAuthStateChanged(auth, async (u) => {
    setUser(u);
    setRole(u ? (await ensureTeam(db, u.uid).catch((e) => (console.warn('maskr: team', e), null)))?.role ?? null : null);
    setTeam(await loadPolicy(app, u ? db : null));
    const remote = u ? await pullProfiles().catch(() => null) : null;
    if (remote?.length) {
      const mine = new Map([...customProfiles(), ...remote].map((p) => [p.id, p]));
      saveProfiles([...mine.values()]);
    }
  }), []);
  useEffect(() => {
    const load = () => { listSessions().then(setSessions); setProfiles(allProfiles()); };
    load();
    return onSessions(load);
  }, []);

  const ctx: Ctx = { user, role, team, setTeam, profiles, sessions, policyFor: (id) => applyProfile(team, profiles.find((p) => p.id === id)) };
  const [top, id] = route;
  if (!top) return <AppCtx.Provider value={ctx}><Landing /></AppCtx.Provider>;
  if (top === 'privacy') return <Privacy />;

  let page: ReactNode;
  switch (top === 'app' ? 'composer' : top === 'admin' ? 'team' : top) {
    case 'composer': page = <Composer key={id ?? 'new'} id={id} />; break;
    case 'reports': page = id ? <Report key={id} id={id} /> : <Reports />; break;
    case 'documents': page = <Documents />; break;
    case 'rules': page = <Rules id={id} />; break;
    case 'team': page = role === 'admin' ? <Admin /> : <p className="page muted">{t('admin.notAdmin')}</p>; break;
    case 'settings': page = <Settings />; break;
    default: page = <div className="page empty">Page not found. <a href="#/composer">Open the composer</a></div>;
  }
  return <AppCtx.Provider value={ctx}><Shell route={route}>{page}</Shell></AppCtx.Provider>;
}

function Shell({ route, children }: { route: string[]; children: ReactNode }) {
  const { sessions, profiles, role } = useApp();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('maskr.side') === 'collapsed');
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [route.join('/')]);
  const here = '#/' + route.join('/');
  const composer = sessions.filter((s) => s.kind === 'composer');
  const docs = sessions.filter((s) => s.kind === 'document');

  return (
    <div className={`shell ${collapsed ? 'collapsed' : ''} ${open ? 'open' : ''}`}>
      <nav className="side" aria-label="Workspace">
        <div className="head">
          <Logo />
          <span className="spacer" />
          <button className="twist" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => { setCollapsed(!collapsed); localStorage.setItem('maskr.side', collapsed ? '' : 'collapsed'); }}><PanelLeft size={16} /></button>
        </div>
        <Item href="#/composer" here={here} icon={<Plus size={16} />} label="New prompt" exact />
        <Section href="#/composer" here={here} icon={<MessageSquareLock size={16} />} label="Composer"
          kids={composer.slice(0, 12).map((s) => ({ href: `#/composer/${s.id}`, label: s.title }))} />
        <Section href="#/reports" here={here} icon={<LayoutDashboard size={16} />} label="Reports"
          kids={sessions.slice(0, 12).map((s) => ({ href: `#/reports/${s.id}`, label: s.title }))} />
        <Section href="#/documents" here={here} icon={<FileLock2 size={16} />} label="Documents"
          kids={docs.slice(0, 8).map((s) => ({ href: `#/reports/${s.id}`, label: s.fileName ?? s.title }))} />
        <Section href="#/rules" here={here} icon={<SlidersHorizontal size={16} />} label="Rules"
          kids={profiles.map((p) => ({ href: `#/rules/${p.id}`, label: p.name }))} />
        {role === 'admin' && <Item href="#/team" here={here} icon={<ShieldCheck size={16} />} label={t('nav.admin')} />}
        <div className="spacer" />
        <Item href="#/settings" here={here} icon={<SettingsIcon size={16} />} label="Settings" />
        <Item href="#/privacy" here={here} icon={<BookOpen size={16} />} label="Privacy and help" />
        <Item href="https://github.com/MohamedAtiyah/Hackathon-Firebase-maskr#load-the-extension" here={here} icon={<Puzzle size={16} />} label="Install extension" />
      </nav>
      <div className="main">
        <header className="topbar">
          <button className="ghost menu-btn" aria-label="Open menu" onClick={() => setOpen(true)}><Menu size={18} /></button>
          <Crumbs route={route} />
          <span className="spacer" />
          <NanoStatusBadge />
        </header>
        <main id="main">{children}</main>
      </div>
    </div>
  );
}

function Item({ href, here, icon, label, exact }: { href: string; here: string; icon: ReactNode; label: string; exact?: boolean }) {
  const current = exact ? here === href : here === href || here.startsWith(href + '/');
  return <a className="item" href={href} aria-current={current ? 'page' : undefined}>{icon}<span className="label">{label}</span></a>;
}

/** Sidebar section with nested pages, Notion style: a disclosure button plus a link. */
function Section({ href, here, icon, label, kids }: { href: string; here: string; icon: ReactNode; label: string; kids: { href: string; label: string }[] }) {
  const [open, setOpen] = useState(() => here.startsWith(href));
  const id = `kids-${label}`;
  return (
    <>
      <div className="row" style={{ gap: 0, flexWrap: 'nowrap' }}>
        <button className="twist" aria-expanded={open} aria-controls={id} aria-label={`${open ? 'Collapse' : 'Expand'} ${label}`} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <Item href={href} here={here} icon={icon} label={label} exact />
      </div>
      {open && (
        <div className="kids" id={id}>
          {kids.length === 0 && <span className="dim" style={{ paddingInline: 8 }}>Nothing yet</span>}
          {kids.map((k) => <Item key={k.href} href={k.href} here={here} icon={<FileText size={14} />} label={k.label} exact />)}
        </div>
      )}
    </>
  );
}

const NAMES: Record<string, string> = { composer: 'Composer', app: 'Composer', reports: 'Reports', documents: 'Documents', rules: 'Rules', team: 'Team policy', admin: 'Team policy', settings: 'Settings' };
function Crumbs({ route }: { route: string[] }) {
  const { sessions, profiles } = useApp();
  const [top, id] = route;
  const child = id && (sessions.find((s) => s.id === id)?.title ?? profiles.find((p) => p.id === id)?.name ?? id);
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <a href={`#/${top}`}>{NAMES[top] ?? top}</a>
      {child && <><ChevronRight size={12} /><span aria-current="page">{child}</span></>}
    </nav>
  );
}

// Theme: system by default, manual override saved locally.
const theme = localStorage.getItem('maskr.theme');
if (theme) document.documentElement.dataset.theme = theme;

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
