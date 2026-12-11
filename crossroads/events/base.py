"""Base class for life events."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import TYPE_CHECKING, Callable

if TYPE_CHECKING:
    from crossroads.household import Household


class LifeEvent(ABC):
    """
    Abstract base class for life events that transform a household.

    A life event represents a significant change in a household's
    circumstances that may affect their taxes and benefits.
    """

    @property
    @abstractmethod
    def name(self) -> str:
        """Human-readable name of the life event."""
        ...

    @property
    @abstractmethod
    def description(self) -> str:
        """Description of what this life event represents."""
        ...

    @abstractmethod
    def apply(self, household: Household) -> Household:
        """
        Apply this life event to a household.

        This method should create a new Household representing the
        state after the life event occurs. The original household
        should not be modified.

        Args:
            household: The baseline household before the event.

        Returns:
            A new Household representing the state after the event.
        """
        ...

    def apply_to_year(self, household: Household) -> Household:
        """apply() to the household and, when an earlier event split the
        year into months, to the household of each month too."""
        after = self.apply(household)
        if household.months is not None:
            applied: dict[int, Household] = {}
            for month in household.months:
                if id(month) not in applied:
                    applied[id(month)] = self.apply(month)
            after.months = [applied[id(m)] for m in household.months]
        return after

    def validate(self, household: Household) -> list[str]:
        """
        Validate that this life event can be applied to the household.

        Args:
            household: The household to validate against.

        Returns:
            A list of validation error messages. Empty list if valid.
        """
        return []

    def __repr__(self) -> str:
        return f"{self.__class__.__name__}()"


# Incomes a change during the year can move; the year's household carries
# each at its total for the year.
YEAR_INCOMES = (
    "employment_income",
    "self_employment_income",
    "unemployment_compensation",
    "social_security_retirement",
)


def apply_from_month(
    household: Household,
    start_month: int,
    change: Callable[[Household], Household],
) -> Household:
    """The household with change() taking effect in start_month (1 to 12).

    The months before keep the household as it stands (each month's, when
    an earlier event split the year), and the months from start_month on
    are change() of them. The year's household is change() of the year's,
    with each income at the year's total: the year's income before the
    change plus each changed month's difference over its twelfth.
    January applies the change to the whole year.
    """
    if start_month <= 1:
        after = change(household)
        if household.months is not None:
            applied: dict[int, Household] = {}
            for month in household.months:
                if id(month) not in applied:
                    applied[id(month)] = change(month)
            after.months = [applied[id(m)] for m in household.months]
        return after
    base = household.months if household.months is not None else [household.copy()] * 12
    changed: dict[int, Household] = {}
    months = []
    for k, month in enumerate(base):
        if k < start_month - 1:
            months.append(month)
            continue
        if id(month) not in changed:
            changed[id(month)] = change(month)
        months.append(changed[id(month)])
    after = change(household)
    for i, member in enumerate(after.members):
        for field in YEAR_INCOMES:
            difference = sum(
                getattr(new.members[i], field) - getattr(old.members[i], field)
                for old, new in zip(base, months)
            )
            setattr(member, field, getattr(household.members[i], field) + difference / 12)
    after.months = months
    return after
