"""Before/after simulations of a household around a life event.

Totals come from policyengine-us's household aggregates, so the rows add up:

- taxes: tax before refundable credits minus refundable credits other than
  the premium tax credit (what the tax return shows);
- benefits: household_benefits (unemployment insurance included);
- net income before health premiums: market income + benefits - taxes,
  which is household_net_income without the premium tax credit;
- net income after health premiums: that minus marketplace premiums plus the
  premium tax credit and state premium help (see health.py).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np

from .events.base import LifeEvent
from .health import (
    COVERAGE_FLAGS,
    STATE_PREMIUM_ASSISTANCE,
    coverage_label,
    health_premiums,
)
from .household import Household
from .metadata import (
    BENEFIT_ROWS,
    CREDIT_ROWS,
    INCOME_ROWS,
    IN_NET_CATEGORIES,
    ROW_VARIABLES,
    ROWS,
    TAX_ROWS,
    get_category,
    get_label,
)
from .simulation import simulation

TOTAL_VARIABLES = (
    "household_net_income",
    "household_market_income",
    "household_benefits",
    "household_refundable_tax_credits",
    "household_tax_before_refundable_credits",
    "premium_tax_credit_in_force",
    "selected_marketplace_plan_premium_proxy",
) + STATE_PREMIUM_ASSISTANCE

# Kept for callers of the earlier API: the policyengine-us variables read.
OUTPUT_VARIABLES = list(TOTAL_VARIABLES) + ROW_VARIABLES

ROW_NAMES = [name for name, *_ in ROWS]


def summarize(values: dict[str, float]) -> dict[str, Any]:
    """Totals and rows for one household from its household-level values."""
    ptc = values["premium_tax_credit_in_force"]
    health = health_premiums(
        values["selected_marketplace_plan_premium_proxy"],
        ptc,
        sum(values[v] for v in STATE_PREMIUM_ASSISTANCE),
    )
    market = values["household_market_income"]
    benefits = values["household_benefits"]
    taxes = values["household_tax_before_refundable_credits"] - (
        values["household_refundable_tax_credits"] - ptc
    )
    before_health = values["household_net_income"] - ptc
    rows = {name: values[name] for name in ROW_VARIABLES}
    rows["other_income"] = market - sum(values[n] for n, *_ in INCOME_ROWS)
    rows["other_benefits"] = benefits - sum(values[n] for n, *_ in BENEFIT_ROWS)
    rows["other_taxes"] = taxes - sum(values[n] for n, *_ in TAX_ROWS)
    rows["health_premiums"] = health["netPremiums"]
    return {
        "netIncome": round(before_health - health["netPremiums"], 2),
        "netIncomeBeforeHealth": round(before_health, 2),
        "marketIncome": round(market, 2),
        "totalTax": round(taxes, 2),
        "totalBenefits": round(benefits, 2),
        "healthPremiums": health,
        "rows": {k: round(float(v), 2) for k, v in rows.items()},
    }


def _household_arrays(sim, year: int) -> dict[str, np.ndarray]:
    """Household totals of every variable read, one value per household."""
    return {
        v: np.asarray(sim.calculate(v, year, map_to="household"), dtype=float)
        for v in list(TOTAL_VARIABLES) + ROW_VARIABLES
    }


def _get_person_label(index: int, household: Household) -> str:
    """Human-readable label for a member."""
    if index >= len(household.members):
        return f"Person {index + 1}"
    member = household.members[index]
    if member.is_tax_unit_head:
        return "You"
    if member.is_tax_unit_spouse:
        return "Spouse"
    child_num = 0
    for i, m in enumerate(household.members):
        if not m.is_tax_unit_head and not m.is_tax_unit_spouse:
            child_num += 1
            if i == index:
                return f"Child {child_num}"
    return f"Person {index + 1}"


def _coverage(sim, household: Household) -> list[dict[str, Any]]:
    flags = [sim.calculate(v, household.year) for v in COVERAGE_FLAGS]
    return [
        {
            "index": i,
            "label": _get_person_label(i, household),
            "coverage": coverage_label(*(bool(f[i]) for f in flags)),
        }
        for i in range(len(household.members))
    ]


def run_household(household: Household) -> dict[str, Any]:
    """Totals, rows and per-person coverage for one household."""
    sim = simulation(household.to_situation())
    arrays = _household_arrays(sim, household.year)
    summary = summarize({k: float(v[0]) for k, v in arrays.items()})
    summary["coverage"] = _coverage(sim, household)
    return summary


@dataclass
class BenefitChange:
    """A row before and after the event."""

    name: str
    before: float
    after: float

    @property
    def change(self) -> float:
        return self.after - self.before

    @property
    def percent_change(self) -> float | None:
        if self.before == 0:
            return None
        return (self.after - self.before) / self.before * 100

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "before": self.before,
            "after": self.after,
            "change": self.change,
            "percent_change": self.percent_change,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "BenefitChange":
        return cls(name=data["name"], before=data["before"], after=data["after"])


def _events(event: LifeEvent) -> list[LifeEvent]:
    return list(event.events) if isinstance(event, CombinedEvent) else [event]


@dataclass
class ComparisonResult:
    """A household before and after a life event."""

    event: LifeEvent
    before_situation: dict[str, Any]
    after_situation: dict[str, Any]
    before: dict[str, Any] = field(default_factory=dict)
    after: dict[str, Any] = field(default_factory=dict)
    changes: dict[str, BenefitChange] = field(default_factory=dict)
    # State unemployment insurance estimates from LosingEmployment events.
    unemployment: list[dict[str, Any]] = field(default_factory=list)

    @property
    def net_income_before(self) -> float:
        """Net income after health premiums, before the event."""
        return self.before["netIncome"]

    @property
    def net_income_after(self) -> float:
        return self.after["netIncome"]

    @property
    def net_income_change(self) -> float:
        return self.net_income_after - self.net_income_before

    @property
    def tax_liability_before(self) -> float:
        return self.before["totalTax"]

    @property
    def tax_liability_after(self) -> float:
        return self.after["totalTax"]

    @property
    def tax_change(self) -> float:
        return self.tax_liability_after - self.tax_liability_before

    def _benefit_names(self) -> list[str]:
        return [n for n, c in self.changes.items()
                if get_category(n) in ("benefit", "credit", "state_credit")]

    @property
    def new_benefits(self) -> list[str]:
        """Benefits and credits that were zero before and positive after."""
        return [n for n in self._benefit_names()
                if self.changes[n].before == 0 and self.changes[n].after > 0]

    @property
    def lost_benefits(self) -> list[str]:
        """Benefits and credits that were positive before and zero after."""
        return [n for n in self._benefit_names()
                if self.changes[n].before > 0 and self.changes[n].after == 0]

    def summary(self) -> str:
        """A plain-text summary."""
        lines = [
            f"Life event: {self.event.name}",
            f"  {self.event.description}",
            "",
            "Net income after health premiums:",
            f"  Before: ${self.net_income_before:,.2f}",
            f"  After:  ${self.net_income_after:,.2f}",
            f"  Change: ${self.net_income_change:+,.2f}",
            "",
            "Taxes:",
            f"  Before: ${self.tax_liability_before:,.2f}",
            f"  After:  ${self.tax_liability_after:,.2f}",
            f"  Change: ${self.tax_change:+,.2f}",
        ]
        if self.new_benefits:
            lines += ["", "New benefits:"]
            lines += [f"  - {get_label(b)}: ${self.changes[b].after:,.2f}" for b in self.new_benefits]
        if self.lost_benefits:
            lines += ["", "Benefits lost:"]
            lines += [f"  - {get_label(b)}: ${self.changes[b].before:,.2f}" for b in self.lost_benefits]
        return "\n".join(lines)

    def to_dict(self) -> dict[str, Any]:
        """JSON-serializable form."""
        return {
            "event": {
                "name": self.event.name,
                "description": self.event.description,
                "type": self.event.__class__.__name__,
            },
            "before_situation": self.before_situation,
            "after_situation": self.after_situation,
            "before": self.before,
            "after": self.after,
            "changes": {k: v.to_dict() for k, v in self.changes.items()},
            "unemployment": self.unemployment,
            "summary": {
                "net_income": {
                    "before": self.net_income_before,
                    "after": self.net_income_after,
                    "change": self.net_income_change,
                },
                "tax_liability": {
                    "before": self.tax_liability_before,
                    "after": self.tax_liability_after,
                    "change": self.tax_change,
                },
                "new_benefits": self.new_benefits,
                "lost_benefits": self.lost_benefits,
            },
        }


def compare(household: Household, event: LifeEvent, variables: list[str] | None = None) -> ComparisonResult:
    """Compare a household's finances before and after a life event.

    Args:
        household: The household before the event.
        event: The life event.
        variables: Rows to include in `changes` (default: all rows).

    Raises:
        ValueError: If the event can't be applied to the household.
    """
    errors = event.validate(household)
    if errors:
        raise ValueError(f"Cannot apply {event.name}: {'; '.join(errors)}")

    after_household = event.apply(household)
    before = run_household(household)
    after = run_household(after_household)

    names = variables or ROW_NAMES
    changes = {
        name: BenefitChange(name=name, before=before["rows"][name], after=after["rows"][name])
        for name in names
    }
    unemployment = [e.estimate for e in _events(event) if getattr(e, "estimate", None)]
    return ComparisonResult(
        event=event,
        before_situation=household.to_situation(),
        after_situation=after_household.to_situation(),
        before=before,
        after=after,
        changes=changes,
        unemployment=unemployment,
    )


@dataclass
class CombinedEvent(LifeEvent):
    """Several life events applied in order."""

    events: list[LifeEvent] = field(default_factory=list)

    @property
    def name(self) -> str:
        if not self.events:
            return "No events"
        return " + ".join(e.name for e in self.events)

    @property
    def description(self) -> str:
        if not self.events:
            return "No life events selected"
        return ", ".join(e.description for e in self.events)

    def apply(self, household: Household) -> Household:
        current = household
        for event in self.events:
            current = event.apply(current)
        return current

    def validate(self, household: Household) -> list[str]:
        errors = []
        current = household
        for i, event in enumerate(self.events):
            event_errors = event.validate(current)
            if event_errors:
                errors.extend([f"Event {i+1} ({event.name}): {e}" for e in event_errors])
                break
            current = event.apply(current)
        return errors


def compare_multiple(household: Household, events: list[LifeEvent],
                     variables: list[str] | None = None) -> ComparisonResult:
    """Compare a household before and after several life events in order."""
    if not events:
        raise ValueError("At least one life event is required")
    if len(events) == 1:
        return compare(household, events[0], variables)
    return compare(household, CombinedEvent(events=events), variables)


# How each in-net category moves net income.
_NET_SIGN = {"income": 1, "benefit": 1, "tax": -1, "health": -1}


def calculate_cliff_analysis(
    household: Household,
    income_min: int = 0,
    income_max: int = 150000,
    num_points: int = 30,
) -> list[dict[str, Any]]:
    """Net income across the head's earnings, to show benefit cliffs.

    One policyengine-us run with an axis over the head's employment income.
    Each point has net income after health premiums, taxes, benefits, net
    health premiums, the marginal rate from the previous point and the rows
    that moved net income most between the two points.
    """
    if num_points < 2:
        raise ValueError("num_points must be at least 2")
    head = next((i for i, m in enumerate(household.members) if m.is_tax_unit_head), 0)
    situation = household.to_situation()
    situation["axes"] = [[{
        "name": "employment_income",
        "min": income_min,
        "max": income_max,
        "count": num_points,
        "period": str(household.year),
        "index": head,
    }]]
    sim = simulation(situation)
    arrays = _household_arrays(sim, household.year)
    incomes = np.linspace(income_min, income_max, num_points)

    in_net = [n for n in ROW_NAMES if get_category(n) in IN_NET_CATEGORIES and n != "employment_income"]
    results = []
    for i in range(num_points):
        s = summarize({k: float(v[i]) for k, v in arrays.items()})
        results.append({
            "income": round(float(incomes[i])),
            "netIncome": s["netIncome"],
            "totalTax": s["totalTax"],
            "totalBenefits": s["totalBenefits"],
            "netPremiums": s["healthPremiums"]["netPremiums"],
            "marginalRate": 0,
            "breakdown": {n: s["rows"][n] for n in in_net if s["rows"][n] != 0},
        })

    for i in range(1, len(results)):
        prev, curr = results[i - 1], results[i]
        income_change = curr["income"] - prev["income"]
        if income_change <= 0:
            continue
        # Marginal rate = 1 - (net income gain / earnings gain); above 100%
        # means earning more leaves the household with less.
        net_change = curr["netIncome"] - prev["netIncome"]
        curr["marginalRate"] = round((1 - net_change / income_change) * 100, 1)
        causes = []
        for name in set(prev["breakdown"]) | set(curr["breakdown"]):
            effect = _NET_SIGN[get_category(name)] * (
                curr["breakdown"].get(name, 0) - prev["breakdown"].get(name, 0)
            )
            if abs(effect) > 100:
                causes.append({"program": name, "label": get_label(name), "change": round(effect)})
        causes.sort(key=lambda c: c["change"])
        curr["cliffCauses"] = causes[:5]
    return results
