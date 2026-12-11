"""Life event for a change in pay at the same job."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from crossroads.household import Household

from .base import LifeEvent, apply_from_month


@dataclass
class IncomeChange(LifeEvent):
    """New annual employment income for the head, the spouse or both.

    An income change only: employment, health coverage and everything else
    stay the same. Losing a job is LosingEmployment; a new job is NewJob.
    The new pay starts in start_month (1, January: the whole year); the
    months before keep the old pay (see apply_from_month).
    """

    new_head_income: Optional[float] = None
    new_spouse_income: Optional[float] = None
    start_month: int = 1

    @property
    def name(self) -> str:
        return "Income Change"

    @property
    def description(self) -> str:
        parts = []
        if self.new_head_income is not None:
            parts.append(f"Your income: ${self.new_head_income:,.0f}")
        if self.new_spouse_income is not None:
            parts.append(f"Spouse income: ${self.new_spouse_income:,.0f}")
        return "Changing " + " and ".join(parts) if parts else "Income change"

    def apply(self, household: Household) -> Household:
        new_household = household.copy()
        for member in new_household.members:
            if member.is_tax_unit_head and self.new_head_income is not None:
                member.employment_income = float(self.new_head_income)
            elif member.is_tax_unit_spouse and self.new_spouse_income is not None:
                member.employment_income = float(self.new_spouse_income)
        return new_household

    def apply_to_year(self, household: Household) -> Household:
        return apply_from_month(household, self.start_month, self.apply)

    def validate(self, household: Household) -> list[str]:
        errors = []
        if not 1 <= self.start_month <= 12:
            errors.append("The start month must be 1 to 12")
        if self.new_head_income is not None and self.new_head_income < 0:
            errors.append("Head income cannot be negative")
        if self.new_spouse_income is not None and self.new_spouse_income < 0:
            errors.append("Spouse income cannot be negative")
        if self.new_spouse_income is not None and not any(
            m.is_tax_unit_spouse for m in household.members
        ):
            errors.append("Cannot change spouse income without a spouse in the household")
        return errors
