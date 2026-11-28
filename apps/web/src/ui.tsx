import { mask, restoreParts, riskLevel, t, TOKEN_RE, type Entity, type Route } from '@maskr/core';
import type { ReactNode } from 'react';

export const Logo = () => (
  <a className="logo" href="#/" aria-label="maskr home">
    <img src="/logo.svg" width="28" height="28" alt="" />
    <span>maskr<span className="cursor" aria-hidden /></span>
  </a>
);

export const RouteBadge = ({ route }: { route: Route }) => (
  <span className={`badge ${route}`}>{route === 'device' ? '● ' + t('badge.device') : '↑ ' + t('badge.cloud')}</span>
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
