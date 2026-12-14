export interface Household {
  state: string;
  /** policyengine-us county code, e.g. LOS_ANGELES_COUNTY_CA. */
  county?: string;
  /** Only asked in Los Angeles County, which has two rating areas. */
  zipCode?: string;
  filingStatus: 'single' | 'married_jointly' | 'married_separately' | 'head_of_household';
  income: number;
  spouseIncome: number;
  spouseAge: number;
  childAges: number[]; // Array of child ages
  age: number;
  hasESI: boolean;
  spouseHasESI: boolean;
  /** Both spouses on one employer plan: whose job it comes through. */
  sharedPlan?: 'you' | 'spouse';
  /** Monthly employee share of the employer plan premium, if entered. */
  esiPremium?: number;
  spouseEsiPremium?: number;
  /** Monthly employee share for family coverage on a plan the spouse isn't on. */
  esiFamilyPremium?: number;
  /** False when the children aren't on the employer plan (for instance, on CHIP instead). */
  childrenOnPlan?: boolean;
  spouseEsiFamilyPremium?: number;
  /** Who in the household is pregnant now, if anyone. */
  pregnant?: 'you' | 'spouse';
  /** The marketplace plan picked: the benchmark silver plan (the default) or the lowest-cost bronze plan. */
  marketplacePlan?: 'silver' | 'bronze';
  year: number;
}

export type LifeEventType =
  | 'having_baby'
  | 'pregnancy'
  | 'ending_pregnancy'
  | 'moving_states'
  | 'getting_married'
  | 'changing_income'
  | 'new_job'
  | 'losing_employment'
  | 'divorce'
  | 'losing_esi';

export interface LifeEvent {
  type: LifeEventType;
  label: string;
  description: string;
  params?: Record<string, unknown>;
}

// For tracking selected events with their parameters
export interface SelectedEvent {
  type: LifeEventType;
  params: Record<string, unknown>;
}

// Income, benefit, tax and health rows sum to net income (inNet); credit
// rows are already inside the tax rows and are shown for information.
export type MetricCategory = 'income' | 'benefit' | 'tax' | 'health' | 'credit' | 'state_credit';

export interface BenefitMetric {
  name: string;
  label: string;
  before: number;
  after: number;
  category: MetricCategory;
  priority: 1 | 2; // 1 = primary (always shown), 2 = secondary (in "More" tab)
  inNet: boolean;
}

export type CoverageType =
  | 'employer'
  | 'cobra'
  | 'medicaid'
  | 'chip'
  | 'basic_health_program'
  | 'marketplace'
  | 'medicare'
  | 'medicaid_work_requirement'
  | 'coverage_gap'
  | 'none';

export interface PersonCoverage {
  index: number;
  label: string; // "You", "Spouse", "Child 1", etc.
  /** The coverage held the most months. */
  coverage: CoverageType;
  /** When coverage changes during the year: months of each type, in order. */
  months?: { coverage: CoverageType; months: number }[];
}

export interface HealthPremiums {
  marketplacePremiums: number;
  premiumTaxCredit: number;
  statePremiumAssistance: number;
  /** Marketplace premiums less the credit and state help. */
  marketplaceNetPremiums: number;
  /** The employee's share of employer plan premiums, as entered. */
  employerPremiums: number;
  /** COBRA premiums for the months out of work, as entered. */
  cobraPremiums: number;
  /** CHIP premiums and enrollment fees, in the states that charge them. */
  chipPremiums: number;
  /** Everything the household pays: marketplace (after credits), employer, COBRA and CHIP. */
  netPremiums: number;
}

export interface PlanPrice {
  /** A year's worth for the months on the marketplace. */
  premium: number;
  afterCredit: number;
}

/** What the benchmark silver and lowest-cost bronze plans cost the household's marketplace enrollees. */
export interface PlanPrices {
  selected: 'silver' | 'bronze';
  /** The premium tax credit, set by the silver benchmark whichever plan is picked. */
  credit: number;
  silver: PlanPrice;
  bronze: PlanPrice | null;
}

export interface ScenarioTotals {
  netIncome: number; // after health premiums
  netIncomeBeforeHealth: number;
  marketIncome: number;
  totalTax: number; // after credits, excluding the premium tax credit
  totalBenefits: number;
  healthPremiums: HealthPremiums;
  coverage: PersonCoverage[];
  /** An employer offer of family coverage that someone in the household doesn't take. */
  employerOffer?: EmployerOffer;
  /** The year ended under the poverty line, and the credit paid in advance was kept. */
  belowPovertyLineCreditKept?: boolean;
  /** Present when someone is on the marketplace. */
  planPrices?: PlanPrices;
}

export interface EmployerOffer {
  holder: number;
  holderLabel: string;
  familyPremium: number; // a year's worth
  householdIncome: number;
  threshold: number; // share of household income, e.g. 0.0996
  affordable: boolean;
  /** Months of the year the offer stands (12 unless coverage changes during the year). */
  months: number;
}

export interface UnemploymentEstimate {
  eligible: boolean;
  weeklyBenefit: number;
  benefitWeeks: number;
  waitingWeeks: number;
  lastPaidWeek: number;
  maximumBenefit: number;
  state: string;
  stateName: string;
  memberIndex: number;
  weeksOutOfWork: number;
  benefitForWeeksOut: number;
  previousWeeklyWage: number;
  replacementRate: number | null;
  cumulativeByWeek: number[];
}

export interface SimulationResult {
  before: ScenarioTotals;
  after: ScenarioTotals;
  diff: {
    netIncome: number;
    netIncomeBeforeHealth: number;
    totalTax: number;
    totalBenefits: number;
    netPremiums: number;
  };
  metrics: BenefitMetric[];
  unemployment: UnemploymentEstimate[];
  event: { name: string; description: string };
  model: { policyengineUs: string; year: number };
}

export const LIFE_EVENTS: LifeEvent[] = [
  {
    type: 'having_baby',
    label: 'Having a baby',
    description: 'Add a new child to your household',
  },
  {
    type: 'pregnancy',
    label: 'Becoming pregnant',
    description: 'Medicaid’s higher income limits for pregnancy, and WIC',
  },
  {
    type: 'ending_pregnancy',
    label: 'No longer pregnant',
    description: 'A pregnancy ends without a birth',
  },
  {
    type: 'getting_married',
    label: 'Getting married',
    description: 'Combine households with a spouse',
  },
  {
    type: 'divorce',
    label: 'Getting divorced',
    description: 'Separate from your spouse',
  },
  {
    type: 'moving_states',
    label: 'Moving',
    description: 'Move to a new county or state',
  },
  {
    type: 'changing_income',
    label: 'Changing income',
    description: 'A raise or a pay cut',
  },
  {
    type: 'new_job',
    label: 'Starting a new job',
    description: 'New pay from a chosen month, with or without a health plan',
  },
  {
    type: 'losing_employment',
    label: 'Losing employment',
    description: 'Out of work for a while, with unemployment insurance',
  },
  {
    type: 'losing_esi',
    label: 'Losing health insurance',
    description: 'Employer-sponsored coverage ends',
  },
];

export const US_STATES = [
  { code: 'AL', name: 'Alabama' },
  { code: 'AK', name: 'Alaska' },
  { code: 'AZ', name: 'Arizona' },
  { code: 'AR', name: 'Arkansas' },
  { code: 'CA', name: 'California' },
  { code: 'CO', name: 'Colorado' },
  { code: 'CT', name: 'Connecticut' },
  { code: 'DE', name: 'Delaware' },
  { code: 'FL', name: 'Florida' },
  { code: 'GA', name: 'Georgia' },
  { code: 'HI', name: 'Hawaii' },
  { code: 'ID', name: 'Idaho' },
  { code: 'IL', name: 'Illinois' },
  { code: 'IN', name: 'Indiana' },
  { code: 'IA', name: 'Iowa' },
  { code: 'KS', name: 'Kansas' },
  { code: 'KY', name: 'Kentucky' },
  { code: 'LA', name: 'Louisiana' },
  { code: 'ME', name: 'Maine' },
  { code: 'MD', name: 'Maryland' },
  { code: 'MA', name: 'Massachusetts' },
  { code: 'MI', name: 'Michigan' },
  { code: 'MN', name: 'Minnesota' },
  { code: 'MS', name: 'Mississippi' },
  { code: 'MO', name: 'Missouri' },
  { code: 'MT', name: 'Montana' },
  { code: 'NE', name: 'Nebraska' },
  { code: 'NV', name: 'Nevada' },
  { code: 'NH', name: 'New Hampshire' },
  { code: 'NJ', name: 'New Jersey' },
  { code: 'NM', name: 'New Mexico' },
  { code: 'NY', name: 'New York' },
  { code: 'NC', name: 'North Carolina' },
  { code: 'ND', name: 'North Dakota' },
  { code: 'OH', name: 'Ohio' },
  { code: 'OK', name: 'Oklahoma' },
  { code: 'OR', name: 'Oregon' },
  { code: 'PA', name: 'Pennsylvania' },
  { code: 'RI', name: 'Rhode Island' },
  { code: 'SC', name: 'South Carolina' },
  { code: 'SD', name: 'South Dakota' },
  { code: 'TN', name: 'Tennessee' },
  { code: 'TX', name: 'Texas' },
  { code: 'UT', name: 'Utah' },
  { code: 'VT', name: 'Vermont' },
  { code: 'VA', name: 'Virginia' },
  { code: 'WA', name: 'Washington' },
  { code: 'WV', name: 'West Virginia' },
  { code: 'WI', name: 'Wisconsin' },
  { code: 'WY', name: 'Wyoming' },
  { code: 'DC', name: 'District of Columbia' },
];
