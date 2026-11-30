import {
  analyze, decideRoute, ENTITY_TYPES, heuristicRisk, isForced, mask, parseTrigger, restoreParts, run, statsDelta, t, TOKEN_RE,
  type Analysis, type Entity, type EntityType, type Policy, type Vault,
} from '@maskr/core';
import { recordStats } from '@maskr/core/firebase';
import { Copy, Download, Mail, MessageSquareLock, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useApp } from './ctx';
import { Import } from './Import';
import { db, engine, syncSession } from './fb';
import { deleteSession, loadVault, newId, putSession, saveVault, setLastProfile, lastProfile, titleOf, type Session } from './store';
import { Highlighted, PageHead, RiskMeter, RouteBadge, Toast, Tokens, TypeChip, useToast } from './ui';

const STEPS = ['Write', 'Review', 'Ask', 'Restore'];

export function Composer({ id }: { id?: string }) {
  if (id === 'import') return <Import hid={location.hash.split('/')[3] ?? ''} />;
  return id ? <SessionView id={id} /> : <NewPrompt />;
}

function Stepper({ step }: { step: number }) {
  return (
    <ol className="stepper" aria-label="Steps">
      {STEPS.map((s, i) => (
        <li key={s} className={i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}><span className="n">{i + 1}</span>{s}</li>
      ))}
    </ol>
  );
}

function NewPrompt() {
  const { profiles, policyFor, user } = useApp();
  const [step, setStep] = useState(0);
  const [profileId, setProfileId] = useState(lastProfile);
  const [text, setText] = useState('');
  const [prompt, setPrompt] = useState('');
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [vault, setVault] = useState<Vault>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [external, setExternal] = useState('');
  const { toast, show } = useToast();

  const profile = profiles.find((p) => p.id === profileId) ?? profiles[0];
  const policy = policyFor(profile.id);
  // Without Nano the risk is a heuristic over the items, so it follows review edits.
  const risk = analysis ? (analysis.detector === 'patterns' ? heuristicRisk(entities) : analysis.risk) : 0;
  const forced = isForced(entities, policy);
  const decision = decideRoute(risk, policy.risk_threshold, 'auto', forced);
  const masked = mask(prompt, entities).masked;

  async function check() {
    const trig = parseTrigger(text, profiles);
    const pid = trig.profile?.id ?? profile.id;
    if (trig.profile) { setProfileId(pid); show(`Switched to ${trig.profile.name} rules`); }
    setLastProfile(pid);
    setBusy('Checking on this device…'); setError('');
    try {
      const a = await analyze(trig.text, policyFor(pid), engine);
      setPrompt(trig.text); setAnalysis(a); setEntities(a.entities); setStep(1);
    } catch (e) { setError(String(e)); }
    setBusy('');
  }

  function addItem(value: string, type: EntityType) {
    const v = value.trim();
    if (!v || !prompt.includes(v)) return setError(`"${v}" is not in the text.`);
    setEntities((es) => [...es.filter((e) => e.value !== v), { type, value: v, source: 'manual', enabled: true }]);
    setError('');
  }

  /** Saves the run: masked text and counts only. The vault goes to sessionStorage. */
  function save(route: 'device' | 'cloud', model: string | null, maskedReply: string | undefined, v: Vault, steps: Session['timeline'][number]['step'][]) {
    const enabled = entities.filter((e) => e.enabled);
    const counts: Session['counts'] = {};
    for (const e of enabled) counts[e.type] = (counts[e.type] ?? 0) + 1;
    const base = session ?? {
      id: newId(), kind: 'composer' as const, createdAt: Date.now(), title: titleOf(masked), profileId: profile.id,
      timeline: [{ step: 'detected' as const, at: Date.now() }, { step: 'reviewed' as const, at: Date.now() }],
    };
    const s: Session = {
      ...base, route, risk, model, counts, masked: enabled.length, left: entities.length - enabled.length, forced,
      // Real values found in what went to the cloud. Every path masks first, so this is the proof it stayed 0.
      unmaskedSent: route === 'cloud' ? enabled.filter((e) => masked.includes(e.value)).length : 0,
      maskedPrompt: masked, maskedReply: maskedReply ?? session?.maskedReply,
      timeline: [...base.timeline, ...steps.map((step) => ({ step, at: Date.now() }))],
    };
    saveVault(s.id, v); setVault(v); setSession(s);
    putSession(s); syncSession(s);
    return s;
  }

  async function ask() {
    if (!analysis) return;
    setBusy(decision.route === 'cloud' ? 'Asking Gemini with masked text…' : 'Answering with Gemini Nano on this device…'); setError('');
    try {
      const r = await run(prompt, { ...analysis, risk }, entities, policy, 'auto', engine);
      if (r.error) { setError(t('error.nanoUnavailable')); save(r.decision.route, null, undefined, mask(prompt, entities).vault, ['kept']); return; }
      const { vault: v } = mask(prompt, entities);
      // Store the reply masked, whichever model wrote it: a Nano answer can hold real values.
      const reply = mask(r.answer!.text, entities, v).masked;
      const model = r.answer!.source === 'IN_CLOUD' ? policy.cloud_model : 'Gemini Nano (on device)';
      save(r.decision.route, model, reply, { ...v, ...r.vault }, [r.decision.route === 'cloud' ? 'sent' : 'kept', 'replied']);
      if (user) recordStats(db, statsDelta(entities, r.decision.route)).catch((e) => console.warn('maskr: stats not saved', e));
      setStep(3);
    } catch (e) { setError(String(e)); } finally { setBusy(''); }
  }

  function useExternal() {
    const { vault: v } = mask(prompt, entities);
    save('cloud', 'Another AI (pasted)', mask(external, entities, v).masked, v, ['replied']);
    setStep(3);
  }

  async function copyMasked() {
    await navigator.clipboard.writeText(masked);
    if (!session) save('cloud', null, undefined, mask(prompt, entities).vault, ['sent']);
    show('Masked text copied');
  }

  return (
    <div className="page">
      <PageHead icon={<MessageSquareLock size={20} />} title="Safe prompt composer" sub={t('tagline')} />
      <Stepper step={step} />

      {step === 0 && (
        <section className="card stack" aria-label="Write">
          <div className="row">
            <label>Rules
              <select value={profile.id} onChange={(e) => setProfileId(e.target.value)}>
                {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}{p.trigger ? ` (${p.trigger})` : ''}</option>)}
              </select>
            </label>
            <span className="dim">Threshold {policy.risk_threshold}{policy.forced_on_device_types?.length ? ` · ${policy.forced_on_device_types.join(', ')} stay on device` : ''}</span>
          </div>
          {(profile.banner || policy.banner) && <div className="warnbox">{policy.banner || profile.banner}</div>}
          <label className="sr" htmlFor="prompt">Prompt</label>
          <textarea id="prompt" placeholder={t('composer.placeholder') + ' Start with /pm, /email or /hr to switch rules.'} value={text}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim() && check()} />
          <div className="row">
            <button onClick={() => setText('Draft a formal warning letter for Jordan Ellis (ID EMP-48213, salary $72,400) about missed deadlines on Project Falcon. CC his manager Priya Shah.')}>Use the HR example</button>
            <span className="spacer" />
            <button className="primary" disabled={!!busy || !text.trim()} onClick={check}>{busy || t('composer.check')}</button>
          </div>
        </section>
      )}

      {step >= 1 && analysis && (
        <Review prompt={prompt} analysis={analysis} risk={risk} entities={entities} setEntities={setEntities} policy={policy}
          decision={decision} editable={step === 1} onAdd={addItem} />
      )}
      {step === 1 && (
        <div className="row">
          <button onClick={() => setStep(0)}>Back</button><span className="spacer" />
          <button className="primary" onClick={() => setStep(2)}>Continue</button>
        </div>
      )}

      {step === 2 && (
        <section className="card stack" aria-label="Ask">
          <strong>{t('review.cloudSees')}</strong>
          <div className="preview"><Tokens text={masked} /></div>
          {decision.route === 'device' && <div className="warnbox">{t(`route.reason.${decision.reason}`, { risk, threshold: policy.risk_threshold })} Copying is off; Gemini Nano answers on this device.</div>}
          <div className="row">
            <button onClick={() => setStep(1)}>Back</button>
            <span className="spacer" />
            <button disabled={decision.route === 'device'} onClick={copyMasked}><Copy size={16} />Copy masked text</button>
            <button className="primary" disabled={!!busy} onClick={ask}><Sparkles size={16} />{busy || (decision.route === 'cloud' ? 'Ask Gemini' : 'Answer on device')}</button>
          </div>
          {decision.route === 'cloud' && (
            <div className="stack">
              <label htmlFor="ext" className="muted">Paste a reply from another AI</label>
              <textarea id="ext" value={external} onChange={(e) => setExternal(e.target.value)} placeholder="Dear [PERSON_1], …" style={{ minBlockSize: 80 }} />
              <div className="row"><span className="spacer" /><button disabled={!external.trim()} onClick={useExternal}><RotateCcw size={16} />Restore this reply</button></div>
            </div>
          )}
        </section>
      )}

      {step === 3 && session?.maskedReply !== undefined && <Restore session={session} vault={vault} onExport={() => save(session.route, session.model, undefined, vault, ['exported'])} />}
      {session && step === 3 && <div className="row"><a href={`#/reports/${session.id}`}>Privacy report for this session</a><span className="spacer" /><a className="btn" href="#/composer" onClick={() => location.reload()}>New prompt</a></div>}
      {error && <div className="dangerbox" role="alert">{error}</div>}
      {busy && <p className="muted" aria-live="polite">{busy}</p>}
      {toast && <Toast text={toast} />}
    </div>
  );
}

function Review({ prompt, analysis, risk, entities, setEntities, policy, decision, editable, onAdd }: {
  prompt: string; analysis: Analysis; risk: number; entities: Entity[]; setEntities: (f: (e: Entity[]) => Entity[]) => void;
  policy: Policy; decision: ReturnType<typeof decideRoute>; editable: boolean; onAdd: (v: string, t: EntityType) => void;
}) {
  const [value, setValue] = useState('');
  const [type, setType] = useState<EntityType>('PERSON');
  return (
    <section className="card stack" aria-label={t('review.title')} aria-live="polite">
      <div className="row">
        <strong>{t('review.title')}</strong>
        <span className="badge">{entities.filter((e) => e.enabled).length} masked</span>
        <span className="spacer" />
        <RouteBadge route={decision.route} plan />
      </div>
      {analysis.detector === 'patterns' && <div className="warnbox">{t('patternsOnly')}</div>}
      <div className="preview"><Highlighted text={prompt} entities={entities} /></div>
      <RiskMeter risk={risk} threshold={policy.risk_threshold} />
      <div className="muted">{t(`route.reason.${decision.reason}`, { risk, threshold: policy.risk_threshold })}{analysis.reason && ` Nano: ${analysis.reason}`}</div>
      <div className="list" role="list">
        {entities.length === 0 && <span className="dim">No private items found.</span>}
        {entities.map((e) => (
          <label key={e.value} className="item-row" role="listitem">
            <input type="checkbox" checked={e.enabled} disabled={!editable}
              onChange={() => setEntities((es) => es.map((x) => (x.value === e.value ? { ...x, enabled: !x.enabled } : x)))} />
            <TypeChip type={e.type} />
            <span>{e.value}</span>
            <span className="dim">{e.enabled ? 'masked everywhere' : 'left as is'} · {t(`review.source.${e.source}`)}</span>
          </label>
        ))}
      </div>
      {editable && (
        <div className="row">
          <input aria-label={t('review.addPlaceholder')} placeholder={t('review.addPlaceholder')} value={value} onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (onAdd(value, type), setValue(''))} />
          <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value as EntityType)}>
            {ENTITY_TYPES.map((x) => <option key={x}>{x}</option>)}
          </select>
          <button onMouseDown={(e) => e.preventDefault()} onClick={() => { onAdd(value || getSelection()?.toString() || '', type); setValue(''); }}>{t('review.add')}</button>
          <span className="dim">Tip: select text above, then Add item.</span>
        </div>
      )}
    </section>
  );
}

/** Tokens in a reply swapped for real values with deterministic local code. Unknown tokens stay visible. */
function Restore({ session, vault, onExport }: { session: Session; vault: Vault; onExport: () => void }) {
  const reply = session.maskedReply ?? '';
  const parts = restoreParts(reply, vault);
  const restored = parts.map((p) => p.text).join('');
  const unknown = [...new Set([...reply.matchAll(TOKEN_RE)].map((m) => m[0]).filter((tok) => !(tok in vault)))];
  const [email, setEmail] = useState<{ to: string; subject: string; body: string } | null>(null);
  const { toast, show } = useToast();

  function openEmail() {
    const m = /^subject:\s*(.+)\n+/i.exec(restored);
    setEmail({ to: '', subject: m?.[1] ?? session.title, body: m ? restored.slice(m[0].length) : restored });
  }
  function download(ext: 'txt' | 'md') {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([restored], { type: 'text/plain' })), download: `maskr-reply.${ext}` });
    a.click(); URL.revokeObjectURL(a.href); onExport();
  }

  return (
    <section className="card stack" aria-label="Restore locally">
      <div className="row">
        <strong>Restored locally</strong>
        <span className="badge device">{parts.filter((p) => p.restored).length} values restored</span>
        {session.model && <span className="dim">Answered by {session.model}</span>}
      </div>
      {unknown.length > 0 && <div className="warnbox">The reply has placeholders this session doesn't know: {unknown.join(', ')}. They're left as they are.</div>}
      <div className="preview">{parts.map((p, i) => (p.restored ? <mark key={i} className="restored">{p.text}</mark> : <Tokens key={i} text={p.text} />))}</div>
      <div className="row">
        <button onClick={() => navigator.clipboard.writeText(restored).then(() => show('Restored text copied'))}><Copy size={16} />Copy restored</button>
        <button onClick={openEmail}><Mail size={16} />Open as email draft</button>
        <button onClick={() => download('txt')}><Download size={16} />.txt</button>
        <button onClick={() => download('md')}><Download size={16} />.md</button>
      </div>
      {email && (
        <div className="stack card" aria-label="Email draft">
          <label>To <input type="email" value={email.to} onChange={(e) => setEmail({ ...email, to: e.target.value })} style={{ flex: 1 }} /></label>
          <label>Subject <input value={email.subject} onChange={(e) => setEmail({ ...email, subject: e.target.value })} style={{ flex: 1 }} /></label>
          <textarea aria-label="Body" value={email.body} onChange={(e) => setEmail({ ...email, body: e.target.value })} style={{ minBlockSize: 200 }} />
          <div className="row"><span className="spacer" />
            {/* mailto hands the draft to the local mail app; nothing goes through Maskr's servers. */}
            <a className="btn primary" href={`mailto:${encodeURIComponent(email.to)}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`}>
              <Mail size={16} />Open in mail app
            </a>
          </div>
        </div>
      )}
      {toast && <Toast text={toast} />}
    </section>
  );
}

function SessionView({ id }: { id: string }) {
  const { sessions } = useApp();
  const s = sessions.find((x) => x.id === id);
  const vault = loadVault(id);
  const [paste, setPaste] = useState('');
  if (!s) return <div className="page empty">This session isn't on this device. <a href="#/composer">New prompt</a></div>;
  return (
    <div className="page">
      <PageHead icon={<MessageSquareLock size={20} />} title={s.title} sub={`${new Date(s.createdAt).toLocaleString()} · ${s.model ?? 'not answered'}`} />
      <div className="row"><RouteBadge route={s.route} /><span className="badge">Risk {s.risk}</span><span className="badge">{s.masked} masked</span>
        <span className="spacer" /><a href={`#/reports/${s.id}`}>Privacy report</a>
        <button className="danger" onClick={() => deleteSession(s.id).then(() => (location.hash = '#/composer'))}><Trash2 size={16} />Delete</button></div>
      <section className="card stack"><strong>Masked prompt</strong><div className="preview"><Tokens text={s.maskedPrompt} /></div></section>
      {vault ? (
        <>
          {s.maskedReply !== undefined && <Restore session={s} vault={vault} onExport={() => {}} />}
          <section className="card stack">
            <label htmlFor="again" className="muted">Paste another reply to restore with this session's values</label>
            <textarea id="again" value={paste} onChange={(e) => setPaste(e.target.value)} style={{ minBlockSize: 80 }} />
            {paste && <div className="preview">{restoreParts(paste, vault).map((p, i) => (p.restored ? <mark key={i} className="restored">{p.text}</mark> : <Tokens key={i} text={p.text} />))}</div>}
          </section>
        </>
      ) : (
        <>
          {s.maskedReply !== undefined && <section className="card stack"><strong>Masked reply</strong><div className="preview"><Tokens text={s.maskedReply} /></div></section>}
          <div className="warnbox">Restore unavailable: vault cleared. Real values live only in the tab that created this session.</div>
        </>
      )}
    </div>
  );
}
