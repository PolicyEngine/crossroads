// Usage events for PolicyEngine's Google Analytics property. Teamverse's
// tool report reads that property and groups events by tool_name, so every
// event carries tool_name 'crossroads' (the tag in app/layout.tsx sets it on
// page views too).
//
// The events say which parts of the tool were used, never who used it or
// their household: no incomes, ages, premiums, counties or results. State and
// tax year are the only household details sent.

export const TOOL_NAME = 'crossroads';

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

type Params = Record<string, string | number>;

// Events sent before the tag loads (a shared link runs at once) wait here.
const pending: [string, Params][] = [];
let waiting = 0;

function flush() {
  if (!window.gtag) {
    // Try for about 15 seconds; without the tag (blocked, offline) drop them.
    if (waiting++ < 30) setTimeout(flush, 500);
    else pending.length = 0;
    return;
  }
  waiting = 0;
  for (const [action, params] of pending.splice(0)) window.gtag('event', action, params);
}

function send(action: string, params: Params = {}) {
  if (typeof window === 'undefined') return;
  pending.push([action, { tool_name: TOOL_NAME, ...params }]);
  if (pending.length === 1) flush();
}

/**
 * The action for every form on the site. A form without one submits to the
 * page's own address, query included, and the tag reports that address as
 * form_destination on form_start and form_submit; "?" is the same page with
 * an empty query. The forms never submit (each handler prevents it).
 */
export const FORM_ACTION = '?';

// The browser's own History.replaceState, taken when this module loads,
// before the tag does: the tag wraps history.replaceState and records a page
// view, with the full address, on every change.
const nativeReplaceState = typeof window !== 'undefined' ? History.prototype.replaceState : null;

/**
 * Replace the address query, which holds the household and changes for
 * sharing, without the tag seeing it: a new query isn't a new page, and the
 * household must not reach analytics. The visit's first page view is still
 * recorded, with the address's query removed (app/layout.tsx).
 */
export function replaceAddress(query: string) {
  if (typeof window === 'undefined') return;
  (nativeReplaceState ?? window.history.replaceState).call(window.history, {}, '', query);
}

const changes = (types: string[]): Params => ({ change_types: types.join(','), change_count: types.length });

export const track = {
  /** The household steps are finished. */
  householdComplete: (state: string, year: number) => send('wizard_complete', { state, tax_year: year }),
  /** A change is picked in the change step. */
  changeSelected: (type: string) => send('life_event_selected', { change_type: type }),
  /** A scenario is sent to the model: by the change step, a shared link, or a new plan. */
  simulationRun: (types: string[], state: string, year: number, source: 'form' | 'link' | 'plan') =>
    send('simulation_run', { ...changes(types), state, tax_year: year, source }),
  simulationComplete: (types: string[]) => send('simulation_complete', changes(types)),
  /** The model returned an error: validation or the server. */
  simulationError: (types: string[], kind: 'validation' | 'server') =>
    send('simulation_error', { ...changes(types), kind }),
  shareClick: () => send('share_click'),
  planPicked: (plan: 'silver' | 'bronze') => send('plan_picked', { plan }),
  cliffChartOpened: () => send('cliff_chart_opened'),
};
