import { afterEach, describe, expect, it, vi } from 'vitest';
import { Household } from '@/types';
import { decodeScenario, encodeScenario, scenarioQuery } from '@/lib/share';
import { getAvailableEvents } from '@/lib/events';
import { citation, coverageName, formatChange, noPremiumCoverage } from '@/lib/format';
import { backendUrl } from '@/lib/backend';
import { claimMonth } from '@/components/ChangeWizard';

const HOUSEHOLD: Household = {
  state: 'CA',
  filingStatus: 'married_jointly',
  income: 60000,
  spouseIncome: 30000,
  spouseAge: 33,
  childAges: [4, 9],
  age: 35,
  hasESI: true,
  spouseHasESI: false,
  year: 2026,
};

describe('share links', () => {
  it('round-trips a household and several changes', () => {
    const events = [
      { type: 'losing_employment' as const, params: { who: 'you', weeksOut: 26 } },
      { type: 'losing_esi' as const, params: {} },
    ];
    expect(decodeScenario(encodeScenario(HOUSEHOLD, events))).toEqual({ household: HOUSEHOLD, events });
  });

  it('opens links made before multi-change links', () => {
    const legacy = btoa(JSON.stringify({ h: { state: 'TX', income: 40000 }, e: 'having_baby', p: { numBabies: 2 } }));
    const decoded = decodeScenario(legacy);
    expect(decoded?.household.state).toBe('TX');
    expect(decoded?.household.year).toBe(2026);
    expect(decoded?.events).toEqual([{ type: 'having_baby', params: { numBabies: 2 } }]);
  });

  it("survives a '+' read back as a space", () => {
    // In ASCII JSON, base64 '+' comes from a '~' at every third byte; one of
    // three lengths of '~' puts it there.
    const encodings = [1, 2, 3].map((n) => ({
      events: [{ type: 'having_baby' as const, params: { note: '~'.repeat(n) } }],
    }));
    const withPlus = encodings.find((e) => encodeScenario(HOUSEHOLD, e.events).includes('+'));
    expect(withPlus).toBeDefined();
    const encoded = encodeScenario(HOUSEHOLD, withPlus!.events);
    expect(decodeScenario(encoded.replace(/\+/g, ' '))?.events).toEqual(withPlus!.events);
    const query = scenarioQuery(HOUSEHOLD, withPlus!.events);
    expect(new URLSearchParams(query).get('s')).toBe(encoded);
  });

  it('ignores unreadable links and unknown changes', () => {
    expect(decodeScenario('not base64!')).toBeNull();
    expect(decodeScenario(btoa(JSON.stringify({ v: 2, h: HOUSEHOLD, ev: [{ t: 'winning_lottery' }] })))).toBeNull();
  });
});

describe('available changes', () => {
  const types = (h: Household) => getAvailableEvents(h).map((e) => e.type);

  it('offers losing employment to earners and losing coverage to the covered', () => {
    expect(types(HOUSEHOLD)).toEqual(
      expect.arrayContaining(['changing_income', 'losing_employment', 'losing_esi', 'divorce']),
    );
    expect(types(HOUSEHOLD)).not.toContain('getting_married');
    const single = { ...HOUSEHOLD, filingStatus: 'single' as const, income: 0, hasESI: false };
    expect(types(single)).not.toContain('losing_employment');
    expect(types(single)).not.toContain('losing_esi');
  });

  it('marks losing employment unavailable where UI is not modeled', () => {
    const montana = getAvailableEvents({ ...HOUSEHOLD, state: 'MT' }).find((e) => e.type === 'losing_employment');
    expect(montana?.unavailable).toBe('Unemployment insurance for Montana is not modeled yet');
    const california = getAvailableEvents(HOUSEHOLD).find((e) => e.type === 'losing_employment');
    expect(california?.unavailable).toBeUndefined();
  });

  it('marks losing employment unavailable before 2026', () => {
    const earlier = getAvailableEvents({ ...HOUSEHOLD, year: 2025 }).find((e) => e.type === 'losing_employment');
    expect(earlier?.unavailable).toBe('Unemployment insurance is modeled for the 2026 tax year only');
  });

  it('describes changing income as an income change only', () => {
    expect(getAvailableEvents(HOUSEHOLD).find((e) => e.type === 'changing_income')?.description).toBe(
      'A raise or a pay cut',
    );
  });
});

describe('formatting', () => {
  it('names coverage, including Basic Health Programs', () => {
    expect(coverageName('employer', 'CA')).toBe('Employer plan');
    expect(coverageName('basic_health_program', 'NY')).toBe('Essential Plan');
    expect(noPremiumCoverage('MN')).toBe('Medicaid, CHIP or MinnesotaCare');
    expect(noPremiumCoverage('TX')).toBe('Medicaid or CHIP');
  });

  it('signs changes without a negative zero', () => {
    expect(formatChange(-10673.96)).toBe('−$10,674');
    expect(formatChange(-0.2)).toBe('+$0');
    expect(formatChange(3436.8)).toBe('+$3,437');
  });

  it('cites the model version and rules year', () => {
    const text = citation({ url: 'https://x.test/?s=1', version: '2.212.0', year: 2026, accessed: new Date(2026, 11, 10) });
    expect(text).toBe(
      'PolicyEngine, "Crossroads" (policyengine-us 2.212.0, 2026 rules), accessed December 10, 2026, https://x.test/?s=1.',
    );
  });

  it('files claims in the current month of the rules year, else December', () => {
    expect(claimMonth(2026, new Date(2026, 3, 15))).toBe(4);
    expect(claimMonth(2026, new Date(2027, 0, 2))).toBe(12);
  });
});

describe('backend URL', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('uses the Modal app routes when CROSSROADS_API_URL is set', () => {
    vi.stubEnv('CROSSROADS_API_URL', 'https://example--crossroads-api-crossroadsapi-web.modal.run/');
    expect(backendUrl('simulate')).toBe('https://example--crossroads-api-crossroadsapi-web.modal.run/simulate');
    expect(backendUrl('cliff')).toBe('https://example--crossroads-api-crossroadsapi-web.modal.run/cliff');
  });

  it('keeps the earlier BACKEND_URL forms working', () => {
    vi.stubEnv('CROSSROADS_API_URL', '');
    vi.stubEnv('BACKEND_URL', 'https://someone--crossroads-api-simulate.modal.run');
    expect(backendUrl('cliff')).toBe('https://someone--crossroads-api-cliff.modal.run');
    vi.stubEnv('BACKEND_URL', 'https://api.example.org');
    expect(backendUrl('simulate')).toBe('https://api.example.org/api/simulate');
  });
});
