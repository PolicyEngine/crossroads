"""One shared policyengine-us system for every simulation."""

from __future__ import annotations

import sys
from functools import lru_cache
from typing import Any

from .number_inputs import read_number_inputs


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

    system = get_system()
    return Simulation(tax_benefit_system=system, situation=read_number_inputs(situation, system))


GROUPS = ("tax_units", "families", "spm_units", "households", "marital_units")


def merge_situations(situations: list[dict[str, Any]]) -> dict[str, Any]:
    """Several situations as one, so one run computes them all. Each keeps
    its own entities; arrays list the people (and households) of the first
    situation, then the second, and so on."""
    merged: dict[str, Any] = {"people": {}}
    for k, situation in enumerate(situations):
        if "axes" in situation:
            raise ValueError("Situations with axes can't be merged")
        renamed = {p: f"s{k}_{p}" for p in situation["people"]}
        for p, values in situation["people"].items():
            merged["people"][renamed[p]] = values
        for group in GROUPS:
            for gid, entity in situation.get(group, {}).items():
                entity = dict(entity)
                entity["members"] = [renamed[m] for m in entity["members"]]
                merged.setdefault(group, {})[f"s{k}_{gid}"] = entity
    return merged
