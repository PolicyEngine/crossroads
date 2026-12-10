import { CoverageType } from '@/types';

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(Math.round(value) || 0);
}

export function formatChange(value: number): string {
  const rounded = Math.round(value) || 0;
  return (rounded >= 0 ? '+' : '−') + formatCurrency(Math.abs(rounded));
}

export const formatPercent = (share: number) => `${Math.round(share * 100)}%`;

export const formatWeeks = (weeks: number) =>
  `${Number.isInteger(weeks) ? weeks : weeks.toFixed(1)} week${weeks === 1 ? '' : 's'}`;

const BASIC_HEALTH_PROGRAM_NAMES: Record<string, string> = {
  DC: 'Healthy DC Plan',
  MN: 'MinnesotaCare',
  NY: 'Essential Plan',
  OR: 'OHP Bridge',
};

export const basicHealthProgramName = (state: string) =>
  BASIC_HEALTH_PROGRAM_NAMES[state] ?? 'Basic Health Program';

/** "Medicaid or CHIP", or "Medicaid, CHIP or Essential Plan" where a state
 *  runs a Basic Health Program. */
export const noPremiumCoverage = (state: string) =>
  state in BASIC_HEALTH_PROGRAM_NAMES
    ? `Medicaid, CHIP or ${BASIC_HEALTH_PROGRAM_NAMES[state]}`
    : 'Medicaid or CHIP';

export function coverageName(coverage: CoverageType, state: string): string {
  switch (coverage) {
    case 'employer':
      return 'Employer plan';
    case 'medicaid':
      return 'Medicaid';
    case 'chip':
      return 'CHIP';
    case 'basic_health_program':
      return basicHealthProgramName(state);
    case 'marketplace':
      return 'Marketplace plan';
    case 'medicare':
      return 'Medicare';
    default:
      return 'Not modeled';
  }
}

export function citation(args: { url: string; version: string; year: number; accessed: Date }): string {
  const date = args.accessed.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  return `PolicyEngine, "Crossroads" (policyengine-us ${args.version}, ${args.year} rules), accessed ${date}, ${args.url}.`;
}
