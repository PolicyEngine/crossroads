"""Life event for losing employer-sponsored health insurance."""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum

from crossroads.household import Household

from .base import LifeEvent


def drop_dependents_without_a_plan(household: Household) -> None:
    """End dependents' employer coverage when no adult in the household
    keeps a plan through their own job; otherwise they are assumed to move
    to that adult's plan."""
    if not any(m.holds_esi for m in household.members if m.is_tax_unit_head or m.is_tax_unit_spouse):
        for m in household.members:
            m.has_esi = False


class ESILossType(str, Enum):
    """Who is losing ESI coverage."""

    HEAD = "head"
    SPOUSE = "spouse"
    BOTH = "both"


@dataclass
class LosingESI(LifeEvent):
    """
    Life event representing loss of employer-sponsored health insurance.

    This event models scenarios where a household member loses their
    employer health coverage, which may affect eligibility for ACA
    premium tax credits, Medicaid, and other healthcare-related benefits.
    """

    who: ESILossType = ESILossType.HEAD

    @property
    def name(self) -> str:
        return "Losing Health Insurance"

    @property
    def description(self) -> str:
        if self.who == ESILossType.HEAD:
            return "Losing employer-sponsored health insurance"
        elif self.who == ESILossType.SPOUSE:
            return "Spouse losing employer-sponsored health insurance"
        return "Both losing employer-sponsored health insurance"

    def _affected(self, household: Household) -> list[int]:
        """Indexes of the members whose employer coverage ends."""
        adults = [
            i for i, m in enumerate(household.members)
            if (self.who in (ESILossType.HEAD, ESILossType.BOTH) and m.is_tax_unit_head)
            or (self.who in (ESILossType.SPOUSE, ESILossType.BOTH) and m.is_tax_unit_spouse)
        ]
        return adults

    def apply(self, household: Household) -> Household:
        """End employer coverage for the head, the spouse or both.

        Children, and a spouse on the other's plan, lose coverage when no
        adult keeps an employer plan through their own job.
        """
        new_household = household.copy()
        for i in self._affected(new_household):
            new_household.members[i].has_esi = False
        drop_dependents_without_a_plan(new_household)
        return new_household

    def validate(self, household: Household) -> list[str]:
        """Validate that the event can be applied."""
        errors = []
        if self.who == ESILossType.SPOUSE:
            # Check if there's a spouse
            spouses = [m for m in household.members if m.is_tax_unit_spouse]
            if not spouses:
                errors.append("Cannot lose spouse ESI without a spouse in the household")
                return errors
        if not any(household.members[i].has_esi for i in self._affected(household)):
            errors.append("No one losing coverage has employer-sponsored insurance")
        return errors
