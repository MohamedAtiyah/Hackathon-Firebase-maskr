import { TOKEN_RE, type EntityType, type Vault } from '@maskr/core';
import { MessageSquareLock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { syncSession } from './fb';
import { lastProfile, newId, putSession, saveVault, titleOf, type Session } from './store';
import { PageHead } from './ui';

/** What the extension hands over (see apps/extension/src/msg.ts). Masked text and the vault only. */
interface Handoff { masked: string; reply?: string; vault: Vault; site: string; risk: number; sent: boolean; profileId: string | null }

/** Turns a hand-off into a composer session: masked text in IndexedDB, real values in this tab's vault. */
export function toSession(h: Handoff): Session {
  const tokens = [...new Set([...h.masked.matchAll(TOKEN_RE)].map((m) => m[0]))].filter((tok) => tok in h.vault);
  const counts: Session['counts'] = {};
  for (const tok of tokens) { const ty = tok.slice(1).split('_')[0] as EntityType; counts[ty] = (counts[ty] ?? 0) + 1; }
  const at = Date.now();
  return {
    id: newId(), kind: 'composer', createdAt: at, title: titleOf(h.masked), profileId: h.profileId ?? lastProfile(),
    route: 'cloud', risk: h.risk, model: `${h.site} (via extension)`, counts, masked: tokens.length, left: 0, forced: false,
    unmaskedSent: h.sent ? Object.values(h.vault).filter((v) => h.masked.includes(v)).length : 0,
    maskedPrompt: h.masked, maskedReply: h.reply,
    timeline: [
      { step: 'detected', at }, { step: 'reviewed', at },
      ...(h.sent ? [{ step: 'sent' as const, at }] : []), ...(h.reply ? [{ step: 'replied' as const, at }] : []),
    ],
  };
}

export function Import({ hid }: { hid: string }) {
  const [msg, setMsg] = useState('Receiving from the extension…');
  useEffect(() => {
    let tries = 0;
    const on = (e: MessageEvent) => {
      if (e.source !== window || e.data?.maskr !== 'handoff' || e.data.id !== hid) return;
      clearInterval(ask);
      const h = e.data.data as Handoff | { error: string };
      if (!h || 'error' in h) return setMsg('Nothing to import: this link was already used, or it came from another browser.');
      const s = toSession(h);
      saveVault(s.id, h.vault); putSession(s); syncSession(s);
      location.replace(`#/composer/${s.id}`);
    };
    addEventListener('message', on);
    // The bridge content script may load after this page, so ask a few times.
    const ask = setInterval(() => {
      if (++tries > 20) { clearInterval(ask); setMsg('The Maskr extension did not answer. Is it installed and reloaded?'); return; }
      postMessage({ maskr: 'want', id: hid }, location.origin);
    }, 250);
    return () => { clearInterval(ask); removeEventListener('message', on); };
  }, [hid]);
  return <div className="page"><PageHead icon={<MessageSquareLock size={20} />} title="Open from the extension" /><p className="muted" role="status">{msg}</p></div>;
}
