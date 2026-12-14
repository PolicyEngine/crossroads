'use client';

import { useState } from 'react';
import { Household, US_STATES } from '@/types';
import { LA_COUNTY, onlyCounty } from '@/lib/counties';
import { DEFAULT_YEAR, ESI_AFFORDABILITY, TAX_YEARS } from '@/lib/states';
import CountyPicker from './CountyPicker';
import { FORM_ACTION } from '@/lib/analytics';

interface HouseholdWizardProps {
  onComplete: (household: Household) => void;
  onPartialChange?: (partial: Partial<Household>) => void;
  /** A household to edit: the wizard opens on its last step, filled in. */
  initial?: Household | null;
}

type FilingStatus = Household['filingStatus'];

// The change wizard adds 2 more steps after household entry (event picker,
// event details). Display the household steps as part of the same 8-step
// flow so the user sees a continuous progress bar.
const TOTAL_STEPS_INCLUDING_CHANGE = 8;

function isMarriedStatus(status: FilingStatus): boolean {
  return status === 'married_jointly' || status === 'married_separately';
}

const FILING_OPTIONS: { label: string; value: FilingStatus }[] = [
  { label: 'Single', value: 'single' },
  { label: 'Married filing jointly', value: 'married_jointly' },
  { label: 'Married filing separately', value: 'married_separately' },
  { label: 'Head of household', value: 'head_of_household' },
];

// Married households: who is on an employer plan, and through whose job.
type PlanChoice = 'none' | 'you' | 'spouse' | 'each' | 'yours' | 'spouses';
const PLAN_CHOICES: { value: PlanChoice; label: string }[] = [
  { value: 'none', label: 'Neither of us' },
  { value: 'you', label: 'Me, through my job' },
  { value: 'spouse', label: 'My spouse, through their job' },
  { value: 'each', label: 'Both of us, each through our own job' },
  { value: 'yours', label: 'Both of us, through my job' },
  { value: 'spouses', label: 'Both of us, through my spouse’s job' },
];

function planCoverage(choice: PlanChoice): Pick<Household, 'hasESI' | 'spouseHasESI' | 'sharedPlan'> {
  return {
    hasESI: choice !== 'none' && choice !== 'spouse',
    spouseHasESI: choice !== 'none' && choice !== 'you',
    sharedPlan: choice === 'yours' ? 'you' : choice === 'spouses' ? 'spouse' : undefined,
  };
}

function planChoice(hasESI: boolean, spouseHasESI: boolean, sharedPlan?: 'you' | 'spouse'): PlanChoice {
  if (hasESI && spouseHasESI) return sharedPlan === 'you' ? 'yours' : sharedPlan === 'spouse' ? 'spouses' : 'each';
  return hasESI ? 'you' : spouseHasESI ? 'spouse' : 'none';
}

function optionClass(selected: boolean): string {
  return `w-full text-left px-4 py-3 rounded-xl border-2 font-medium transition-all mb-2 ${
    selected
      ? 'border-[#319795] bg-[#E6FFFA] text-[#285E61]'
      : 'border-gray-200 text-gray-900 hover:border-[#319795] hover:bg-[#E6FFFA]'
  }`;
}

function MoneyInput({
  value,
  onChange,
  autoFocus = false,
  suffix = '/yr',
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
  suffix?: string;
  label?: string;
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
        aria-label={label}
        className="flex-1 text-base px-3 py-2.5 focus:outline-none min-w-0"
      />
      <span className="px-3 text-gray-400 text-xs bg-gray-50 border-l border-gray-200 py-2.5">{suffix}</span>
    </div>
  );
}

/** A monthly health premium; optional unless required is set. */
export function PremiumField({
  value,
  onChange,
  label,
  hint = 'Your share of the premium, taken from pay. Optional: left blank, no employer premium is counted.',
  required = false,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  hint?: string;
  required?: boolean;
}) {
  return (
    <div>
      <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-500 mb-1.5">
        {label}
        {required ? '' : ' (optional)'}
      </div>
      <MoneyInput value={value} onChange={onChange} suffix="/mo" label={`${label}, per month`} />
      <p className="mt-1 text-xs text-gray-500">{hint}</p>
    </div>
  );
}

export default function HouseholdWizard({ onComplete, onPartialChange, initial }: HouseholdWizardProps) {
  const editing = Boolean(initial);
  const initialMarried = initial ? isMarriedStatus(initial.filingStatus) : false;
  const [step, setStep] = useState(editing ? 6 : 1);

  const [state, setState] = useState(initial?.state ?? '');
  const [county, setCounty] = useState(initial?.county ?? '');
  const [zip, setZip] = useState(initial?.zipCode ?? '');
  const [year, setYear] = useState(initial?.year ?? DEFAULT_YEAR);
  // A household opened from an older link can carry a year no longer offered.
  const yearOptions = [...TAX_YEARS, ...(TAX_YEARS.includes(year) ? [] : [year])].sort((a, b) => b - a);

  const [filingStatus, setFilingStatus] = useState<FilingStatus>(initial?.filingStatus ?? 'single');
  const [filingTouched, setFilingTouched] = useState(editing);

  const [age, setAge] = useState<string>(initial ? String(initial.age) : '');
  const [spouseAge, setSpouseAge] = useState<string>(
    initial && initialMarried ? String(initial.spouseAge) : '',
  );

  const [income, setIncome] = useState<string>(initial ? String(initial.income) : '');
  const [spouseIncome, setSpouseIncome] = useState<string>(
    initial && initialMarried ? String(initial.spouseIncome) : '',
  );

  const [hasESI, setHasESI] = useState(initial?.hasESI ?? false);
  const [spouseHasESI, setSpouseHasESI] = useState(initial?.spouseHasESI ?? false);
  const [esiTouched, setEsiTouched] = useState(editing);
  const [esiPremium, setEsiPremium] = useState<string>(initial?.esiPremium ? String(initial.esiPremium) : '');
  const [spouseEsiPremium, setSpouseEsiPremium] = useState<string>(
    initial?.spouseEsiPremium ? String(initial.spouseEsiPremium) : '',
  );
  const [sharedPlan, setSharedPlan] = useState<'you' | 'spouse' | undefined>(initial?.sharedPlan);
  const initialFamily = initial?.esiFamilyPremium ?? initial?.spouseEsiFamilyPremium;
  const [familyPremium, setFamilyPremium] = useState<string>(initialFamily ? String(initialFamily) : '');
  const [childrenOnPlan, setChildrenOnPlan] = useState<boolean>(initial?.childrenOnPlan !== false);
  const [pregnant, setPregnant] = useState<'you' | 'spouse' | undefined>(initial?.pregnant);

  const [hasKids, setHasKids] = useState<'yes' | 'no' | null>(
    initial ? (initial.childAges.length > 0 ? 'yes' : null) : null,
  );
  const [childAges, setChildAges] = useState<Array<number | ''>>(initial?.childAges ?? []);

  const married = isMarriedStatus(filingStatus);

  function buildPartial(overrides: Partial<Household> = {}): Partial<Household> {
    const partial: Partial<Household> = { year };
    if (state) partial.state = state;
    if (county) partial.county = county;
    if (filingTouched) partial.filingStatus = filingStatus;
    const myAge = parseInt(age, 10);
    if (!isNaN(myAge) && myAge > 0) partial.age = myAge;
    const mySpouseAge = parseInt(spouseAge, 10);
    if (!isNaN(mySpouseAge) && mySpouseAge > 0) partial.spouseAge = mySpouseAge;
    const myIncome = parseInt(income, 10);
    if (!isNaN(myIncome)) partial.income = myIncome;
    const mySpouseIncome = parseInt(spouseIncome, 10);
    if (!isNaN(mySpouseIncome)) partial.spouseIncome = mySpouseIncome;
    if (esiTouched) {
      partial.hasESI = hasESI;
      partial.spouseHasESI = spouseHasESI;
      Object.assign(partial, coverageFields(hasESI, spouseHasESI));
    }
    const enteredChildAges = childAges.map(Number).filter((n) => !isNaN(n));
    if (enteredChildAges.length > 0) partial.childAges = enteredChildAges;
    return { ...partial, ...overrides };
  }

  function goBack() {
    setStep((s) => Math.max(1, s - 1));
  }

  function goNext() {
    setStep((s) => s + 1);
    onPartialChange?.(buildPartial());
  }

  function selectFilingStatus(status: FilingStatus) {
    setFilingStatus(status);
    setFilingTouched(true);
    setStep(3);
    // Pass overrides because the React state setter above hasn't flushed yet.
    onPartialChange?.(buildPartial({ filingStatus: status }));
  }

  /** Whose job each plan comes through and the premiums entered for them (monthly). */
  function coverageFields(
    selfESI: boolean,
    partnerESI: boolean,
    shared: 'you' | 'spouse' | undefined = sharedPlan,
  ): Partial<Household> {
    const both = married && selfESI && partnerESI;
    const plan = both ? shared : undefined;
    const youHold = selfESI && plan !== 'spouse';
    const spouseHolds = married && partnerESI && plan !== 'you';
    // Children not on the plan, when someone has one.
    const kidsOff = !childrenOnPlan && hasKids === 'yes' && childAges.length > 0 && (youHold || spouseHolds);
    // A spouse or children not on the plan are offered family coverage on it
    // (on yours when you each have a plan).
    const offered = (married && selfESI !== partnerESI) || kidsOff;
    const amount = (text: string, applies: boolean) => {
      const n = parseInt(text, 10);
      return applies && n > 0 ? n : undefined;
    };
    return {
      sharedPlan: plan,
      esiPremium: amount(esiPremium, youHold),
      spouseEsiPremium: amount(spouseEsiPremium, spouseHolds),
      esiFamilyPremium: amount(familyPremium, offered && youHold),
      spouseEsiFamilyPremium: amount(familyPremium, offered && !youHold && spouseHolds),
      childrenOnPlan: kidsOff ? false : undefined,
    };
  }

  function pickPlan(choice: PlanChoice) {
    const fields = planCoverage(choice);
    if (choice === 'none') {
      setSharedPlan(undefined);
      selectESI(false, false, undefined);
      return;
    }
    setHasESI(fields.hasESI);
    setSpouseHasESI(fields.spouseHasESI);
    setSharedPlan(fields.sharedPlan);
    setEsiTouched(true);
  }

  function selectESI(selfESI: boolean, partnerESI: boolean, shared: 'you' | 'spouse' | undefined = sharedPlan) {
    setHasESI(selfESI);
    setSpouseHasESI(partnerESI);
    setEsiTouched(true);
    setStep(6);
    onPartialChange?.(
      buildPartial({ hasESI: selfESI, spouseHasESI: partnerESI, ...coverageFields(selfESI, partnerESI, shared) }),
    );
  }

  function addChild() {
    if (childAges.length < 10) setChildAges((prev) => [...prev, '']);
  }

  function removeChild(index: number) {
    setChildAges((prev) => prev.filter((_, i) => i !== index));
  }

  function updateChildAge(index: number, value: string) {
    setChildAges((prev) => {
      const next = [...prev];
      if (value === '') {
        next[index] = '';
      } else {
        const parsed = parseInt(value, 10);
        next[index] = isNaN(parsed) ? '' : Math.min(17, Math.max(0, parsed));
      }
      return next;
    });
  }

  function handleComplete(finalChildAges: Array<number | ''>) {
    const numericChildAges = finalChildAges.map((a) => (a === '' ? 0 : a));
    const household: Household = {
      state: state || 'CA',
      ...(county ? { county } : {}),
      ...(county === LA_COUNTY && zip.length === 5 ? { zipCode: zip } : {}),
      filingStatus,
      age: parseInt(age, 10) || 30,
      spouseAge: married ? parseInt(spouseAge, 10) || 30 : 30,
      income: parseInt(income, 10) || 0,
      spouseIncome: married ? parseInt(spouseIncome, 10) || 0 : 0,
      hasESI,
      spouseHasESI: married ? spouseHasESI : false,
      ...coverageFields(hasESI, married && spouseHasESI),
      ...(pregnant === 'you' || (pregnant === 'spouse' && married) ? { pregnant } : {}),
      ...(initial?.marketplacePlan === 'bronze' ? { marketplacePlan: 'bronze' as const } : {}),
      childAges: numericChildAges,
      year,
    };
    onComplete(household);
  }

  const progressPercent = (step / TOTAL_STEPS_INCLUDING_CHANGE) * 100;

  const step1Valid = state !== '' && county !== '' && (zip === '' || zip.length === 5);
  const step3Valid =
    age !== '' &&
    parseInt(age, 10) >= 18 &&
    (!married || (spouseAge !== '' && parseInt(spouseAge, 10) >= 18));
  const step4Valid = income !== '';

  return (
    <div>
      <div className="mb-6">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-medium text-gray-500">
            Step {step} of {TOTAL_STEPS_INCLUDING_CHANGE}
          </span>
        </div>
        <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
          <div
            className="h-full bg-[#319795] rounded-full transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      <div className="card p-8 animate-fadeIn" key={step}>
        {step === 1 && (
          <form action={FORM_ACTION} onSubmit={(e) => { e.preventDefault(); if (step1Valid) goNext(); }}>
            <h2 className="text-2xl font-bold text-gray-900 mb-2">Where do you live?</h2>
            <p className="text-sm text-gray-500 mb-6">
              State, county and tax year set which programs, rates and premiums apply.
            </p>
            <div className="flex flex-col gap-4 max-w-sm">
              <div>
                <label className="label" htmlFor="household-state">State</label>
                <select
                  id="household-state"
                  value={state}
                  onChange={(e) => {
                    setState(e.target.value);
                    setCounty(onlyCounty(e.target.value));
                    setZip('');
                  }}
                  autoFocus
                  className="select-field"
                >
                  <option value="" disabled>Select a state</option>
                  {US_STATES.map((s) => (
                    <option key={s.code} value={s.code}>{s.name}</option>
                  ))}
                </select>
              </div>
              <CountyPicker
                id="household"
                state={state}
                county={county}
                zip={zip}
                onCountyChange={(c) => {
                  setCounty(c);
                  setZip('');
                }}
                onZipChange={setZip}
              />
              <div>
                <label className="label" htmlFor="household-year">Tax year</label>
                <select
                  id="household-year"
                  value={year}
                  onChange={(e) => setYear(parseInt(e.target.value, 10))}
                  className="select-field"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end mt-8">
              <button type="submit" disabled={!step1Valid} className="btn btn-primary">
                Continue
              </button>
            </div>
          </form>
        )}

        {step === 2 && (
          <div>
            <h2 className="text-2xl font-bold text-gray-900 mb-2">How do you file your taxes?</h2>
            <p className="text-sm text-gray-500 mb-6">
              Head of household applies to single filers supporting a child or dependent.
            </p>
            <div className="flex flex-col gap-0">
              {FILING_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => selectFilingStatus(opt.value)}
                  className={optionClass(filingTouched && filingStatus === opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="flex justify-between mt-4">
              <button type="button" onClick={goBack} className="btn btn-ghost">
                Back
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <form action={FORM_ACTION} onSubmit={(e) => { e.preventDefault(); if (step3Valid) goNext(); }}>
            <h2 className="text-2xl font-bold text-gray-900 mb-2">
              {married ? 'About you and your spouse' : 'About you'}
            </h2>
            <p className="text-sm text-gray-500 mb-6" />
            <div className="flex flex-col gap-4">
              <div className="max-w-xs">
                <label className="label">Your age</label>
                <input
                  type="number"
                  min={18}
                  max={100}
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  onBlur={() => {
                    const parsed = parseInt(age, 10);
                    if (!isNaN(parsed)) setAge(String(Math.min(100, Math.max(18, parsed))));
                  }}
                  className="input-field text-lg"
                  autoFocus
                />
              </div>
              {married && (
                <div className="max-w-xs">
                  <label className="label">Your spouse&apos;s age</label>
                  <input
                    type="number"
                    min={18}
                    max={100}
                    value={spouseAge}
                    onChange={(e) => setSpouseAge(e.target.value)}
                    onBlur={() => {
                      const parsed = parseInt(spouseAge, 10);
                      if (!isNaN(parsed)) setSpouseAge(String(Math.min(100, Math.max(18, parsed))));
                    }}
                    className="input-field text-lg"
                  />
                </div>
              )}
              <div className="max-w-md mt-2">
                <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-500 mb-1.5">
                  {married ? 'Is either of you pregnant?' : 'Are you pregnant?'}
                </div>
                <div className="flex flex-col gap-1.5 text-sm text-gray-700">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="radio" name="pregnant" checked={!pregnant} onChange={() => setPregnant(undefined)} />
                    No
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="radio" name="pregnant" checked={pregnant === 'you'} onChange={() => setPregnant('you')} />
                    {married ? 'Yes, I am' : 'Yes'}
                  </label>
                  {married && (
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="radio" name="pregnant" checked={pregnant === 'spouse'} onChange={() => setPregnant('spouse')} />
                      Yes, my spouse is
                    </label>
                  )}
                </div>
                <p className="text-xs text-gray-500 mt-1.5">
                  Medicaid covers pregnancy at higher incomes than other adults, and counts the baby in the household.
                </p>
              </div>
            </div>
            <div className="flex justify-between mt-8">
              <button type="button" onClick={goBack} className="btn btn-ghost">
                Back
              </button>
              <button type="submit" disabled={!step3Valid} className="btn btn-primary">
                Continue
              </button>
            </div>
          </form>
        )}

        {step === 4 && (
          <form action={FORM_ACTION} onSubmit={(e) => { e.preventDefault(); if (step4Valid) goNext(); }}>
            <h2 className="text-2xl font-bold text-gray-900 mb-2">
              {married ? 'What do you each earn per year?' : 'What do you earn per year?'}
            </h2>
            <p className="text-sm text-gray-500 mb-6">
              Before taxes: wages, self-employment, and other earned income.
            </p>
            <div className="flex flex-col gap-4">
              <div className="max-w-xs">
                <label className="label">{married ? 'Your annual income' : 'Annual income'}</label>
                <MoneyInput value={income} onChange={setIncome} autoFocus />
              </div>
              {married && (
                <div className="max-w-xs">
                  <label className="label">Your spouse&apos;s annual income</label>
                  <MoneyInput value={spouseIncome} onChange={setSpouseIncome} />
                </div>
              )}
            </div>
            <div className="flex justify-between mt-8">
              <button type="button" onClick={goBack} className="btn btn-ghost">
                Back
              </button>
              <button type="submit" disabled={!step4Valid} className="btn btn-primary">
                Continue
              </button>
            </div>
          </form>
        )}

        {step === 5 && !married && (
          <form action={FORM_ACTION} onSubmit={(e) => { e.preventDefault(); selectESI(true, false); }}>
            <h2 className="text-2xl font-bold text-gray-900 mb-2">
              Do you have health insurance through an employer?
            </h2>
            <p className="text-sm text-gray-500 mb-6" />
            <div className="flex flex-col gap-0">
              <button
                type="button"
                onClick={() => { setHasESI(true); setEsiTouched(true); }}
                className={optionClass(esiTouched && hasESI)}
              >
                Yes
              </button>
              <button
                type="button"
                onClick={() => selectESI(false, false)}
                className={optionClass(esiTouched && !hasESI)}
              >
                No
              </button>
            </div>
            {esiTouched && hasESI && (
              <div className="mt-4 max-w-xs">
                <PremiumField value={esiPremium} onChange={setEsiPremium} label="What you pay for it" />
              </div>
            )}
            <div className="flex justify-between mt-4">
              <button type="button" onClick={goBack} className="btn btn-ghost">
                Back
              </button>
              {esiTouched && hasESI && (
                <button type="submit" className="btn btn-primary">
                  Continue
                </button>
              )}
            </div>
          </form>
        )}

        {step === 5 && married && (
          <form action={FORM_ACTION} onSubmit={(e) => { e.preventDefault(); selectESI(hasESI, spouseHasESI); }}>
            <h2 className="text-2xl font-bold text-gray-900 mb-2">
              Who has health insurance through an employer?
            </h2>
            <p className="text-sm text-gray-500 mb-6">And through whose job.</p>
            <div className="flex flex-col gap-0">
              {PLAN_CHOICES.map((choice) => (
                <button
                  key={choice.value}
                  type="button"
                  onClick={() => pickPlan(choice.value)}
                  className={optionClass(esiTouched && planChoice(hasESI, spouseHasESI, sharedPlan) === choice.value)}
                >
                  {choice.label}
                </button>
              ))}
            </div>
            {esiTouched && (hasESI || spouseHasESI) && (
              <div className="mt-4 flex flex-col gap-4 max-w-sm">
                {hasESI && sharedPlan !== 'spouse' && (
                  <PremiumField value={esiPremium} onChange={setEsiPremium} label="What you pay for it" />
                )}
                {spouseHasESI && sharedPlan !== 'you' && (
                  <PremiumField
                    value={spouseEsiPremium}
                    onChange={setSpouseEsiPremium}
                    label="What your spouse pays for it"
                  />
                )}
                {hasESI !== spouseHasESI && (
                  <PremiumField
                    value={familyPremium}
                    onChange={setFamilyPremium}
                    label={hasESI ? 'What family coverage would cost you' : 'What family coverage would cost your spouse'}
                    hint={`The share of the premium for covering you both. At ${ESI_AFFORDABILITY[year] ?? ESI_AFFORDABILITY[DEFAULT_YEAR]}% of household income or less, the plan counts as affordable, and ${hasESI ? 'your spouse' : 'you'} can’t get the premium tax credit. Optional: left blank, it isn’t tested.`}
                  />
                )}
              </div>
            )}
            <div className="flex justify-between mt-8">
              <button type="button" onClick={goBack} className="btn btn-ghost">
                Back
              </button>
              <button type="submit" disabled={!esiTouched} className="btn btn-primary">
                Continue
              </button>
            </div>
          </form>
        )}

        {step === 6 && hasKids !== 'yes' && (
          <div>
            <h2 className="text-2xl font-bold text-gray-900 mb-2">
              Do you have any children under 18?
            </h2>
            <p className="text-sm text-gray-500 mb-6" />
            <div className="flex flex-col gap-0">
              <button
                type="button"
                onClick={() => { setHasKids('yes'); if (childAges.length === 0) setChildAges(['']); }}
                className={optionClass(false)}
              >
                Yes
              </button>
              <button
                type="button"
                onClick={() => { setHasKids('no'); handleComplete([]); }}
                className={optionClass(hasKids === 'no')}
              >
                No
              </button>
            </div>
            <div className="flex justify-between mt-4">
              <button type="button" onClick={goBack} className="btn btn-ghost">
                Back
              </button>
            </div>
          </div>
        )}

        {step === 6 && hasKids === 'yes' && (
          <form
            action={FORM_ACTION}
            onSubmit={(e) => {
              e.preventDefault();
              if (childAges.length > 0) handleComplete(childAges);
            }}
          >
            <h2 className="text-2xl font-bold text-gray-900 mb-2">How old are your children?</h2>
            <p className="text-sm text-gray-500 mb-6" />
            <div className="flex flex-col gap-3 max-w-md">
              {childAges.map((childAge, index) => (
                <div key={index} className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
                  <span className="text-sm font-medium text-gray-600 w-16 shrink-0">
                    Child {index + 1}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={17}
                    value={childAge}
                    onChange={(e) => updateChildAge(index, e.target.value)}
                    onBlur={() => { if (childAge === '') updateChildAge(index, '0'); }}
                    className="input-field flex-1 py-2"
                  />
                  <button
                    type="button"
                    onClick={() => removeChild(index)}
                    className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-200 rounded-md transition-colors"
                    aria-label={`Remove child ${index + 1}`}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={addChild}
                disabled={childAges.length >= 10}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-[#2C7A7B] bg-[#E6FFFA] hover:bg-[#B2F5EA] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors self-start"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                Add child
              </button>
            </div>
            {(hasESI || (married && spouseHasESI)) && (
              <div className="mt-6 max-w-md">
                <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-500 mb-1.5">
                  Are your children on the employer plan?
                </div>
                <div className="flex flex-col gap-1.5 text-sm text-gray-700">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="radio" name="children-on-plan" checked={childrenOnPlan} onChange={() => setChildrenOnPlan(true)} />
                    Yes
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="radio" name="children-on-plan" checked={!childrenOnPlan} onChange={() => setChildrenOnPlan(false)} />
                    No (for instance, they have Medicaid or CHIP)
                  </label>
                </div>
                {!childrenOnPlan && !(married && hasESI !== spouseHasESI) && (
                  <div className="mt-3 max-w-xs">
                    <PremiumField
                      value={familyPremium}
                      onChange={setFamilyPremium}
                      label="What family coverage would cost"
                      hint={`The share of the premium for covering the children too. At ${ESI_AFFORDABILITY[year] ?? ESI_AFFORDABILITY[DEFAULT_YEAR]}% of household income or less, the plan counts as affordable, and children not on it can’t get the premium tax credit; Medicaid and CHIP don’t depend on it. Optional: left blank, it isn’t tested.`}
                    />
                  </div>
                )}
              </div>
            )}
            <div className="flex justify-between mt-8">
              <button
                type="button"
                onClick={() => { setHasKids(null); setChildAges([]); }}
                className="btn btn-ghost"
              >
                Back
              </button>
              <button type="submit" disabled={childAges.length === 0} className="btn btn-primary">
                Finish
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
