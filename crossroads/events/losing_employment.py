"""Life event for losing a job and claiming state unemployment insurance."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional

from crossroads.household import Household
from crossroads.ui_inputs import Claim, WageHistory
from crossroads.unemployment_insurance import MAX_WEEKS, estimate, unsupported_reason

from .base import LifeEvent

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

    Employer health coverage is left as it was; add LosingESI to model it
    ending too.

    Attributes:
        member_index: The member who loses their job.
        weeks_out_of_work: Weeks without the job (1 to 52).
        quarterly_wages: Base-period wages, oldest quarter first. Defaults
            to the member's current pay spread evenly.
        weeks_worked: Weeks with earnings in the base period (Ohio, New
            Jersey, Pennsylvania). Defaults to 13 per quarter with wages.
        hours_per_week: Usual weekly hours (Oregon, Washington).
        part_time_weekly_earnings / part_time_weekly_hours: Pay and hours in
            each week claimed.
        claim_month: Month of the rules year the claim is filed.
    """

    member_index: int = 0
    weeks_out_of_work: int = 13
    quarterly_wages: Optional[list[float]] = None
    weeks_worked: Optional[int] = None
    hours_per_week: float = 40.0
    part_time_weekly_earnings: float = 0.0
    part_time_weekly_hours: float = 0.0
    claim_month: int = 12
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
        others_employed = any(
            m.employment_income > 0
            for i, m in enumerate(household.members)
            if i != self.member_index and (m.is_tax_unit_head or m.is_tax_unit_spouse)
        )
        dependents = sum(
            1 for m in household.members if not (m.is_tax_unit_head or m.is_tax_unit_spouse)
        )
        return Claim(
            year=household.year,
            claim_month=self.claim_month,
            part_time_weekly_earnings=self.part_time_weekly_earnings,
            part_time_weekly_hours=self.part_time_weekly_hours,
            dependents=dependents,
            spouse_employed=others_employed,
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
        if self.quarterly_wages is not None and sum(self.quarterly_wages) > MAX_ANNUAL_WAGES:
            errors.append("Quarterly wages must total at most 2,000,000")
        try:
            self.wage_history(household)
            self.claim(household)
        except ValueError as e:
            errors.append(str(e))
        return errors
