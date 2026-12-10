"""Life event for a change in pay at the same job."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from crossroads.household import Household

from .base import LifeEvent


@dataclass
class IncomeChange(LifeEvent):
    """New annual employment income for the head, the spouse or both.

    An income change only: employment, health coverage and everything else
    stay the same. Losing a job is LosingEmployment.
    """

    new_head_income: Optional[float] = None
    new_spouse_income: Optional[float] = None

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

    def validate(self, household: Household) -> list[str]:
        errors = []
        if self.new_head_income is not None and self.new_head_income < 0:
            errors.append("Head income cannot be negative")
        if self.new_spouse_income is not None and self.new_spouse_income < 0:
            errors.append("Spouse income cannot be negative")
        if self.new_spouse_income is not None and not any(
            m.is_tax_unit_spouse for m in household.members
        ):
            errors.append("Cannot change spouse income without a spouse in the household")
        return errors
