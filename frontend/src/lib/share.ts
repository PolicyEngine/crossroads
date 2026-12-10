import { Household, LifeEventType, LIFE_EVENTS, SelectedEvent } from '@/types';

// Share links hold the household and the ordered changes in ?s=, base64
// JSON: {v: 2, h: household, ev: [{t: type, p: params}]}. Links made before
// version 2 held one change as {h, e: type, p: params}; they still open.

const EVENT_TYPES = new Set<string>(LIFE_EVENTS.map((e) => e.type));

export function encodeScenario(household: Household, events: SelectedEvent[]): string {
  const json = JSON.stringify({ v: 2, h: household, ev: events.map((e) => ({ t: e.type, p: e.params })) });
  return btoa(String.fromCharCode(...new TextEncoder().encode(json)));
}

/** The address query for a scenario. Base64 can hold '+', which a query
 *  string reads as a space, so it is percent-encoded. */
export const scenarioQuery = (household: Household, events: SelectedEvent[]) =>
  `?s=${encodeURIComponent(encodeScenario(household, events))}`;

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
    year: h.year ?? 2026,
  };
}

export function decodeScenario(encoded: string): { household: Household; events: SelectedEvent[] } | null {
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
