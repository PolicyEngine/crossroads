'use client';

import { useState } from 'react';
import { Household, LifeEventType, LIFE_EVENTS, US_STATES, SelectedEvent } from '@/types';
import { getAvailableEvents, isMarried } from '@/lib/events';
import { DEFAULT_YEAR, ESI_AFFORDABILITY } from '@/lib/states';
import { LA_COUNTY, onlyCounty } from '@/lib/counties';
import { MONTH_NAMES } from '@/lib/format';
import { FORM_ACTION, track } from '@/lib/analytics';
import { PremiumField } from './HouseholdWizard';
import CountyPicker from './CountyPicker';

interface ChangeWizardProps {
  household: Household;
  onApply: (events: SelectedEvent[]) => void;
  /** Return to the household questions. */
  onBack?: () => void;
}

/** Claim month: the current month in the rules year, else December. */
export const claimMonth = (year: number, today: Date = new Date()): number =>
  today.getFullYear() === year ? today.getMonth() + 1 : 12;

/** Weeks out of work as whole months, as the model counts them. */
export const monthsOut = (weeks: number): number => Math.min(12, Math.floor((weeks * 12) / 52 + 0.5));

function coverageNote(hasEmployerPlan: boolean, weeks: number, cobra = false): string {
  const months = monthsOut(weeks);
  const span = `${months} month${months === 1 ? '' : 's'}`;
  if (months === 0) {
    return 'Less than half a month out of work: health coverage is modeled as unchanged.';
  }
  if (cobra) {
    return `The employer plan continues through COBRA for about ${span}, at the premium entered, instead of the payroll share. COBRA can last up to 18 months.`;
  }
  const check =
    'For those months the results use Medicaid or CHIP when that month’s income qualifies, and a marketplace plan otherwise.';
  return hasEmployerPlan
    ? `The employer plan through this job ends for about ${span}, for everyone on it, and returns with the job. ${check}`
    : `Coverage is checked again for the ${span} out of work. ${check}`;
}

/** The month a change starts; January is the whole year. */
function MonthField({ value, onChange, label, hint }: {
  value: number;
  onChange: (month: number) => void;
  label: string;
  hint: string;
}) {
  return (
    <div className="max-w-xs">
      <FieldLabel>{label}</FieldLabel>
      <select value={value} onChange={(e) => onChange(parseInt(e.target.value, 10))} className={inputClass()}>
        {MONTH_NAMES.map((name, i) => (
          <option key={name} value={i + 1}>
            {name}
          </option>
        ))}
      </select>
      <p className="mt-1.5 text-xs text-gray-500">{hint}</p>
    </div>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-500 mb-1.5">
      {children}
    </div>
  );
}

function MoneyInput({
  value,
  onChange,
  autoFocus = false,
}: {
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <div className="flex items-center border border-gray-200 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-[#319795]/30 focus-within:border-[#319795] bg-white">
      <span className="px-3 text-gray-400 text-sm bg-gray-50 border-r border-gray-200 py-2.5">$</span>
      <input
        type="text"
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, ''))}
        autoFocus={autoFocus}
        className="flex-1 text-base px-3 py-2.5 focus:outline-none min-w-0"
      />
      <span className="px-3 text-gray-400 text-xs bg-gray-50 border-l border-gray-200 py-2.5">/yr</span>
    </div>
  );
}

function inputClass() {
  return 'w-full text-base border border-gray-200 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#319795]/30 focus:border-[#319795] bg-white';
}

export default function ChangeWizard({ household, onApply, onBack }: ChangeWizardProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [eventType, setEventType] = useState<LifeEventType | null>(null);
  // Events already configured via "Add another change"; applied in order
  // before the one currently being edited.
  const [queued, setQueued] = useState<SelectedEvent[]>([]);

  const married = isMarried(household);

  // having_baby: who gives birth, when no one in the household is pregnant
  // yet ('none' for an adoption or a birth outside the household).
  const [numBabies, setNumBabies] = useState(1);
  const [birthParent, setBirthParent] = useState<'none' | 'you' | 'spouse'>('none');
  // pregnancy
  const [pregnancyWho, setPregnancyWho] = useState<'you' | 'spouse'>('you');
  const pregnantName = household.pregnant === 'spouse' ? 'your spouse' : 'you';

  // getting_married
  const [spouseAge, setSpouseAge] = useState('30');
  const [spouseIncome, setSpouseIncome] = useState('');
  const [spouseHasESI, setSpouseHasESI] = useState(false);
  const [joinSpousePlan, setJoinSpousePlan] = useState(true);
  const [spouseEsiPremium, setSpouseEsiPremium] = useState('');
  const [spouseFamilyPremium, setSpouseFamilyPremium] = useState('');
  const [ownFamilyPremium, setOwnFamilyPremium] = useState('');
  const [spouseChildAges, setSpouseChildAges] = useState<Array<number | ''>>([]);

  // divorce
  const [childrenKeeping, setChildrenKeeping] = useState(household.childAges.length);

  // moving_states
  const [newState, setNewState] = useState('');
  const [newCounty, setNewCounty] = useState('');
  const [newZip, setNewZip] = useState('');

  // changing_income
  const [newIncome, setNewIncome] = useState(String(household.income));
  const [newSpouseIncome, setNewSpouseIncome] = useState(String(household.spouseIncome ?? 0));
  const [incomeMonth, setIncomeMonth] = useState(1);

  // new_job
  const [newJobWho, setNewJobWho] = useState<'you' | 'spouse'>('you');
  const [newJobPay, setNewJobPay] = useState('');
  const [newJobMonth, setNewJobMonth] = useState(1);
  const [newJobPlan, setNewJobPlan] = useState(false);
  const [newJobPremium, setNewJobPremium] = useState('');
  const [newJobSpouseJoins, setNewJobSpouseJoins] = useState(true);
  const [newJobFamilyPremium, setNewJobFamilyPremium] = useState('');
  // Plans through one's own job, now.
  const youHold = household.hasESI && household.sharedPlan !== 'spouse';
  const spouseHolds = married && household.spouseHasESI && household.sharedPlan !== 'you';
  const newJobHolds = newJobWho === 'spouse' ? spouseHolds : youHold;
  const otherHolds = married && (newJobWho === 'spouse' ? youHold : spouseHolds);
  const newJobCurrentPay = newJobWho === 'spouse' ? household.spouseIncome ?? 0 : household.income;
  // Family on the new job's plan or not: someone not on it is offered family coverage.
  const kidsOffPlan = household.childAges.length > 0 && household.childrenOnPlan === false;
  const newJobOffered = newJobPlan && ((married && !otherHolds && !newJobSpouseJoins) || kidsOffPlan);

  // losing_employment
  const defaultWho = household.income > 0 || !married ? 'you' : 'spouse';
  const [jobWho, setJobWho] = useState<'you' | 'spouse'>(defaultWho);
  const [weeksOut, setWeeksOut] = useState(13);
  const [payVaried, setPayVaried] = useState(false);
  const [quarters, setQuarters] = useState<string[]>([]);
  const [partTimePay, setPartTimePay] = useState('');
  const [weeksWorked, setWeeksWorked] = useState('');
  const [hoursPerWeek, setHoursPerWeek] = useState('40');
  const [cobra, setCobra] = useState(false);
  const [cobraPremium, setCobraPremium] = useState('');
  const jobPay = jobWho === 'spouse' ? household.spouseIncome ?? 0 : household.income;
  // A plan through the job: the person is covered and not on the other's plan.
  const jobHasESI =
    jobWho === 'spouse'
      ? household.spouseHasESI && household.sharedPlan !== 'you'
      : household.hasESI && household.sharedPlan !== 'spouse';
  const useCobra = cobra && jobHasESI && monthsOut(weeksOut) > 0;

  // Each change type once: links key a change's settings by its type.
  const events = getAvailableEvents(household).filter((e) => !queued.some((q) => q.type === e.type));
  // A move needs a new state, county or, in Los Angeles County, ZIP code.
  const samePlace =
    newCounty !== '' &&
    newState === household.state &&
    newCounty === (household.county ?? '') &&
    (newCounty !== LA_COUNTY || newZip === (household.zipCode ?? ''));

  function resetEventFields() {
    setNumBabies(1);
    setBirthParent('none');
    setPregnancyWho('you');
    setSpouseAge('30');
    setSpouseIncome('');
    setSpouseHasESI(false);
    setJoinSpousePlan(true);
    setSpouseEsiPremium('');
    setSpouseFamilyPremium('');
    setOwnFamilyPremium('');
    setSpouseChildAges([]);
    setChildrenKeeping(household.childAges.length);
    setNewState(household.state);
    setNewCounty('');
    setNewZip('');
    setNewIncome(String(household.income));
    setNewSpouseIncome(String(household.spouseIncome ?? 0));
    setIncomeMonth(1);
    setNewJobWho('you');
    setNewJobPay('');
    setNewJobMonth(1);
    setNewJobPlan(false);
    setNewJobPremium('');
    setNewJobSpouseJoins(true);
    setNewJobFamilyPremium('');
    setJobWho(defaultWho);
    setWeeksOut(13);
    setPayVaried(false);
    setQuarters([]);
    setPartTimePay('');
    setWeeksWorked('');
    setHoursPerWeek('40');
    setCobra(false);
    setCobraPremium('');
  }

  function startQuarters(pay: number) {
    setQuarters(Array(4).fill(String(Math.round(pay / 4))));
  }

  function pickEvent(t: LifeEventType) {
    track.changeSelected(t);
    setEventType(t);
    setStep(2);
  }

  function buildParams(): Record<string, unknown> {
    switch (eventType) {
      case 'having_baby':
        // With someone pregnant, the birth is theirs (the backend's default).
        return !household.pregnant && birthParent !== 'none' ? { numBabies, birthParent } : { numBabies };
      case 'pregnancy':
        return married ? { who: pregnancyWho } : {};
      case 'ending_pregnancy':
        return {};
      case 'getting_married': {
        const params: Record<string, unknown> = {
          spouseAge: parseInt(spouseAge, 10) || 30,
          spouseIncome: parseInt(spouseIncome, 10) || 0,
          spouseHasESI,
        };
        if (spouseHasESI && !household.hasESI) params.joinSpousePlan = joinSpousePlan;
        const premium = parseInt(spouseEsiPremium, 10);
        if (spouseHasESI && premium > 0) params.spouseEsiPremium = premium;
        const family = parseInt(spouseFamilyPremium, 10);
        if (spouseHasESI && !household.hasESI && !joinSpousePlan && family > 0) params.spouseFamilyPremium = family;
        const own = parseInt(ownFamilyPremium, 10);
        if (household.hasESI && !spouseHasESI && own > 0) params.familyPremium = own;
        params.spouseChildAges = spouseChildAges.map((a) => (a === '' ? 0 : a));
        return params;
      }
      case 'divorce':
        return { childrenKeeping };
      case 'moving_states': {
        const params: Record<string, unknown> = { newState, newCounty };
        if (newCounty === LA_COUNTY && newZip.length === 5) params.newZipCode = newZip;
        return params;
      }
      case 'changing_income': {
        const params: Record<string, unknown> = {
          newIncome: parseInt(newIncome, 10) || 0,
        };
        if (married) params.newSpouseIncome = parseInt(newSpouseIncome, 10) || 0;
        if (incomeMonth > 1) params.startMonth = incomeMonth;
        return params;
      }
      case 'new_job': {
        const params: Record<string, unknown> = {
          who: married ? newJobWho : 'you',
          newIncome: parseInt(newJobPay, 10) || 0,
          startMonth: newJobMonth,
          hasESI: newJobPlan,
        };
        const premium = parseInt(newJobPremium, 10);
        if (newJobPlan && premium > 0) params.esiPremium = premium;
        if (newJobPlan && married && !otherHolds) params.spouseJoins = newJobSpouseJoins;
        const family = parseInt(newJobFamilyPremium, 10);
        if (newJobOffered && family > 0) params.familyPremium = family;
        return params;
      }
      case 'losing_employment': {
        const params: Record<string, unknown> = {
          who: jobWho,
          weeksOut,
          claimMonth: claimMonth(household.year),
        };
        if (payVaried) params.quarterlyWages = quarters.map((q) => parseInt(q, 10) || 0);
        if (partTimePay) params.partTimeWeeklyEarnings = parseInt(partTimePay, 10) || 0;
        if (weeksWorked) params.weeksWorked = parseInt(weeksWorked, 10);
        if (hoursPerWeek && hoursPerWeek !== '40') params.hoursPerWeek = parseInt(hoursPerWeek, 10) || 40;
        if (useCobra) {
          params.cobra = true;
          params.cobraPremium = parseInt(cobraPremium, 10) || 0;
        }
        return params;
      }
      case 'losing_esi':
        return {};
      default:
        return {};
    }
  }

  function canApply(): boolean {
    switch (eventType) {
      case 'changing_income': {
        if (newIncome === '') return false;
        const changedSelf = (parseInt(newIncome, 10) || 0) !== household.income;
        const changedSpouse =
          married && (parseInt(newSpouseIncome, 10) || 0) !== (household.spouseIncome ?? 0);
        return changedSelf || changedSpouse;
      }
      case 'new_job':
        return newJobPay !== '' && parseInt(newJobPay, 10) >= 0;
      case 'moving_states':
        return newState !== '' && newCounty !== '' && !samePlace;
      case 'getting_married':
        return spouseAge !== '' && parseInt(spouseAge, 10) >= 18;
      case 'losing_employment': {
        if (jobPay <= 0 || weeksOut < 1 || weeksOut > 52) return false;
        if (payVaried && quarters.reduce((sum, q) => sum + (parseInt(q, 10) || 0), 0) <= 0) return false;
        const worked = weeksWorked === '' ? null : parseInt(weeksWorked, 10);
        if (worked !== null && (isNaN(worked) || worked < 0 || worked > 52)) return false;
        if (useCobra && !(parseInt(cobraPremium, 10) > 0)) return false;
        return true;
      }
      case 'having_baby':
      case 'pregnancy':
      case 'ending_pregnancy':
      case 'divorce':
      case 'losing_esi':
        return true;
      default:
        return false;
    }
  }

  function addAnother() {
    if (!eventType || !canApply()) return;
    setQueued((prev) => [...prev, { type: eventType, params: buildParams() }]);
    setEventType(null);
    resetEventFields();
    setStep(1);
  }

  function run() {
    if (eventType && canApply()) {
      onApply([...queued, { type: eventType, params: buildParams() }]);
    } else if (queued.length > 0) {
      onApply(queued);
    }
  }

  function removeQueued(index: number) {
    setQueued((prev) => prev.filter((_, i) => i !== index));
  }

  const eventLabel = (t: LifeEventType) => LIFE_EVENTS.find((e) => e.type === t)?.label ?? t;

  // Display step number continues from the household wizard (steps 1-6).
  const wizardStep = step === 1 ? 7 : 8;
  const progressPercent = (wizardStep / 8) * 100;

  return (
    <div>
      <div className="mb-6">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-medium text-gray-500">Step {wizardStep} of 8</span>
        </div>
        <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
          <div
            className="h-full bg-[#319795] rounded-full transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      <div className="card p-6 sm:p-8">
        {queued.length > 0 && (
          <div className="mb-5 p-4 bg-[#E6FFFA] rounded-xl border border-[#319795]/20">
            <div className="text-[10px] font-semibold uppercase tracking-widest text-[#285E61] mb-2">
              Changes so far (applied in order)
            </div>
            <div className="flex flex-wrap gap-2">
              {queued.map((evt, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white rounded-lg border border-[#319795]/30 text-sm font-medium text-gray-700"
                >
                  {eventLabel(evt.type)}
                  <button
                    type="button"
                    onClick={() => removeQueued(idx)}
                    className="p-0.5 text-gray-400 hover:text-gray-700 transition-colors"
                    aria-label={`Remove ${eventLabel(evt.type)}`}
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        {step === 1 && (
          <>
            <div className="mb-5">
              <h2 className="text-xl font-bold text-gray-900">
                {queued.length > 0 ? 'What else is changing?' : "What's changing?"}
              </h2>
              <p className="text-sm text-gray-500 mt-1">
                {queued.length > 0
                  ? 'Pick another life event, or run the scenario with the changes above.'
                  : 'Pick the life event you want to model.'}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {events.map((opt) => (
                <button
                  key={opt.type}
                  type="button"
                  onClick={() => pickEvent(opt.type)}
                  disabled={Boolean(opt.unavailable)}
                  className="text-left rounded-xl border-2 border-gray-200 enabled:hover:border-[#319795] enabled:hover:bg-[#E6FFFA]/50 disabled:opacity-60 disabled:cursor-not-allowed p-4 transition-all"
                >
                  <div className="text-sm font-semibold text-gray-900 mb-1">{opt.label}</div>
                  <div className="text-xs text-gray-500 leading-snug">{opt.unavailable ?? opt.description}</div>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 mt-6">
              {onBack ? (
                <button type="button" onClick={onBack} className="btn btn-ghost">
                  Back
                </button>
              ) : (
                <span />
              )}
              {queued.length > 0 && (
                <button type="button" onClick={run} className="btn btn-primary">
                  Run scenario ({queued.length} change{queued.length > 1 ? 's' : ''})
                </button>
              )}
            </div>
          </>
        )}

        {step === 2 && eventType && (
          <form
            action={FORM_ACTION}
            onSubmit={(e) => {
              e.preventDefault();
              if (canApply()) run();
            }}
          >
            <div className="mb-5">
              <h2 className="text-xl font-bold text-gray-900">{getStep2Heading(eventType)}</h2>
            </div>

            <div className="space-y-4">
              {eventType === 'having_baby' && (
                <div className="max-w-xs">
                  <FieldLabel>Number of babies</FieldLabel>
                  <select
                    value={numBabies}
                    onChange={(e) => setNumBabies(parseInt(e.target.value, 10))}
                    autoFocus
                    className={inputClass()}
                  >
                    <option value={1}>1 (single)</option>
                    <option value={2}>2 (twins)</option>
                    <option value={3}>3 (triplets)</option>
                  </select>
                </div>
              )}
              {eventType === 'having_baby' && household.pregnant && (
                <p className="text-sm text-gray-600 max-w-md">
                  The birth ends {household.pregnant === 'spouse' ? 'your spouse’s' : 'your'} pregnancy. Medicaid’s
                  pregnancy coverage continues through the state’s postpartum period.
                </p>
              )}
              {eventType === 'having_baby' && !household.pregnant && (
                <div className="max-w-md">
                  <FieldLabel>Who gives birth</FieldLabel>
                  <select
                    value={birthParent}
                    onChange={(e) => setBirthParent(e.target.value as 'none' | 'you' | 'spouse')}
                    className={inputClass()}
                  >
                    <option value="none">No one in the household (for instance, an adoption)</option>
                    <option value="you">Me</option>
                    {married && <option value="spouse">My spouse</option>}
                  </select>
                  <p className="text-xs text-gray-500 mt-1">
                    After a birth, Medicaid’s pregnancy coverage continues through the state’s postpartum period, and
                    WIC serves new mothers.
                  </p>
                </div>
              )}

              {eventType === 'pregnancy' && (
                <div className="max-w-md">
                  {married && (
                    <div className="max-w-xs mb-3">
                      <FieldLabel>Who is pregnant</FieldLabel>
                      <select
                        value={pregnancyWho}
                        onChange={(e) => setPregnancyWho(e.target.value as 'you' | 'spouse')}
                        autoFocus
                        className={inputClass()}
                      >
                        <option value="you">Me</option>
                        <option value="spouse">My spouse</option>
                      </select>
                    </div>
                  )}
                  <p className="text-sm text-gray-600">
                    The pregnancy is counted for the whole year. Medicaid covers pregnancy at higher incomes than other
                    adults and counts the baby in the household; WIC serves pregnant people.
                  </p>
                </div>
              )}

              {eventType === 'ending_pregnancy' && (
                <p className="text-sm text-gray-600 max-w-md">
                  The pregnancy ends without a birth, and Medicaid’s pregnancy coverage no longer applies to{' '}
                  {pregnantName}. For a birth, pick Having a baby instead.
                </p>
              )}

              {eventType === 'getting_married' && (
                <>
                  <div className="max-w-xs">
                    <FieldLabel>Spouse&apos;s age</FieldLabel>
                    <input
                      type="number"
                      min={18}
                      max={100}
                      value={spouseAge}
                      onChange={(e) => setSpouseAge(e.target.value)}
                      autoFocus
                      className={inputClass()}
                    />
                  </div>
                  <div className="max-w-xs">
                    <FieldLabel>Spouse&apos;s annual income</FieldLabel>
                    <MoneyInput value={spouseIncome} onChange={setSpouseIncome} />
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer text-sm text-gray-700 py-1">
                    <input
                      type="checkbox"
                      checked={spouseHasESI}
                      onChange={(e) => setSpouseHasESI(e.target.checked)}
                      className="checkbox"
                    />
                    Spouse has employer health insurance
                  </label>
                  {spouseHasESI && (
                    <div className="ml-6 flex flex-col gap-4 max-w-md">
                      {!household.hasESI && (
                        <div>
                          <FieldLabel>Will you join your spouse&apos;s plan?</FieldLabel>
                          <div className="flex flex-col gap-1.5 text-sm text-gray-700">
                            <label className="flex items-center gap-2 cursor-pointer">
                              <input
                                type="radio"
                                name="join-plan"
                                checked={joinSpousePlan}
                                onChange={() => setJoinSpousePlan(true)}
                              />
                              {household.childAges.length > 0
                                ? 'Yes, my children and I join it'
                                : 'Yes, I join it'}
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer">
                              <input
                                type="radio"
                                name="join-plan"
                                checked={!joinSpousePlan}
                                onChange={() => setJoinSpousePlan(false)}
                              />
                              No, we keep our current coverage
                            </label>
                          </div>
                          <p className="mt-1 text-xs text-gray-500">
                            Marriage opens a special enrollment period on a spouse&apos;s employer plan. A baby
                            joins the plan too.
                          </p>
                        </div>
                      )}
                      {!household.hasESI && !joinSpousePlan && (
                        <PremiumField
                          value={spouseFamilyPremium}
                          onChange={setSpouseFamilyPremium}
                          label="What family coverage would cost your spouse"
                          hint={`The share of the premium for covering you too. At ${ESI_AFFORDABILITY[household.year] ?? ESI_AFFORDABILITY[DEFAULT_YEAR]}% of household income or less, the plan counts as affordable, and those not on it can’t get the premium tax credit. Optional: left blank, it isn’t tested.`}
                        />
                      )}
                      <PremiumField
                        value={spouseEsiPremium}
                        onChange={setSpouseEsiPremium}
                        label="What your spouse pays for it"
                        hint={
                          joinSpousePlan && !household.hasESI
                            ? 'Your spouse’s share of the premium once you join, usually for family coverage. Optional: left blank, no employer premium is counted.'
                            : 'Your spouse’s share of the premium, taken from pay. Optional: left blank, no employer premium is counted.'
                        }
                      />
                    </div>
                  )}
                  {household.hasESI && !spouseHasESI && (
                    <div className="ml-6 max-w-md">
                      <PremiumField
                        value={ownFamilyPremium}
                        onChange={setOwnFamilyPremium}
                        label="What family coverage on your plan would cost you"
                        hint={`The share of the premium for covering your spouse too. At ${ESI_AFFORDABILITY[household.year] ?? ESI_AFFORDABILITY[DEFAULT_YEAR]}% of household income or less, the plan counts as affordable, and your spouse can’t get the premium tax credit. Optional: left blank, it isn’t tested.`}
                      />
                    </div>
                  )}
                  <div>
                    <FieldLabel>Spouse&apos;s children (under 18)</FieldLabel>
                    <div className="flex flex-col gap-2 max-w-xs">
                      {spouseChildAges.length === 0 && (
                        <p className="text-xs text-gray-400">None</p>
                      )}
                      {spouseChildAges.map((childAge, i) => (
                        <div key={i} className="flex items-center gap-2">
                          <span className="text-xs text-gray-500 w-14 shrink-0">Child {i + 1}</span>
                          <input
                            type="number"
                            min={0}
                            max={17}
                            value={childAge}
                            onChange={(e) => {
                              const next = [...spouseChildAges];
                              const v = e.target.value;
                              if (v === '') next[i] = '';
                              else {
                                const n = parseInt(v, 10);
                                next[i] = isNaN(n) ? '' : Math.min(17, Math.max(0, n));
                              }
                              setSpouseChildAges(next);
                            }}
                            className={inputClass()}
                            placeholder="Age"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setSpouseChildAges(spouseChildAges.filter((_, j) => j !== i))
                            }
                            className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded"
                            aria-label={`Remove spouse's child ${i + 1}`}
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          spouseChildAges.length < 10 && setSpouseChildAges([...spouseChildAges, 0])
                        }
                        className="self-start inline-flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-[#2C7A7B] bg-[#E6FFFA] hover:bg-[#B2F5EA] rounded-lg transition-colors"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
                        </svg>
                        Add child
                      </button>
                    </div>
                  </div>
                </>
              )}

              {eventType === 'divorce' && (
                <>
                  {household.childAges.length > 0 ? (
                    <div className="max-w-xs">
                      <FieldLabel>
                        Children staying with you (of {household.childAges.length})
                      </FieldLabel>
                      <input
                        type="number"
                        min={0}
                        max={household.childAges.length}
                        value={childrenKeeping}
                        onChange={(e) =>
                          setChildrenKeeping(
                            Math.min(
                              household.childAges.length,
                              Math.max(0, parseInt(e.target.value, 10) || 0),
                            ),
                          )
                        }
                        autoFocus
                        className={inputClass()}
                      />
                    </div>
                  ) : (
                    <p className="text-sm text-gray-600">
                      Click Run scenario to model the divorce.
                    </p>
                  )}
                </>
              )}

              {eventType === 'moving_states' && (
                <div className="max-w-sm">
                  <FieldLabel>State</FieldLabel>
                  <select
                    aria-label="New state"
                    value={newState}
                    onChange={(e) => {
                      setNewState(e.target.value);
                      setNewCounty(onlyCounty(e.target.value));
                      setNewZip('');
                    }}
                    autoFocus
                    className={inputClass()}
                  >
                    <option value="" disabled>Select a state</option>
                    {US_STATES.map((s) => (
                      <option key={s.code} value={s.code}>{s.name}</option>
                    ))}
                  </select>
                  <div className="mt-4 flex flex-col gap-4">
                    <CountyPicker
                      id="move"
                      state={newState}
                      county={newCounty}
                      zip={newZip}
                      onCountyChange={(c) => {
                        setNewCounty(c);
                        setNewZip('');
                      }}
                      onZipChange={setNewZip}
                    />
                    {samePlace && (
                      <p className="text-xs text-gray-500">This is where you live now. Pick a different county or state.</p>
                    )}
                  </div>
                </div>
              )}

              {eventType === 'changing_income' && (
                <>
                  <div className="max-w-xs">
                    <FieldLabel>{married ? 'Your new annual income' : 'New annual income'}</FieldLabel>
                    <MoneyInput value={newIncome} onChange={setNewIncome} autoFocus />
                    <p className="mt-1.5 text-xs text-gray-500">
                      Current: ${household.income.toLocaleString()}
                    </p>
                  </div>
                  {married && (
                    <div className="max-w-xs">
                      <FieldLabel>Spouse&apos;s new annual income</FieldLabel>
                      <MoneyInput value={newSpouseIncome} onChange={setNewSpouseIncome} />
                      <p className="mt-1.5 text-xs text-gray-500">
                        Current: ${(household.spouseIncome ?? 0).toLocaleString()}
                      </p>
                    </div>
                  )}
                  <MonthField
                    value={incomeMonth}
                    onChange={setIncomeMonth}
                    label="Starting in"
                    hint="January means the whole year at the new income; otherwise the months before keep the current income."
                  />
                </>
              )}

              {eventType === 'new_job' && (
                <>
                  {married && (
                    <div className="max-w-xs">
                      <FieldLabel>Who starts the job?</FieldLabel>
                      <select
                        value={newJobWho}
                        onChange={(e) => setNewJobWho(e.target.value as 'you' | 'spouse')}
                        className={inputClass()}
                      >
                        <option value="you">You</option>
                        <option value="spouse">Your spouse</option>
                      </select>
                    </div>
                  )}
                  <div className="max-w-xs">
                    <FieldLabel>Pay at the new job, per year</FieldLabel>
                    <MoneyInput value={newJobPay} onChange={setNewJobPay} autoFocus />
                    <p className="mt-1.5 text-xs text-gray-500">
                      {newJobCurrentPay > 0
                        ? `Replaces current pay of $${newJobCurrentPay.toLocaleString()} a year.`
                        : 'No current pay.'}
                    </p>
                  </div>
                  <MonthField
                    value={newJobMonth}
                    onChange={setNewJobMonth}
                    label="Starts in"
                    hint="January means the whole year at the new job; otherwise the months before keep the current pay and coverage."
                  />
                  <div className="max-w-md">
                    <FieldLabel>Health coverage through the new job</FieldLabel>
                    <div className="flex flex-col gap-1.5 text-sm text-gray-700">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="radio" name="new-job-plan" checked={!newJobPlan} onChange={() => setNewJobPlan(false)} />
                        No employer plan
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="radio" name="new-job-plan" checked={newJobPlan} onChange={() => setNewJobPlan(true)} />
                        {newJobWho === 'spouse' ? 'An employer plan, which your spouse takes' : 'An employer plan, which I take'}
                      </label>
                    </div>
                    {newJobPlan && (
                      <div className="mt-3 flex flex-col gap-4 max-w-xs">
                        <PremiumField
                          value={newJobPremium}
                          onChange={setNewJobPremium}
                          label={newJobWho === 'spouse' ? 'What your spouse pays for it' : 'What you pay for it'}
                        />
                        {married && !otherHolds && (
                          <label className="flex items-center gap-2 cursor-pointer text-sm text-gray-700">
                            <input
                              type="checkbox"
                              checked={newJobSpouseJoins}
                              onChange={(e) => setNewJobSpouseJoins(e.target.checked)}
                              className="checkbox"
                            />
                            {newJobWho === 'spouse' ? 'I join it' : 'My spouse joins it'}
                          </label>
                        )}
                        {newJobOffered && (
                          <PremiumField
                            value={newJobFamilyPremium}
                            onChange={setNewJobFamilyPremium}
                            label="What family coverage would cost"
                            hint={`The share of the premium for covering the family. At ${ESI_AFFORDABILITY[household.year] ?? ESI_AFFORDABILITY[DEFAULT_YEAR]}% of household income or less, the plan counts as affordable, and family members not on it can’t get the premium tax credit. Optional: left blank, it isn’t tested.`}
                          />
                        )}
                      </div>
                    )}
                    <p className="mt-2 text-xs text-gray-500">
                      {newJobPlan
                        ? `From ${MONTH_NAMES[newJobMonth - 1]}, the plan covers ${newJobWho === 'spouse' ? 'your spouse' : 'you'}${household.childAges.length > 0 && household.childrenOnPlan !== false ? ' and the children' : ''}${married && !otherHolds && newJobSpouseJoins ? (newJobWho === 'spouse' ? ' and you' : ' and your spouse') : ''}.`
                        : newJobHolds
                          ? `The plan through the current job ends in ${MONTH_NAMES[newJobMonth - 1]}.`
                          : 'Health coverage stays as it is.'}
                    </p>
                  </div>
                </>
              )}

              {eventType === 'losing_employment' && (
                <>
                  {married && household.spouseIncome > 0 && household.income > 0 && (
                    <div className="max-w-xs">
                      <FieldLabel>Who loses their job?</FieldLabel>
                      <select
                        value={jobWho}
                        onChange={(e) => {
                          setJobWho(e.target.value as 'you' | 'spouse');
                          setPayVaried(false);
                        }}
                        className={inputClass()}
                      >
                        <option value="you">You</option>
                        <option value="spouse">Your spouse</option>
                      </select>
                    </div>
                  )}
                  <div className="max-w-md">
                    <label htmlFor="weeks-out" className="block">
                      <FieldLabel>Weeks out of work: {weeksOut}</FieldLabel>
                    </label>
                    <input
                      id="weeks-out"
                      type="range"
                      min={1}
                      max={52}
                      value={weeksOut}
                      onChange={(e) => setWeeksOut(parseInt(e.target.value, 10))}
                      className="w-full accent-[#319795]"
                    />
                    <p className="mt-1 text-xs text-gray-500">
                      The year assumes a return to the same pay (${jobPay.toLocaleString()} a year)
                      after this many weeks.
                    </p>
                  </div>
                  <div>
                    <FieldLabel>Pay over the past year</FieldLabel>
                    <div className="flex flex-wrap gap-4 text-sm text-gray-700">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="pay-pattern"
                          checked={!payVaried}
                          onChange={() => setPayVaried(false)}
                        />
                        About the same each month
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="pay-pattern"
                          checked={payVaried}
                          onChange={() => {
                            setPayVaried(true);
                            if (quarters.length !== 4) startQuarters(jobPay);
                          }}
                        />
                        It varied (enter by quarter)
                      </label>
                    </div>
                    {payVaried && (
                      <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 max-w-2xl">
                        {quarters.map((q, i) => (
                          <div key={i}>
                            <div className="text-xs text-gray-500 mb-1">
                              {['Oldest quarter', 'Second', 'Third', 'Most recent'][i]}
                            </div>
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label={`Quarter ${i + 1} wages`}
                              value={q}
                              onChange={(e) => {
                                const next = [...quarters];
                                next[i] = e.target.value.replace(/[^0-9]/g, '');
                                setQuarters(next);
                              }}
                              className={inputClass()}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                    <p className="mt-1.5 text-xs text-gray-500">
                      States set the benefit from wages in a base period, usually the first four of the last
                      five completed calendar quarters.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-2xl">
                    <div>
                      <FieldLabel>Part-time pay per week (if any)</FieldLabel>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={partTimePay}
                        onChange={(e) => setPartTimePay(e.target.value.replace(/[^0-9]/g, ''))}
                        placeholder="0"
                        className={inputClass()}
                      />
                      <p className="mt-1 text-xs text-gray-500">Most states reduce the weekly benefit for earnings.</p>
                    </div>
                  </div>
                  <details className="text-sm text-gray-700">
                    <summary className="cursor-pointer font-medium text-[#2C7A7B]">More about the job</summary>
                    <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-2xl">
                      <div>
                        <FieldLabel>Weeks worked in the past year</FieldLabel>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={weeksWorked}
                          onChange={(e) => setWeeksWorked(e.target.value.replace(/[^0-9]/g, ''))}
                          placeholder="13 per quarter with pay"
                          className={inputClass()}
                        />
                        <p className="mt-1 text-xs text-gray-500">Used in New Jersey, Ohio and Pennsylvania.</p>
                      </div>
                      <div>
                        <FieldLabel>Usual hours per week</FieldLabel>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={hoursPerWeek}
                          onChange={(e) => setHoursPerWeek(e.target.value.replace(/[^0-9]/g, ''))}
                          className={inputClass()}
                        />
                        <p className="mt-1 text-xs text-gray-500">Used in Oregon and Washington.</p>
                      </div>
                    </div>
                  </details>
                  {jobHasESI && monthsOut(weeksOut) > 0 && (
                    <div className="max-w-md">
                      <FieldLabel>Health coverage while out of work</FieldLabel>
                      <div className="flex flex-col gap-1.5 text-sm text-gray-700">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input type="radio" name="out-of-work-coverage" checked={!cobra} onChange={() => setCobra(false)} />
                          A marketplace plan, or Medicaid or CHIP if eligible
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input type="radio" name="out-of-work-coverage" checked={cobra} onChange={() => setCobra(true)} />
                          Keep the employer plan through COBRA
                        </label>
                      </div>
                      {cobra && (
                        <div className="mt-3 max-w-xs">
                          <PremiumField
                            value={cobraPremium}
                            onChange={setCobraPremium}
                            label="COBRA premium"
                            required
                            hint="From the COBRA election notice, for everyone on the plan: up to the plan’s full cost plus 2%."
                          />
                        </div>
                      )}
                    </div>
                  )}
                  <p className="text-xs text-gray-500">
                    {coverageNote(jobHasESI, weeksOut, useCobra)}
                  </p>
                </>
              )}

              {eventType === 'losing_esi' && (
                <p className="text-sm text-gray-600">
                  Employer health insurance ends for everyone who has it. Click Run scenario to
                  see what changes.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 mt-6">
              <button type="button" onClick={() => setStep(1)} className="btn btn-ghost">
                Pick a different event
              </button>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={addAnother}
                  disabled={!canApply()}
                  className="btn btn-secondary"
                >
                  Add another change
                </button>
                <button type="submit" disabled={!canApply()} className="btn btn-primary">
                  Run scenario
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function getStep2Heading(eventType: LifeEventType): string {
  switch (eventType) {
    case 'having_baby': return 'Tell us about the new arrival';
    case 'pregnancy': return 'About the pregnancy';
    case 'ending_pregnancy': return 'Confirm';
    case 'getting_married': return 'Tell us about your future spouse';
    case 'divorce': return 'A few details about the split';
    case 'moving_states': return 'Where are you moving?';
    case 'changing_income': return "What's the new income?";
    case 'new_job': return 'About the new job';
    case 'losing_employment': return 'About the job loss';
    case 'losing_esi': return 'Confirm';
  }
}
