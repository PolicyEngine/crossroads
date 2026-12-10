// States whose unemployment insurance rules are not in the pinned
// policyengine-us yet. Mirrors crossroads/config.py (tests/test_config.py
// checks).
export const UI_PENDING_STATES: readonly string[] = ['CT', 'DE', 'HI', 'MT', 'NV', 'WV'];

// Tax years with every other state's rules in the model (before 2026, 13
// states' benefit formulas pay $0).
export const UI_YEARS: readonly number[] = [2026];

export const uiModeled = (state: string): boolean => !UI_PENDING_STATES.includes(state);
