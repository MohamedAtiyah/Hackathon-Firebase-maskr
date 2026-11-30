import { describe, expect, it, vi } from 'vitest';
import { analyze, decideRoute, DEFAULT_POLICY, parseDetection, run, statsDelta, type Engine } from '../src';

const HR = 'Draft a formal warning for Jordan Ellis (ID EMP-48213, salary $72,400). Email jordan@example.com.';

function fakeEngine(status: Awaited<ReturnType<Engine['nanoStatus']>>, risk = 40): Engine {
  return {
    nanoStatus: vi.fn(async () => status),
    detect: vi.fn(async (text) => parseDetection(JSON.stringify({ entities: [{ type: 'PERSON', value: 'Jordan Ellis' }], risk, reason: 'r' }), text, DEFAULT_POLICY.entity_types_enabled)),
    answerOnDevice: vi.fn(async () => ({ text: 'local answer', source: 'ON_DEVICE' as const })),
    answerCloud: vi.fn(async (masked: string) => ({ text: `Dear [PERSON_1], re ${masked.includes('[ID_1]') ? '[ID_1]' : ''}`, source: 'IN_CLOUD' as const })),
  };
}

describe('router', () => {
  it('above threshold → device; at or below → cloud', () => {
    expect(decideRoute(71, 70).route).toBe('device');
    expect(decideRoute(70, 70).route).toBe('cloud');
    expect(decideRoute(10, 70, 'device').route).toBe('device');
  });

  it('high Nano risk routes on-device only and never calls the cloud', async () => {
    const engine = fakeEngine('available', 90);
    const a = await analyze(HR, DEFAULT_POLICY, engine);
    const r = await run(HR, a, a.entities, DEFAULT_POLICY, 'auto', engine);
    expect(r.decision.route).toBe('device');
    expect(engine.answerOnDevice).toHaveBeenCalledWith(HR);
    expect(engine.answerCloud).not.toHaveBeenCalled();
  });

  it('when Nano is unavailable, the cloud only ever gets masked text', async () => {
    const engine = fakeEngine('unavailable');
    const a = await analyze(HR, DEFAULT_POLICY, engine);
    expect(a.detector).toBe('patterns');
    expect(engine.detect).not.toHaveBeenCalled();
    // Patterns can't find names, so the user adds one in the review step.
    const entities = [...a.entities, { type: 'PERSON' as const, value: 'Jordan Ellis', source: 'manual' as const, enabled: true }];
    const r = await run(HR, a, entities, DEFAULT_POLICY, 'cloud', engine);
    const sent = (engine.answerCloud as any).mock.calls[0][0] as string;
    for (const v of ['Jordan Ellis', 'EMP-48213', '$72,400', 'jordan@example.com']) expect(sent).not.toContain(v);
    expect(r.parts.map((p) => p.text).join('')).toBe('Dear Jordan Ellis, re EMP-48213');
    expect(r.restoredCount).toBe(2);
  });

  it('device route with no Nano refuses instead of falling back to the cloud', async () => {
    const engine = fakeEngine('unavailable');
    const a = await analyze(HR, DEFAULT_POLICY, engine);
    const r = await run(HR, a, a.entities, DEFAULT_POLICY, 'device', engine);
    expect(r.error).toBe('nano_unavailable');
    expect(engine.answerCloud).not.toHaveBeenCalled();
  });

  it('Nano failure falls back to patterns without throwing', async () => {
    const engine = fakeEngine('available');
    engine.detect = vi.fn(async () => { throw new Error('boom'); });
    const a = await analyze(HR, DEFAULT_POLICY, engine);
    expect(a.detector).toBe('patterns');
    expect(a.entities.map((e) => e.value)).toContain('EMP-48213');
  });

  it('parseDetection drops hallucinated values and clamps risk', () => {
    const d = parseDetection('{"entities":[{"type":"PERSON","value":"Ana Torres"},{"type":"PERSON","value":"Bob"}],"risk":140,"reason":"x"}', 'Ana Torres left', DEFAULT_POLICY.entity_types_enabled);
    expect(d.entities.map((e) => e.value)).toEqual(['Ana Torres']);
    expect(d.risk).toBe(100);
  });

  it('stats carry counts only', () => {
    const delta = statsDelta([{ type: 'PERSON', value: 'Jordan', source: 'nano', enabled: true }], 'cloud');
    expect(delta).toEqual({ prompts: 1, sentCloud: 1, masked: 1, PERSON: 1 });
    expect(Object.values(delta).every((v) => typeof v === 'number')).toBe(true);
  });
});

describe('already-masked text', () => {
  it('placeholders are never detected as private items, even if Nano says so', async () => {
    const engine = fakeEngine('available');
    engine.detect = vi.fn(async () => ({
      entities: ['PERSON_1', '[ID_1]', '[PERSON_2'].map((value) => ({ type: 'PERSON' as const, value, source: 'nano' as const, enabled: true })),
      risk: 10, reason: '',
    }));
    const a = await analyze('Warn [PERSON_1] (ID [ID_1]); manager [PERSON_2] agrees.', DEFAULT_POLICY, engine);
    expect(a.entities).toEqual([]);
  });
});
