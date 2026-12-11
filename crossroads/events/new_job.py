"""Life event for starting a new job during the year."""

from __future__ import annotations

from dataclasses import dataclass

from crossroads.household import Household

from .base import LifeEvent, apply_from_month
from .losing_esi import drop_dependents_without_a_plan


@dataclass
class NewJob(LifeEvent):
    """The head or spouse starts a new job in start_month, with or without
    a job before it.

    From start_month (1, January: the whole year) the member earns
    new_employment_income a year, and the months before keep the household
    as it stands (see apply_from_month); unemployment insurance stops from
    the start month. Health coverage moves with the job:

    - with has_esi, the member takes the new job's plan at esi_premium (a
      year's worth, paid before tax). Children without their own plan join
      it when the household's children are on an employer plan
      (Household.children_on_plan), and so does the other spouse without a
      plan of their own when spouse_joins. family_premium, when known, is
      the cost of family coverage on it, to test an offer that isn't taken
      (health.affordable_offer);
    - without, a plan through the member's old job ends, for them and their
      dependents unless the other spouse keeps a plan through their own
      job. A member on the other spouse's plan stays on it.
    """

    member_index: int = 0
    new_employment_income: float = 0.0
    start_month: int = 1
    has_esi: bool = False
    esi_premium: float = 0.0
    spouse_joins: bool = True
    family_premium: float | None = None

    @property
    def name(self) -> str:
        return "New job"

    @property
    def description(self) -> str:
        return f"Starting a new job paying ${self.new_employment_income:,.0f} a year"

    def apply(self, household: Household) -> Household:
        result = household.copy()
        member = result.members[self.member_index]
        member.employment_income = float(self.new_employment_income)
        # Unemployment insurance stops with the new job (after a job loss
        # earlier in the year, the new job's months lose their UI).
        member.unemployment_compensation = 0.0
        held_plan = member.holds_esi
        if not self.has_esi:
            if held_plan:
                member.has_esi = False
                member.esi_premium = 0.0
                member.esi_family_premium = None
                member.on_cobra = False
                drop_dependents_without_a_plan(result)
            return result
        member.has_esi = True
        member.esi_holder = True
        member.esi_premium = self.esi_premium
        member.esi_family_premium = self.family_premium
        member.on_cobra = False
        other_holder = any(m.holds_esi for m in result.members if m is not member)
        for m in result.members:
            if m is member or m.holds_esi:
                continue
            adult = m.is_tax_unit_head or m.is_tax_unit_spouse
            joins = self.spouse_joins if adult else result.children_on_plan
            if joins:
                m.has_esi = True
                m.esi_holder = False
            elif held_plan and not other_holder:
                # They were on the member's old plan, which ends.
                m.has_esi = False
        return result

    def apply_to_year(self, household: Household) -> Household:
        return apply_from_month(household, self.start_month, self.apply)

    def validate(self, household: Household) -> list[str]:
        if not 0 <= self.member_index < len(household.members):
            return [f"Invalid member index: {self.member_index}"]
        errors = []
        member = household.members[self.member_index]
        if not (member.is_tax_unit_head or member.is_tax_unit_spouse):
            errors.append("Only you or your spouse can start a new job")
        if self.new_employment_income < 0:
            errors.append("New pay cannot be negative")
        if not 1 <= self.start_month <= 12:
            errors.append("The start month must be 1 to 12")
        if self.esi_premium < 0 or (self.family_premium or 0) < 0:
            errors.append("Employer plan premium cannot be negative")
        return errors
