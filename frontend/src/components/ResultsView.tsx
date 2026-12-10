'use client';

import { useState } from 'react';
import { BenefitMetric, Household, PersonCoverage, SimulationResult } from '@/types';
import { citation, coverageName, formatChange, formatCurrency, noPremiumCoverage } from '@/lib/format';
import CliffChart from './CliffChart';
import UnemploymentPanel from './UnemploymentPanel';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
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
  health_premiums: 'Benchmark marketplace premiums, less the premium tax credit and any state premium help.',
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

function CoverageCard({
  before,
  after,
  state,
  afterState,
  hasCounty,
}: {
  before: PersonCoverage[];
  after: PersonCoverage[];
  state: string;
  afterState: string;
  hasCounty: boolean;
}) {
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
                  <td className="py-2 px-4">{b ? coverageName(b.coverage, state) : '—'}</td>
                  <td className="py-2 pl-4">{a ? coverageName(a.coverage, afterState) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-3 space-y-1.5 text-xs text-gray-500">
        <p>
          Net income after health premiums counts no premium for {noPremiumCoverage(afterState)} coverage and the
          benchmark silver-plan premium, less the premium tax credit and any state premium help, for a marketplace
          plan. Medicaid and CHIP are not given a dollar value. Federal rules limit Medicaid premiums and cost
          sharing (42 CFR 447.50–447.57); cost sharing is not modeled for any coverage.
        </p>
        {!hasCounty && (
          <p>
            No county was entered, so marketplace premiums use the model&apos;s default county for the state.
          </p>
        )}
        <p>
          Employer plan premiums are not modeled, and children are assumed to be on an adult&apos;s employer plan.
          Coverage is assessed on income over the year; Medicaid, CHIP and marketplace rules look at monthly or
          current income.
        </p>
      </div>
    </div>
  );
}

const truncateLabel = (label: string, maxLength = 22) =>
  label.length <= maxLength ? label : label.substring(0, maxLength - 1) + '…';

function ComparisonChart({ metrics }: { metrics: BenefitMetric[] }) {
  const chartData = metrics
    .filter((m) => m.before !== 0 || m.after !== 0)
    .map((m) => ({ name: m.label, Before: signed(m, m.before), After: signed(m, m.after) }));
  return (
    <div className="card p-6">
      <h3 className="text-base font-semibold text-gray-900 mb-1">Before and after</h3>
      <p className="text-xs text-gray-500 mb-4">Taxes and health premiums are shown as negative amounts.</p>
      {chartData.length === 0 ? (
        <p className="text-gray-500 text-center py-8">No amounts to show</p>
      ) : (
        <div style={{ height: Math.max(280, chartData.length * 40) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} layout="vertical" margin={{ top: 5, right: 20, left: 20, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
              <XAxis
                type="number"
                tickFormatter={(value) => `${value < 0 ? '−' : ''}$${Math.abs(value / 1000).toFixed(0)}k`}
                tick={{ fontSize: 12, fill: '#6b7280' }}
                axisLine={{ stroke: '#e5e7eb' }}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={150}
                tick={{ fontSize: 11, fill: '#374151' }}
                axisLine={{ stroke: '#e5e7eb' }}
                tickFormatter={(value) => truncateLabel(value)}
              />
              <Tooltip formatter={(value) => formatCurrency(value as number)} />
              <Legend wrapperStyle={{ paddingTop: '16px' }} />
              <Bar dataKey="Before" fill="#9CA3AF" radius={[0, 4, 4, 0]} isAnimationActive={false} />
              <Bar dataKey="After" fill="#319795" radius={[0, 4, 4, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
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
      <p className="text-xs text-gray-500 mb-4">A tax or premium increase shows as a negative change.</p>
      {chartData.length === 0 ? (
        <p className="text-gray-500 text-center py-8">No changes</p>
      ) : (
        <div style={{ height: Math.max(224, chartData.length * 40) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} layout="vertical" margin={{ top: 5, right: 20, left: 20, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
              <XAxis
                type="number"
                tickFormatter={(value) => `${value >= 0 ? '+' : '−'}$${Math.abs(value / 1000).toFixed(0)}k`}
                tick={{ fontSize: 12, fill: '#6b7280' }}
                axisLine={{ stroke: '#e5e7eb' }}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={150}
                tick={{ fontSize: 11, fill: '#374151' }}
                axisLine={{ stroke: '#e5e7eb' }}
                tickFormatter={(value) => truncateLabel(value)}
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

function ShareResult({ result, shareUrl }: { result: SimulationResult; shareUrl: string }) {
  const [copied, setCopied] = useState<'link' | 'citation' | null>(null);
  const cite = citation({
    url: shareUrl,
    version: result.model.policyengineUs,
    year: result.model.year,
    accessed: new Date(),
  });
  const copy = async (text: string, what: 'link' | 'citation') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  };
  return (
    <div className="card p-6">
      <h3 className="text-base font-semibold text-gray-900 mb-2">Share or cite these results</h3>
      <p className="text-sm text-gray-600 mb-3">
        The link opens Crossroads with this household and these changes, and reruns them. It holds only what was
        entered.
      </p>
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          readOnly
          aria-label="Link to these results"
          value={shareUrl}
          className="flex-1 min-w-0 text-sm border border-gray-200 rounded-lg px-3 py-2 bg-gray-50"
          onFocus={(e) => e.target.select()}
        />
        <button onClick={() => copy(shareUrl, 'link')} className="btn btn-secondary">
          {copied === 'link' ? 'Copied' : 'Copy link'}
        </button>
      </div>
      <p className="mt-4 text-sm text-gray-700 break-all" data-testid="citation">{cite}</p>
      <button onClick={() => copy(cite, 'citation')} className="btn btn-ghost mt-2">
        {copied === 'citation' ? 'Copied' : 'Copy citation'}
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
            A job loss is modeled as weeks without pay, then a return to the same pay. Employer health coverage is
            unchanged unless Losing health insurance is added.
          </li>
        )}
        <li>Benefits assume everyone eligible takes them up. Assets, expenses and local programs are mostly not modeled.</li>
      </ul>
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
}: ResultsViewProps) {
  const [showAll, setShowAll] = useState(false);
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
  const keyRows = inNet.filter((m) => m.priority === 1 && (m.before !== 0 || m.after !== 0));
  const hidden = inNet.filter((m) => m.priority === 2 && (m.before !== 0 || m.after !== 0)).length;
  const chartRows = showAll ? inNet : keyRows;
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
        state={household.state}
        afterState={afterState}
        hasCounty={Boolean(household.county)}
      />

      <div className="flex justify-center">
        <div className="inline-flex rounded-xl border border-[#E2E8F0] p-1 bg-white">
          <button
            onClick={() => setShowAll(false)}
            className={`px-4 py-2 text-sm font-medium rounded-lg transition-all ${
              !showAll ? 'bg-[#319795] text-white shadow-sm' : 'text-[#5A5A5A] hover:bg-[#F9FAFB]'
            }`}
          >
            Key changes
          </button>
          <button
            onClick={() => setShowAll(true)}
            className={`px-4 py-2 text-sm font-medium rounded-lg transition-all ${
              showAll ? 'bg-[#319795] text-white shadow-sm' : 'text-[#5A5A5A] hover:bg-[#F9FAFB]'
            }`}
          >
            All rows
          </button>
        </div>
      </div>
      {!showAll && hidden > 0 && (
        <p className="text-center text-sm text-gray-500">
          {hidden} more row{hidden !== 1 ? 's' : ''} not shown.{' '}
          <button onClick={() => setShowAll(true)} className="text-[#319795] hover:text-[#285E61] font-medium">
            Show all
          </button>
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <ComparisonChart metrics={chartRows} />
        <ChangeBreakdown metrics={chartRows} />
      </div>

      <DetailedBreakdown metrics={result.metrics} />

      <div className="flex justify-center">
        <button
          onClick={() => setShowCliffChart(!showCliffChart)}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-gray-700 bg-white border border-gray-200 hover:bg-gray-50 rounded-xl transition-colors"
        >
          {showCliffChart ? 'Hide' : 'Show'} benefit cliffs analysis
        </button>
      </div>
      {showCliffChart && <CliffChart household={household} />}

      {shareUrl && <ShareResult result={result} shareUrl={shareUrl} />}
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
