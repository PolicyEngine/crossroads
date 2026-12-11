"""Life event for having a new child."""

from __future__ import annotations

from dataclasses import dataclass

from crossroads.household import Household, Person

from .base import LifeEvent


@dataclass
class NewChild(LifeEvent):
    """
    Life event representing having or adopting a new child.

    This adds a new child to the household, which may affect
    eligibility for child-related tax credits and benefits.
    """

    age: int = 0
    count: int = 1  # 2 for twins, 3 for triplets

    @property
    def name(self) -> str:
        return "New Child"

    @property
    def description(self) -> str:
        return "Adding a new child to the household"

    def apply(self, household: Household) -> Household:
        """Add a new child to the household."""
        new_household = household.copy()
        # A child joins an adult's employer plan when one has employer coverage
        # and the household's children are on it.
        family_esi = new_household.children_on_plan and any(m.has_esi for m in new_household.adults)
        for _ in range(self.count):
            new_household.add_member(Person(age=self.age, has_esi=family_esi))
        return new_household

    def validate(self, household: Household) -> list[str]:
        """Validate the household can have a new child."""
        errors = []
        if not household.adults:
            errors.append("Household must have at least one adult to add a child")
        if self.age < 0:
            errors.append("Child age cannot be negative")
        if self.age >= 18:
            errors.append("New child must be under 18")
        if not 1 <= self.count <= 3:
            errors.append("Number of children must be between 1 and 3")
        return errors
