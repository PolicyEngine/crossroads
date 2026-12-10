// States whose unemployment insurance rules are not in the pinned
// policyengine-us yet. Mirrors crossroads/config.py (tests/test_config.py
// checks).
export const UI_PENDING_STATES: readonly string[] = ['CT', 'DE', 'HI', 'MT', 'NV', 'WV'];

// Tax years the site offers. Mirrors TAX_YEARS in crossroads/config.py.
export const TAX_YEARS: readonly number[] = [2025, 2026, 2027];
export const DEFAULT_YEAR = 2026;

// Tax years with every other state's rules in the model (before 2026, 13
// states' benefit formulas pay $0; 2027 carries forward the latest maximums).
export const UI_YEARS: readonly number[] = [2026, 2027];

export const uiModeled = (state: string): boolean => !UI_PENDING_STATES.includes(state);
