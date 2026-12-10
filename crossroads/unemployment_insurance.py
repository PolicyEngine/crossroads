"""State unemployment insurance (UI) estimate for one household member.

One policyengine-us run with an axis over the weeks claimed (0 to 52) gives
the cumulative benefit for each spell length. The weekly benefit, paid
weeks, waiting weeks and maximum benefit are read from that curve.
"""

from __future__ import annotations

from collections import Counter
from typing import TYPE_CHECKING, Any

from .config import STATE_NAMES, UI_PENDING_STATES, UI_SUPPORTED_STATES, UI_YEARS, YEAR
from .simulation import get_system, simulation
from .ui_inputs import Claim, WageHistory, all_state_inputs, benefit_variable, weeks_variable

if TYPE_CHECKING:
    from .household import Household

MAX_WEEKS = 52


def unsupported_reason(state: str, year: int = YEAR) -> str | None:
    """Why a state's UI can't be estimated, or None if it can."""
    name = STATE_NAMES.get(state, state)
    if state in UI_PENDING_STATES:
        return f"Unemployment insurance for {name} is not modeled yet"
    if state not in UI_SUPPORTED_STATES:
        return f"Unknown state: {state}"
    if year not in UI_YEARS:
        years = " and ".join(str(y) for y in UI_YEARS)
        return f"Unemployment insurance is modeled for the {years} tax years only"
    return None


def read_curve(cumulative: list[float]) -> dict[str, Any]:
    """Weekly benefit, duration and waiting weeks from the cumulative curve.

    cumulative[k] is the benefit for k weeks out of work (k = 0..52).

    - weeklyBenefit: the most common weekly payment. Not the largest: some
      states (TX, TN, KY) repay the waiting week later as a double payment,
      and a capped final week can be smaller.
    - benefitWeeks: maximum benefit / weekly benefit, the usual measure of
      how many weeks of benefits the claim holds.
    - waitingWeeks: unpaid weeks before the first payment (some states repay
      them later).
    - lastPaidWeek: weeks out of work until benefits run out.
    """
    increments = [round(cumulative[k] - cumulative[k - 1], 2) for k in range(1, len(cumulative))]
    paid = [x for x in increments if x > 0.005]
    maximum = round(cumulative[-1], 2)
    if not paid:
        return {
            "eligible": False,
            "weeklyBenefit": 0.0,
            "benefitWeeks": 0.0,
            "waitingWeeks": 0,
            "lastPaidWeek": 0,
            "maximumBenefit": maximum,
        }
    counts = Counter(paid)
    weekly = max(counts, key=lambda x: (counts[x], x))
    first = next(k for k, x in enumerate(increments) if x > 0.005)
    last = max(k for k, x in enumerate(increments) if x > 0.005) + 1
    return {
        "eligible": True,
        "weeklyBenefit": weekly,
        "benefitWeeks": round(maximum / weekly, 1),
        "waitingWeeks": first,
        "lastPaidWeek": last,
        "maximumBenefit": maximum,
    }


def ok_taxable_wage_base(year: int) -> float:
    return float(
        get_system().parameters(f"{year}-01-01").gov.states.ok.tax.payroll.unemployment.taxable_wage_base
    )


def ui_curve(household: Household, member_index: int, wages: WageHistory, claim: Claim) -> list[float]:
    """Cumulative benefit for 0..52 weeks out of work.

    The claimant has no earnings in the run (part-time pay in the weeks
    claimed enters through the state's weekly earnings input); everyone else
    keeps their income.
    """
    state = household.state
    year = household.year
    situation = household.to_situation()
    person = f"person_{member_index}"
    inputs = all_state_inputs(state, wages, claim, ok_taxable_wage_base(year) if state == "OK" else None)
    situation["people"][person]["employment_income"] = {year: 0.0}
    situation["people"][person]["unemployment_compensation"] = {year: 0.0}
    for name, value in inputs.items():
        situation["people"][person][name] = {year: value}
    # Without an index the axis would vary the first person's weeks; the
    # claimant may be the spouse.
    situation["axes"] = [[{
        "name": weeks_variable(state),
        "min": 0,
        "max": MAX_WEEKS,
        "count": MAX_WEEKS + 1,
        "period": str(year),
        "index": member_index,
    }]]
    sim = simulation(situation)
    values = sim.calculate(benefit_variable(state), year)
    people_per_copy = len(household.members)
    return [float(x) for x in values[member_index::people_per_copy]]


def estimate(household: Household, member_index: int, wages: WageHistory, claim: Claim,
             weeks_out_of_work: int) -> dict[str, Any]:
    """The UI estimate the results panel shows."""
    cumulative = ui_curve(household, member_index, wages, claim)
    curve = read_curve(cumulative)
    annual = sum(wages.quarters)
    weekly_wage = annual / MAX_WEEKS
    return {
        **curve,
        "state": household.state,
        "stateName": STATE_NAMES[household.state],
        "memberIndex": member_index,
        "weeksOutOfWork": weeks_out_of_work,
        "benefitForWeeksOut": round(cumulative[weeks_out_of_work], 2),
        "previousWeeklyWage": round(weekly_wage, 2),
        "replacementRate": (round(curve["weeklyBenefit"] / weekly_wage, 4) if weekly_wage > 0 else None),
        "cumulativeByWeek": [round(x, 2) for x in cumulative],
    }
