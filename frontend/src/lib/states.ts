// Tax years the site offers. Mirrors TAX_YEARS in crossroads/config.py.
export const TAX_YEARS: readonly number[] = [2025, 2026, 2027];
export const DEFAULT_YEAR = 2026;

// Tax years with every state's unemployment insurance rules in the model
// (before 2026, some states' benefit formulas pay $0; 2027 carries forward the
// latest published amounts). Mirrors UI_YEARS in crossroads/config.py.
export const UI_YEARS: readonly number[] = [2026, 2027];

// Employer coverage is affordable when the employee's share is at most this
// percent of household income. Mirrors ESI_AFFORDABILITY in crossroads/health.py.
export const ESI_AFFORDABILITY: Record<number, number> = { 2025: 9.02, 2026: 9.96, 2027: 10.22 };
