'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import HouseholdWizard from '@/components/HouseholdWizard';
import ChangeWizard from '@/components/ChangeWizard';
import ResultsView from '@/components/ResultsView';
import { Household, LifeEventType, SimulationResult, SelectedEvent, LIFE_EVENTS, US_STATES } from '@/types';
import { readScenario, scenarioQuery } from '@/lib/share';
import { CountyList, countyName, useCounties } from '@/lib/counties';
import { MONTH_NAMES } from '@/lib/format';
import { replaceAddress, track } from '@/lib/analytics';

interface SavedScenario {
  id: string;
  /** The household it ran for: picking the other marketplace plan reruns it with a new one. */
  household: Household;
  events: SelectedEvent[];
  result: SimulationResult;
}

type RunSource = 'form' | 'link' | 'plan';

function newScenarioId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function Home() {
  const [household, setHousehold] = useState<Household | null>(null);
  const counties = useCounties();
  const [partialHousehold, setPartialHousehold] = useState<Partial<Household>>({});
  const [appliedEvents, setAppliedEvents] = useState<SelectedEvent[]>([]);
  const [scenarios, setScenarios] = useState<SavedScenario[]>([]);
  const [currentScenarioId, setCurrentScenarioId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [showCopied, setShowCopied] = useState(false);
  // Editing the household from the change step: the household wizard reopens
  // filled in.
  const [editingHousehold, setEditingHousehold] = useState(false);

  const result = scenarios.find((s) => s.id === currentScenarioId)?.result ?? null;
  const otherScenarios = scenarios.filter((s) => s.id !== currentScenarioId);

  // The address holds the household and the changes, so it can be shared
  // and reopens these results.
  const showScenarioInAddress = (h: Household, events: SelectedEvent[]) => {
    const query = scenarioQuery(h, events);
    setShareUrl(`${window.location.origin}${window.location.pathname}${query}`);
    replaceAddress(query);
  };

  const runSimulation = useCallback(async (h: Household, events: SelectedEvent[], source: RunSource = 'form') => {
    if (events.length === 0) return;
    const types = events.map((e) => e.type);
    track.simulationRun(types, h.state, h.year, source);
    setIsLoading(true);
    setError(null);
    try {
      // Single events use the lifeEvent field; combined scenarios send the
      // ordered lifeEvents list.
      const body: Record<string, unknown> = { household: h };
      if (events.length === 1) {
        body.lifeEvent = { type: events[0].type, params: events[0].params };
      } else {
        body.lifeEvents = events.map((e) => ({ type: e.type, params: e.params }));
      }

      const response = await fetch('/api/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (data.error) {
        // The backend's validation messages come back with a 4xx status.
        track.simulationError(types, response.status >= 400 && response.status < 500 ? 'validation' : 'server');
        throw new Error(data.error);
      }
      if (!data.before || !data.after) {
        track.simulationError(types, 'server');
        throw new Error('Invalid response from simulation');
      }
      track.simulationComplete(types);

      const id = newScenarioId();
      setScenarios((prev) => [...prev, { id, household: h, events, result: data }]);
      setCurrentScenarioId(id);

      showScenarioInAddress(h, events);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const restoreScenario = useCallback((s: SavedScenario) => {
    setCurrentScenarioId(s.id);
    setHousehold(s.household);
    setAppliedEvents(s.events);
    setError(null);
    showScenarioInAddress(s.household, s.events);
  }, []);

  const removeScenario = useCallback((id: string) => {
    setScenarios((prev) => prev.filter((s) => s.id !== id));
    setCurrentScenarioId((curr) => (curr === id ? null : curr));
  }, []);

  // Check URL for a shared scenario on page load. The ref guards against
  // StrictMode double-invocation creating duplicate scenarios.
  const bootstrapped = useRef(false);
  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    const scenario = readScenario(window.location.search);
    if (scenario) {
      // Reads the deep link from the address once, after hydration; the
      // server render can't see it. A link without changes opens the
      // change step.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setHousehold(scenario.household);
      if (scenario.events.length > 0) {
        setAppliedEvents(scenario.events);
        runSimulation(scenario.household, scenario.events, 'link');
      }
    }
  }, [runSimulation]);

  const handleWizardComplete = (h: Household) => {
    track.householdComplete(h.state, h.year);
    setEditingHousehold(false);
    setHousehold(h);
    // The address holds the household from here on, so it can be shared.
    replaceAddress(scenarioQuery(h, []));
    setAppliedEvents([]);
    setScenarios([]);
    setCurrentScenarioId(null);
    setError(null);
  };

  // The marketplace plan picked: rerun the same changes with the other plan.
  const handlePickPlan = (plan: 'silver' | 'bronze') => {
    if (!household || appliedEvents.length === 0) return;
    track.planPicked(plan);
    const h: Household = { ...household };
    if (plan === 'bronze') h.marketplacePlan = 'bronze';
    else delete h.marketplacePlan;
    setHousehold(h);
    runSimulation(h, appliedEvents, 'plan');
  };

  const handleRun = () => {
    if (household && appliedEvents.length > 0) {
      runSimulation(household, appliedEvents);
    }
  };

  const handleShare = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      const input = document.createElement('input');
      input.value = shareUrl;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
    }
    setShowCopied(true);
    setTimeout(() => setShowCopied(false), 2000);
  };

  const handleTryAnother = () => {
    // Keep household + scenario history; clear the active result so the
    // user can model a new what-if.
    setAppliedEvents([]);
    setCurrentScenarioId(null);
    setError(null);
    setShareUrl(null);
    replaceAddress(household ? scenarioQuery(household, []) : window.location.pathname);
  };

  const handleReset = () => {
    setEditingHousehold(false);
    setHousehold(null);
    setPartialHousehold({});
    setAppliedEvents([]);
    setScenarios([]);
    setCurrentScenarioId(null);
    setError(null);
    setShareUrl(null);
    replaceAddress(window.location.pathname);
  };

  const eventsLabel = describeEvents(appliedEvents);

  return (
    <div className="min-h-screen bg-[#F1F5F9]">
      <div className="max-w-[1100px] mx-auto px-4 sm:px-6 pb-16">

        {/* Hero card */}
        <div className="bg-white border border-gray-200 rounded-xl p-7 shadow-sm mb-4 mt-6">
          {result && appliedEvents.length > 0 && household ? (
            <>
              <div className="inline-flex items-center gap-2 text-[11px] font-semibold tracking-widest uppercase text-[#285E61] bg-[#E6FFFA] px-3 py-1.5 rounded-full mb-3">
                <span className="w-1.5 h-1.5 rounded-full bg-[#319795]" />
                {eventsLabel}
              </div>
              <h1 className="text-3xl font-bold tracking-tight text-gray-900 mb-2">
                {getHeroHeadline(appliedEvents, result)}
              </h1>
              <p className="text-[15px] text-gray-500 leading-relaxed">
                {householdSummaryLine(household, counties)}
              </p>
              {(() => {
                const changes = appliedEvents.flatMap((e) =>
                  describeScenarioChanges(e.type, e.params, household, counties),
                );
                if (changes.length === 0) return null;
                return (
                  <div className="mt-3 pt-3 border-t border-gray-100">
                    <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 mb-2">
                      What changed
                    </div>
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                      {changes.map((c, i) => (
                        <div key={i} className="flex items-baseline gap-2 text-sm">
                          <span className="text-gray-500">{c.label}</span>
                          {c.before !== undefined && c.after !== undefined ? (
                            <>
                              <span className="text-gray-400 line-through tabular-nums">{c.before}</span>
                              <span className="text-gray-300">to</span>
                              <span className="font-semibold text-gray-900 tabular-nums">{c.after}</span>
                            </>
                          ) : (
                            <span className="font-semibold text-gray-900">{c.text}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
              <div className="flex gap-5 flex-wrap mt-4 pt-4 border-t border-gray-100 text-sm text-gray-500">
                <span>Tax year: <b className="text-gray-900">{household.year}</b></span>
                {shareUrl && (
                  <button
                    onClick={handleShare}
                    className="ml-auto text-[#319795] hover:text-[#285E61] font-medium flex items-center gap-1.5"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
                    </svg>
                    {showCopied ? 'Copied!' : 'Share'}
                  </button>
                )}
              </div>
            </>
          ) : household ? (
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-2 text-[11px] font-semibold tracking-widest uppercase text-[#285E61] bg-[#E6FFFA] px-3 py-1.5 rounded-full mb-3">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#319795]" />
                  Your household
                </div>
                <h1 className="text-3xl font-bold tracking-tight text-gray-900 mb-2">
                  What if something changed?
                </h1>
                <p className="text-[15px] text-gray-500 leading-relaxed">
                  Pick a life event below to see how it would affect your taxes, benefits, and
                  net income.
                </p>
              </div>
              <button
                onClick={handleReset}
                className="shrink-0 text-sm text-gray-400 hover:text-gray-600 transition-colors mt-1"
              >
                Start over
              </button>
            </div>
          ) : (
            <>
              <div className="inline-flex items-center gap-2 text-[11px] font-semibold tracking-widest uppercase text-[#285E61] bg-[#E6FFFA] px-3 py-1.5 rounded-full mb-3">
                <span className="w-1.5 h-1.5 rounded-full bg-[#319795]" />
                New scenario
              </div>
              <h1 className="text-3xl font-bold tracking-tight text-gray-900 mb-2">
                See how a life event changes your taxes and benefits.
              </h1>
              <p className="text-[15px] text-gray-500 leading-relaxed max-w-2xl">
                Tell us about your household and we&apos;ll model it with PolicyEngine&apos;s
                simulation engine.
              </p>
            </>
          )}
        </div>

        {/* Household wizard (no household yet, or editing it) */}
        {(!household || editingHousehold) && (
          <>
            {!editingHousehold && <PartialSummary partial={partialHousehold} />}
            <HouseholdWizard
              key={editingHousehold ? 'edit' : 'new'}
              initial={editingHousehold ? household : null}
              onComplete={handleWizardComplete}
              onPartialChange={setPartialHousehold}
            />
          </>
        )}

        {/* Household entered: show change wizard until results are ready */}
        {household && !editingHousehold && !isLoading && !result && !error && (
          <ChangeWizard
            household={household}
            onBack={() => setEditingHousehold(true)}
            onApply={(events) => {
              setAppliedEvents(events);
              runSimulation(household, events);
            }}
          />
        )}

        {/* Loading */}
        {isLoading && (
          <div className="mt-4 bg-white border border-gray-200 rounded-xl p-12 shadow-sm flex flex-col items-center justify-center">
            <div className="relative mb-6">
              <div className="w-14 h-14 border-4 border-[#E6FFFA] rounded-full" />
              <div className="absolute inset-0 w-14 h-14 border-4 border-[#319795] border-t-transparent rounded-full animate-spin" />
            </div>
            <p className="text-gray-500 text-center">
              Calculating how {eventsLabel.toLowerCase()} affects your taxes and benefits…
            </p>
          </div>
        )}

        {/* Error */}
        {!isLoading && error && (
          <div className="mt-4 bg-white border border-gray-200 rounded-xl p-8 shadow-sm text-center">
            <p className="text-red-600 font-medium mb-1">Simulation failed</p>
            <p className="text-gray-500 text-sm mb-4">{error}</p>
            <div className="flex justify-center gap-3 flex-wrap">
              <button
                onClick={handleRun}
                disabled={appliedEvents.length === 0}
                className="btn btn-secondary"
              >
                Try again
              </button>
              <button onClick={handleTryAnother} className="btn btn-ghost">
                Pick a different change
              </button>
              <button onClick={handleReset} className="btn btn-ghost">
                Start over with a new household
              </button>
            </div>
          </div>
        )}

        {/* Results */}
        {!isLoading && !error && result && household && (
          <div className="mt-4">
            <button
              type="button"
              onClick={handleTryAnother}
              className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[#2C7A7B] hover:text-[#285E61]"
            >
              <span aria-hidden="true">←</span>
              Back
            </button>
            <ResultsView
              result={result}
              household={household}
              afterState={stateAfter(household, appliedEvents)}
              shareUrl={shareUrl}
              onTryAnother={handleTryAnother}
              onReset={handleReset}
              onPickPlan={handlePickPlan}
            />
          </div>
        )}

        {/* Saved scenarios: older results from this household */}
        {household && otherScenarios.length > 0 && (
          <div className="mt-6">
            <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 mb-2 px-1">
              Compared scenarios
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {otherScenarios.map((s) => (
                <ScenarioCard
                  key={s.id}
                  scenario={s}
                  onClick={() => restoreScenario(s)}
                  onRemove={() => removeScenario(s.id)}
                />
              ))}
            </div>
          </div>
        )}

        {/* Footer */}
        <footer className="mt-10 text-center" role="contentinfo">
          <p className="text-sm text-gray-500">
            Powered by{' '}
            <a
              href="https://policyengine.org"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#319795] hover:text-[#285E61] font-medium transition-colors"
            >
              PolicyEngine
            </a>
          </p>
        </footer>
      </div>
    </div>
  );
}

function describeEvents(events: SelectedEvent[]): string {
  if (events.length === 0) return 'This change';
  if (events.length === 1) {
    return LIFE_EVENTS.find((e) => e.type === events[0].type)?.label ?? events[0].type;
  }
  return `${events.length} combined changes`;
}

function placeName(state: string, county: string | undefined, counties: CountyList | null): string {
  const stateName = US_STATES.find((s) => s.code === state)?.name ?? state;
  const name = countyName(counties, state, county);
  return name && name !== stateName ? `${name}, ${stateName}` : stateName;
}

function householdSummaryLine(h: Household, counties: CountyList | null): string {
  const married = h.filingStatus === 'married_jointly' || h.filingStatus === 'married_separately';
  const totalIncome = h.income + (married ? h.spouseIncome ?? 0 : 0);
  const parts = [
    placeName(h.state, h.county, counties),
    married ? `Married, ages ${h.age} & ${h.spouseAge}` : `Single, age ${h.age}`,
    `$${totalIncome.toLocaleString()}/yr household income`,
  ];
  if (h.childAges.length > 0) {
    parts.push(`${h.childAges.length} child${h.childAges.length > 1 ? 'ren' : ''}`);
  }
  if (h.pregnant) parts.push(h.pregnant === 'spouse' && married ? 'Spouse pregnant' : 'Pregnant');
  if (h.marketplacePlan === 'bronze') parts.push('Bronze marketplace plan');
  return parts.join(' · ');
}

function PartialSummary({ partial }: { partial: Partial<Household> }) {
  const counties = useCounties();
  const items: { label: string; value: string }[] = [];
  if (partial.state) {
    items.push({ label: 'Location', value: placeName(partial.state, partial.county, counties) });
  }
  if (partial.year) {
    items.push({ label: 'Tax year', value: String(partial.year) });
  }
  if (partial.filingStatus) {
    const labels: Record<Household['filingStatus'], string> = {
      single: 'Single',
      married_jointly: 'Married filing jointly',
      married_separately: 'Married filing separately',
      head_of_household: 'Head of household',
    };
    items.push({ label: 'Filing', value: labels[partial.filingStatus] });
  }
  if (partial.age && partial.age > 0) {
    const married =
      partial.filingStatus === 'married_jointly' || partial.filingStatus === 'married_separately';
    items.push({
      label: 'Age',
      value: married && partial.spouseAge ? `${partial.age} & ${partial.spouseAge}` : `${partial.age}`,
    });
  }
  if (partial.income !== undefined && partial.income > 0) {
    const total = partial.income + (partial.spouseIncome ?? 0);
    items.push({ label: 'Income', value: `$${total.toLocaleString()}/yr` });
  }
  if (partial.hasESI !== undefined || partial.spouseHasESI !== undefined) {
    const premium = (partial.esiPremium ?? 0) + (partial.spouseEsiPremium ?? 0);
    const covered = partial.hasESI || partial.spouseHasESI;
    const through =
      partial.sharedPlan === 'you'
        ? ', one plan through your job'
        : partial.sharedPlan === 'spouse'
          ? ', one plan through your spouse’s job'
          : '';
    const kids = partial.childrenOnPlan === false ? ', children not on it' : '';
    items.push({
      label: 'Job coverage',
      value: covered ? `Yes${through}${kids}${premium > 0 ? `, $${premium.toLocaleString()}/mo` : ''}` : 'No',
    });
  }
  if (partial.childAges && partial.childAges.length > 0) {
    items.push({
      label: 'Children',
      value: `${partial.childAges.length} (ages ${partial.childAges.join(', ')})`,
    });
  }

  if (items.length === 0) return null;

  return (
    <div className="mb-4 bg-white border border-gray-200 rounded-xl px-4 py-3 shadow-sm">
      <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 mb-2">
        So far
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {items.map((item) => (
          <div key={item.label}>
            <div className="text-[10px] uppercase tracking-wider text-gray-400">{item.label}</div>
            <div className="text-sm font-semibold text-gray-900">{item.value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface ScenarioCardProps {
  scenario: SavedScenario;
  onClick: () => void;
  onRemove: () => void;
}

function ScenarioCard({ scenario, onClick, onRemove }: ScenarioCardProps) {
  const label = describeEvents(scenario.events);
  const delta = scenario.result.diff?.netIncome ?? 0;
  const isGain = delta > 0.5;
  const isLoss = delta < -0.5;
  const tone = isGain ? 'text-green-600' : isLoss ? 'text-red-600' : 'text-gray-500';
  const sign = isGain ? '+' : isLoss ? '−' : '';
  const amount = `$${Math.abs(Math.round(delta)).toLocaleString()}`;
  return (
    <div className="relative group">
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left bg-white border border-gray-200 hover:border-[#319795] hover:shadow-sm rounded-xl p-3 pr-8 transition-all"
      >
        <div className="text-[10px] font-semibold uppercase tracking-widest text-[#285E61] mb-1">
          {label}
        </div>
        <div className={`text-base font-semibold tabular-nums ${tone}`}>
          {isGain || isLoss ? `${sign}${amount}/yr net income` : 'No net income change'}
        </div>
      </button>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onRemove(); }}
        aria-label="Remove scenario"
        className="absolute top-2 right-2 p-1 text-gray-300 hover:text-gray-700 hover:bg-gray-100 rounded transition-colors opacity-0 group-hover:opacity-100"
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}

// Structured "what changed" entries for the result hero. Each entry has a
// label and either a before/after pair or a single text value. Skips fields
// the user didn't actually change.
interface ScenarioChange {
  label: string;
  before?: string;
  after?: string;
  text?: string;
}

function describeScenarioChanges(
  eventType: LifeEventType,
  params: Record<string, unknown>,
  household: Household,
  counties: CountyList | null,
): ScenarioChange[] {
  const fmt = (annual: number) => `$${Math.round(annual).toLocaleString()}/yr`;
  const out: ScenarioChange[] = [];

  switch (eventType) {
    case 'having_baby': {
      const n = (params.numBabies as number) ?? 1;
      out.push({ label: 'New baby', text: n === 1 ? '1 baby' : `${n} babies` });
      const parent = (params.birthParent as string | undefined) ?? household.pregnant;
      if (parent) out.push({ label: 'Birth', text: parent === 'spouse' ? 'Your spouse gives birth' : 'You give birth' });
      return out;
    }
    case 'pregnancy':
      out.push({ label: 'Pregnancy', text: params.who === 'spouse' ? 'Your spouse' : 'You' });
      return out;
    case 'ending_pregnancy':
      out.push({ label: 'Pregnancy', text: 'Ends without a birth' });
      return out;
    case 'getting_married': {
      const spouseAge = params.spouseAge as number | undefined;
      const spouseIncome = params.spouseIncome as number | undefined;
      const spouseChildAges = (params.spouseChildAges as number[] | undefined) ?? [];
      const parts: string[] = [];
      if (spouseAge) parts.push(`age ${spouseAge}`);
      if (spouseIncome !== undefined && spouseIncome > 0) parts.push(`${fmt(spouseIncome)} income`);
      if (spouseChildAges.length > 0) {
        parts.push(`${spouseChildAges.length} child${spouseChildAges.length > 1 ? 'ren' : ''}`);
      }
      out.push({ label: 'Adding spouse', text: parts.length > 0 ? parts.join(', ') : 'New spouse' });
      if (params.spouseHasESI) {
        const premium = params.spouseEsiPremium as number | undefined;
        const plan = params.joinSpousePlan ? 'joining spouse’s employer plan' : 'spouse has an employer plan';
        out.push({ label: 'Coverage', text: premium ? `${plan}, $${premium.toLocaleString()}/mo` : plan });
      }
      const family = (params.familyPremium ?? params.spouseFamilyPremium) as number | undefined;
      if (family) out.push({ label: 'Family coverage', text: `$${family.toLocaleString()}/mo` });
      return out;
    }
    case 'new_job': {
      const who = params.who === 'spouse' ? 'Your spouse' : 'You';
      const pay = (params.newIncome as number | undefined) ?? 0;
      const month = MONTH_NAMES[((params.startMonth as number | undefined) ?? 1) - 1];
      out.push({ label: 'New job', text: `${who}, ${fmt(pay)} a year from ${month}` });
      const premium = params.esiPremium as number | undefined;
      const plan = params.hasESI ? `employer plan${premium ? `, $${premium.toLocaleString()}/mo` : ''}` : 'no employer plan';
      out.push({ label: 'Coverage', text: plan });
      return out;
    }
    case 'divorce': {
      const childrenKeeping = params.childrenKeeping as number | undefined;
      if (household.childAges.length > 0 && childrenKeeping !== undefined) {
        const leaving = household.childAges.length - childrenKeeping;
        out.push({
          label: 'Children',
          text: `${childrenKeeping} of ${household.childAges.length} stay with you${leaving > 0 ? `, ${leaving} with ex-spouse` : ''}`,
        });
      }
      out.push({ label: 'Separating', text: 'from spouse' });
      return out;
    }
    case 'moving_states': {
      const newState = (params.newState as string) ?? household.state;
      const newCounty = params.newCounty as string | undefined;
      const before = placeName(household.state, household.county, counties);
      const after = placeName(newState, newCounty, counties);
      out.push(before === after ? { label: 'Moving', text: `within ${after}` } : { label: 'Moving', before, after });
      return out;
    }
    case 'changing_income': {
      const newIncome = (params.newIncome as number) ?? household.income;
      if (newIncome !== household.income) {
        out.push({ label: 'Your income', before: fmt(household.income), after: fmt(newIncome) });
      }
      const newSpouseIncome = params.newSpouseIncome as number | undefined;
      if (newSpouseIncome !== undefined && newSpouseIncome !== (household.spouseIncome ?? 0)) {
        out.push({
          label: 'Spouse income',
          before: fmt(household.spouseIncome ?? 0),
          after: fmt(newSpouseIncome),
        });
      }
      const startMonth = params.startMonth as number | undefined;
      if (startMonth && startMonth > 1) out.push({ label: 'Starting', text: MONTH_NAMES[startMonth - 1] });
      return out;
    }
    case 'losing_employment': {
      const weeks = (params.weeksOut as number) ?? 13;
      const who = params.who === 'spouse' ? 'Your spouse' : 'You';
      out.push({ label: 'Out of work', text: `${who}, ${weeks} week${weeks === 1 ? '' : 's'}` });
      const partTime = params.partTimeWeeklyEarnings as number | undefined;
      if (partTime) out.push({ label: 'Part-time pay', text: `$${partTime.toLocaleString()}/week` });
      const cobraPremium = params.cobraPremium as number | undefined;
      if (params.cobra && cobraPremium) {
        out.push({ label: 'Coverage', text: `COBRA, $${cobraPremium.toLocaleString()}/mo` });
      }
      return out;
    }
    case 'losing_esi':
      out.push({ label: 'Employer coverage', text: 'ending' });
      return out;
    default:
      return out;
  }
}

// Build the hero headline from the net income delta in the result so the
// copy can't contradict the numbers beneath it.
function getHeroHeadline(events: SelectedEvent[], result: SimulationResult): string {
  const subject = describeEvents(events);
  const delta = result.diff?.netIncome ?? 0;
  const amount = `$${Math.abs(Math.round(delta)).toLocaleString()}`;
  const plural = events.length > 1;
  const verb = (one: string, many: string) => (plural ? many : one);
  if (delta > 0.5) return `${subject} ${verb('raises', 'raise')} your annual net income after health premiums by ${amount}.`;
  if (delta < -0.5) return `${subject} ${verb('lowers', 'lower')} your annual net income after health premiums by ${amount}.`;
  return `${subject} ${verb('leaves', 'leave')} your annual net income after health premiums unchanged.`;
}

// The state after the changes: the last move's destination, if any.
function stateAfter(household: Household, events: SelectedEvent[]): string {
  return events.reduce(
    (state, e) => (e.type === 'moving_states' && e.params.newState ? String(e.params.newState) : state),
    household.state,
  );
}
