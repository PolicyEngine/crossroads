'use client';

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { UnemploymentEstimate } from '@/types';
import { formatCurrency, formatPercent, formatWeeks } from '@/lib/format';

function Metric({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 p-4">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-1 text-2xl font-bold text-gray-900 tabular-nums">{value}</div>
      {detail && <div className="mt-1 text-xs text-gray-500">{detail}</div>}
    </div>
  );
}

/** The state unemployment insurance estimate for one person who loses
 *  their job. */
export default function UnemploymentPanel({ ui, person }: { ui: UnemploymentEstimate; person: string }) {
  const title = `${ui.stateName} unemployment insurance${person === 'You' ? '' : ` for ${person.toLowerCase()}`}`;
  if (!ui.eligible) {
    return (
      <div className="card p-6">
        <h3 className="text-base font-semibold text-gray-900 mb-2">{title}</h3>
        <p className="text-sm text-gray-600">
          Based on the pay entered, this claim may not meet {ui.stateName}&apos;s minimum wage requirements, or
          part-time earnings may be too high for a weekly payment. The state agency makes the final decision.
        </p>
      </div>
    );
  }
  const data = ui.cumulativeByWeek.map((total, week) => ({ week, total }));
  return (
    <div className="card p-6">
      <h3 className="text-base font-semibold text-gray-900 mb-4">{title}</h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric
          label="Weekly benefit"
          value={formatCurrency(ui.weeklyBenefit)}
          detail={
            ui.replacementRate !== null
              ? `${formatPercent(ui.replacementRate)} of average weekly pay (${formatCurrency(ui.previousWeeklyWage)})`
              : undefined
          }
        />
        <Metric
          label="Weeks of benefits"
          value={formatWeeks(ui.benefitWeeks)}
          detail={ui.waitingWeeks > 0 ? `After ${formatWeeks(ui.waitingWeeks)} unpaid waiting period` : 'No unpaid waiting week'}
        />
        <Metric label="Maximum total benefit" value={formatCurrency(ui.maximumBenefit)} />
        <Metric
          label={`Benefits for ${formatWeeks(ui.weeksOutOfWork)} out of work`}
          value={formatCurrency(ui.benefitForWeeksOut)}
        />
      </div>
      <h4 className="mt-6 mb-2 text-sm font-semibold text-gray-900">Total benefits by weeks out of work</h4>
      <div className="h-56" role="img" aria-label={`Total benefits by weeks out of work, up to ${formatCurrency(ui.maximumBenefit)}`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 16, right: 16, left: 8, bottom: 16 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
            <XAxis
              dataKey="week"
              type="number"
              domain={[0, 52]}
              ticks={[0, 4, 8, 13, 17, 21, 26, 30, 34, 39, 43, 47, 52]}
              tick={{ fontSize: 11, fill: '#6b7280' }}
              label={{ value: 'Weeks out of work', position: 'insideBottom', offset: -8, fontSize: 11, fill: '#6b7280' }}
            />
            <YAxis
              tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`}
              tick={{ fontSize: 11, fill: '#6b7280' }}
              width={48}
            />
            <Tooltip
              formatter={(value) => [formatCurrency(value as number), 'Total benefits']}
              labelFormatter={(week) => `${week} weeks out of work`}
            />
            <ReferenceLine
              x={ui.weeksOutOfWork}
              stroke="#6b7280"
              strokeDasharray="4 4"
              label={{ value: 'This scenario', position: 'top', fontSize: 11, fill: '#374151' }}
            />
            <Line type="stepAfter" dataKey="total" stroke="#319795" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
