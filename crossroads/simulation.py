"""One shared policyengine-us system for every simulation."""

from __future__ import annotations

import sys
from functools import lru_cache
from typing import Any


@lru_cache(maxsize=1)
def get_system():
    """Build the policyengine-us tax-benefit system once per process."""
    from policyengine_us import CountryTaxBenefitSystem

    # Some states' benefit chains (Indiana SNAP -> TANF -> SSP) run deeper
    # than Python's default limit of 1,000 frames when called from a
    # framework (pytest, FastAPI).
    sys.setrecursionlimit(max(sys.getrecursionlimit(), 20_000))
    return CountryTaxBenefitSystem()


def simulation(situation: dict[str, Any]):
    from policyengine_us import Simulation

    return Simulation(tax_benefit_system=get_system(), situation=situation)
