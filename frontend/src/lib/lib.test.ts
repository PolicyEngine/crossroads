import { afterEach, describe, expect, it, vi } from 'vitest';
import { Household, US_STATES } from '@/types';
import { decodeScenario, encodeScenario, readScenario, scenarioQuery } from '@/lib/share';
import { TAX_YEARS } from '@/lib/states';
import { getAvailableEvents } from '@/lib/events';
import { coverageName, formatChange, noPremiumCoverage } from '@/lib/format';
import { backendUrl } from '@/lib/backend';
import { claimMonth, monthsOut } from '@/components/ChangeWizard';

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

describe('deep links', () => {
  const LA_HOUSEHOLD: Household = { ...HOUSEHOLD, county: 'LOS_ANGELES_COUNTY_CA', zipCode: '91001' };

  it('spells out the household and changes', () => {
    const query = scenarioQuery(LA_HOUSEHOLD, [
      { type: 'losing_employment', params: { who: 'you', weeksOut: 26, quarterlyWages: [15000, 15000, 15000, 15000] } },
    ]);
    expect(query).toBe(
      '?state=CA&county=LOS_ANGELES_COUNTY_CA&zip=91001&year=2026&filing=married_jointly&age=35&income=60000' +
        '&spouse_age=33&spouse_income=30000&children=4,9&esi=you&change=losing_employment' +
        '&losing_employment.who=you&losing_employment.weeksOut=26' +
        '&losing_employment.quarterlyWages=15000,15000,15000,15000',
    );
  });

  it('round-trips a household and several changes', () => {
    const events = [
      { type: 'losing_employment' as const, params: { who: 'spouse', weeksOut: 26, claimMonth: 12 } },
      { type: 'losing_esi' as const, params: {} },
      {
        type: 'getting_married' as const,
        params: { spouseAge: 40, spouseIncome: 0, spouseHasESI: true, spouseChildAges: [7] },
      },
      {
        type: 'moving_states' as const,
        params: { newState: 'TX', newCounty: 'HARRIS_COUNTY_TX' },
      },
    ];
    expect(readScenario(scenarioQuery(LA_HOUSEHOLD, events))).toEqual({ household: LA_HOUSEHOLD, events });
    const single: Household = { ...HOUSEHOLD, filingStatus: 'single', spouseIncome: 0, spouseAge: 30, childAges: [] };
    expect(readScenario(scenarioQuery(single, []))).toEqual({ household: single, events: [] });
  });

  it('carries employer plan premiums and the choice to join a spouse’s plan', () => {
    const household: Household = { ...LA_HOUSEHOLD, spouseHasESI: true, esiPremium: 150, spouseEsiPremium: 420 };
    const events = [
      {
        type: 'getting_married' as const,
        params: { spouseAge: 30, spouseIncome: 50000, spouseHasESI: true, joinSpousePlan: true, spouseEsiPremium: 600, spouseChildAges: [] },
      },
    ];
    const query = scenarioQuery(household, events);
    expect(query).toContain('&esi=both&esi_premium=150&spouse_esi_premium=420&');
    expect(query).toContain('&getting_married.joinSpousePlan=true&getting_married.spouseEsiPremium=600');
    expect(readScenario(query)).toEqual({ household, events });
    // A premium without the plan it pays for is dropped.
    expect(readScenario('?state=CA&income=1&esi_premium=150')?.household.esiPremium).toBeUndefined();
  });

  it('carries a pregnancy, the bronze plan and who gives birth', () => {
    const household: Household = { ...LA_HOUSEHOLD, pregnant: 'spouse', marketplacePlan: 'bronze' };
    const events = [
      { type: 'having_baby' as const, params: { numBabies: 2, birthParent: 'spouse' } },
      { type: 'pregnancy' as const, params: { who: 'you' } },
    ];
    const query = scenarioQuery(household, events);
    expect(query).toContain('&pregnant=spouse&plan=bronze&change=having_baby');
    expect(readScenario(query)).toEqual({ household, events });
    // A spouse's pregnancy needs a spouse; silver, the default, isn't written.
    const single = readScenario('?state=TX&filing=single&pregnant=spouse&plan=silver')?.household;
    expect(single?.pregnant).toBeUndefined();
    expect(single?.marketplacePlan).toBeUndefined();
    expect(scenarioQuery({ ...HOUSEHOLD, marketplacePlan: 'silver' }, [])).not.toContain('plan=');
  });

  it('offers becoming pregnant or no longer pregnant, not both', () => {
    const types = (h: Household) => getAvailableEvents(h).map((e) => e.type);
    expect(types(HOUSEHOLD)).toContain('pregnancy');
    expect(types(HOUSEHOLD)).not.toContain('ending_pregnancy');
    expect(types({ ...HOUSEHOLD, pregnant: 'you' })).toContain('ending_pregnancy');
    expect(types({ ...HOUSEHOLD, pregnant: 'you' })).not.toContain('pregnancy');
  });

  it('carries children off the plan, a new job and start months', () => {
    const household: Household = { ...LA_HOUSEHOLD, childrenOnPlan: false, esiFamilyPremium: 400 };
    const events = [
      { type: 'changing_income' as const, params: { newIncome: 70000, newSpouseIncome: 30000, startMonth: 10 } },
      {
        type: 'new_job' as const,
        params: { who: 'spouse', newIncome: 45000, startMonth: 7, hasESI: true, esiPremium: 250, spouseJoins: false, familyPremium: 600 },
      },
    ];
    const query = scenarioQuery(household, events);
    expect(query).toContain('&esi_family_premium=400&children_on_plan=no');
    expect(query).toContain('&new_job.startMonth=7&new_job.hasESI=true');
    expect(readScenario(query)).toEqual({ household, events });
    // children_on_plan needs children and a plan.
    expect(readScenario('?state=CA&children_on_plan=no&children=4')?.household.childrenOnPlan).toBeUndefined();
    const single: Household = { ...HOUSEHOLD, filingStatus: 'single', spouseAge: 30, spouseIncome: 0, childAges: [], hasESI: true };
    const marriage = [
      { type: 'getting_married' as const, params: { spouseAge: 30, spouseIncome: 0, spouseHasESI: false, familyPremium: 250, spouseChildAges: [] } },
    ];
    expect(readScenario(scenarioQuery(single, marriage))).toEqual({ household: single, events: marriage });
  });

  it('carries whose job a shared plan comes through, the family premium and COBRA', () => {
    const shared: Household = { ...LA_HOUSEHOLD, spouseHasESI: true, sharedPlan: 'spouse', spouseEsiPremium: 500 };
    const query = scenarioQuery(shared, []);
    expect(query).toContain('&esi=both&esi_plan=spouse&spouse_esi_premium=500');
    expect(readScenario(query)).toEqual({ household: shared, events: [] });
    const offered: Household = { ...LA_HOUSEHOLD, esiPremium: 200, esiFamilyPremium: 450 };
    const events = [
      { type: 'losing_employment' as const, params: { who: 'you', weeksOut: 26, cobra: true, cobraPremium: 1400 } },
      {
        type: 'getting_married' as const,
        params: { spouseAge: 30, spouseIncome: 0, spouseHasESI: true, joinSpousePlan: false, spouseFamilyPremium: 700, spouseChildAges: [] },
      },
    ];
    expect(readScenario(scenarioQuery(offered, events))).toEqual({ household: offered, events });
    // esi_plan needs both spouses covered.
    expect(readScenario('?state=CA&filing=married_jointly&esi=you&esi_plan=spouse')?.household.sharedPlan).toBeUndefined();
  });

  it('reads a hand-written link, with defaults for what it leaves out', () => {
    const scenario = readScenario('?state=tx&county=harris_county_tx&income=40000&change=losing_employment&losing_employment.weeksOut=39&losing_employment.bogus=1');
    expect(scenario?.household).toMatchObject({
      state: 'TX', county: 'HARRIS_COUNTY_TX', year: 2026, filingStatus: 'single', age: 30, income: 40000,
      childAges: [], hasESI: false,
    });
    expect(scenario?.events).toEqual([{ type: 'losing_employment', params: { weeksOut: 39 } }]);
  });

  it('ignores links without a known state and unknown changes', () => {
    expect(readScenario('')).toBeNull();
    expect(readScenario('?state=ZZ&income=1')).toBeNull();
    expect(readScenario('?state=CA&change=winning_lottery')?.events).toEqual([]);
  });

  it('still opens ?s= links', () => {
    const events = [{ type: 'losing_esi' as const, params: {} }];
    expect(readScenario(`?s=${encodeURIComponent(encodeScenario(HOUSEHOLD, events))}`)).toEqual({
      household: HOUSEHOLD,
      events,
    });
    const single = btoa(JSON.stringify({ h: { state: 'TX', income: 40000 }, e: 'having_baby', p: { numBabies: 2 } }));
    expect(readScenario(`?s=${single}`)?.events).toEqual([{ type: 'having_baby', params: { numBabies: 2 } }]);
    expect(decodeScenario('not base64!')).toBeNull();
  });

  it("opens ?s= links whose '+' arrived as a space", () => {
    // In ASCII JSON, base64 '+' comes from a '~' at every third byte; one of
    // three lengths of '~' puts it there.
    const withPlus = [1, 2, 3]
      .map((n) => [{ type: 'having_baby' as const, params: { note: '~'.repeat(n) } }])
      .find((events) => encodeScenario(HOUSEHOLD, events).includes('+'));
    expect(withPlus).toBeDefined();
    const encoded = encodeScenario(HOUSEHOLD, withPlus!);
    expect(decodeScenario(encoded.replace(/\+/g, ' '))?.events).toEqual(withPlus);
  });
});

describe('tax years', () => {
  it('offers 2025 to 2027', () => {
    expect(TAX_YEARS).toEqual([2025, 2026, 2027]);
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

  it('offers losing employment in every state', () => {
    for (const { code } of US_STATES) {
      const event = getAvailableEvents({ ...HOUSEHOLD, state: code }).find((e) => e.type === 'losing_employment');
      expect(event?.unavailable, code).toBeUndefined();
    }
  });

  it('marks losing employment unavailable before 2026', () => {
    const earlier = getAvailableEvents({ ...HOUSEHOLD, year: 2025 }).find((e) => e.type === 'losing_employment');
    expect(earlier?.unavailable).toBe('Unemployment insurance is modeled for the 2026 and 2027 tax years only');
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
    expect(coverageName('coverage_gap', 'TX')).toBe('Coverage gap');
    expect(coverageName('cobra', 'TX')).toBe('COBRA');
    expect(coverageName('none', 'TX')).toBe('No coverage');
    expect(noPremiumCoverage('MN')).toBe('Medicaid, CHIP or MinnesotaCare');
    expect(noPremiumCoverage('TX')).toBe('Medicaid or CHIP');
  });

  it('signs changes without a negative zero', () => {
    expect(formatChange(-10673.96)).toBe('−$10,674');
    expect(formatChange(-0.2)).toBe('+$0');
    expect(formatChange(3436.8)).toBe('+$3,437');
  });

  it('files claims in the current month of the rules year, else December', () => {
    expect(claimMonth(2026, new Date(2026, 3, 15))).toBe(4);
    expect(claimMonth(2026, new Date(2027, 0, 2))).toBe(12);
  });

  it('counts weeks out of work as the model’s whole months', () => {
    expect([1, 2, 3, 13, 26, 39, 52].map(monthsOut)).toEqual([0, 0, 1, 3, 6, 9, 12]);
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

describe('analytics', () => {
  it('gives every form an action without the address query', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const dir = join(__dirname, '..', 'components');
    const tags = readdirSync(dir)
      .filter((f) => f.endsWith('.tsx'))
      .flatMap((f) => readFileSync(join(dir, f), 'utf8').match(/<form[\s>][^>]*>/g) ?? []);
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(tag).toContain('action={FORM_ACTION}');
  });
});
