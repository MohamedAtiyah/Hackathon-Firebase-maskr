import { describe, expect, it } from 'vitest';
import { assertMasked, leaks, mask, restore, type Entity } from '../src';

const ent = (type: Entity['type'], value: string): Entity => ({ type, value, source: 'nano', enabled: true });

describe('mask / restore', () => {
  const text = 'Draft a warning for Jordan Ellis (ID EMP-48213). Jordan Ellis missed shifts. Jordan agreed. Priya Shah approves.';
  const entities = [ent('PERSON', 'Jordan'), ent('PERSON', 'Jordan Ellis'), ent('ID', 'EMP-48213'), ent('PERSON', 'Priya Shah')];

  it('same value always gets the same token, longest match first', () => {
    const { masked, vault } = mask(text, entities);
    expect(masked).toBe(
      'Draft a warning for [PERSON_1] (ID [ID_1]). [PERSON_1] missed shifts. [PERSON_2] agreed. [PERSON_3] approves.',
    );
    expect(vault).toEqual({ '[PERSON_1]': 'Jordan Ellis', '[ID_1]': 'EMP-48213', '[PERSON_2]': 'Jordan', '[PERSON_3]': 'Priya Shah' });
  });

  it('round-trips exactly', () => {
    const { masked, vault } = mask(text, entities);
    expect(restore(masked, vault)).toEqual({ text, count: 5 });
  });

  it('leaves unknown tokens alone and skips disabled entities', () => {
    const { masked, vault } = mask(text, [{ ...ent('PERSON', 'Priya Shah'), enabled: false }, ent('ID', 'EMP-48213')]);
    expect(masked).toContain('Priya Shah');
    expect(restore('see [PERSON_9] and [ID_1]', vault).text).toBe('see [PERSON_9] and EMP-48213');
  });

  it('continues numbering from an existing vault', () => {
    const first = mask('Jordan Ellis called', [ent('PERSON', 'Jordan Ellis')]);
    const second = mask('Priya Shah and Jordan Ellis', [ent('PERSON', 'Priya Shah'), ent('PERSON', 'Jordan Ellis')], first.vault);
    expect(second.masked).toBe('[PERSON_2] and [PERSON_1]');
    expect(second.vault).toEqual({ '[PERSON_1]': 'Jordan Ellis', '[PERSON_2]': 'Priya Shah' });
  });

  it('assertMasked throws if a value survived', () => {
    expect(() => assertMasked('hi Jordan', [ent('PERSON', 'Jordan')])).toThrow();
    expect(() => assertMasked('hi [PERSON_1]', [ent('PERSON', 'Jordan')])).not.toThrow();
  });
});

describe('leaks', () => {
  const HR = 'Draft a warning for Jordan Ellis (ID EMP-48213, salary $72,400). His manager Priya Shah agrees.';
  it('finds raw values, including names no review item covered', () => {
    expect(leaks(HR, []).map((e) => e.value)).toEqual(['EMP-48213', '$72,400', 'Jordan Ellis', 'Priya Shah']);
  });
  it('a fully masked text is clean, even when the prompt was pasted twice (ChatGPT draft restore)', () => {
    const items = [ent('PERSON', 'Jordan Ellis'), ent('PERSON', 'Priya Shah'), ent('ID', 'EMP-48213'), ent('MONEY', '$72,400')];
    const { masked, vault } = mask(`${HR}\n${HR}`, items);
    expect(masked.match(/\[PERSON_1\]/g)).toHaveLength(2);
    expect(Object.keys(vault)).toHaveLength(4);
    expect(leaks(masked, items)).toEqual([]);
  });
  it('items the user unticked are allowed through', () => {
    expect(leaks('salary $72,400', [{ ...ent('MONEY', '$72,400'), enabled: false }])).toEqual([]);
  });
});
