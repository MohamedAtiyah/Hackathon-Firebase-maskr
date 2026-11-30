import { mask, restoreParts, riskLevel, t, TOKEN_RE, type Entity, type NanoStatus, type Route } from '@maskr/core';
import { Cloud, Cpu } from 'lucide-react';
import { useEffect, useState } from 'react';
import { engine } from './fb';
import type { ReactNode } from 'react';

export const Logo = () => (
  <a className="logo" href="#/" aria-label="maskr home">
    <img src={`${import.meta.env.BASE_URL}logo.svg`} width="22" height="22" alt="" />
    <span>maskr</span>
  </a>
);

/** `plan`: before sending, say what the route allows rather than what happened. */
export const RouteBadge = ({ route, plan }: { route: Route; plan?: boolean }) => (
  <span className={`badge ${route}`}>{route === 'device' ? <Cpu size={12} aria-hidden /> : <Cloud size={12} aria-hidden />}{plan ? (route === 'device' ? 'On-device only' : 'Cloud OK') : t(route === 'device' ? 'badge.device' : 'badge.cloud')}</span>
);

/** Text with the entity values highlighted. */
export function Highlighted({ text, entities }: { text: string; entities: Entity[] }) {
  const { masked, vault } = mask(text, entities);
  return <>{restoreParts(masked, vault).map((p, i) => (p.restored ? <mark key={i} className="hl">{p.text}</mark> : p.text))}</>;
}

/** Masked text with tokens styled. */
export function Tokens({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    out.push(text.slice(last, m.index), <span key={m.index} className="token">{m[0]}</span>);
    last = m.index! + m[0].length;
  }
  out.push(text.slice(last));
  return <>{out}</>;
}

export function RiskMeter({ risk, threshold }: { risk: number; threshold: number }) {
  const level = riskLevel(risk, threshold);
  const color = level === 'high' ? 'var(--cloud)' : level === 'medium' ? 'var(--warning)' : 'var(--device)';
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row"><strong>{t(`risk.${level}`)}</strong><span className="spacer" /><span className="muted">{risk} / 100</span></div>
      <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={risk} aria-label="Risk">
        <span style={{ inlineSize: `${risk}%`, background: color }} />
        <i style={{ insetInlineStart: `${threshold}%` }} title={`Threshold ${threshold}`} />
      </div>
    </div>
  );
}

export function NanoStatusBadge() {
  const [status, setStatus] = useState<NanoStatus | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  useEffect(() => { engine.nanoStatus().then(setStatus).catch(() => setStatus('unavailable')); }, []);
  if (!status) return null;
  if (pct !== null && status !== 'available') return <span className="badge warn">{t('nano.downloading', { pct })}</span>;
  if (status === 'downloadable' || status === 'downloading') {
    return (
      <button onClick={() => engine.downloadNano((f) => setPct(Math.round(f * 100))).then(() => engine.nanoStatus().then(setStatus))}>
        {t('nano.download')}
      </button>
    );
  }
  return <span className={`badge ${status === 'available' ? 'device' : 'warn'}`}>{t(`nano.${status}`)}</span>;
}


export const PageHead = ({ icon, title, sub }: { icon: ReactNode; title: string; sub?: string }) => (
  <header className="page-head">
    <span className="icon" aria-hidden>{icon}</span>
    <div><h1 style={{ fontSize: 24 }}>{title}</h1>{sub && <div className="muted">{sub}</div>}</div>
  </header>
);

const TYPE_COLOR: Record<string, string> = {
  PERSON: '#7c6cf0', EMAIL: '#3b82f6', PHONE: '#0ea5a4', ID: '#e5484d', MONEY: '#d97706', HEALTH: '#db2777', PLACE: '#16a34a', CODENAME: '#6b6a7b',
};
export const TypeChip = ({ type }: { type: string }) => (
  <span className="badge" style={{ color: TYPE_COLOR[type], borderColor: `color-mix(in srgb, ${TYPE_COLOR[type]} 45%, transparent)`, fontFamily: 'var(--mono)' }}>{type}</span>
);

export function useToast() {
  const [toast, setToast] = useState('');
  return { toast, show: (s: string) => { setToast(s); setTimeout(() => setToast(''), 2200); } };
}
export const Toast = ({ text }: { text: string }) => <div className="toast" role="status" aria-live="polite">{text}</div>;
