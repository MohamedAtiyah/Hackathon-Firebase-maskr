import { PRESET_PROFILES, t } from '@maskr/core';
import { getSettings, todayKey, type Settings, type StatusRes } from './msg';
import { SITES } from './sites';

const $ = (id: string) => document.getElementById(id)!;
const WEB_URL = import.meta.env.VITE_WEB_URL || 'http://localhost:5173/#/composer';
declare const __MASKR_BUILD__: string;
$('build').textContent = `Build ${__MASKR_BUILD__}`;
document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n!)));

async function save(s: Settings) { await chrome.storage.local.set({ settings: s }); }

async function render() {
  const s = await getSettings();
  const prot = $('protection') as HTMLInputElement;
  prot.checked = s.protection;
  prot.onchange = () => save({ ...s, protection: prot.checked }).then(render);

  $('sites').replaceChildren(...Object.entries(SITES).map(([host, cfg]) => {
    const l = document.createElement('label');
    const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: s.sites[host] !== false, disabled: !s.protection });
    cb.onchange = () => save({ ...s, sites: { ...s.sites, [host]: cb.checked } }).then(render);
    l.append(cb, `${cfg.label} · ${host}`);
    return l;
  }));

  const { profileId = '' } = await chrome.storage.sync.get('profileId');
  const sel = $('profile') as HTMLSelectElement;
  sel.replaceChildren(new Option('Team rules only', ''), ...PRESET_PROFILES.map((p) => new Option(`${p.name} (${p.trigger})`, p.id, false, p.id === profileId)));
  sel.onchange = () => chrome.storage.sync.set({ profileId: sel.value });
  const banner = PRESET_PROFILES.find((p) => p.id === profileId)?.banner;
  Object.assign($('banner'), { hidden: !banner, textContent: banner ?? '' });

  const stats = ((await chrome.storage.local.get(todayKey()))[todayKey()] ?? {}) as Record<string, number>;
  $('today').replaceChildren(...[
    [`${stats.masked ?? 0} masked`, ''], [`${stats.keptOnDevice ?? 0} on device`, 'ok'], [`${stats.sentCloud ?? 0} to cloud`, ''],
  ].map(([txt, cls]) => Object.assign(document.createElement('span'), { className: `pill ${cls}`, textContent: txt })));
}

async function renderStatus() {
  const st: StatusRes | { error: string } = await chrome.runtime.sendMessage({ kind: 'status' });
  if ('error' in st) { $('nano').textContent = st.error; return; }
  const nano = $('nano');
  nano.replaceChildren(Object.assign(document.createElement('div'), { className: st.nano === 'available' ? 'ok' : 'warn', textContent: t(`nano.${st.nano}`) }));
  if (st.nano === 'downloadable' || st.nano === 'downloading') {
    const btn = Object.assign(document.createElement('button'), { textContent: t('nano.download') });
    const bar = Object.assign(document.createElement('progress'), { max: 1, value: 0, hidden: true });
    btn.onclick = async () => {
      // Download needs a user gesture in a window context, so the popup starts it with the Prompt API directly.
      bar.hidden = false;
      const LM = (globalThis as any).LanguageModel;
      const s = await LM.create({ monitor: (m: any) => m.addEventListener('downloadprogress', (e: any) => (bar.value = e.loaded)) });
      s.destroy();
      renderStatus();
    };
    nano.append(btn, bar);
  }
  const defaults = ['Default policy', 'Remote Config defaults'].includes(st.policy.name);
  $('policy').textContent = (defaults ? 'Using defaults' : 'Team policy') + ` · ${st.policy.name} · threshold ${st.policy.risk_threshold}` +
    (st.syncedAt ? ` · ${t('popup.synced', { time: new Date(st.syncedAt).toLocaleTimeString() })}` : '');
  const user = $('user');
  if (st.user) user.textContent = st.user;
  else {
    const b = Object.assign(document.createElement('button'), { textContent: t('nav.signIn') });
    b.onclick = () => chrome.runtime.sendMessage({ kind: 'signIn' }).then(renderStatus);
    user.replaceChildren(b);
  }
}

$('clear').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) chrome.tabs.sendMessage(tab.id, { kind: 'clearVault' }).catch(() => {});
  ($('clear') as HTMLButtonElement).textContent = 'Vault cleared';
};
$('open').onclick = () => chrome.tabs.create({ url: WEB_URL });
render();
renderStatus();
