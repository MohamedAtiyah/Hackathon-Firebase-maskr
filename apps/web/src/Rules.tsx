import { ENTITY_TYPES, type EntityType, type Profile } from '@maskr/core';
import { Copy, Lock, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useApp } from './ctx';
import { pushProfile, removeProfile } from './fb';
import { customProfiles, newId, saveProfiles } from './store';
import { PageHead, TypeChip } from './ui';

export function Rules({ id }: { id?: string }) {
  const { profiles } = useApp();
  const p = id && profiles.find((x) => x.id === id);
  if (id && !p) return <div className="page empty">No such rule profile.</div>;
  if (p) return <ProfileEditor key={p.id} profile={p} />;
  return (
    <div className="page">
      <PageHead icon={<SlidersHorizontal size={20} />} title="Rules" sub="A profile is a rule set for one kind of task. Pick it in the composer or the extension, or start a prompt with its trigger." />
      <div className="list">
        {profiles.map((x) => (
          <a key={x.id} href={`#/rules/${x.id}`}>
            <span className="badge" style={{ background: x.color, color: '#fff', borderColor: x.color }}>{x.trigger ?? '·'}</span>
            <span style={{ flex: 1 }}>{x.name}</span>
            <span className="dim">threshold {x.threshold}{x.preset ? ' · preset' : ''}</span>
          </a>
        ))}
      </div>
      <div className="row"><button className="primary" onClick={() => location.hash = `#/rules/${duplicate(profiles[0], 'New profile')}`}>New profile</button></div>
      <p className="dim">Team policy wins where it is stricter: a profile can add items to mask or lower the threshold, never loosen the team's rules.</p>
    </div>
  );
}

function duplicate(p: Profile, name = `${p.name} copy`) {
  const id = newId();
  const copy: Profile = { ...p, id, name, preset: false, trigger: undefined };
  saveProfiles([...customProfiles(), copy]); pushProfile(copy);
  return id;
}

function ProfileEditor({ profile }: { profile: Profile }) {
  const { team } = useApp();
  const [d, setD] = useState(profile);
  const [term, setTerm] = useState('');
  const [termType, setTermType] = useState<EntityType>('CODENAME');
  const ro = !!profile.preset;
  useEffect(() => {
    if (ro || JSON.stringify(d) === JSON.stringify(profile)) return;
    const h = setTimeout(() => { saveProfiles(customProfiles().map((x) => (x.id === d.id ? d : x))); pushProfile(d); }, 400);
    return () => clearTimeout(h);
  }, [d]);
  const toggle = (k: 'entities' | 'forcedOnDevice', ty: EntityType) =>
    setD({ ...d, [k]: d[k].includes(ty) ? d[k].filter((x) => x !== ty) : [...d[k], ty] });
  const teamLocked = (ty: EntityType) => team.entity_types_enabled.includes(ty);

  return (
    <div className="page">
      <PageHead icon={<SlidersHorizontal size={20} />} title={d.name} sub={ro ? 'Preset: duplicate it to change it.' : 'Saved automatically on this device (and your account when signed in).'} />
      <div className="row">
        <button onClick={() => (location.hash = `#/rules/${duplicate(d)}`)}><Copy size={16} />Duplicate</button>
        {!ro && <button className="danger" onClick={() => { saveProfiles(customProfiles().filter((x) => x.id !== d.id)); removeProfile(d.id); location.hash = '#/rules'; }}><Trash2 size={16} />Delete</button>}
      </div>
      <fieldset className="card stack" disabled={ro} style={{ border: '1px solid var(--border)' }}>
        <label>Name <input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
        <label>Colour <input type="color" value={d.color} onChange={(e) => setD({ ...d, color: e.target.value })} style={{ padding: 2, inlineSize: 48 }} /></label>
        <label>Trigger <input value={d.trigger ?? ''} placeholder="/legal" onChange={(e) => setD({ ...d, trigger: e.target.value.trim() || undefined })} /></label>
        <div className="stack" style={{ gap: 6 }}>
          <strong>Mask these types</strong>
          <div className="row">
            {ENTITY_TYPES.map((ty) => (
              <label key={ty} title={teamLocked(ty) ? 'Set by your admin' : ''}>
                <input type="checkbox" checked={d.entities.includes(ty) || teamLocked(ty)} disabled={teamLocked(ty)} onChange={() => toggle('entities', ty)} />
                <TypeChip type={ty} />{teamLocked(ty) && <Lock size={12} aria-label="Set by your admin" />}
              </label>
            ))}
          </div>
          <span className="dim"><Lock size={12} aria-hidden /> Set by your admin: the team policy masks these for everyone.</span>
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <strong>Always keep on device</strong>
          <div className="row">
            {ENTITY_TYPES.map((ty) => (
              <label key={ty}><input type="checkbox" checked={d.forcedOnDevice.includes(ty)} onChange={() => toggle('forcedOnDevice', ty)} /><TypeChip type={ty} /></label>
            ))}
          </div>
        </div>
        <label>Risk threshold <input type="range" min={0} max={100} value={d.threshold} onChange={(e) => setD({ ...d, threshold: +e.target.value })} />
          <span>{d.threshold}</span>{team.risk_threshold < d.threshold && <span className="dim"><Lock size={12} aria-hidden /> team caps it at {team.risk_threshold}</span>}</label>
        <div className="stack" style={{ gap: 6 }}>
          <strong>Custom terms</strong>
          {d.customTerms.map((c) => (
            <div key={c.term} className="row"><TypeChip type={c.type} />{c.term}<span className="spacer" />
              <button className="ghost" onClick={() => setD({ ...d, customTerms: d.customTerms.filter((x) => x.term !== c.term) })}>Remove</button></div>
          ))}
          <div className="row">
            <input aria-label="Term" placeholder="Client name or codename" value={term} onChange={(e) => setTerm(e.target.value)} />
            <select aria-label="Type" value={termType} onChange={(e) => setTermType(e.target.value as EntityType)}>{ENTITY_TYPES.map((x) => <option key={x}>{x}</option>)}</select>
            <button disabled={!term.trim()} onClick={() => { setD({ ...d, customTerms: [...d.customTerms.filter((x) => x.term !== term.trim()), { term: term.trim(), type: termType }] }); setTerm(''); }}>Add</button>
          </div>
        </div>
        <label style={{ alignItems: 'start', flexDirection: 'column' }}>Banner shown when active
          <input value={d.banner ?? ''} onChange={(e) => setD({ ...d, banner: e.target.value || undefined })} style={{ inlineSize: '100%' }} /></label>
        <div className="dim">Masking style: [TYPE_n] tokens.</div>
      </fieldset>
    </div>
  );
}
