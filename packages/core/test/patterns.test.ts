import { describe, expect, it } from 'vitest';
import { detectNames, detectPatterns, ibanValid, luhn } from '../src';

const found = (text: string) => detectPatterns(text).map((e) => [e.type, e.value]);

describe('patterns', () => {
  it('emails', () => expect(found('mail jordan.ellis@example.com now')).toEqual([['EMAIL', 'jordan.ellis@example.com']]));
  it('+1 phones', () => expect(found('call +1 (415) 555-0134 or +1-212-555-0199')).toEqual([
    ['PHONE', '+1 (415) 555-0134'], ['PHONE', '+1-212-555-0199'],
  ]));
  it('+971 phones', () => expect(found('UAE: +971 50 123 4567')).toEqual([['PHONE', '+971 50 123 4567']]));
  it('cards with Luhn', () => {
    expect(found('card 4111 1111 1111 1111')).toEqual([['ID', '4111 1111 1111 1111']]);
    expect(found('not a card 4111 1111 1111 1112')).toEqual([]);
    expect(luhn('4242424242424242')).toBe(true);
  });
  it('US SSN', () => {
    expect(found('SSN 123-45-6789')).toEqual([['ID', '123-45-6789']]);
    expect(found('bad 000-12-3456')).toEqual([]);
  });
  it('IBAN with checksum', () => {
    expect(found('pay GB82 WEST 1234 5698 7654 32 today')).toEqual([['ID', 'GB82 WEST 1234 5698 7654 32']]);
    expect(ibanValid('AE070331234567890123456')).toBe(true);
    expect(ibanValid('GB00WEST12345698765432')).toBe(false);
  });
  it('Emirates ID', () => expect(found('EID 784-1990-1234567-1')).toEqual([['ID', '784-1990-1234567-1']]));
  it('money', () => expect(found('salary $72,400, bonus AED 5,000 and 300 dollars')).toEqual([
    ['MONEY', '$72,400'], ['MONEY', 'AED 5,000'], ['MONEY', '300 dollars'],
  ]));
  it('employee IDs and passports', () => expect(found('ID EMP-48213, passport X4419027')).toEqual([
    ['ID', 'EMP-48213'], ['ID', 'X4419027'],
  ]));
  it('custom team terms, case-insensitive', () => {
    const e = detectPatterns('Status of project falcon and Project Falcon?', [{ term: 'Project Falcon', type: 'CODENAME' }]);
    expect(e.map((x) => [x.type, x.value, x.source])).toEqual([
      ['CODENAME', 'project falcon', 'custom'], ['CODENAME', 'Project Falcon', 'custom'],
    ]);
  });
});

describe('detectNames', () => {
  const names = (s: string) => detectNames(s).map((e) => e.value);
  it('catches the second name Nano missed', () =>
    expect(names('Draft a formal warning for Jordan Ellis (ID EMP-48213). His manager Priya Shah wants it fair.')).toEqual(['Jordan Ellis', 'Priya Shah']));
  it('strips greetings and titles', () => expect(names('Dear Jordan Ellis, Dr Ana Torres called.')).toEqual(['Jordan Ellis', 'Ana Torres']));
  it('ignores sentence starts and months', () => expect(names('He missed shifts. In March the Team met.')).toEqual([]));
});
