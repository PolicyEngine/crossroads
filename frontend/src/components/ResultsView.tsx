'use client';

import { useState } from 'react';
import { BenefitMetric, EmployerOffer, Household, PersonCoverage, PlanPrices, ScenarioTotals, SimulationResult } from '@/types';
import { track } from '@/lib/analytics';
import { coverageName, formatChange, formatCurrency, noPremiumCoverage } from '@/lib/format';
import CliffChart from './CliffChart';
import UnemploymentPanel from './UnemploymentPanel';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';

interface ResultsViewProps {
  result: SimulationResult;
  household: Household;
  /** State after the changes (differs from the household's after a move). */
  afterState: string;
  shareUrl: string | null;
  onTryAnother: () => void;
  onReset: () => void;
  /** Rerun with the other marketplace plan. */
  onPickPlan?: (plan: 'silver' | 'bronze') => void;
}

// Taxes and health premiums lower net income; the other in-net rows raise it.
const isCost = (m: BenefitMetric) => m.category === 'tax' || m.category === 'health';
const signed = (m: BenefitMetric, value: number) => (isCost(m) ? -value : value);

// Tooltips explaining what each row covers
const ROW_TOOLTIPS: Record<string, string> = {
  total_unemployment_compensation: 'State unemployment insurance for the weeks out of work.',
  snap: 'Monthly benefit for buying food.',
  wic: 'Nutrition assistance for pregnant and postpartum people, infants and children under 5.',
  tanf: 'Temporary cash assistance for families with children.',
  ssi: 'Monthly cash assistance for people who are aged, blind or disabled with limited income and assets.',
  income_tax: 'Federal income tax after all federal credits except the premium tax credit; negative when refundable credits exceed tax.',
  state_income_tax: 'State income tax after state credits; negative when refundable credits exceed tax.',
  employee_payroll_tax: 'Social Security and Medicare taxes withheld from wages.',
  marketplace_premiums:
    'Premiums for the marketplace plan picked (the benchmark silver plan unless bronze is picked), for the months of marketplace coverage, less the premium tax credit and any state premium help.',
  chip_premiums:
    'CHIP premiums or enrollment fees, in the states that charge them. Federal rules cap them at 5% of family income.',
  employer_premiums:
    'The share of employer plan premiums you entered, for the months the plan covers. They are paid before tax, which lowers income and payroll taxes.',
  cobra_premiums: 'The COBRA premium you entered, for the months out of work. It is paid after tax.',
  eitc: 'Refundable federal credit for workers with low and moderate earnings.',
  ctc: 'Federal credit for each qualifying child, partly refundable.',
  other_income: 'Market income other than the rows above.',
  other_benefits: 'Benefits counted in net income other than the rows above.',
  other_taxes: 'Taxes other than the rows above, such as local income taxes, net of their credits.',
};

interface SummaryCardProps {
  title: string;
  before: number;
  after: number;
  inverse?: boolean;
}

function SummaryCard({ title, before, after, inverse = false }: SummaryCardProps) {
  const diff = after - before;
  const isPositive = inverse ? diff < -0.5 : diff > 0.5;
  const isNegative = inverse ? diff > 0.5 : diff < -0.5;
  return (
    <div className="card p-5">
      <h3 className="text-sm font-medium text-gray-500 mb-3">{title}</h3>
      <div className="flex items-baseline gap-3 flex-wrap">
        <span className="text-2xl font-bold text-gray-900 tabular-nums">{formatCurrency(after)}</span>
        <span
          className={`text-sm font-semibold px-2 py-0.5 rounded-full tabular-nums ${
            isPositive ? 'bg-green-50 text-green-600' : isNegative ? 'bg-red-50 text-red-600' : 'bg-gray-50 text-gray-500'
          }`}
        >
          {formatChange(diff)}
        </span>
      </div>
      <p className="mt-1.5 text-sm text-gray-400 tabular-nums">was {formatCurrency(before)}</p>
    </div>
  );
}

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;
const percent = (share: number) => `${Number((share * 100).toFixed(2))}%`;

/** Why some coverage turned out as it did, in plain words. */
function coverageExplanations(before: ScenarioTotals, after: ScenarioTotals): string[] {
  const types = new Set<string>();
  for (const p of [...before.coverage, ...after.coverage]) {
    types.add(p.coverage);
    for (const m of p.months ?? []) types.add(m.coverage);
  }
  const notes: string[] = [];
  if (types.has('coverage_gap')) {
    notes.push(
      'Coverage gap: income under the poverty line is too low for the premium tax credit, and the state hasn’t expanded Medicaid to adults at that income. No premium is counted.',
    );
  }
  if (types.has('medicaid_work_requirement')) {
    notes.push(
      'Medicaid’s work requirement bars both Medicaid and the premium tax credit for adults who don’t meet it.',
    );
  }
  if (after.belowPovertyLineCreditKept) {
    notes.push(
      'The year’s income ends under the poverty line, but the premium tax credit is kept: it was paid in advance on the income expected at the start of the year (26 CFR 1.36B-2(b)(6)).',
    );
  }
  const offer: EmployerOffer | undefined = after.employerOffer ?? before.employerOffer;
  if (offer) {
    const whose = offer.holderLabel === 'You' ? 'Your employer' : 'Your spouse’s employer';
    const share = offer.householdIncome > 0 ? percent(offer.familyPremium / offer.householdIncome) : 'all';
    const span = offer.months < 12 ? ` for ${offer.months} month${offer.months === 1 ? '' : 's'} of the year` : '';
    const cost = `${whose} offers family coverage${span} at ${money(offer.familyPremium / 12)} a month, ${share} of household income`;
    notes.push(
      offer.affordable
        ? `${cost}, within the ${percent(offer.threshold)} limit. It counts as affordable, so family members who don’t take it can’t get the premium tax credit; they are shown at the full marketplace premium.`
        : `${cost}, above the ${percent(offer.threshold)} limit, so it isn’t affordable and family members on the marketplace can still get the premium tax credit.`,
    );
  }
  return notes;
}

function CoverageCard({
  before,
  after,
  totals,
  state,
  afterState,
  hasCounty,
}: {
  before: PersonCoverage[];
  after: PersonCoverage[];
  totals: { before: ScenarioTotals; after: ScenarioTotals };
  state: string;
  afterState: string;
  hasCounty: boolean;
}) {
  const explanations = coverageExplanations(totals.before, totals.after);
  // People are matched by label: a change can add or remove people.
  const labels = Array.from(new Set([...before.map((p) => p.label), ...after.map((p) => p.label)]));
  const find = (list: PersonCoverage[], label: string) => list.find((p) => p.label === label);
  return (
    <div className="card p-6">
      <h3 className="text-base font-semibold text-gray-900 mb-4">Health coverage</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-gray-600">
              <th className="py-2 pr-4 font-medium">Person</th>
              <th className="py-2 px-4 font-medium">Before</th>
              <th className="py-2 pl-4 font-medium">After</th>
            </tr>
          </thead>
          <tbody>
            {labels.map((label) => {
              const b = find(before, label);
              const a = find(after, label);
              return (
                <tr key={label} className="border-b border-gray-100">
                  <td className="py-2 pr-4 text-gray-700">{label}</td>
                  <td className="py-2 px-4">{b ? <CoverageCell person={b} state={state} /> : '—'}</td>
                  <td className="py-2 pl-4">{a ? <CoverageCell person={a} state={afterState} /> : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {explanations.length > 0 && (
        <div className="mt-3 space-y-1.5 text-sm text-gray-700">
          {explanations.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      )}
      <div className="mt-3 space-y-1.5 text-xs text-gray-500">
        <p>
          Net income after health premiums counts no premium for {noPremiumCoverage(afterState)} coverage, the
          premium of the marketplace plan picked (the benchmark silver plan unless bronze is picked), less the
          premium tax credit and any state premium help, and CHIP premiums or enrollment fees in the states that
          charge them. Medicaid and CHIP are not given a dollar value. Federal rules limit Medicaid premiums and cost
          sharing (42 CFR 447.50–447.57); cost sharing is not modeled for any coverage.
        </p>
        {!hasCounty && (
          <p>
            No county was entered, so marketplace premiums use the model&apos;s default county for the state.
          </p>
        )}
        <p>
          Employer plan premiums count only when entered: the employee&apos;s share, paid before tax. Children are
          on an adult&apos;s employer plan unless the household says they aren&apos;t. An employer&apos;s offer of
          family coverage to someone not on the plan is tested for affordability only when its cost is entered.
          Coverage is the same all year unless a change starts partway through it (a job loss, or a new job or
          income change from a later month); then each month follows that month&apos;s income: Medicaid, CHIP and
          Basic Health Program eligibility go by monthly income, and the premium tax credit uses the year&apos;s
          income for the months of marketplace coverage.
        </p>
      </div>
    </div>
  );
}

/** A person's coverage; when it changes during the year, each type with its months. */
function CoverageCell({ person, state }: { person: PersonCoverage; state: string }) {
  if (!person.months || person.months.length < 2) return <>{coverageName(person.coverage, state)}</>;
  return (
    <ul className="space-y-0.5">
      {person.months.map((m) => (
        <li key={m.coverage}>
          {coverageName(m.coverage, state)}
          <span className="text-gray-500">
            , {m.months} month{m.months === 1 ? '' : 's'}
          </span>
        </li>
      ))}
    </ul>
  );
}

function ChangeBreakdown({ metrics }: { metrics: BenefitMetric[] }) {
  const chartData = metrics
    .map((m) => ({ name: m.label, change: signed(m, m.after - m.before) }))
    .filter((d) => Math.abs(d.change) >= 0.5)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  return (
    <div className="card p-6">
      <h3 className="text-base font-semibold text-gray-900 mb-1">Change in net income by source</h3>
      <p className="text-xs text-gray-500 mb-4">
        The bars add up to the change in net income after health premiums. A tax or premium increase shows as a
        negative change.
      </p>
      {chartData.length === 0 ? (
        <p className="text-gray-500 text-center py-8">No changes</p>
      ) : (
        <div style={{ height: Math.max(224, chartData.length * 40) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} layout="vertical" margin={{ top: 5, right: 20, left: 20, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
              <XAxis
                type="number"
                tickFormatter={(value: number) => {
                  if (value === 0) return '$0';
                  const k = Math.abs(value) / 1000;
                  return `${value > 0 ? '+' : '−'}$${Number.isInteger(k) ? k : k.toFixed(1)}k`;
                }}
                tick={{ fontSize: 12, fill: '#6b7280' }}
                axisLine={{ stroke: '#e5e7eb' }}
              />
              <YAxis
                type="category"
                dataKey="name"
                // Wide enough for the longest row label, "Health premiums (after credits)".
                width={200}
                tick={{ fontSize: 11, fill: '#374151' }}
                axisLine={{ stroke: '#e5e7eb' }}
              />
              <Tooltip formatter={(value) => formatChange(value as number)} />
              <Bar dataKey="change" radius={[0, 4, 4, 0]} isAnimationActive={false}>
                {chartData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.change >= 0 ? '#319795' : '#6B7280'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

const SECTIONS: { key: string; label: string; note?: string; match: (m: BenefitMetric) => boolean }[] = [
  { key: 'income', label: 'Income', match: (m) => m.category === 'income' },
  { key: 'benefit', label: 'Benefits', match: (m) => m.category === 'benefit' },
  { key: 'tax', label: 'Taxes (after credits)', match: (m) => m.category === 'tax' },
  { key: 'health', label: 'Health premiums', match: (m) => m.category === 'health' },
  {
    key: 'credit',
    label: 'Tax credits',
    note: 'Already included in the taxes above.',
    match: (m) => m.category === 'credit' || m.category === 'state_credit',
  },
];

function DetailedBreakdown({ metrics }: { metrics: BenefitMetric[] }) {
  const [showZero, setShowZero] = useState(false);
  const hasValue = (m: BenefitMetric) => m.before !== 0 || m.after !== 0;
  const zeroCount = metrics.filter((m) => !hasValue(m)).length;

  const renderItem = (item: BenefitMetric) => {
    const diff = item.after - item.before;
    const effect = signed(item, diff);
    const tooltip = ROW_TOOLTIPS[item.name];
    return (
      <div
        key={item.name}
        className="flex items-center justify-between py-2.5 px-3 -mx-3 rounded-lg hover:bg-gray-50 transition-colors"
      >
        <div className="flex items-center gap-2">
          <span className="text-sm text-gray-700">{item.label}</span>
          {tooltip && (
            <span className="relative group/tooltip">
              <svg className="w-4 h-4 text-gray-300 group-hover/tooltip:text-gray-500 cursor-help" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-label={tooltip}>
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span className="absolute left-0 bottom-full mb-2 hidden group-hover/tooltip:block z-10 w-64 bg-gray-900 text-white text-xs rounded-lg py-2 px-3 shadow-lg">
                {tooltip}
              </span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 tabular-nums">
          <span className="text-sm text-gray-400">{formatCurrency(item.before)}</span>
          <svg className="w-4 h-4 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          <span className="text-sm font-medium text-gray-900">{formatCurrency(item.after)}</span>
          {Math.abs(diff) >= 0.5 && (
            <span
              className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                !item.inNet ? 'bg-gray-50 text-gray-500' : effect > 0 ? 'bg-green-50 text-green-600' : 'bg-red-50 text-red-600'
              }`}
            >
              {formatChange(diff)}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="card p-6">
      <h3 className="text-base font-semibold text-gray-900 mb-5">Detailed breakdown</h3>
      <div className="space-y-6">
        {SECTIONS.map((section) => {
          const items = metrics.filter((m) => section.match(m) && (showZero || hasValue(m)));
          if (items.length === 0) return null;
          return (
            <div key={section.key}>
              <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-1">{section.label}</h4>
              {section.note && <p className="text-xs text-gray-400 mb-2">{section.note}</p>}
              <div className="space-y-1">{items.map(renderItem)}</div>
            </div>
          );
        })}
        {zeroCount > 0 && (
          <div className="pt-4 border-t border-gray-100">
            <button
              onClick={() => setShowZero(!showZero)}
              className="text-sm text-gray-500 hover:text-gray-700 transition-colors"
            >
              {showZero ? 'Hide' : 'Show'} rows that are $0 before and after ({zeroCount})
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// Copies a link that reopens Crossroads with this household and these
// changes. The link holds only what was entered.
function ShareButton({ shareUrl }: { shareUrl: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      // Clipboard API unavailable (for example, outside a secure context).
      const input = document.createElement('input');
      input.value = shareUrl;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
    }
    setCopied(true);
    track.shareClick();
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="flex justify-center">
      <button onClick={copy} className="btn btn-primary" data-share-url={shareUrl}>
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
        </svg>
        <span aria-live="polite">{copied ? 'Link copied' : 'Share link'}</span>
      </button>
    </div>
  );
}

function Assumptions({ result }: { result: SimulationResult }) {
  return (
    <div className="card p-6">
      <h3 className="text-base font-semibold text-gray-900 mb-3">About these estimates</h3>
      <ul className="list-disc pl-5 space-y-1.5 text-sm text-gray-600">
        <li>
          Calculated with PolicyEngine&apos;s model of federal and state rules (policyengine-us{' '}
          {result.model.policyengineUs}) for {result.model.year}, over the whole year.
        </li>
        <li>
          Net income after health premiums is earnings and other income, plus benefits, minus taxes after credits,
          minus marketplace premiums after the premium tax credit and any state premium help.
        </li>
        {result.unemployment.length > 0 && (
          <li>
            Unemployment insurance is estimated from the state&apos;s benefit formula and the wages entered. It
            assumes the claimant is otherwise eligible (for example, lost the job through no fault of their own and
            is able, available and looking for work). The state agency decides eligibility and the amount. This
            tool does not file a claim; state agencies are listed in the U.S. Department of Labor&apos;s{' '}
            <a
              href="https://www.careeronestop.org/LocalHelp/UnemploymentBenefits/find-unemployment-benefits.aspx"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#319795] hover:text-[#285E61] underline"
            >
              CareerOneStop directory
            </a>
            .
          </li>
        )}
        {result.unemployment.length > 0 && result.model.year === 2027 && (
          <li>
            Where a state has not published its 2027 benefit amounts, the model uses its latest published values.
          </li>
        )}
        {result.unemployment.length > 0 && (
          <li>
            A job loss is modeled as weeks without pay, then a return to the same pay. An employer plan through the
            job ends for the months out of work, or continues through COBRA when chosen, and returns with the job.
          </li>
        )}
        <li>
          When a change starts partway through the year (a job loss, or a new job or income change from a later
          month), SNAP, WIC, SSI and TANF are figured month by month from each month&apos;s income. Taxes, tax credits
          and other benefits use the year&apos;s income.
        </li>
        <li>
          A pregnancy is counted for the whole year. After a birth, Medicaid&apos;s pregnancy coverage continues
          through the state&apos;s postpartum period, and WIC serves postpartum mothers.
        </li>
        <li>Benefits assume everyone eligible takes them up. Assets, expenses and local programs are mostly not modeled.</li>
      </ul>
    </div>
  );
}

const PLAN_NAMES = { silver: 'Silver (benchmark)', bronze: 'Bronze (lowest cost)' } as const;

/** The benchmark silver and lowest-cost bronze plans side by side, with the one in the results picked. */
function PlanCard({
  before,
  after,
  selected,
  stateHelp,
  onPick,
}: {
  before?: PlanPrices;
  after?: PlanPrices;
  selected: 'silver' | 'bronze';
  stateHelp: boolean;
  onPick?: (plan: 'silver' | 'bronze') => void;
}) {
  const cell = (prices: PlanPrices | undefined, plan: 'silver' | 'bronze') => {
    if (!prices) return <span className="text-gray-400">No one on the marketplace</span>;
    const price = prices[plan];
    if (!price) return <span className="text-gray-400">No price</span>;
    return (
      <span>
        {formatCurrency(price.premium)}
        <span className="text-gray-400"> → </span>
        <span className="font-semibold text-gray-900">{formatCurrency(price.afterCredit)}</span>
      </span>
    );
  };
  const bronzeAvailable = Boolean(before?.bronze || after?.bronze);
  return (
    <div className="card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <h3 className="text-base font-semibold text-gray-900">Marketplace plans</h3>
        {onPick && bronzeAvailable && (
          <div className="inline-flex rounded-lg border border-gray-200 p-0.5 text-sm" role="group" aria-label="Plan in these results">
            {(['silver', 'bronze'] as const).map((plan) => (
              <button
                key={plan}
                type="button"
                aria-pressed={selected === plan}
                onClick={() => selected !== plan && onPick(plan)}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                  selected === plan ? 'bg-[#319795] text-white' : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                {plan === 'silver' ? 'Use silver' : 'Use bronze'}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-gray-600">
              <th className="py-2 pr-4 font-medium">Plan, for the year</th>
              <th className="py-2 px-4 font-medium">Before</th>
              <th className="py-2 pl-4 font-medium">After</th>
            </tr>
          </thead>
          <tbody>
            {(['silver', 'bronze'] as const).map((plan) => (
              <tr key={plan} className="border-b border-gray-100">
                <td className="py-2 pr-4 text-gray-700">
                  {PLAN_NAMES[plan]}
                  {selected === plan && <span className="ml-2 text-xs text-[#285E61]">in these results</span>}
                </td>
                <td className="py-2 px-4 text-gray-700">{cell(before, plan)}</td>
                <td className="py-2 pl-4 text-gray-700">{cell(after, plan)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 space-y-1.5 text-xs text-gray-500">
        <p>
          Full premium → premium after the premium tax credit, for the household&apos;s months on the marketplace.
          The credit is set by the benchmark silver plan whichever plan is picked, and can&apos;t exceed the
          plan&apos;s premium. Bronze plans cost less each month but have higher deductibles and out-of-pocket costs,
          which are not modeled.
        </p>
        {stateHelp && <p>State premium help, which the results include, lowers what the plan costs further.</p>}
      </div>
    </div>
  );
}

export default function ResultsView({
  result,
  household,
  afterState,
  shareUrl,
  onTryAnother,
  onReset,
  onPickPlan,
}: ResultsViewProps) {
  const [showCliffChart, setShowCliffChart] = useState(false);

  if (!result?.before || !result?.after || !result.metrics) {
    return (
      <div className="card p-8 text-center">
        <h3 className="text-lg font-semibold text-gray-900 mb-2">Something went wrong</h3>
        <p className="text-gray-500 mb-4">The simulation returned incomplete data. Please try again.</p>
        <button onClick={onTryAnother} className="btn btn-primary">
          Try again
        </button>
      </div>
    );
  }

  const inNet = result.metrics.filter((m) => m.inNet);
  const personLabel = (index: number) =>
    result.before.coverage.find((p) => p.index === index)?.label ?? 'You';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <SummaryCard title="Net income after health premiums" before={result.before.netIncome} after={result.after.netIncome} />
        <SummaryCard title="Taxes (after credits)" before={result.before.totalTax} after={result.after.totalTax} inverse />
        <SummaryCard title="Benefits" before={result.before.totalBenefits} after={result.after.totalBenefits} />
        <SummaryCard
          title="Health premiums (after credits)"
          before={result.before.healthPremiums.netPremiums}
          after={result.after.healthPremiums.netPremiums}
          inverse
        />
      </div>

      {result.unemployment.map((ui) => (
        <UnemploymentPanel key={ui.memberIndex} ui={ui} person={personLabel(ui.memberIndex)} />
      ))}

      <CoverageCard
        before={result.before.coverage}
        after={result.after.coverage}
        totals={{ before: result.before, after: result.after }}
        state={household.state}
        afterState={afterState}
        hasCounty={Boolean(household.county)}
      />

      {(result.before.planPrices || result.after.planPrices) && (
        <PlanCard
          before={result.before.planPrices}
          after={result.after.planPrices}
          selected={household.marketplacePlan === 'bronze' ? 'bronze' : 'silver'}
          stateHelp={
            result.before.healthPremiums.statePremiumAssistance > 0 ||
            result.after.healthPremiums.statePremiumAssistance > 0
          }
          onPick={onPickPlan}
        />
      )}

      <ChangeBreakdown metrics={inNet} />

      <DetailedBreakdown metrics={result.metrics} />

      <div className="flex justify-center">
        <button
          onClick={() => {
            if (!showCliffChart) track.cliffChartOpened();
            setShowCliffChart(!showCliffChart);
          }}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-gray-700 bg-white border border-gray-200 hover:bg-gray-50 rounded-xl transition-colors"
        >
          {showCliffChart ? 'Hide' : 'Show'} benefit cliffs analysis
        </button>
      </div>
      {showCliffChart && <CliffChart household={household} />}

      {shareUrl && <ShareButton shareUrl={shareUrl} />}
      <Assumptions result={result} />

      <div className="flex justify-center gap-3 pt-4">
        <button onClick={onTryAnother} className="btn btn-primary">
          Model another change
        </button>
        <button onClick={onReset} className="btn btn-ghost">
          Start over with a new household
        </button>
      </div>
    </div>
  );
}
