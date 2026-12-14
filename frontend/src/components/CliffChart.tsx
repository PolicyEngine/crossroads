'use client';

import { useState, useEffect } from 'react';
import {
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  Area,
  ComposedChart,
} from 'recharts';
import { Household } from '@/types';

interface CliffCause {
  program: string;
  label?: string;
  change: number;
}

interface CliffDataPoint {
  income: number;
  netIncome: number;
  totalTax: number;
  totalBenefits: number;
  netPremiums: number;
  marginalRate: number;
  breakdown: Record<string, number>;
  cliffCauses?: CliffCause[];
}

interface CliffChartProps {
  household: Household;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value);
}

// PolicyEngine colors from globals.css: teal for the data, grays for the
// reference lines, as in the unemployment insurance chart.
const SERIES = 'var(--pe-primary-500)';
const CURRENT = 'var(--pe-gray-500)';
const CURRENT_LABEL = 'var(--pe-gray-700)';
const THRESHOLD = 'var(--pe-gray-700)';
const PARITY = 'var(--pe-gray-300)';
const GRID = '#f0f0f0';
const AXIS = 'var(--pe-border-light)';
const TICK = 'var(--pe-gray-500)';

function Swatch({ color, dashed = false }: { color: string; dashed?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block w-4"
      style={{ borderTop: `2px ${dashed ? 'dashed' : 'solid'} ${color}` }}
    />
  );
}

// Round tick values from lo to hi in about `count` steps of 1, 2, 2.5 or 5
// times a power of ten.
function roundTicks(lo: number, hi: number, count = 6): number[] {
  const raw = (hi - lo) / count || 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 1e-9; v += step) ticks.push(v);
  if (ticks[ticks.length - 1] < hi) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

function formatAxis(value: number): string {
  if (value >= 1000) {
    return `$${(value / 1000).toFixed(0)}k`;
  }
  return `$${value}`;
}

// Custom tooltip component
interface TooltipPayloadItem {
  value: number;
  dataKey: string;
  color: string;
  payload: CliffDataPoint;
}

function CustomTooltip({ active, payload, label }: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: number;
}) {
  if (!active || !payload || !payload.length) return null;

  const data = payload[0]?.payload;
  if (!data) return null;

  return (
    <div className="bg-white border border-gray-200 rounded-lg shadow-lg p-4 max-w-xs">
      <p className="font-semibold text-gray-900 mb-2">
        At {formatCurrency(label || 0)} of your earnings
      </p>
      <div className="space-y-1.5 text-sm">
        <div className="flex justify-between gap-4">
          <span className="text-gray-500">Net income after health premiums:</span>
          <span className="font-medium text-gray-900">{formatCurrency(data.netIncome)}</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-gray-500">Taxes:</span>
          <span className="font-medium text-gray-900">{formatCurrency(data.totalTax)}</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-gray-500">Benefits:</span>
          <span className="font-medium text-gray-900">{formatCurrency(data.totalBenefits)}</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-gray-500">Health premiums (after credits):</span>
          <span className="font-medium text-gray-900">{formatCurrency(data.netPremiums)}</span>
        </div>
        <div className="border-t border-gray-100 pt-1.5 mt-1.5">
          <div className="flex justify-between gap-4">
            <span className="text-gray-500">Marginal rate:</span>
            <span className="font-semibold text-gray-900">
              {data.marginalRate.toFixed(0)}%
              {data.marginalRate > 100 && ' (above 100%)'}
            </span>
          </div>
        </div>
        {data.cliffCauses && data.cliffCauses.length > 0 && (
          <div className="border-t border-gray-100 pt-2 mt-2">
            <p className="text-xs font-medium text-gray-500 mb-1">Effect on net income at this point:</p>
            {data.cliffCauses.map((cause, idx) => (
              <div key={idx} className="flex justify-between gap-3 text-xs">
                <span className="text-gray-600">{cause.label ?? cause.program}</span>
                <span className={cause.change < 0 ? 'text-red-600 font-medium' : 'text-green-600 font-medium'}>
                  {cause.change < 0 ? '' : '+'}{formatCurrency(cause.change)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function CliffChart({ household }: CliffChartProps) {
  const [data, setData] = useState<CliffDataPoint[]>([]);
  const [currentIncome, setCurrentIncome] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'netIncome' | 'marginalRate'>('netIncome');

  useEffect(() => {
    async function fetchCliffData() {
      setLoading(true);
      setError(null);

      try {
        // Set income range based on current income
        const baseIncome = household.income + (household.spouseIncome || 0);
        const incomeMin = 0;
        const incomeMax = Math.max(150000, baseIncome * 2);

        const response = await fetch('/api/cliff', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            household,
            incomeMin,
            incomeMax,
            numPoints: 40,
          }),
        });

        if (!response.ok) {
          const err = await response.json();
          throw new Error(err.error || 'Failed to fetch cliff data');
        }

        const result = await response.json();
        setData(result.data);
        setCurrentIncome(result.currentIncome);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load cliff analysis');
      } finally {
        setLoading(false);
      }
    }

    fetchCliffData();
  }, [household]);

  // A numeric x-axis, so the current-earnings marker and the net = earnings
  // line can sit between sampled points.
  const incomes = data.map((d) => d.income);
  const xTicks = data.length ? roundTicks(Math.min(...incomes), Math.max(...incomes)) : [];
  const xDomain: [number, number] = xTicks.length ? [xTicks[0], xTicks[xTicks.length - 1]] : [0, 1];
  const rates = data.map((d) => d.marginalRate);
  const rateTicks = data.length ? roundTicks(Math.min(0, ...rates), Math.max(100, ...rates)) : [0, 50, 100];

  // Find cliff points (marginal rate > 100%)
  const cliffPoints = data.filter(d => d.marginalRate > 100);
  const hasCliffs = cliffPoints.length > 0;

  if (loading) {
    return (
      <div className="card p-6">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-xl bg-gray-50 flex items-center justify-center">
            <svg className="w-5 h-5 text-gray-500 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
          </div>
          <div>
            <h3 className="text-base font-semibold text-gray-900">Analyzing benefit cliffs</h3>
            <p className="text-sm text-gray-500">Calculating benefits across income levels...</p>
          </div>
        </div>
        <div className="h-64 bg-gray-50 rounded-lg animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="card p-6">
        <div className="flex items-center gap-3 text-red-600">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span className="text-sm">{error}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="card p-6">
      <div className="flex items-start justify-between mb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gray-50 flex items-center justify-center">
            <svg className="w-5 h-5 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 12l3-3 3 3 4-4M8 21l4-4 4 4M3 4h18M4 4h16v12a1 1 0 01-1 1H5a1 1 0 01-1-1V4z" />
            </svg>
          </div>
          <div>
            <h3 className="text-base font-semibold text-gray-900">Benefit cliffs analysis</h3>
            <p className="text-sm text-gray-500">
              How your benefits change as income increases
            </p>
          </div>
        </div>

        {/* View toggle */}
        <div className="flex rounded-lg border border-gray-200 p-0.5">
          <button
            onClick={() => setViewMode('netIncome')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              viewMode === 'netIncome'
                ? 'bg-[#E6FFFA] text-[#285E61]'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            Net income
          </button>
          <button
            onClick={() => setViewMode('marginalRate')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              viewMode === 'marginalRate'
                ? 'bg-[#E6FFFA] text-[#285E61]'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            Marginal rate
          </button>
        </div>
      </div>

      {/* Cliff warning */}
      {hasCliffs && (() => {
        // Aggregate cliff causes across all cliff points
        const causeCounts: Record<string, { total: number; count: number; label: string }> = {};
        cliffPoints.forEach(point => {
          point.cliffCauses?.forEach(cause => {
            if (cause.change < 0) { // Only rows that lower net income
              if (!causeCounts[cause.program]) {
                causeCounts[cause.program] = { total: 0, count: 0, label: cause.label ?? cause.program };
              }
              causeCounts[cause.program].total += Math.abs(cause.change);
              causeCounts[cause.program].count += 1;
            }
          });
        });
        const topCauses = Object.entries(causeCounts)
          .sort((a, b) => b[1].total - a[1].total)
          .slice(0, 3);

        return (
          <div className="mb-4 p-3 bg-gray-50 border border-gray-200 rounded-lg">
            <div className="flex gap-2">
              <svg className="w-5 h-5 text-gray-500 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <div className="flex-1">
                <p className="text-sm font-medium text-gray-700">
                  {cliffPoints.length} benefit cliff{cliffPoints.length !== 1 ? 's' : ''} detected
                </p>
                <p className="text-xs text-gray-500 mt-0.5">
                  At certain income levels, earning more reduces total resources.
                </p>
                {topCauses.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {topCauses.map(([program, cause]) => (
                      <span
                        key={program}
                        className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-gray-100 text-gray-700"
                      >
                        {cause.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Chart */}
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          {viewMode === 'netIncome' ? (
            <ComposedChart data={data} margin={{ top: 24, right: 10, left: 10, bottom: 10 }}>
              <defs>
                <linearGradient id="netIncomeGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={SERIES} stopOpacity={0.2} />
                  <stop offset="95%" stopColor={SERIES} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={GRID} />
              <XAxis
                dataKey="income"
                type="number"
                domain={xDomain}
                ticks={xTicks}
                tickFormatter={formatAxis}
                tick={{ fontSize: 11, fill: TICK }}
                tickLine={{ stroke: AXIS }}
                axisLine={{ stroke: AXIS }}
              />
              <YAxis
                tickFormatter={formatAxis}
                tick={{ fontSize: 11, fill: TICK }}
                tickLine={{ stroke: AXIS }}
                axisLine={{ stroke: AXIS }}
                width={60}
              />
              <Tooltip content={<CustomTooltip />} cursor={{ stroke: PARITY }} />
              <Area
                type="monotone"
                dataKey="netIncome"
                stroke={SERIES}
                fill="url(#netIncomeGradient)"
                strokeWidth={2}
                isAnimationActive={false}
              />
              {/* Current income marker */}
              {currentIncome > 0 && (
                <ReferenceLine
                  x={currentIncome}
                  stroke={CURRENT}
                  strokeDasharray="4 4"
                  label={{ value: 'Current', position: 'top', fill: CURRENT_LABEL, fontSize: 11 }}
                />
              )}
              {/* 45-degree reference line (where net = gross) */}
              <ReferenceLine
                segment={[
                  { x: data[0]?.income || 0, y: data[0]?.income || 0 },
                  { x: data[data.length - 1]?.income || 0, y: data[data.length - 1]?.income || 0 },
                ]}
                stroke={PARITY}
                strokeDasharray="3 3"
                ifOverflow="hidden"
              />
            </ComposedChart>
          ) : (
            <ComposedChart data={data} margin={{ top: 24, right: 10, left: 10, bottom: 10 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={GRID} />
              <XAxis
                dataKey="income"
                type="number"
                domain={xDomain}
                ticks={xTicks}
                tickFormatter={formatAxis}
                tick={{ fontSize: 11, fill: TICK }}
                tickLine={{ stroke: AXIS }}
                axisLine={{ stroke: AXIS }}
              />
              <YAxis
                tickFormatter={(v) => `${v}%`}
                tick={{ fontSize: 11, fill: TICK }}
                tickLine={{ stroke: AXIS }}
                axisLine={{ stroke: AXIS }}
                width={50}
                domain={[rateTicks[0], rateTicks[rateTicks.length - 1]]}
                ticks={rateTicks}
              />
              <Tooltip content={<CustomTooltip />} cursor={{ stroke: PARITY }} />
              {/* 100% reference line */}
              <ReferenceLine
                y={100}
                stroke={THRESHOLD}
                strokeWidth={1}
                label={{
                  value: '100%',
                  position: 'insideTopLeft',
                  fill: THRESHOLD,
                  fontSize: 11,
                }}
              />
              <Line
                type="stepAfter"
                dataKey="marginalRate"
                stroke={SERIES}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, fill: SERIES }}
                isAnimationActive={false}
              />
              {/* Current income marker */}
              {currentIncome > 0 && (
                <ReferenceLine
                  x={currentIncome}
                  stroke={CURRENT}
                  strokeDasharray="4 4"
                  label={{ value: 'Current', position: 'top', fill: CURRENT_LABEL, fontSize: 11 }}
                />
              )}
            </ComposedChart>
          )}
        </ResponsiveContainer>
      </div>

      {/* Legend */}
      <div className="mt-4 flex flex-wrap gap-4 text-xs text-gray-600">
        <div className="flex items-center gap-1.5">
          <Swatch color={SERIES} />
          <span>{viewMode === 'netIncome' ? 'Net income after health premiums' : 'Marginal rate'}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Swatch color={CURRENT} dashed />
          <span>Your current earnings</span>
        </div>
        {viewMode === 'netIncome' ? (
          <div className="flex items-center gap-1.5">
            <Swatch color={PARITY} dashed />
            <span>Net income equal to earnings</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <Swatch color={THRESHOLD} />
            <span>100%: earning more lowers net income</span>
          </div>
        )}
      </div>

      {/* Explanation */}
      <div className="mt-4 p-3 bg-gray-50 rounded-lg">
        <p className="text-xs text-gray-600">
          {viewMode === 'netIncome' ? (
            <>
              <strong>Net income after health premiums</strong> = earnings and other income + benefits −
              taxes (after credits) − marketplace premiums (after the premium tax credit and any state help).
              Only your earnings vary; everything else in the household stays the same.
            </>
          ) : (
            <>
              <strong>Marginal rate</strong> shows how much of each additional dollar you lose to taxes
              and benefit phase-outs. Rates above 100% mean earning more leaves you worse off.
            </>
          )}
        </p>
      </div>
    </div>
  );
}
