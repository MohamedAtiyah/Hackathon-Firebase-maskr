import { describe, expect, it } from 'vitest';
import {
  applyProfile, DEFAULT_POLICY, decideRoute, docxText, isForced, mask, parseTrigger, PRESET_PROFILES, replaceInDocxXml, restore,
  type Entity, type Policy,
} from '../src';

const hr = PRESET_PROFILES.find((p) => p.id === 'hr')!;
const pm = PRESET_PROFILES.find((p) => p.id === 'pm')!;

describe('profiles', () => {
  it('stricter wins: lower threshold, union of types and terms, team types never dropped', () => {
    const team: Policy = { ...DEFAULT_POLICY, risk_threshold: 40, entity_types_enabled: ['EMAIL'], custom_terms: [{ term: 'Orion', type: 'CODENAME' }] };
    const p = applyProfile(team, pm);
    expect(p.risk_threshold).toBe(40);
    expect(p.entity_types_enabled).toEqual(expect.arrayContaining(['EMAIL', 'CODENAME', 'PERSON']));
    expect(p.custom_terms.map((c) => c.term)).toEqual(['Orion', 'Project Falcon']);
    expect(applyProfile(DEFAULT_POLICY, hr).risk_threshold).toBe(50);
  });

  it('HR forces health and IDs on device, even if the user unticked them', () => {
    const policy = applyProfile(DEFAULT_POLICY, hr);
    const es: Entity[] = [{ type: 'HEALTH', value: 'knee surgery', source: 'pattern', enabled: false }];
    expect(isForced(es, policy)).toBe(true);
    expect(decideRoute(10, policy.risk_threshold, 'cloud', isForced(es, policy))).toEqual({ route: 'device', reason: 'forced' });
    expect(isForced(es, DEFAULT_POLICY)).toBe(false);
  });

  it('triggers switch profile and are stripped', () => {
    expect(parseTrigger('/pm Plan Project Falcon')).toMatchObject({ profile: { id: 'pm' }, text: 'Plan Project Falcon' });
    expect(parseTrigger('use HR rules: warn Jordan')).toMatchObject({ profile: { id: 'hr' }, text: 'warn Jordan' });
    expect(parseTrigger('/pmx hi')).toMatchObject({ profile: null, text: '/pmx hi' });
    expect(parseTrigger('see /hr later').profile).toBeNull();
  });
});

describe('docx', () => {
  const xml = '<w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Dear Jor</w:t></w:r><w:r><w:t>dan Ellis &amp; team</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t xml:space="preserve">ID EMP-48213</w:t></w:r></w:p></w:body>';

  it('masks values split across runs, keeps run formatting, and restores', () => {
    const es: Entity[] = [
      { type: 'PERSON', value: 'Jordan Ellis', source: 'nano', enabled: true },
      { type: 'ID', value: 'EMP-48213', source: 'pattern', enabled: true },
    ];
    const text = docxText(xml);
    expect(text).toBe('Dear Jordan Ellis & team\nID EMP-48213');
    const { vault } = mask(text, es);
    const masked = replaceInDocxXml(xml, Object.fromEntries(Object.entries(vault).map(([t, v]) => [v, t])));
    expect(masked).toContain('<w:b/></w:rPr><w:t xml:space="preserve">Dear [PERSON_1]</w:t>');
    expect(docxText(masked)).toBe('Dear [PERSON_1] &amp; team'.replace('&amp;', '&') + '\nID [ID_1]');
    expect(masked).not.toMatch(/Jor|48213/);
    expect(docxText(replaceInDocxXml(masked, vault))).toBe(text);
  });

  it('restore leaves unknown tokens visible', () => {
    expect(restore('Hi [PERSON_1] and [PERSON_9]', { '[PERSON_1]': 'Jordan' })).toEqual({ text: 'Hi Jordan and [PERSON_9]', count: 1 });
  });
});
