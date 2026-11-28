import {
  analyze, decideRoute, ENTITY_TYPES, heuristicRisk, mask, riskLevel, run, statsDelta, t,
  type Analysis, type Entity, type EntityType, type NanoStatus, type Policy, type RunResult, type UserMode,
} from '@maskr/core';
import { recordStats } from '@maskr/core/firebase';
import { useEffect, useState } from 'react';
import { db, engine } from './fb';
import { Highlighted, RiskMeter, RouteBadge, Tokens } from './ui';

interface Turn { id: number; prompt: string; entities: Entity[]; analysis: Analysis; result: RunResult }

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

export function Workspace({ policy, signedIn }: { policy: Policy; signedIn: boolean }) {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<UserMode>('auto');
  const [pending, setPending] = useState<{ prompt: string; analysis: Analysis } | null>(null);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [busy, setBusy] = useState<'analyzing' | 'answering' | null>(null);
  const [thread, setThread] = useState<Turn[]>([]);
  const [addValue, setAddValue] = useState('');
  const [addType, setAddType] = useState<EntityType>('PERSON');
  const [error, setError] = useState('');

  async function check() {
    if (!text.trim()) return;
    setBusy('analyzing'); setError('');
    try {
      const analysis = await analyze(text, policy, engine);
      setPending({ prompt: text, analysis });
      setEntities(analysis.entities);
    } catch (e) { setError(String(e)); }
    setBusy(null);
  }

  async function send(sendMode: UserMode) {
    if (!pending) return;
    setBusy('answering'); setError('');
    try {
      const analysis = reviewed(pending.analysis);
      const result = await run(pending.prompt, analysis, entities, policy, sendMode, engine);
      setThread((th) => [...th, { id: Date.now(), prompt: pending.prompt, entities, analysis, result }]);
      if (signedIn && !result.error) {
        recordStats(db, statsDelta(entities, result.decision.route)).catch((e) => console.warn('maskr: stats not saved', e));
      }
      setPending(null); setText('');
    } catch (e) { setError(String(e)); }
    setBusy(null);
  }

  function addItem() {
    const v = addValue.trim();
    if (!v || !pending?.prompt.includes(v)) return setError(`"${v}" is not in the prompt.`);
    setEntities((es) => [...es.filter((e) => e.value !== v), { type: addType, value: v, source: 'manual', enabled: true }]);
    setAddValue(''); setError('');
  }

  // Without Nano the risk is a heuristic over the items, so it follows the user's review edits.
  const reviewed = (a: Analysis) => (a.detector === 'patterns' ? { ...a, risk: heuristicRisk(entities) } : a);
  const last = thread.at(-1);
  const shown = pending ? { analysis: reviewed(pending.analysis), entities, prompt: pending.prompt } : last && { analysis: last.analysis, entities: last.entities, prompt: last.prompt };
  const decision = shown ? decideRoute(shown.analysis.risk, policy.risk_threshold, pending ? mode : 'auto') : null;
  const effective = last && !pending ? last.result.decision : decision;
  const cloudBlocked = mode === 'device' || (mode === 'auto' && decision?.route === 'device');

  return (
    <div className="ws">
      <main className="stack" aria-live="polite">
        <div className="thread">
          {thread.length === 0 && !pending && <p className="muted">{t('composer.placeholder')}</p>}
          {thread.map((turn) => {
            const r = turn.result;
            const level = t(`risk.${riskLevel(turn.analysis.risk, policy.risk_threshold)}`);
            const route = r.answer?.source === 'IN_CLOUD' ? 'cloud' : 'device';
            return (
              <div key={turn.id} className="stack">
                <div className="msg-user"><Highlighted text={turn.prompt} entities={turn.entities} /></div>
                <div className="card msg-ai stack">
                  {r.error ? <div className="warnbox">{t('error.nanoUnavailable')}</div> : (
                    <>
                      <div className="row">
                        <RouteBadge route={route} />
                        {r.restoredCount > 0 && <span className="badge device">{t('restored', { n: r.restoredCount })}</span>}
                      </div>
                      <div>{r.parts.map((p, i) => (p.restored ? <span key={i} className="restored">{p.text}</span> : p.text))}</div>
                      <div className="routeline">
                        {r.decision.route === 'cloud'
                          ? t('route.line.cloud', { level, n: turn.entities.filter((e) => e.enabled).length, source: route === 'cloud' ? 'cloud' : 'on-device fallback', restored: r.restoredCount })
                          : t('route.line.device', { level })}
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {pending ? (
          <section className="card stack" aria-label={t('review.title')}>
            <div className="row">
              <strong>{t('review.title')}</strong>
              <span className="badge">{t('review.items', { n: entities.filter((e) => e.enabled).length })}</span>
              <span className="spacer" />
              {decision && <RouteBadge route={decision.route} />}
            </div>
            {pending.analysis.detector === 'patterns' && <div className="warnbox">{t('patternsOnly')}</div>}
            <div className="msg-user" style={{ alignSelf: 'stretch', maxInlineSize: 'none' }}><Highlighted text={pending.prompt} entities={entities} /></div>
            <div className="muted">{t('review.cloudSees')}</div>
            <div className="preview"><Tokens text={mask(pending.prompt, entities).masked} /></div>
            <div className="row">
              <input aria-label={t('review.addPlaceholder')} placeholder={t('review.addPlaceholder')} value={addValue} onChange={(e) => setAddValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addItem()} />
              <select aria-label="Type" value={addType} onChange={(e) => setAddType(e.target.value as EntityType)} style={{ background: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 10, padding: 8 }}>
                {ENTITY_TYPES.map((x) => <option key={x}>{x}</option>)}
              </select>
              <button onClick={addItem}>{t('review.add')}</button>
              <span className="spacer" />
              <button className={decision?.route === 'device' ? 'primary' : ''} disabled={!!busy} onClick={() => send('device')}>{t('review.keep')}</button>
              <button className={decision?.route === 'cloud' ? 'primary' : ''} disabled={!!busy || cloudBlocked} onClick={() => send(mode === 'cloud' ? 'cloud' : 'auto')}
                title={cloudBlocked ? t(`route.reason.${decision?.reason}`, { risk: shown!.analysis.risk, threshold: policy.risk_threshold }) : ''}>
                {t('review.send')}
              </button>
            </div>
          </section>
        ) : (
          <section className="card stack">
            <textarea aria-label="Prompt" placeholder={t('composer.placeholder')} value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && check()} />
            <div className="row">
              <div className="seg" role="group" aria-label="Route">
                {(['auto', 'device', 'cloud'] as const).map((m) => (
                  <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>{t(`mode.${m}`)}</button>
                ))}
              </div>
              <span className="spacer" />
              <button className="primary" disabled={!!busy || !text.trim()} onClick={check}>{busy === 'analyzing' ? t('composer.analyzing') : t('composer.check')}</button>
            </div>
          </section>
        )}
        {busy === 'answering' && <p className="muted">…</p>}
        {error && <div className="warnbox" role="alert">{error}</div>}
      </main>

      <aside className="card stack" aria-label={t('rail.title')} style={{ alignSelf: 'start' }}>
        <strong>{t('rail.title')}</strong>
        {shown && effective ? (
          <>
            <RiskMeter risk={shown.analysis.risk} threshold={policy.risk_threshold} />
            <div>
              <div className="muted">{t('rail.items')}</div>
              {shown.entities.length === 0 && <div className="dim">—</div>}
              {shown.entities.map((e) => (
                <label key={e.value} className="item">
                  <input type="checkbox" checked={e.enabled} disabled={!pending}
                    onChange={() => setEntities((es) => es.map((x) => (x.value === e.value ? { ...x, enabled: !x.enabled } : x)))} />
                  <span><span className="token">[{e.type}]</span> {e.value}</span>
                  <span className="dim">{t(`review.source.${e.source}`)}</span>
                </label>
              ))}
            </div>
            <div>
              <div className="muted">{t('rail.why')}</div>
              <div>{t(`route.reason.${effective.reason}`, { risk: shown.analysis.risk, threshold: policy.risk_threshold })}</div>
              {shown.analysis.reason && <div className="dim">Nano: {shown.analysis.reason}</div>}
            </div>
            <div>
              <div className="muted">{t('rail.modes')}</div>
              <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 13 }}>
                <li>{shown.analysis.detector === 'nano' ? t('rail.mode.detect') : t('patternsOnly').split(':')[0]}</li>
                <li>{effective.route === 'cloud' ? t('rail.mode.answerCloud') : t('rail.mode.answerDevice')}</li>
                <li>{t('rail.mode.restore')}</li>
              </ul>
            </div>
          </>
        ) : <div className="dim">—</div>}
        <div className="dim" style={{ fontSize: 12 }}>{policy.name} · threshold {policy.risk_threshold}</div>
      </aside>
    </div>
  );
}
