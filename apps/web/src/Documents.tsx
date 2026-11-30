import {
  analyze, docxText, DOCX_TEXT_PARTS, mask, replaceInDocxXml, restore, type Analysis, type Entity, type Vault,
} from '@maskr/core';
import { Download, FileLock2, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useApp } from './ctx';
import { engine, syncSession } from './fb';
import { lastProfile, newId, putSession, saveVault, type Session } from './store';
import { PageHead, Tokens, TypeChip } from './ui';

const MAX = 25 * 1024 * 1024;
type Kind = 'docx' | 'text';
const kindOf = (name: string): Kind | 'pdf' | null =>
  /\.docx$/i.test(name) ? 'docx' : /\.(txt|md|csv)$/i.test(name) ? 'text' : /\.pdf$/i.test(name) ? 'pdf' : null;

function save(blob: Blob, name: string) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const split = (name: string) => { const i = name.lastIndexOf('.'); return [name.slice(0, i), name.slice(i)]; };

/** Applies `map` (search → replacement) to a file. Everything happens in this tab; nothing is uploaded. */
async function transform(file: File, kind: Kind, map: Record<string, string>): Promise<Blob> {
  if (kind === 'text') {
    const keys = Object.keys(map).sort((a, b) => b.length - a.length);
    let s = await file.text();
    for (const k of keys) s = s.split(k).join(map[k]);
    return new Blob([s], { type: file.type || 'text/plain' });
  }
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(file);
  for (const name of Object.keys(zip.files).filter((n) => DOCX_TEXT_PARTS.test(n))) {
    zip.file(name, replaceInDocxXml(await zip.file(name)!.async('string'), map));
  }
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

async function readText(file: File, kind: Kind): Promise<string> {
  if (kind === 'text') return file.text();
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(file);
  const parts = Object.keys(zip.files).filter((n) => DOCX_TEXT_PARTS.test(n)).sort((a) => (a === 'word/document.xml' ? -1 : 1));
  return (await Promise.all(parts.map(async (n) => docxText(await zip.file(n)!.async('string'))))).join('\n');
}

export function Documents() {
  const { profiles, policyFor } = useApp();
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<Kind | null>(null);
  const [text, setText] = useState('');
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [profileId, setProfileId] = useState(lastProfile);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  async function pick(f: File | undefined) {
    setAnalysis(null); setMsg(''); setFile(null);
    if (!f) return;
    const k = kindOf(f.name);
    if (!k) return setMsg('Use .docx, .txt, .md or .csv.');
    if (k === 'pdf') return setMsg('PDF masking is not in this build. Copy the text into the composer, or save the PDF as .docx first.');
    if (f.size > MAX) return setMsg('Files up to 25 MB.');
    setFile(f); setKind(k); setBusy('Reading and checking on this device…');
    try {
      // shortcut: runs on the main thread; move to a Web Worker if large files make the page stutter.
      const s = await readText(f, k);
      if (!s.trim()) { setMsg('No selectable text found.'); return; }
      const a = await analyze(s, policyFor(profileId), engine);
      setText(s); setAnalysis(a); setEntities(a.entities);
    } catch (e) { setMsg(`Couldn't read this file: ${e}`); } finally { setBusy(''); }
  }

  async function download() {
    if (!file || !kind || !analysis) return;
    const { vault } = mask(text, entities);
    const toToken = Object.fromEntries(Object.entries(vault).map(([tok, v]) => [v, tok]));
    const [base, ext] = split(file.name);
    save(await transform(file, kind, toToken), `${base}.masked${ext}`);
    save(new Blob([JSON.stringify({ warning: 'Contains real values. Keep private, never upload.', file: file.name, vault }, null, 2)], { type: 'application/json' }), `${base}.maskr-map.json`);
    const enabled = entities.filter((e) => e.enabled);
    const counts: Session['counts'] = {};
    for (const e of enabled) counts[e.type] = (counts[e.type] ?? 0) + 1;
    const s: Session = {
      id: newId(), kind: 'document', createdAt: Date.now(), title: file.name, fileName: file.name, profileId, route: 'device', risk: analysis.risk,
      model: analysis.detector === 'nano' ? 'Gemini Nano (detection)' : null, counts, masked: enabled.length, left: entities.length - enabled.length,
      forced: false, unmaskedSent: 0, maskedPrompt: '',
      timeline: [{ step: 'detected', at: Date.now() }, { step: 'reviewed', at: Date.now() }, { step: 'exported', at: Date.now() }],
    };
    saveVault(s.id, vault); putSession(s); syncSession(s);
    setMsg('Downloaded the masked file and its token map. Keep the map private: it holds the real values.');
  }

  const preview = analysis ? mask(text.slice(0, 4000), entities).masked : '';
  return (
    <div className="page">
      <PageHead icon={<FileLock2 size={20} />} title="Documents" sub="Mask a file in this browser. Nothing is uploaded." />
      <table>
        <thead><tr><th>Format</th><th>What you get</th></tr></thead>
        <tbody>
          <tr><td>.docx</td><td>Masked .docx with layout, fonts and tables kept, plus a token map to restore it later.</td></tr>
          <tr><td>.txt .md .csv</td><td>Masked copy of the file, plus a token map.</td></tr>
          <tr><td>PDF</td><td>Not in this build. Scanned files and images: no text to find.</td></tr>
        </tbody>
      </table>
      <section className="card stack">
        <div className="row">
          <label>Rules <select value={profileId} onChange={(e) => setProfileId(e.target.value)}>{profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className="btn primary">Choose a file<input type="file" className="sr" accept=".docx,.txt,.md,.csv,.pdf" onChange={(e) => pick(e.target.files?.[0])} /></label>
          {file && <span className="muted">{file.name}</span>}
        </div>
        {busy && <><progress aria-label={busy} /><span className="muted">{busy}</span></>}
        {msg && <div className="warnbox" role="status">{msg}</div>}
      </section>

      {analysis && (
        <section className="card stack" aria-label="Review">
          <div className="row"><strong>Review</strong><span className="badge">{entities.filter((e) => e.enabled).length} to mask</span></div>
          <div className="list">
            {entities.length === 0 && <span className="dim">No private items found.</span>}
            {entities.map((e) => (
              <label key={e.value} className="item-row">
                <input type="checkbox" checked={e.enabled} onChange={() => setEntities((es) => es.map((x) => (x.value === e.value ? { ...x, enabled: !x.enabled } : x)))} />
                <TypeChip type={e.type} /><span>{e.value}</span><span className="dim">{e.source}</span>
              </label>
            ))}
          </div>
          <strong>Preview</strong>
          <div className="preview" style={{ maxBlockSize: 320, overflow: 'auto' }}><Tokens text={preview} />{text.length > 4000 && '…'}</div>
          <div className="row"><span className="spacer" /><button className="primary" onClick={download}><Download size={16} />Download masked file</button></div>
        </section>
      )}
      <RestoreDoc />
    </div>
  );
}

function RestoreDoc() {
  const [file, setFile] = useState<File | null>(null);
  const [map, setMap] = useState<Vault | null>(null);
  const [msg, setMsg] = useState('');
  async function loadMap(f?: File) {
    try { setMap(JSON.parse(await f!.text()).vault); setMsg(''); } catch { setMap(null); setMsg('That is not a .maskr-map.json file.'); }
  }
  async function go() {
    const k = file && kindOf(file.name);
    if (!file || !map || (k !== 'docx' && k !== 'text')) return;
    const [base, ext] = split(file.name.replace('.masked', ''));
    save(await transform(file, k, map), `${base}.restored${ext}`);
    if (k === 'text') setMsg(`Restored ${restore(await file.text(), map).count} values.`);
    else setMsg('Restored file downloaded.');
  }
  return (
    <section className="card stack" aria-label="Restore a document">
      <strong>Restore a masked file</strong>
      <div className="muted">Pick the masked .docx/.txt and its .maskr-map.json. Restore runs here, with no model.</div>
      <div className="row">
        <label className="btn">Masked file<input type="file" className="sr" accept=".docx,.txt,.md,.csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <label className="btn">Token map<input type="file" className="sr" accept=".json" onChange={(e) => loadMap(e.target.files?.[0])} /></label>
        <span className="dim">{file?.name ?? 'no file'} · {map ? `${Object.keys(map).length} tokens` : 'no map'}</span>
        <span className="spacer" />
        <button disabled={!file || !map} onClick={go}><RotateCcw size={16} />Restore</button>
      </div>
      {msg && <div className="muted" role="status">{msg}</div>}
    </section>
  );
}
