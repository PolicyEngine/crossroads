"""Life event for a pregnancy that ends."""

from __future__ import annotations

from dataclasses import dataclass

from crossroads.household import Household

from .base import LifeEvent


@dataclass
class EndingPregnancy(LifeEvent):
    """A household member is no longer pregnant, with no birth.

    The counterpart of Pregnancy: Medicaid's pregnancy coverage, with its
    higher income limits, no longer applies. A birth is NewChild with a
    birth parent, which also starts the postpartum period.
    """

    member_index: int = 0

    @property
    def name(self) -> str:
        return "No longer pregnant"

    @property
    def description(self) -> str:
        return "No longer pregnant (Medicaid pregnancy coverage no longer applies)"

    def apply(self, household: Household) -> Household:
        new_household = household.copy()
        new_household.members[self.member_index].is_pregnant = False
        return new_household

    def validate(self, household: Household) -> list[str]:
        errors = []
        if not 0 <= self.member_index < len(household.members):
            return [f"Invalid member index: {self.member_index}"]
        if not household.members[self.member_index].is_pregnant:
            errors.append("No one in the household is pregnant")
        return errors
