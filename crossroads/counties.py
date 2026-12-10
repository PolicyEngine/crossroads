"""Counties the pinned policyengine-us knows, by state.

The marketplace benchmark premium depends on the county's rating area;
without one, policyengine-us uses the state's first county.
"""

from __future__ import annotations

from functools import lru_cache

from .config import STATE_NAMES


@lru_cache(maxsize=1)
def counties_by_state() -> dict[str, tuple[tuple[str, str], ...]]:
    """State code -> ((county code, county name), ...), sorted by name, for
    the 50 states and DC."""
    from policyengine_us.variables.household.demographic.geographic.county.county_enum import (
        County,
    )

    by_state: dict[str, list[tuple[str, str]]] = {}
    for member in County:
        if member.name == "UNKNOWN":
            continue
        name, state = member.value.rsplit(", ", 1)
        if state not in STATE_NAMES:
            continue
        by_state.setdefault(state, []).append((member.name, name))
    return {s: tuple(sorted(pairs, key=lambda p: p[1])) for s, pairs in sorted(by_state.items())}


def is_county_in_state(code: str, state: str) -> bool:
    return any(c == code for c, _ in counties_by_state().get(state, ()))
