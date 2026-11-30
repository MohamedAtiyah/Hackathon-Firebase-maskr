import { ENTITY_TYPES } from '@maskr/core';
import { CheckCircle2, Download, LayoutDashboard, Printer, TriangleAlert } from 'lucide-react';
import { useApp } from './ctx';
import type { Session } from './store';
import { PageHead, RouteBadge, TypeChip } from './ui';

const WEEK = 7 * 864e5;

function Bars({ counts }: { counts: Partial<Record<string, number>> }) {
  const max = Math.max(1, ...Object.values(counts).map((n) => n ?? 0));
  const rows = ENTITY_TYPES.filter((ty) => counts[ty]);
  if (!rows.length) return <span className="dim">No items.</span>;
  return (
    <div className="stack" style={{ gap: 6 }}>
      {rows.map((ty) => (
        <div key={ty} className="row" style={{ flexWrap: 'nowrap' }}>
          <span style={{ inlineSize: 110 }}><TypeChip type={ty} /></span>
          <div className="bar" style={{ inlineSize: `${(counts[ty]! / max) * 100}%`, minInlineSize: 6 }} aria-hidden />
          <span>{counts[ty]}</span>
        </div>
      ))}
    </div>
  );
}

export function Reports() {
  const { sessions } = useApp();
  const week = sessions.filter((s) => s.createdAt > Date.now() - WEEK);
  const totals: Partial<Record<string, number>> = {};
  for (const s of week) for (const [k, n] of Object.entries(s.counts)) totals[k] = (totals[k] ?? 0) + (n ?? 0);
  const device = week.filter((s) => s.route === 'device').length;
  const leaks = week.reduce((n, s) => n + s.unmaskedSent, 0);
  return (
    <div className="page">
      <PageHead icon={<LayoutDashboard size={20} />} title="Reports" sub="This week, on this device. Counts only." />
      <div className="grid4">
        <div className="card"><div className="muted">Sessions</div><div className="stat">{week.length}</div></div>
        <div className="card"><div className="muted">Values masked</div><div className="stat">{week.reduce((n, s) => n + s.masked, 0)}</div></div>
        <div className="card"><div className="muted">Kept on device</div><div className="stat">{week.length ? Math.round((device / week.length) * 100) : 0}%</div></div>
        <div className={`card ${leaks ? 'dangerbox' : ''}`}><div className="muted">Unmasked values sent</div><div className="stat">{leaks}</div></div>
      </div>
      <section className="card stack"><strong>Top entity types</strong><Bars counts={totals} /></section>
      <section className="stack">
        <strong>Sessions</strong>
        {sessions.length === 0 ? <div className="empty">No sessions yet. <a href="#/composer">Write a prompt</a></div> : (
          <div className="list">
            {sessions.map((s) => (
              <a key={s.id} href={`#/reports/${s.id}`}>
                <span style={{ flex: 1 }}>{s.fileName ?? s.title}</span>
                <span className="dim">{new Date(s.createdAt).toLocaleDateString()}</span>
                <RouteBadge route={s.route} />
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/** What the export holds: counts and metadata, never prompt or reply text. */
const exportable = (s: Session) => {
  const { maskedPrompt: _p, maskedReply: _r, title: _t, ...rest } = s;
  return rest;
};

export function Report({ id }: { id: string }) {
  const { sessions, profiles } = useApp();
  const s = sessions.find((x) => x.id === id);
  if (!s) return <div className="page empty">This report isn't on this device.</div>;
  const profile = profiles.find((p) => p.id === s.profileId)?.name ?? s.profileId;
  function json() {
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([JSON.stringify(exportable(s!), null, 2)], { type: 'application/json' })), download: `maskr-report-${s!.id}.json`,
    });
    a.click(); URL.revokeObjectURL(a.href);
  }
  return (
    <div className="page">
      <PageHead icon={<LayoutDashboard size={20} />} title="Privacy report" sub={`${new Date(s.createdAt).toLocaleString()} · ${s.kind === 'document' ? s.fileName : 'Composer'}`} />
      <div className="row">
        <RouteBadge route={s.route} /><span className="badge">Rules: {profile}</span><span className="badge">Risk {s.risk}</span>
        <span className="badge">Model: {s.model ?? 'none'}</span>{s.forced && <span className="badge device">Forced on device</span>}
        <span className="spacer" />
        <button className="no-print" onClick={() => print()}><Printer size={16} />PDF</button>
        <button className="no-print" onClick={json}><Download size={16} />JSON</button>
      </div>
      {s.unmaskedSent === 0 ? (
        <div className="card row"><CheckCircle2 size={20} color="var(--device)" aria-hidden /><strong>0 unmasked values sent to the cloud.</strong>
          <span className="muted">{s.route === 'cloud' ? 'Checked against the exact text that left this device.' : 'Nothing left this device.'}</span></div>
      ) : (
        <div className="dangerbox row" role="alert"><TriangleAlert size={20} aria-hidden /><strong>LEAK: {s.unmaskedSent} real values were in the text sent to the cloud.</strong></div>
      )}
      <div className="grid4">
        <div className="card"><div className="muted">Masked</div><div className="stat">{s.masked}</div></div>
        <div className="card"><div className="muted">Left as is (your choice)</div><div className="stat">{s.left}</div></div>
        <div className="card"><div className="muted">Sent to cloud</div><div className="stat">{s.route === 'cloud' ? 'Masked only' : 'Nothing'}</div></div>
      </div>
      <section className="card stack"><strong>Items by type</strong><Bars counts={s.counts} /></section>
      <section className="card stack">
        <strong>Timeline</strong>
        <ol className="timeline">
          {s.timeline.map((e, i) => (
            <li key={i}><span className="badge">{e.step}</span><span className="dim">{new Date(e.at).toLocaleTimeString()}</span></li>
          ))}
        </ol>
      </section>
      <p className="dim">Exports hold counts and metadata only, never prompt, reply or real values.</p>
    </div>
  );
}
