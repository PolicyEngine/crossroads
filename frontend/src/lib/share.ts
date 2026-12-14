import { Household, LifeEventType, LIFE_EVENTS, SelectedEvent, US_STATES } from '@/types';
import { DEFAULT_YEAR } from '@/lib/states';

// Deep links spell out the household and the ordered changes, so a link can
// be read, cited and edited by hand:
//
//   ?state=CA&county=LOS_ANGELES_COUNTY_CA&year=2026&filing=single&age=50
//    &income=40000&change=losing_employment&losing_employment.weeksOut=39
//
// Married households add spouse_age and spouse_income; children=4,9 lists
// child ages; esi=you|spouse|both marks employer coverage; pregnant=you|spouse
// marks a pregnancy; plan=bronze picks the bronze marketplace plan. Each change is a
// change=<type> entry, in order, and its settings are <type>.<setting>. A
// link with a household and no change opens the change step.
//
// Links made before these held base64 JSON in ?s=; they still open.

const EVENT_TYPES = new Set<string>(LIFE_EVENTS.map((e) => e.type));
const FILING_STATUSES: Household['filingStatus'][] = [
  'single',
  'married_jointly',
  'married_separately',
  'head_of_household',
];

type ParamType = 'number' | 'numbers' | 'boolean' | 'string';

// The change settings a link carries, by name, and how to read them back.
const PARAM_TYPES: Record<string, ParamType> = {
  numBabies: 'number',
  birthParent: 'string',
  spouseAge: 'number',
  spouseIncome: 'number',
  spouseHasESI: 'boolean',
  spouseEsiPremium: 'number',
  joinSpousePlan: 'boolean',
  spouseFamilyPremium: 'number',
  spouseChildAges: 'numbers',
  childrenKeeping: 'number',
  newState: 'string',
  newCounty: 'string',
  newZipCode: 'string',
  newIncome: 'number',
  newSpouseIncome: 'number',
  who: 'string',
  weeksOut: 'number',
  claimMonth: 'number',
  quarterlyWages: 'numbers',
  partTimeWeeklyEarnings: 'number',
  cobra: 'boolean',
  cobraPremium: 'number',
  weeksWorked: 'number',
  hoursPerWeek: 'number',
  startMonth: 'number',
  hasESI: 'boolean',
  esiPremium: 'number',
  spouseJoins: 'boolean',
  familyPremium: 'number',
};

const isMarried = (status: Household['filingStatus']) =>
  status === 'married_jointly' || status === 'married_separately';

// Commas are safe in a query string; leaving them unescaped keeps lists readable.
const encode = (value: string) => encodeURIComponent(value).replace(/%2C/gi, ',');

/** The address query for a household and its changes. */
export function scenarioQuery(household: Household, events: SelectedEvent[]): string {
  const pairs: [string, string][] = [['state', household.state]];
  if (household.county) pairs.push(['county', household.county]);
  if (household.zipCode) pairs.push(['zip', household.zipCode]);
  pairs.push(
    ['year', String(household.year)],
    ['filing', household.filingStatus],
    ['age', String(household.age)],
    ['income', String(household.income)],
  );
  const married = isMarried(household.filingStatus);
  if (married) {
    pairs.push(['spouse_age', String(household.spouseAge)], ['spouse_income', String(household.spouseIncome)]);
  }
  if (household.childAges.length > 0) pairs.push(['children', household.childAges.join(',')]);
  const spouseESI = married && household.spouseHasESI;
  const esi = household.hasESI ? (spouseESI ? 'both' : 'you') : spouseESI ? 'spouse' : null;
  if (esi) pairs.push(['esi', esi]);
  if (esi === 'both' && household.sharedPlan) pairs.push(['esi_plan', household.sharedPlan]);
  const optional: [string, number | undefined, boolean][] = [
    ['esi_premium', household.esiPremium, household.hasESI],
    ['spouse_esi_premium', household.spouseEsiPremium, spouseESI],
    ['esi_family_premium', household.esiFamilyPremium, household.hasESI],
    ['spouse_esi_family_premium', household.spouseEsiFamilyPremium, spouseESI],
  ];
  for (const [key, value, covered] of optional) if (covered && value) pairs.push([key, String(value)]);
  if (household.childrenOnPlan === false && household.childAges.length > 0 && (household.hasESI || spouseESI)) {
    pairs.push(['children_on_plan', 'no']);
  }
  if (household.pregnant === 'you' || (household.pregnant === 'spouse' && married)) {
    pairs.push(['pregnant', household.pregnant]);
  }
  if (household.marketplacePlan === 'bronze') pairs.push(['plan', 'bronze']);
  for (const event of events) {
    pairs.push(['change', event.type]);
    for (const [name, value] of Object.entries(event.params)) {
      if (!(name in PARAM_TYPES) || value === undefined || value === null) continue;
      pairs.push([`${event.type}.${name}`, Array.isArray(value) ? value.join(',') : String(value)]);
    }
  }
  return '?' + pairs.map(([k, v]) => `${encode(k)}=${encode(v)}`).join('&');
}

const numbers = (text: string | null): number[] =>
  text ? text.split(',').filter((v) => v.trim() !== '').map(Number).filter(Number.isFinite) : [];

function readParam(type: ParamType, text: string): unknown {
  switch (type) {
    case 'number': {
      const n = Number(text);
      return text.trim() !== '' && Number.isFinite(n) ? n : undefined;
    }
    case 'numbers':
      return numbers(text);
    case 'boolean':
      return text === 'true';
    default:
      return text;
  }
}

function paramsFor(query: URLSearchParams, type: string): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  const prefix = `${type}.`;
  query.forEach((text, key) => {
    if (!key.startsWith(prefix)) return;
    const name = key.slice(prefix.length);
    const paramType = PARAM_TYPES[name];
    if (!paramType) return;
    const value = readParam(paramType, text);
    if (value !== undefined) params[name] = value;
  });
  return params;
}

export interface Scenario {
  household: Household;
  /** Empty when the link holds only a household. */
  events: SelectedEvent[];
}

/** The household and changes in an address query, or null if it holds none. */
export function readScenario(search: string | URLSearchParams): Scenario | null {
  const query = typeof search === 'string' ? new URLSearchParams(search) : search;
  const legacy = query.get('s');
  if (legacy) return decodeScenario(legacy);

  const state = query.get('state')?.toUpperCase();
  if (!state || !US_STATES.some((s) => s.code === state)) return null;
  const number = (key: string, fallback: number) => {
    const text = query.get(key);
    const n = Number(text);
    return text !== null && text.trim() !== '' && Number.isFinite(n) ? n : fallback;
  };
  const filingText = query.get('filing') as Household['filingStatus'] | null;
  const filingStatus = filingText && FILING_STATUSES.includes(filingText) ? filingText : 'single';
  const married = isMarried(filingStatus);
  const esi = query.get('esi');
  const household: Household = {
    state,
    filingStatus,
    income: number('income', 0),
    spouseIncome: married ? number('spouse_income', 0) : 0,
    spouseAge: married ? number('spouse_age', 30) : 30,
    childAges: numbers(query.get('children')),
    age: number('age', 30),
    hasESI: esi === 'you' || esi === 'both',
    spouseHasESI: married && (esi === 'spouse' || esi === 'both'),
    year: number('year', DEFAULT_YEAR),
  };
  const county = query.get('county');
  if (county) household.county = county.toUpperCase();
  const zip = query.get('zip');
  if (zip) household.zipCode = zip;
  const plan = query.get('esi_plan');
  if (household.hasESI && household.spouseHasESI && (plan === 'you' || plan === 'spouse')) household.sharedPlan = plan;
  const amount = (key: string, covered: boolean) => {
    const value = number(key, 0);
    return covered && value > 0 ? value : undefined;
  };
  const premiums = {
    esiPremium: amount('esi_premium', household.hasESI),
    spouseEsiPremium: amount('spouse_esi_premium', household.spouseHasESI),
    esiFamilyPremium: amount('esi_family_premium', household.hasESI),
    spouseEsiFamilyPremium: amount('spouse_esi_family_premium', household.spouseHasESI),
  };
  for (const [key, value] of Object.entries(premiums)) {
    if (value !== undefined) (household as unknown as Record<string, number>)[key] = value;
  }
  const covered = household.hasESI || household.spouseHasESI;
  if (query.get('children_on_plan') === 'no' && covered && household.childAges.length > 0) {
    household.childrenOnPlan = false;
  }
  const pregnant = query.get('pregnant');
  if (pregnant === 'you' || (pregnant === 'spouse' && married)) household.pregnant = pregnant;
  if (query.get('plan') === 'bronze') household.marketplacePlan = 'bronze';

  const events = query
    .getAll('change')
    .filter((type) => EVENT_TYPES.has(type))
    .map((type) => ({ type: type as LifeEventType, params: paramsFor(query, type) }));
  return { household, events };
}

// Links from before readable links: ?s= held base64 JSON, either
// {v: 2, h: household, ev: [{t: type, p: params}]} or one change as
// {h, e: type, p: params}.

export function encodeScenario(household: Household, events: SelectedEvent[]): string {
  const json = JSON.stringify({ v: 2, h: household, ev: events.map((e) => ({ t: e.type, p: e.params })) });
  return btoa(String.fromCharCode(...new TextEncoder().encode(json)));
}

function householdFrom(h: Partial<Household>): Household {
  return {
    state: h.state || 'CA',
    filingStatus: h.filingStatus || 'single',
    income: h.income ?? 50000,
    spouseIncome: h.spouseIncome ?? 0,
    spouseAge: h.spouseAge ?? 30,
    childAges: h.childAges || [],
    age: h.age ?? 30,
    hasESI: h.hasESI ?? false,
    spouseHasESI: h.spouseHasESI ?? false,
    year: h.year ?? DEFAULT_YEAR,
  };
}

export function decodeScenario(encoded: string): Scenario | null {
  try {
    // Older links weren't percent-encoded, so a '+' arrives as a space.
    const bytes = Uint8Array.from(atob(encoded.replace(/ /g, '+')), (c) => c.charCodeAt(0));
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (!data || typeof data !== 'object' || !data.h) return null;
    const raw: { t: string; p?: Record<string, unknown> }[] =
      data.v === 2 && Array.isArray(data.ev) ? data.ev : data.e ? [{ t: data.e, p: data.p }] : [];
    const events = raw
      .filter((e) => EVENT_TYPES.has(e.t))
      .map((e) => ({ type: e.t as LifeEventType, params: e.p ?? {} }));
    if (events.length === 0) return null;
    return { household: householdFrom(data.h), events };
  } catch {
    return null;
  }
}
