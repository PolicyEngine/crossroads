"""Life event for moving: to another state, or to another county in the same state."""

from __future__ import annotations

from dataclasses import dataclass

from crossroads.household import Household, county_code

from .base import LifeEvent

# Valid US state codes
VALID_STATE_CODES = {
    "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA",
    "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD",
    "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ",
    "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC",
    "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
    "DC",
}


@dataclass
class Move(LifeEvent):
    """
    Life event representing a move.

    The household moves to another state, or to another county in the same
    state. The state sets state taxes and benefits; the county (and, in Los
    Angeles County, the ZIP code) sets marketplace premiums.
    """

    new_state: str
    # The new county (policyengine-us code) and ZIP; both reset when not given,
    # since the old ones belong to the old state.
    new_county: str | None = None
    new_zip_code: str | None = None

    @property
    def name(self) -> str:
        return "Move"

    @property
    def description(self) -> str:
        return f"Moving to {self.new_county or self.new_state}"

    def apply(self, household: Household) -> Household:
        """Move the household to the new state, county and ZIP code."""
        new_household = household.copy()
        new_household.state = self.new_state
        new_household.county = self.new_county
        new_household.zip_code = self.new_zip_code
        return new_household

    def validate(self, household: Household) -> list[str]:
        """Validate the move is valid."""
        errors = []
        if self.new_state not in VALID_STATE_CODES:
            errors.append(f"Invalid state code: {self.new_state}")
        if self._place(self.new_state, self.new_county, self.new_zip_code) == self._place(
            household.state, household.county, household.zip_code
        ):
            errors.append("New location is the same as the current one")
        return errors

    @staticmethod
    def _place(state: str, county: str | None, zip_code: str | None) -> tuple:
        return (state, county_code(county, state) if county else None, zip_code or None)
