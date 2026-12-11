"""Map one wage history to each state's unemployment insurance inputs.

policyengine-us models each state's unemployment insurance (UI) program
with its own input variables (base-period wages, high-quarter wages and so
on, prefixed by the state). The calculator asks the user for one wage
history: the four quarters of the standard base period, oldest first. This
module derives every state's inputs from that history.

Pure Python (no policyengine-us import), so CI can test it without the
model. tests/test_unemployment_insurance.py checks against the pinned model
that every variable named here exists and that every state input is either
mapped here or listed in DEFAULTED_INPUTS with a reason.
"""

from __future__ import annotations

import datetime as _dt
from dataclasses import dataclass
from typing import Dict, Sequence, Tuple

# Generic fields derived from the wage history and the claim.
BASE_PERIOD_WAGES = "base_period_wages"
HIGH_QUARTER_WAGES = "high_quarter_wages"
SECOND_HIGH_QUARTER_WAGES = "second_high_quarter_wages"
THIRD_HIGH_QUARTER_WAGES = "third_high_quarter_wages"
QUARTERS_WITH_WAGES = "quarters_with_wages"
LAST_TWO_QUARTERS_WAGES = "last_two_quarters_wages"
HIGHEST_CONSECUTIVE_TWO_QUARTER_WAGES = "highest_consecutive_two_quarter_wages"
BASE_PERIOD_HOURS = "base_period_hours"
GROSS_WEEKLY_EARNINGS = "gross_weekly_earnings"
CLAIM_MONTH = "claim_month"
CLAIM_DAY_OF_YEAR = "claim_day_of_year"
CLAIM_DATE_YYYYMMDD = "claim_date_yyyymmdd"

_CORE = (BASE_PERIOD_WAGES, HIGH_QUARTER_WAGES, GROSS_WEEKLY_EARNINGS)

# For each state: variable suffix (after "<st>_ui_") -> generic field.
# Most suffixes equal the field name; the exceptions are spelled out.
STATE_FIELDS: Dict[str, Dict[str, str]] = {
    "AK": {f: f for f in _CORE + (QUARTERS_WITH_WAGES,)},
    "AL": {f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
    "AR": {f: f for f in (BASE_PERIOD_WAGES, GROSS_WEEKLY_EARNINGS, QUARTERS_WITH_WAGES)},
    "AZ": {**{f: f for f in _CORE + (QUARTERS_WITH_WAGES,)},
           "benefit_determination_day": CLAIM_DAY_OF_YEAR},
    "CA": {f: f for f in _CORE},
    "CO": {**{f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,
                                      HIGHEST_CONSECUTIVE_TWO_QUARTER_WAGES)},
           "claim_start_month": CLAIM_MONTH},
    "CT": {f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
    "DC": {f: f for f in _CORE + (QUARTERS_WITH_WAGES, SECOND_HIGH_QUARTER_WAGES)},
    "DE": {f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
    "FL": {f: f for f in _CORE + (QUARTERS_WITH_WAGES,)},
    "GA": {**{f: f for f in _CORE + (QUARTERS_WITH_WAGES, SECOND_HIGH_QUARTER_WAGES)},
           "claim_filing_month": CLAIM_MONTH},
    "HI": {f: f for f in _CORE + (QUARTERS_WITH_WAGES,)},
    "IA": {f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
    "ID": {f: f for f in _CORE},
    "IL": {f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
    "IN": {f: f for f in _CORE + (LAST_TWO_QUARTERS_WAGES,)},
    "KS": {f: f for f in _CORE + (QUARTERS_WITH_WAGES, SECOND_HIGH_QUARTER_WAGES)},
    "KY": {f: f for f in _CORE + (LAST_TWO_QUARTERS_WAGES,)},
    "LA": {f: f for f in _CORE + (QUARTERS_WITH_WAGES, SECOND_HIGH_QUARTER_WAGES)},
    "MA": {**{f: f for f in _CORE + (QUARTERS_WITH_WAGES, SECOND_HIGH_QUARTER_WAGES)},
           "benefit_year_start_day": CLAIM_DAY_OF_YEAR},
    "MD": {f: f for f in _CORE + (QUARTERS_WITH_WAGES,)},
    "ME": {f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
    "MI": {f: f for f in _CORE + (QUARTERS_WITH_WAGES,)},
    "MN": {**{f: f for f in _CORE},
           "benefit_account_effective_date": CLAIM_DATE_YYYYMMDD},
    "MO": {f: f for f in _CORE + (QUARTERS_WITH_WAGES, SECOND_HIGH_QUARTER_WAGES)},
    "MS": {f: f for f in _CORE + (QUARTERS_WITH_WAGES,)},
    "MT": {f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
    "NC": {**{f: f for f in (BASE_PERIOD_WAGES, GROSS_WEEKLY_EARNINGS,
                             LAST_TWO_QUARTERS_WAGES, QUARTERS_WITH_WAGES)},
           "claim_month": CLAIM_MONTH},
    "ND": {f: f for f in _CORE + (QUARTERS_WITH_WAGES, SECOND_HIGH_QUARTER_WAGES,
                                  THIRD_HIGH_QUARTER_WAGES)},
    "NE": {f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
    "NH": {f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
    # NJ and PA add weeks-worked inputs, set in state_inputs.
    "NJ": {f: f for f in (BASE_PERIOD_WAGES, GROSS_WEEKLY_EARNINGS)},
    "NM": {f: f for f in _CORE + (QUARTERS_WITH_WAGES,)},
    "NV": {f: f for f in _CORE + (QUARTERS_WITH_WAGES,)},
    "NY": {f: f for f in _CORE + (QUARTERS_WITH_WAGES, SECOND_HIGH_QUARTER_WAGES)},
    "OH": {f: f for f in (BASE_PERIOD_WAGES, GROSS_WEEKLY_EARNINGS)},
    "OR": {f: f for f in _CORE + (BASE_PERIOD_HOURS,)},
    "PA": {f: f for f in _CORE},
    "RI": {f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
    "SC": {f: f for f in _CORE},
    "SD": {f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
    "TN": {**{f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
           "claim_start_month": CLAIM_MONTH},
    "TX": {**{f: f for f in _CORE + (QUARTERS_WITH_WAGES,)},
           "claim_start_month": CLAIM_MONTH},
    "UT": {f: f for f in _CORE + (QUARTERS_WITH_WAGES,)},
    "VA": {**{f: f for f in _CORE + (QUARTERS_WITH_WAGES, SECOND_HIGH_QUARTER_WAGES)},
           "claim_effective_month": CLAIM_MONTH},
    "VT": {f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES,)},
    "WA": {**{f: f for f in _CORE + (SECOND_HIGH_QUARTER_WAGES, BASE_PERIOD_HOURS)},
           "claim_effective_day": CLAIM_DAY_OF_YEAR},
    "WI": {f: f for f in _CORE},
    "WV": {f: f for f in (BASE_PERIOD_WAGES, GROSS_WEEKLY_EARNINGS, QUARTERS_WITH_WAGES)},
    "WY": {f: f for f in _CORE},
}

# Oklahoma also needs taxable wages, so state_inputs builds its inputs.
SPECIAL_STATES = ("OK",)

# Read by states whose law fixes amounts for the whole benefit year (Wyoming
# so far). Set for every claim; states that don't read it ignore it.
BENEFIT_YEAR_START_DAY = "unemployment_insurance_benefit_year_start_day"

# Inputs the calculator leaves at policyengine-us defaults, with the reason.
# Requalification inputs default to a first claim (or one that has already
# requalified), as modeled_state_unemployment_compensation documents.
_REQUALIFICATION = "first claim: no prior benefit year (requalification not asked)"
_NO_BONUS = "no bonuses in the weeks claimed"
DEFAULTED_INPUTS: Dict[str, str] = {
    "ar_ui_is_succeeding_benefit_year_claim": _REQUALIFICATION,
    "ar_ui_wages_since_previous_claim": _REQUALIFICATION,
    "ct_ui_construction_worker": "not a construction worker (not asked)",
    "ct_ui_in_loco_parentis_claimant_id": (
        "children are counted from the household's tax unit, so no one stands "
        "in loco parentis"
    ),
    "id_ui_forecasted_unemployment_rate": (
        "left at 0, which applies the shortest duration tier; the official "
        "forecast is not wired in yet"
    ),
    "in_ui_prior_base_period_overlap_wages": _REQUALIFICATION,
    "in_ui_received_benefits_in_prior_benefit_year": _REQUALIFICATION,
    "in_ui_requalification_performed_insured_work": _REQUALIFICATION,
    "in_ui_requalification_wages": _REQUALIFICATION,
    "in_ui_requalification_weeks": _REQUALIFICATION,
    "md_ui_election_judge_weekly_earnings": "no election-judge pay",
    "mn_ui_has_prior_benefit_account": _REQUALIFICATION,
    "mn_ui_subsequent_covered_wages": _REQUALIFICATION,
    "nc_ui_disaster_related_unemployment": "not disaster-related",
    "ne_ui_previous_weekly_benefit_amount": _REQUALIFICATION,
    "ne_ui_wages_since_previous_claim": _REQUALIFICATION,
    "or_ui_post_preceding_benefit_year_wages": _REQUALIFICATION,
    "or_ui_received_preceding_benefit_year_benefits": _REQUALIFICATION,
    "pa_ui_full_time_weekly_wage": (
        "left at 0, so the benefit table sets the rate; L&I uses the full-time "
        "weekly wage only when a claimant appeals and asks for it"
    ),
    "tx_ui_has_prior_benefit_year": _REQUALIFICATION,
    "tx_ui_wages_since_prior_benefit_year": _REQUALIFICATION,
    "vt_ui_prior_benefit_year_weekly_benefit_amount": _REQUALIFICATION,
    "vt_ui_subsequent_wages": _REQUALIFICATION,
    "wa_ui_base_period_includes_pre_claim_wages": _REQUALIFICATION,
    "wa_ui_wages_since_prior_claim_separation": _REQUALIFICATION,
    "wi_ui_prior_weekly_benefit_amount": _REQUALIFICATION,
    "wi_ui_wages_since_prior_benefit_year_began": _REQUALIFICATION,
    "wv_ui_accepted_part_time_bonus_paid": _NO_BONUS,
    "wv_ui_accepted_part_time_wages": (
        "part-time pay in the weeks claimed enters as gross weekly earnings, "
        "without the exemption for an accepted part-time job"
    ),
    "wv_ui_not_separated_from_employment": "the claimant lost the job",
    "wv_ui_weekly_bonus_paid": _NO_BONUS,
    "wv_ui_weekly_bonus_payable": _NO_BONUS,
    "wy_ui_received_benefits_in_prior_benefit_year": _REQUALIFICATION,
    "wy_ui_wages_since_prior_benefit_year": _REQUALIFICATION,
}


def benefit_variable(state: str) -> str:
    """Annual benefit variable for a state's UI program."""
    return f"{state.lower()}_ui"


def weeks_variable(state: str) -> str:
    """Input every state's benefit reads for the number of weeks claimed."""
    return "weeks_unemployed"


@dataclass(frozen=True)
class WageHistory:
    """The claimant's standard base period and work pattern.

    quarters: wages in each of the four base-period quarters, oldest first.
    weeks_worked: weeks with earnings in the base period.
    hours_per_week: usual hours in a week of work.
    """

    quarters: Tuple[float, float, float, float]
    weeks_worked: int
    hours_per_week: float

    @classmethod
    def from_quarters(cls, quarters: Sequence[float], weeks_worked: int | None = None,
                      hours_per_week: float = 40.0) -> "WageHistory":
        if len(quarters) != 4:
            raise ValueError("quarterly_wages needs exactly four quarters")
        q = tuple(float(x) for x in quarters)
        if any(x < 0 for x in q):
            raise ValueError("quarterly wages can't be negative")
        if weeks_worked is None:
            weeks_worked = 13 * sum(1 for x in q if x > 0)
        weeks_worked = int(weeks_worked)
        if not 0 <= weeks_worked <= 52:
            raise ValueError("weeks_worked must be between 0 and 52")
        if not 0 <= float(hours_per_week) <= 100:
            raise ValueError("hours_per_week must be between 0 and 100")
        return cls(q, weeks_worked, float(hours_per_week))  # type: ignore[arg-type]

    @classmethod
    def steady(cls, annual_wages: float, **kwargs) -> "WageHistory":
        """Equal pay in each quarter."""
        return cls.from_quarters([annual_wages / 4] * 4, **kwargs)

    def summary(self) -> Dict[str, float]:
        q = self.quarters
        ranked = sorted(q, reverse=True)
        return {
            BASE_PERIOD_WAGES: sum(q),
            HIGH_QUARTER_WAGES: ranked[0],
            SECOND_HIGH_QUARTER_WAGES: ranked[1],
            THIRD_HIGH_QUARTER_WAGES: ranked[2],
            QUARTERS_WITH_WAGES: sum(1 for x in q if x > 0),
            LAST_TWO_QUARTERS_WAGES: q[2] + q[3],
            HIGHEST_CONSECUTIVE_TWO_QUARTER_WAGES: max(q[0] + q[1], q[1] + q[2], q[2] + q[3]),
            BASE_PERIOD_HOURS: self.weeks_worked * self.hours_per_week,
        }


@dataclass(frozen=True)
class Claim:
    """The claim being estimated.

    part_time_weekly_earnings: earnings in each claimed week (constant over
    the spell; 0 for full unemployment).
    claim_month: month (1-12) of the rules year the claim is filed.
    children: the claimant's children under 19 in the household.
    has_spouse / spouse_employed: whether the claimant has a spouse, and
    whether that spouse works.
    """

    year: int
    claim_month: int = 1
    part_time_weekly_earnings: float = 0.0
    children: int = 0
    has_spouse: bool = False
    spouse_employed: bool = False

    def __post_init__(self):
        if not 1 <= self.claim_month <= 12:
            raise ValueError("claim_month must be between 1 and 12")
        if self.part_time_weekly_earnings < 0:
            raise ValueError("part-time earnings can't be negative")

    def nj_dependents(self) -> int:
        """New Jersey dependents (N.J.S.A. 43:21-3(c)(2)(B)): none if the
        spouse works; otherwise the nonworking spouse and children under 19.
        Older full-time students and disabled adult children also count
        under the statute but aren't asked. The model caps the count at 3."""
        if self.spouse_employed:
            return 0
        return self.children + int(self.has_spouse)

    def fields(self) -> Dict[str, float]:
        first = _dt.date(self.year, self.claim_month, 1)
        return {
            GROSS_WEEKLY_EARNINGS: self.part_time_weekly_earnings,
            CLAIM_MONTH: self.claim_month,
            CLAIM_DAY_OF_YEAR: first.timetuple().tm_yday,
            CLAIM_DATE_YYYYMMDD: self.year * 10_000 + self.claim_month * 100 + 1,
        }


def state_inputs(state: str, wages: WageHistory, claim: Claim,
                 ok_taxable_wage_base: float | None = None) -> Dict[str, float]:
    """Person-level policyengine-us inputs for one state's UI program.

    Weeks claimed are not included: the calculator varies them on an axis
    (see weeks_variable). ok_taxable_wage_base is needed for Oklahoma only.
    """
    values = {**wages.summary(), **claim.fields()}
    s = state.lower()
    if state in STATE_FIELDS:
        inputs = {f"{s}_ui_{suffix}": values[field]
                  for suffix, field in STATE_FIELDS[state].items()}
        if state == "NJ":
            # Base weeks: weeks worked, assuming each paid at least 20 times
            # the minimum wage ($310 in 2026).
            inputs["nj_ui_base_weeks"] = wages.weeks_worked
            inputs["nj_ui_dependent_count"] = claim.nj_dependents()
        if state == "PA":
            # Credit weeks: weeks worked, assuming each paid at least $116.
            inputs["pa_ui_credit_weeks"] = wages.weeks_worked
        return inputs
    if state == "OK":
        if ok_taxable_wage_base is None:
            raise ValueError("Oklahoma needs ok_taxable_wage_base")
        # Taxable wages: the calendar-year wage base applied to the base
        # period and to the high quarter (an approximation, since the base
        # period straddles two calendar years).
        return {
            "ok_ui_base_period_wages": values[BASE_PERIOD_WAGES],
            "ok_ui_base_period_taxable_wages": min(values[BASE_PERIOD_WAGES], ok_taxable_wage_base),
            "ok_ui_high_quarter_wages": values[HIGH_QUARTER_WAGES],
            "ok_ui_high_quarter_taxable_wages": min(values[HIGH_QUARTER_WAGES], ok_taxable_wage_base),
            "ok_ui_gross_weekly_earnings": claim.part_time_weekly_earnings,
        }
    raise ValueError(f"No unemployment insurance mapping for {state}")


def ohio_extra(wages: WageHistory) -> Dict[str, float]:
    """Ohio counts qualifying weeks: weeks worked in the base period."""
    return {"oh_ui_qualifying_weeks": wages.weeks_worked}


def all_state_inputs(state: str, wages: WageHistory, claim: Claim,
                     ok_taxable_wage_base: float | None = None) -> Dict[str, float]:
    inputs = state_inputs(state, wages, claim, ok_taxable_wage_base)
    if state == "OH":
        inputs.update(ohio_extra(wages))
    inputs[BENEFIT_YEAR_START_DAY] = claim.fields()[CLAIM_DAY_OF_YEAR]
    return inputs


MAPPED_STATES = tuple(sorted(set(STATE_FIELDS) | set(SPECIAL_STATES)))
