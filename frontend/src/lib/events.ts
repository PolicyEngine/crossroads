import { Household, LifeEvent, LIFE_EVENTS, US_STATES } from '@/types';
import { UI_YEARS, uiModeled } from '@/lib/states';

export function isMarried(h: Pick<Household, 'filingStatus'>): boolean {
  return h.filingStatus === 'married_jointly' || h.filingStatus === 'married_separately';
}

export interface AvailableEvent extends LifeEvent {
  /** Why the event can't be picked for this household, if it can't. */
  unavailable?: string;
}

// Events that make sense for this household. Marriage is hidden for married
// filers, divorce for single filers, losing employer coverage when nobody
// has it, and losing employment when nobody has earnings. Losing employment
// is shown but unavailable where the state's unemployment insurance isn't
// modeled, or for tax years before the model has every state's rules.
export function getAvailableEvents(h: Household): AvailableEvent[] {
  const married = isMarried(h);
  const earners = h.income > 0 || (married && h.spouseIncome > 0);
  return LIFE_EVENTS.filter((e) => {
    if (e.type === 'getting_married') return !married;
    if (e.type === 'divorce') return married;
    if (e.type === 'losing_esi') return h.hasESI || (married && h.spouseHasESI);
    if (e.type === 'losing_employment') return earners;
    return true;
  }).map((e) => {
    if (e.type === 'losing_employment' && !uiModeled(h.state)) {
      const name = US_STATES.find((s) => s.code === h.state)?.name ?? h.state;
      return { ...e, unavailable: `Unemployment insurance for ${name} is not modeled yet` };
    }
    if (e.type === 'losing_employment' && !UI_YEARS.includes(h.year)) {
      return { ...e, unavailable: `Unemployment insurance is modeled for the ${UI_YEARS.join(' and ')} tax years only` };
    }
    return e;
  });
}
