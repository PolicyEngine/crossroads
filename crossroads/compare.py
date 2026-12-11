"""Before/after simulations of a household around a life event.

Totals come from policyengine-us's household aggregates, so the rows add up:

- taxes: tax before refundable credits minus refundable credits other than
  the premium tax credit (what the tax return shows);
- benefits: household_benefits (unemployment insurance included);
- net income before health premiums: market income + benefits - taxes,
  which is household_net_income without the premium tax credit;
- net income after health premiums: that minus marketplace premiums plus the
  premium tax credit and state premium help, minus employer plan premiums
  (see health.py).
"""

from __future__ import annotations

import copy
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from .events.base import LifeEvent
from .health import (
    COVERAGE_FLAGS,
    STATE_PREMIUM_ASSISTANCE,
    affordable_offer,
    coverage_label,
    health_premiums,
    plan_prices,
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
from .simulation import merge_situations, simulation

# Marketplace plan prices over the months on the marketplace: the
# benchmark silver and lowest-cost bronze premiums (monthly variables, summed
# over the year) and the credit before it is limited to the picked plan's
# premium.
PLAN_VARIABLES = ("slcsp", "lcbp", "aca_ptc")
TOTAL_VARIABLES = (
    "household_net_income",
    "household_market_income",
    "household_benefits",
    "household_refundable_tax_credits",
    "household_tax_before_refundable_credits",
    "premium_tax_credit_in_force",
    "selected_marketplace_plan_premium_proxy",
    # CHIP premiums and enrollment fees, in the states that charge them;
    # policyengine-us counts them in household_health_costs, which net income
    # leaves out unless health benefits are counted as income.
    "chip_premium",
) + STATE_PREMIUM_ASSISTANCE + PLAN_VARIABLES

# Kept for callers of the earlier API: the policyengine-us variables read.
OUTPUT_VARIABLES = list(TOTAL_VARIABLES) + ROW_VARIABLES

ROW_NAMES = [name for name, *_ in ROWS]

# Eligibility that goes by the month's income (42 CFR 435.603(h)); in a
# year split into months, it comes from each month's household.
MONTHLY_ELIGIBILITY = (
    "is_medicaid_eligible",
    "is_chip_eligible",
    "is_basic_health_program_eligible",
)
# Benefits figured month by month from that month's income: SNAP (7 CFR
# 273.10(e)(1), net monthly income), WIC (7 CFR 246.7(d)(2)(i): families with
# an unemployed adult qualify on income during the period of unemployment),
# SSI (20 CFR 416.1100: "We count income on a monthly basis"; the
# two-month lag of 416.420(a) is not modeled) and TANF, which states also
# figure by month. In a year split into months, each is the sum over the
# months of that month's household's amount; other benefits and taxes use
# the year's income.
MONTHLY_BENEFITS = ("snap", "wic", "ssi", "tanf")
MARKETPLACE_VARIABLES = (
    "premium_tax_credit_in_force",
    "selected_marketplace_plan_premium_proxy",
    "chip_premium",
) + STATE_PREMIUM_ASSISTANCE + PLAN_VARIABLES


def _marketplace(values: dict[str, float], employer: float = 0.0) -> dict[str, float]:
    return health_premiums(
        values["selected_marketplace_plan_premium_proxy"],
        values["premium_tax_credit_in_force"],
        sum(values[v] for v in STATE_PREMIUM_ASSISTANCE),
        employer,
        chip=values["chip_premium"],
    )


def summarize(values: dict[str, float], health: dict[str, float] | None = None,
              employer_premiums: float = 0.0) -> dict[str, Any]:
    """Totals and rows for one household from its household-level values.

    health: premiums and credits from health_premiums(), when they don't
    come from these values alone (run_household).
    """
    ptc = values["premium_tax_credit_in_force"]
    if health is None:
        health = _marketplace(values, employer_premiums)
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
    rows["marketplace_premiums"] = health["marketplaceNetPremiums"]
    rows["employer_premiums"] = health["employerPremiums"]
    rows["cobra_premiums"] = health["cobraPremiums"]
    rows["chip_premiums"] = health["chipPremiums"]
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


def _coverage_labels(sim, year: int) -> list[str]:
    """Each person's coverage type in a run, in the run's person order."""
    flags = [sim.calculate(v, year) for v in COVERAGE_FLAGS]
    fraction = sim.calculate("aca_magi_fraction", year, map_to="person")
    exception = sim.calculate("aca_ptc_below_fpl_immigration_exception", year, map_to="person")
    below = (fraction < 1) & ~exception
    return [
        coverage_label(*(bool(f[i]) for f in flags), below_poverty_line=bool(below[i]))
        for i in range(len(flags[0]))
    ]


def _with_cobra(labels: list[str], household: Household) -> list[str]:
    """The employer plan kept through COBRA shows as COBRA."""
    return [
        "cobra" if label == "employer" and m.on_cobra else label
        for label, m in zip(labels, household.members)
    ]


def _coverage(household: Household, groups: list[tuple[list[str], int]]) -> list[dict[str, Any]]:
    """Each member's coverage: the type held most months, and when it
    changes during the year, the months of each type in order."""
    result = []
    for i in range(len(household.members)):
        months: dict[str, int] = {}
        for labels, count in groups:
            months[labels[i]] = months.get(labels[i], 0) + count
        entry = {
            "index": i,
            "label": _get_person_label(i, household),
            "coverage": max(months, key=lambda c: months[c]),
        }
        if len(months) > 1:
            entry["months"] = [{"coverage": c, "months": n} for c, n in months.items()]
        result.append(entry)
    return result


def _annual_situation(household: Household, groups: list[tuple[Household, int]]) -> dict[str, Any]:
    """The year's situation, with employer plan premiums for the months each
    plan covers (paid before tax)."""
    year = household.year
    situation = household.to_situation()
    for i in range(len(household.members)):
        paid = sum(h.members[i].employer_premium * months / 12 for h, months in groups)
        person = situation["people"][f"person_{i}"]
        person.pop("pre_tax_health_insurance_premiums", None)
        if paid > 0:
            person["pre_tax_health_insurance_premiums"] = {year: paid}
    return situation


def run_household(household: Household) -> dict[str, Any]:
    """Totals, rows and per-person coverage for one household.

    Taxes and cash benefits come from the year's actual incomes. Health
    coverage and premiums take a second run when the year is split into
    months (Household.months), or when rules the first run can't apply
    come in:

    - months: each distinct month's household, with incomes at that
      month's annual rate, sets Medicaid, CHIP and Basic Health Program
      eligibility, which go by current monthly income (42 CFR
      435.603(h)), and SNAP, WIC, SSI and TANF (MONTHLY_BENEFITS), which
      the first run already has; the premium tax credit uses the year's income and counts
      only the months of marketplace coverage (26 CFR 1.36B-3), so each
      month's run counts for its share of the 12 months;
    - a year that ends under the poverty line after a split keeps the
      credit when it was paid in advance on income at or over the line at
      the start of the year (26 CFR 1.36B-2(b)(6)): advance payments go by
      the income expected when enrolling, taken to be the first month's;
    - an affordable employer offer that family members don't take bars
      their credit (health.affordable_offer); they are shown on the
      marketplace at the full premium.
    """
    year = household.year
    split = household.months is not None
    groups = household.month_groups()
    n = len(household.members)
    if any(len(h.members) != n for h, _ in groups):
        raise ValueError("Every month must have the same members as the year")

    annual = _annual_situation(household, groups)
    if split:
        sim = simulation(merge_situations([annual] + [h.to_situation() for h, _ in groups]))
    else:
        sim = simulation(annual)
    arrays = _household_arrays(sim, year)
    values = {k: float(v[0]) for k, v in arrays.items()}
    if split:
        for v in MONTHLY_BENEFITS:
            by_month = sum(months / 12 * float(arrays[v][g + 1]) for g, (_, months) in enumerate(groups))
            difference = by_month - values[v]
            values[v] = by_month
            values["household_benefits"] += difference
            values["household_net_income"] += difference
    income = float(sim.calculate("aca_magi", year)[0])
    fraction = sim.calculate("aca_magi_fraction", year)
    # The first month's household is the year as expected at enrollment.
    protected = bool(
        split and fraction[0] < 1 and fraction[1] >= 1
        and arrays["premium_tax_credit_in_force"][1] > 0
    )
    offers = [affordable_offer(h.members, income, year) for h, _ in groups]
    barred = [offer["barred"] if offer else [] for offer in offers]
    employer = sum(months / 12 * sum(m.employer_premium for m in h.members) for h, months in groups)
    cobra = sum(months / 12 * sum(m.cobra_paid for m in h.members) for h, months in groups)

    if not (split or protected or any(barred)):
        health = health_premiums(
            values["selected_marketplace_plan_premium_proxy"],
            values["premium_tax_credit_in_force"],
            sum(values[v] for v in STATE_PREMIUM_ASSISTANCE),
            employer,
            cobra,
            values["chip_premium"],
        )
        plans = plan_prices(values["slcsp"], values["lcbp"], values["aca_ptc"], household.marketplace_plan)
        labels = [(_with_cobra(_coverage_labels(sim, year), household), 12)]
    else:
        eligibility = {v: sim.calculate(v, year) for v in MONTHLY_ELIGIBILITY} if split else None
        runs, slots = [], []
        for g, (h, _) in enumerate(groups):
            base = copy.deepcopy(annual)
            for i, member in enumerate(h.members):
                person = base["people"][f"person_{i}"]
                person["has_esi"] = {year: member.has_esi}
                if split:
                    for v in MONTHLY_ELIGIBILITY:
                        person[v] = {year: bool(eligibility[v][n * (g + 1) + i])}
            if protected:
                # policyengine-us applies 1.36B-2(b)(5)'s treatment of
                # income under the poverty line through this variable; (b)(6)
                # gives the same treatment.
                base["tax_units"]["tax_unit"]["aca_ptc_below_fpl_immigration_exception"] = {year: True}
            slot = len(runs)
            runs.append(base)
            credit_slot = slot
            if barred[g]:
                credit = copy.deepcopy(base)
                for i in barred[g]:
                    credit["people"][f"person_{i}"]["offered_aca_disqualifying_esi"] = {year: True}
                credit_slot = len(runs)
                runs.append(credit)
            slots.append((slot, credit_slot))
        health_sim = simulation(merge_situations(runs))
        health_values = {
            v: health_sim.calculate(v, year, map_to="household") for v in MARKETPLACE_VARIABLES
        }
        run_labels = _coverage_labels(health_sim, year)
        totals = {"premiums": 0.0, "ptc": 0.0, "state": 0.0, "chip": 0.0,
                  "silver": 0.0, "bronze": 0.0, "credit": 0.0}
        labels = []
        for g, (h, months) in enumerate(groups):
            slot, credit_slot = slots[g]
            share = months / 12
            # The premium counts everyone on the marketplace; the credit and
            # state help leave out those an affordable offer bars.
            part = health_premiums(
                float(health_values["selected_marketplace_plan_premium_proxy"][slot]),
                float(health_values["premium_tax_credit_in_force"][credit_slot]),
                sum(float(health_values[v][credit_slot]) for v in STATE_PREMIUM_ASSISTANCE),
            )
            totals["premiums"] += share * part["marketplacePremiums"]
            totals["ptc"] += share * part["premiumTaxCredit"]
            totals["state"] += share * part["statePremiumAssistance"]
            totals["chip"] += share * float(health_values["chip_premium"][slot])
            totals["silver"] += share * float(health_values["slcsp"][slot])
            totals["bronze"] += share * float(health_values["lcbp"][slot])
            totals["credit"] += share * float(health_values["aca_ptc"][credit_slot])
            labels.append((_with_cobra(run_labels[n * slot:n * (slot + 1)], h), months))
        health = health_premiums(totals["premiums"], totals["ptc"], totals["state"], employer, cobra,
                                 totals["chip"])
        plans = plan_prices(totals["silver"], totals["bronze"], totals["credit"], household.marketplace_plan)

    summary = summarize(values, health=health)
    summary["coverage"] = _coverage(household, labels)
    if plans:
        summary["planPrices"] = plans
    # The latest month's offer, with the months it stands.
    offer = next((o for o in reversed(offers) if o), None)
    if offer:
        key = lambda o: o and (o["holder"], o["familyPremium"], o["affordable"])  # noqa: E731
        months = sum(n for o, (_, n) in zip(offers, groups) if key(o) == key(offer))
        offer = {k: v for k, v in offer.items() if k != "barred"}
        offer["holderLabel"] = _get_person_label(offer["holder"], household)
        offer["months"] = months
        summary["employerOffer"] = offer
    if protected:
        summary["belowPovertyLineCreditKept"] = True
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

    after_household = event.apply_to_year(household)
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
        return self.apply_to_year(household)

    def apply_to_year(self, household: Household) -> Household:
        current = household
        for event in self.events:
            current = event.apply_to_year(current)
        return current

    def validate(self, household: Household) -> list[str]:
        errors = []
        current = household
        for i, event in enumerate(self.events):
            event_errors = event.validate(current)
            if event_errors:
                errors.extend([f"Event {i+1} ({event.name}): {e}" for e in event_errors])
                break
            current = event.apply_to_year(current)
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
    employer = sum(m.employer_premium for m in household.members)
    for i in range(num_points):
        s = summarize({k: float(v[i]) for k, v in arrays.items()}, employer_premiums=employer)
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
