"""Life event for getting married."""

from __future__ import annotations

from dataclasses import dataclass, field

from crossroads.household import Household, Person

from .base import LifeEvent


@dataclass
class Marriage(LifeEvent):
    """
    Life event representing getting married.

    This adds a spouse to the household, which affects filing status
    and may affect benefit eligibility.
    """

    spouse_age: int = 30
    spouse_employment_income: float = 0.0
    spouse_self_employment_income: float = 0.0
    spouse_children: list[Person] = field(default_factory=list)
    spouse_has_esi: bool = False  # Spouse has employer-sponsored insurance
    # The spouse's share of the plan's premiums, a year's worth (for family
    # coverage when the household joins).
    spouse_esi_premium: float = 0.0
    # Everyone without their own employer plan joins the spouse's plan.
    join_spouse_plan: bool = False
    # The spouse's share of the premium for family coverage, a year's worth,
    # when known: an offer the household doesn't take is tested for
    # affordability (health.affordable_offer).
    spouse_esi_family_premium: float | None = None
    # The same for a plan through your own job, when the spouse doesn't have
    # employer coverage: what family coverage on it would cost you.
    family_premium: float | None = None

    @property
    def name(self) -> str:
        return "Marriage"

    @property
    def description(self) -> str:
        return "Getting married and combining households"

    def apply(self, household: Household) -> Household:
        """Add a spouse (and optionally their children) to the household."""
        new_household = household.copy()

        spouse = Person(
            age=self.spouse_age,
            employment_income=self.spouse_employment_income,
            self_employment_income=self.spouse_self_employment_income,
            is_tax_unit_spouse=True,
            has_esi=self.spouse_has_esi,
            esi_premium=self.spouse_esi_premium if self.spouse_has_esi else 0.0,
            esi_family_premium=self.spouse_esi_family_premium if self.spouse_has_esi else None,
        )
        if self.family_premium is not None:
            for member in new_household.members:
                if member.is_tax_unit_head and member.holds_esi:
                    member.esi_family_premium = self.family_premium
        joining = self.join_spouse_plan and self.spouse_has_esi
        if joining:
            # You and your children join the spouse's plan, as dependents.
            for member in new_household.members:
                if not member.holds_esi:
                    member.has_esi = True
                    member.esi_holder = False
            new_household.children_on_plan = True
        new_household.add_member(spouse)

        for child in self.spouse_children:
            new_household.add_member(child)

        return new_household

    def validate(self, household: Household) -> list[str]:
        """Validate the marriage is valid."""
        errors = []
        if any(m.is_tax_unit_spouse for m in household.members):
            errors.append("Household already has a spouse")
        if self.spouse_age < 18:
            errors.append("Spouse must be 18 or older")
        if self.spouse_employment_income < 0:
            errors.append("Spouse employment income cannot be negative")
        if min(self.spouse_esi_premium, self.spouse_esi_family_premium or 0, self.family_premium or 0) < 0:
            errors.append("Employer plan premium cannot be negative")
        if self.join_spouse_plan and not self.spouse_has_esi:
            errors.append("Joining the spouse's employer plan needs the spouse to have one")
        return errors
