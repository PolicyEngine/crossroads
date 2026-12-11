// Tax years the site offers. Mirrors TAX_YEARS in crossroads/config.py.
export const TAX_YEARS: readonly number[] = [2025, 2026, 2027];
export const DEFAULT_YEAR = 2026;

// Tax years with every state's unemployment insurance rules in the model
// (before 2026, some states' benefit formulas pay $0; 2027 carries forward the
// latest published amounts). Mirrors UI_YEARS in crossroads/config.py.
export const UI_YEARS: readonly number[] = [2026, 2027];
