"""Household model that wraps PolicyEngine US situations."""

from __future__ import annotations

import copy
import re
from dataclasses import dataclass, field
from typing import Any

from .config import YEAR


@dataclass
class Person:
    """A person in a household."""

    age: int
    employment_income: float = 0.0
    self_employment_income: float = 0.0
    social_security_retirement: float = 0.0
    unemployment_compensation: float = 0.0
    is_pregnant: bool = False
    # Gave birth within the last 12 months: Medicaid's pregnancy coverage
    # continues through the state's postpartum period, and WIC serves
    # postpartum mothers (policyengine-us under_12_months_postpartum).
    postpartum: bool = False
    is_tax_unit_head: bool = False
    is_tax_unit_spouse: bool = False
    has_esi: bool = False  # Covered by an employer-sponsored health plan
    # Whether the plan is through this person's own job. None means yes for
    # the head and spouse and no for anyone else (children are on a parent's
    # plan). A person who joins their spouse's plan has has_esi True and
    # esi_holder False.
    esi_holder: bool | None = None
    # The employee's share of the plan's premiums, a year's worth, paid
    # through payroll before tax; counted for the policyholder only.
    esi_premium: float = 0.0
    # The employee's share of the premium for family coverage on that plan,
    # a year's worth, when known: the test of whether its offer to family
    # members not on it is affordable (health.affordable_offer).
    esi_family_premium: float | None = None
    # On the plan through COBRA continuation after a job loss: same plan,
    # cobra_premium paid (a year's worth, after tax) instead of esi_premium.
    on_cobra: bool = False
    cobra_premium: float = 0.0

    @property
    def holds_esi(self) -> bool:
        """Covered by an employer plan through their own job."""
        if not self.has_esi:
            return False
        if self.esi_holder is not None:
            return self.esi_holder
        return self.is_tax_unit_head or self.is_tax_unit_spouse

    @property
    def employer_premium(self) -> float:
        """Employer plan premiums this person pays over a year, through payroll."""
        return self.esi_premium if self.holds_esi and not self.on_cobra else 0.0

    @property
    def cobra_paid(self) -> float:
        """COBRA premiums this person pays over a year."""
        return self.cobra_premium if self.holds_esi and self.on_cobra else 0.0

    def to_situation_dict(self, year: int) -> dict[str, Any]:
        """Convert to PolicyEngine situation format."""
        result = {
            "age": {year: self.age},
            "employment_income": {year: self.employment_income},
            "self_employment_income": {year: self.self_employment_income},
            "social_security_retirement": {year: self.social_security_retirement},
            "unemployment_compensation": {year: self.unemployment_compensation},
        }
        if self.is_pregnant:
            result["is_pregnant"] = {year: True}
        if self.postpartum:
            result["under_12_months_postpartum"] = {year: True}
        # Employer coverage bars the premium tax credit and takes the person
        # out of the marketplace (policyengine-us is_aca_eshi_eligible).
        result["has_esi"] = {year: self.has_esi}
        # Premiums paid through a cafeteria plan are excluded from wages for
        # income and payroll taxes (policyengine-us pre_tax_contributions).
        if self.employer_premium > 0:
            result["pre_tax_health_insurance_premiums"] = {year: self.employer_premium}
        return result


def county_code(county: str, state: str) -> str:
    """policyengine-us's county code: "Los Angeles County" in CA becomes
    LOS_ANGELES_COUNTY_CA. Codes pass through unchanged."""
    if re.fullmatch(r"[A-Z0-9_]+_[A-Z]{2}", county):
        return county
    name = re.sub(r"[^A-Z0-9]+", "_", county.upper()).strip("_")
    return f"{name}_{state.upper()}"


@dataclass
class Household:
    """
    A household that can be simulated through PolicyEngine US.

    This class provides a convenient interface for building household
    situations and converting them to PolicyEngine's situation format.
    """

    state: str
    members: list[Person] = field(default_factory=list)
    year: int = YEAR
    county: str | None = None  # County name or policyengine-us code; sets the ACA rating area
    zip_code: str | None = None  # Splits Los Angeles County's two rating areas
    # Children are on an adult's employer plan when one has employer coverage,
    # unless this is False (for instance, children on CHIP instead).
    children_on_plan: bool = True
    # The marketplace plan the household picks: "silver" (the benchmark,
    # second-lowest-cost silver plan) or "bronze" (the lowest-cost bronze
    # plan). policyengine-us prices it and limits the premium tax credit
    # to its premium (26 U.S.C. 36B(b)(2)).
    marketplace_plan: str = "silver"
    # Health coverage can change during the year. When an event splits the
    # year (Losing employment), months holds the household as it stands in
    # each of the 12 months, with incomes at that month's annual rate; the
    # household itself keeps the year's actual incomes. None: the household
    # is the same all year.
    months: list[Household] | None = field(default=None, repr=False, compare=False)

    def __post_init__(self):
        """Validate and set up the household."""
        if not self.members:
            raise ValueError("Household must have at least one member")
        self._assign_tax_unit_roles()

    def _assign_tax_unit_roles(self) -> None:
        """Assign head and spouse roles if not already set."""
        adults = [m for m in self.members if m.age >= 18]
        if adults and not any(m.is_tax_unit_head for m in self.members):
            adults[0].is_tax_unit_head = True
            if len(adults) > 1 and not any(m.is_tax_unit_spouse for m in self.members):
                adults[1].is_tax_unit_spouse = True

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Household:
        """
        Create a Household from a dictionary.

        Args:
            data: Dictionary with keys:
                - state: Two-letter state code
                - members: List of person dictionaries
                - year: Optional rules year (default config.YEAR)

        Returns:
            A new Household instance
        """
        members = [
            Person(**m) if isinstance(m, dict) else m for m in data.get("members", [])
        ]
        return cls(
            state=data["state"],
            members=members,
            year=data.get("year", YEAR),
            county=data.get("county"),
            zip_code=data.get("zip_code"),
        )

    def to_situation(self) -> dict[str, Any]:
        """
        Convert to PolicyEngine US situation format.

        Returns:
            A dictionary in PolicyEngine situation format ready for simulation.
        """
        people = {}
        tax_unit_members = []
        family_members = []
        spm_unit_members = []
        household_members = []

        for i, member in enumerate(self.members):
            person_id = f"person_{i}"
            people[person_id] = member.to_situation_dict(self.year)
            tax_unit_members.append(person_id)
            family_members.append(person_id)
            spm_unit_members.append(person_id)
            household_members.append(person_id)

        # Build the head and spouse lists for tax unit
        head = None
        spouse = None
        dependents = []
        for i, member in enumerate(self.members):
            person_id = f"person_{i}"
            if member.is_tax_unit_head:
                head = person_id
            elif member.is_tax_unit_spouse:
                spouse = person_id
            else:
                dependents.append(person_id)

        tax_unit = {"members": tax_unit_members}
        if self.marketplace_plan == "bronze":
            tax_unit["selected_marketplace_plan_category"] = {self.year: "BRONZE"}
        # Mark head/spouse roles on the people, not on tax_unit
        if head:
            people[head]["is_tax_unit_head"] = {self.year: True}
        if spouse:
            people[spouse]["is_tax_unit_spouse"] = {self.year: True}
        for dep in dependents:
            people[dep]["is_tax_unit_dependent"] = {self.year: True}

        household_dict = {
            "members": household_members,
            "state_code": {self.year: self.state},
        }
        if self.county:
            household_dict["county"] = {self.year: county_code(self.county, self.state)}
        if self.zip_code:
            household_dict["zip_code"] = {self.year: self.zip_code}

        return {
            "people": people,
            "tax_units": {"tax_unit": tax_unit},
            "families": {"family": {"members": family_members}},
            "spm_units": {"spm_unit": {"members": spm_unit_members}},
            "households": {"household": household_dict},
        }

    def copy(self) -> Household:
        """Create a deep copy of this household (months included, a month
        shared by several slots staying shared)."""
        result = Household(
            state=self.state,
            members=[copy.deepcopy(m) for m in self.members],
            year=self.year,
            county=self.county,
            zip_code=self.zip_code,
            children_on_plan=self.children_on_plan,
            marketplace_plan=self.marketplace_plan,
        )
        if self.months is not None:
            copies: dict[int, Household] = {}
            for month in self.months:
                if id(month) not in copies:
                    copies[id(month)] = month.copy()
            result.months = [copies[id(m)] for m in self.months]
        return result

    def month_groups(self) -> list[tuple[Household, int]]:
        """The distinct households of the year with how many months each
        covers, in order of first month; one group of 12 when the household
        is the same all year."""
        if self.months is None:
            return [(self, 12)]
        groups: dict[int, list] = {}
        for month in self.months:
            groups.setdefault(id(month), [month, 0])[1] += 1
        return [(h, n) for h, n in groups.values()]

    def add_member(self, person: Person) -> None:
        """Add a member to the household."""
        self.members.append(person)
        self._assign_tax_unit_roles()

    @property
    def adults(self) -> list[Person]:
        """Return all adult members (age >= 18)."""
        return [m for m in self.members if m.age >= 18]

    @property
    def children(self) -> list[Person]:
        """Return all child members (age < 18)."""
        return [m for m in self.members if m.age < 18]
