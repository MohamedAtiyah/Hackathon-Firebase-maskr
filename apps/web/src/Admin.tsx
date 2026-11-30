import { ENTITY_TYPES, t, type EntityType } from '@maskr/core';
import { publishPolicy, TEAM_ID } from '@maskr/core/firebase';
import { doc, getDoc } from 'firebase/firestore';
import { ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useApp } from './ctx';
import { db } from './fb';
import { PageHead, TypeChip } from './ui';

function useWeekStats() {
  const [s, setS] = useState({ masked: 0, keptOnDevice: 0, unmasked: 0 });
  useEffect(() => {
    const days = Array.from({ length: 7 }, (_, i) => new Date(Date.now() - i * 864e5).toISOString().slice(0, 10));
    Promise.all(days.map((d) => getDoc(doc(db, 'teams', TEAM_ID, 'stats', d)).catch(() => null))).then((snaps) => {
      const sum = (k: string) => snaps.reduce((n, x) => n + ((x?.data()?.[k] as number) ?? 0), 0);
      // Maskr has no code path that sends unmasked text, so nothing ever increments `unmasked`.
      setS({ masked: sum('masked'), keptOnDevice: sum('keptOnDevice'), unmasked: sum('unmasked') });
    });
  }, []);
  return s;
}

export function Admin() {
  const { team: policy, setTeam: onPublished } = useApp();
  const stats = useWeekStats();
  const [draft, setDraft] = useState(policy);
  const [term, setTerm] = useState('');
  const [termType, setTermType] = useState<EntityType>('CODENAME');
  const [status, setStatus] = useState('');
  useEffect(() => setDraft(policy), [policy]);

  const toggleType = (ty: EntityType) => setDraft((d) => ({
    ...d,
    entity_types_enabled: d.entity_types_enabled.includes(ty) ? d.entity_types_enabled.filter((x) => x !== ty) : [...d.entity_types_enabled, ty],
  }));

  async function publish() {
    setStatus('…');
    try {
      const next = { ...draft, name: draft.name === 'Remote Config defaults' || draft.name === 'Default policy' ? 'Demo team policy' : draft.name };
      await publishPolicy(db, next);
      onPublished({ ...next, updatedAt: Date.now() });
      setStatus(t('admin.published', { time: new Date().toLocaleTimeString() }));
    } catch (e) { setStatus(String(e)); }
  }

  return (
    <div className="page">
      <PageHead icon={<ShieldCheck size={20} />} title={t('admin.title')} sub="Beats personal rules where they conflict. Everyone gets it on their next load." />
      <div className="grid4">
        <div className="card"><div className="muted">{t('admin.maskedWeek')}</div><div className="stat">{stats.masked}</div></div>
        <div className="card"><div className="muted">{t('admin.keptWeek')}</div><div className="stat" style={{ color: 'var(--device)' }}>{stats.keptOnDevice}</div></div>
        <div className="card"><div className="muted">{t('admin.unmasked')}</div><div className="stat">{stats.unmasked}</div></div>
      </div>

      <div className="card stack">
        <strong>{t('admin.terms')}</strong>
        {draft.custom_terms.map((ct) => (
          <div key={ct.term} className="row">
            <span className="token">[{ct.type}]</span> {ct.term}<span className="spacer" />
            <button onClick={() => setDraft((d) => ({ ...d, custom_terms: d.custom_terms.filter((x) => x.term !== ct.term) }))}>{t('admin.remove')}</button>
          </div>
        ))}
        <div className="row">
          <input aria-label="Term" placeholder="Project Falcon" value={term} onChange={(e) => setTerm(e.target.value)} />
          <select aria-label="Type" value={termType} onChange={(e) => setTermType(e.target.value as EntityType)} >
            {ENTITY_TYPES.map((x) => <option key={x}>{x}</option>)}
          </select>
          <button disabled={!term.trim()} onClick={() => { setDraft((d) => ({ ...d, custom_terms: [...d.custom_terms.filter((x) => x.term !== term.trim()), { term: term.trim(), type: termType }] })); setTerm(''); }}>{t('admin.addTerm')}</button>
        </div>
      </div>

      <div className="card stack">
        <strong>{t('admin.types')}</strong>
        <div className="row">
          {ENTITY_TYPES.map((ty) => (
            <label key={ty} className="row" style={{ gap: 4 }}>
              <input type="checkbox" checked={draft.entity_types_enabled.includes(ty)} onChange={() => toggleType(ty)} /> {ty}
            </label>
          ))}
        </div>
      </div>

      <div className="card stack">
        <strong>Always keep on device</strong>
        <div className="row">
          {ENTITY_TYPES.map((ty) => (
            <label key={ty}>
              <input type="checkbox" checked={draft.forced_on_device_types?.includes(ty) ?? false}
                onChange={() => setDraft((d) => { const f = d.forced_on_device_types ?? []; return { ...d, forced_on_device_types: f.includes(ty) ? f.filter((x) => x !== ty) : [...f, ty] }; })} />
              <TypeChip type={ty} />
            </label>
          ))}
        </div>
        <label style={{ flexDirection: 'column', alignItems: 'start' }}><strong>Banner for everyone</strong>
          <input value={draft.banner ?? ''} placeholder="Client names are confidential." onChange={(e) => setDraft((d) => ({ ...d, banner: e.target.value }))} style={{ inlineSize: '100%' }} /></label>
      </div>

      <div className="card stack">
        <label htmlFor="thr"><strong>{t('admin.threshold')}</strong> <span className="muted">{draft.risk_threshold}</span></label>
        <input id="thr" type="range" min={0} max={100} value={draft.risk_threshold} onChange={(e) => setDraft((d) => ({ ...d, risk_threshold: +e.target.value }))} />
      </div>

      <div className="row">
        <button className="primary" onClick={publish}>{t('admin.publish')}</button>
        <span className="muted">{status}</span>
        <span className="spacer" />
        <span className="dim">{t('admin.note')}</span>
      </div>
    </div>
  );
}
