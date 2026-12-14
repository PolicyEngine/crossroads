"""Life event for losing a job and claiming state unemployment insurance."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional

from crossroads.household import Household
from crossroads.ui_inputs import Claim, WageHistory
from crossroads.unemployment_insurance import MAX_WEEKS, estimate, unsupported_reason

from .base import LifeEvent
from .losing_esi import drop_dependents_without_a_plan

MAX_ANNUAL_WAGES = 2_000_000


@dataclass
class LosingEmployment(LifeEvent):
    """A household member loses their job for some weeks of the year.

    The member claims their state's unemployment insurance (UI) for the
    weeks out of work, then returns to the same pay. Over the year:

    - earnings: current pay for the weeks still worked, plus any part-time
      pay in the weeks out of work;
    - UI: the state benefit for those weeks, computed by policyengine-us from
      the base-period wages (by default, current pay spread evenly over the
      four quarters).

    Health coverage follows the months out of work (weeks x 12 / 52,
    rounded): a plan through the lost job ends for those months, for the
    member and anyone on it, and comes back on the return to work. Each
    month's coverage is then set by that month's income: Medicaid or CHIP
    when it qualifies, else a marketplace plan, with the premium tax credit
    from the year's income (see compare.run_household). The months out of
    work are placed at the end of the year; only their number matters.

    Attributes:
        member_index: The member who loses their job.
        weeks_out_of_work: Weeks without the job (1 to 52).
        quarterly_wages: Base-period wages, oldest quarter first. Defaults
            to the member's current pay spread evenly.
        weeks_worked: Weeks with earnings in the base period (Ohio, New
            Jersey, Pennsylvania). Defaults to 13 per quarter with wages.
        hours_per_week: Usual weekly hours (Oregon, Washington).
        part_time_weekly_earnings: Pay in each week claimed.
        claim_month: Month of the rules year the claim is filed.
    """

    member_index: int = 0
    weeks_out_of_work: int = 13
    quarterly_wages: Optional[list[float]] = None
    weeks_worked: Optional[int] = None
    hours_per_week: float = 40.0
    part_time_weekly_earnings: float = 0.0
    claim_month: int = 12
    # Keep a plan through the lost job by COBRA for the months out of work,
    # paying cobra_premium (a year's worth) instead of moving to the
    # marketplace or Medicaid.
    cobra: bool = False
    cobra_premium: float = 0.0
    # The UI estimate from the last apply(); compare() reports it.
    estimate: Optional[dict[str, Any]] = field(default=None, repr=False, compare=False)
    _cache: dict = field(default_factory=dict, repr=False, compare=False)

    @property
    def name(self) -> str:
        return "Losing Employment"

    @property
    def description(self) -> str:
        return f"Out of work for {self.weeks_out_of_work} weeks, claiming unemployment insurance"

    def wage_history(self, household: Household) -> WageHistory:
        member = household.members[self.member_index]
        if self.quarterly_wages is not None:
            quarters = [float(x) for x in self.quarterly_wages]
        else:
            quarters = [member.employment_income / 4] * 4
        return WageHistory.from_quarters(quarters, self.weeks_worked, self.hours_per_week)

    def claim(self, household: Household) -> Claim:
        spouses = [
            m for i, m in enumerate(household.members)
            if i != self.member_index and (m.is_tax_unit_head or m.is_tax_unit_spouse)
        ]
        children = sum(
            1 for m in household.members
            if not (m.is_tax_unit_head or m.is_tax_unit_spouse) and m.age < 19
        )
        return Claim(
            year=household.year,
            claim_month=self.claim_month,
            part_time_weekly_earnings=self.part_time_weekly_earnings,
            children=children,
            has_spouse=bool(spouses),
            spouse_employed=any(m.employment_income > 0 for m in spouses),
        )

    def _estimate(self, household: Household) -> dict[str, Any]:
        wages = self.wage_history(household)
        claim = self.claim(household)
        key = (repr(household.members), household.state, household.year, wages, claim,
               self.weeks_out_of_work)
        if key not in self._cache:
            self._cache[key] = estimate(household, self.member_index, wages, claim,
                                        self.weeks_out_of_work)
        return self._cache[key]

    def apply(self, household: Household) -> Household:
        ui = self._estimate(household)
        self.estimate = ui
        new_household = household.copy()
        member = new_household.members[self.member_index]
        weeks = self.weeks_out_of_work
        member.employment_income = (
            member.employment_income * (MAX_WEEKS - weeks) / MAX_WEEKS
            + self.part_time_weekly_earnings * weeks
        )
        member.unemployment_compensation = ui["benefitForWeeksOut"]
        return new_household

    def months_out(self, household: Household) -> tuple[int, int]:
        """Months out of work, and how many of them pay UI."""
        ui = self._estimate(household)
        weeks = self.weeks_out_of_work
        paid = self._paid_weeks(ui)
        last_paid = max(paid, default=0)
        out = _months(weeks)
        return out, min(_months(last_paid), out)

    def _paid_weeks(self, ui: dict[str, Any]) -> list[int]:
        """Weeks of the spell (1-based) that pay a benefit."""
        cumulative = ui["cumulativeByWeek"]
        return [k for k in range(1, self.weeks_out_of_work + 1)
                if cumulative[k] - cumulative[k - 1] > 0.005]

    def apply_to_year(self, household: Household) -> Household:
        """The year's household from apply(), with the months out of work
        split out: in those months the member earns only part-time pay and
        draws UI at its weekly rate (until it runs out), and a plan through
        the lost job ends."""
        after = self.apply(household)
        ui = self.estimate
        paid = self._paid_weeks(ui)
        annual_ui = ui["benefitForWeeksOut"] / len(paid) * MAX_WEEKS if paid else 0.0
        out, with_ui = self.months_out(household)
        if household.months is not None:
            base = household.months
        else:
            employed = household.copy()
            base = [employed] * 12
        months: list[Household] = []
        split: dict[tuple[int, bool], Household] = {}
        start = 12 - out
        for k, month in enumerate(base):
            if k < start:
                months.append(month)
                continue
            has_ui = k < start + with_ui
            key = (id(month), has_ui)
            if key not in split:
                split[key] = self._out_of_work(month, annual_ui if has_ui else 0.0)
            months.append(split[key])
        after.months = months
        return after

    def _out_of_work(self, household: Household, annual_ui: float) -> Household:
        result = household.copy()
        member = result.members[self.member_index]
        member.employment_income = self.part_time_weekly_earnings * MAX_WEEKS
        member.unemployment_compensation = annual_ui
        if not member.holds_esi:
            return result
        if self.cobra:
            member.on_cobra = True
            member.cobra_premium = self.cobra_premium
            # Dependents stay on the plan, unless another adult's own plan
            # can take them.
            others = [m for m in result.members if m is not member and m.holds_esi]
            if not others:
                for m in result.members:
                    if m.has_esi:
                        m.on_cobra = True
        else:
            member.has_esi = False
            drop_dependents_without_a_plan(result)
        return result

    def validate(self, household: Household) -> list[str]:
        errors = []
        if not 0 <= self.member_index < len(household.members):
            return [f"Invalid member index: {self.member_index}"]
        reason = unsupported_reason(household.state, household.year)
        if reason:
            errors.append(reason)
        member = household.members[self.member_index]
        if member.employment_income <= 0:
            errors.append("Member has no employment income to lose")
        if not 1 <= self.weeks_out_of_work <= MAX_WEEKS:
            errors.append("Weeks out of work must be between 1 and 52")
        if self.cobra and not member.holds_esi:
            errors.append("COBRA needs an employer plan through this job")
        if self.cobra and self.cobra_premium <= 0:
            errors.append("Enter the COBRA premium")
        if self.quarterly_wages is not None and sum(self.quarterly_wages) > MAX_ANNUAL_WAGES:
            errors.append("Quarterly wages must total at most 2,000,000")
        try:
            self.wage_history(household)
            self.claim(household)
        except ValueError as e:
            errors.append(str(e))
        return errors


def _months(weeks: int) -> int:
    """Weeks as whole months, rounded half up."""
    return min(12, int(weeks * 12 / MAX_WEEKS + 0.5))
