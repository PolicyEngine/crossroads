"""Request handling shared by the Modal endpoints and the Flask app.

The frontend sends a household (its own field names) and one or more life
events; simulate() returns the before/after comparison, cliff() the net
income curve across the head's earnings.
"""

from __future__ import annotations

import math
import re
from typing import Any

from .compare import calculate_cliff_analysis, compare_multiple
from .config import POLICYENGINE_US_VERSION, STATE_NAMES, TAX_YEARS, YEAR
from .counties import is_county_in_state
from .events import (
    ChildAgingOut,
    Divorce,
    EndingPregnancy,
    ESILossType,
    IncomeChange,
    LosingEmployment,
    LosingESI,
    Marriage,
    MedicareTransition,
    Move,
    NewChild,
    NewJob,
    Pregnancy,
    Retirement,
    Unemployment,
)
from .events.base import LifeEvent
from .household import Household, Person, county_code
from .metadata import IN_NET_CATEGORIES, ROWS

# Bump when the response shape changes, so cached responses aren't reused.
RESPONSE_VERSION = 6

MAX_CHILDREN = 10
MAX_INCOME = 10_000_000
MAX_MONTHLY_PREMIUM = 10_000
MAX_EVENTS = 5


def _float(value: Any, name: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        number = math.nan
    if not math.isfinite(number):
        raise ValueError(f"{name} must be a number")
    return number


def _int(value: Any, name: str) -> int:
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        raise ValueError(f"{name} must be a whole number") from None


def _list(value: Any, name: str) -> list:
    if not isinstance(value, list):
        raise ValueError(f"{name} must be a list")
    return value


def _number(data: dict, key: str, default: float, low: float, high: float) -> float:
    value = data.get(key, default)
    value = default if value is None else _float(value, key)
    if not low <= value <= high:
        raise ValueError(f"{key} must be between {low:,.0f} and {high:,.0f}")
    return value


def _annual_premium(data: dict, key: str) -> float:
    """A monthly employer plan premium from the request, as a year's worth."""
    return 12 * _number(data, key, 0, 0, MAX_MONTHLY_PREMIUM)


def _optional_annual_premium(data: dict, key: str) -> float | None:
    """A monthly premium that may be left out, as a year's worth."""
    return None if data.get(key) in (None, "") else _annual_premium(data, key)


def create_household_from_request(data: dict) -> Household:
    """Build a Household from the frontend's household fields."""
    state = str(data.get("state", "CA")).upper()
    if state not in STATE_NAMES:
        raise ValueError(f"Unknown state: {state}")
    year = _int(data.get("year") or YEAR, "year")
    if year not in TAX_YEARS:
        raise ValueError("Tax year must be " + _years_text())
    county, zip_code = _location(state, data.get("county"), data.get("zipCode"))
    head = Person(
        age=int(_number(data, "age", 30, 15, 120)),
        employment_income=_number(data, "income", 0, 0, MAX_INCOME),
        is_tax_unit_head=True,
        has_esi=bool(data.get("hasESI", False)),
        esi_premium=_annual_premium(data, "esiPremium"),
    )
    members = [head]
    if data.get("filingStatus", "single") in ("married_jointly", "married_separately"):
        members.append(Person(
            age=int(_number(data, "spouseAge", head.age, 15, 120)),
            employment_income=_number(data, "spouseIncome", 0, 0, MAX_INCOME),
            is_tax_unit_spouse=True,
            has_esi=bool(data.get("spouseHasESI", False)),
            esi_premium=_annual_premium(data, "spouseEsiPremium"),
        ))
    # Both covered by one plan: whose job it comes through.
    shared = data.get("sharedPlan")
    if shared is not None:
        spouse = members[1] if len(members) > 1 else None
        if shared not in ("you", "spouse") or not (spouse and head.has_esi and spouse.has_esi):
            raise ValueError("sharedPlan needs both spouses on an employer plan, through 'you' or 'spouse'")
        dependent = spouse if shared == "you" else head
        dependent.esi_holder = False
    for member, key in zip(members, ("esiFamilyPremium", "spouseEsiFamilyPremium")):
        if member.holds_esi:
            member.esi_family_premium = _optional_annual_premium(data, key)
    child_ages = _list(data.get("childAges") or [], "childAges")
    children_on_plan = bool(data.get("childrenOnPlan", True))
    if len(child_ages) > MAX_CHILDREN:
        raise ValueError(f"At most {MAX_CHILDREN} children")
    # Children are on an adult's employer plan when one has employer
    # coverage, unless the household says they aren't.
    family_esi = children_on_plan and any(m.has_esi for m in members)
    for age in child_ages:
        age = _int(age, "childAges")
        if not 0 <= age <= 25:
            raise ValueError("Child ages must be between 0 and 25")
        members.append(Person(age=age, has_esi=family_esi))
    plan = str(data.get("marketplacePlan") or "silver")
    if plan not in ("silver", "bronze"):
        raise ValueError("marketplacePlan must be 'silver' or 'bronze'")
    household = Household(state=state, members=members, year=year, county=county, zip_code=zip_code,
                          children_on_plan=children_on_plan, marketplace_plan=plan)
    pregnant = data.get("pregnant")
    if pregnant:
        if pregnant not in ("you", "spouse"):
            raise ValueError("pregnant must be 'you' or 'spouse'")
        household.members[_member_index(household, pregnant)].is_pregnant = True
    return household


def _years_text() -> str:
    years = [str(y) for y in TAX_YEARS]
    return ", ".join(years[:-1]) + " or " + years[-1]


def _location(state: str, county: Any, zip_code: Any) -> tuple[str | None, str | None]:
    """Validated county code and ZIP code. Without a county, policyengine-us
    uses the state's first county for marketplace premiums."""
    code = None
    if county:
        code = county_code(str(county), state)
        if not is_county_in_state(code, state):
            raise ValueError(f"Unknown county for {STATE_NAMES[state]}: {county}")
    zip_text = None
    if zip_code:
        zip_text = str(zip_code).strip()
        if not re.fullmatch(r"\d{5}", zip_text):
            raise ValueError("ZIP code must be 5 digits")
    return code, zip_text


def _member_index(household: Household, who: str) -> int:
    for i, m in enumerate(household.members):
        if who == "spouse" and m.is_tax_unit_spouse:
            return i
        if who != "spouse" and m.is_tax_unit_head:
            return i
    raise ValueError("The household has no spouse" if who == "spouse" else "The household has no head")


def _start_month(params: dict) -> int:
    """The month a change starts, 1 (January, the whole year) to 12."""
    return int(_number(params, "startMonth", 1, 1, 12))


def _optional_float(params: dict, key: str) -> float | None:
    value = params.get(key)
    return None if value is None else _float(value, key)


def create_event_from_request(event_type: str, params: dict, household: Household) -> LifeEvent:
    """Build a LifeEvent from a frontend event type and its parameters,
    against the household as it stands when the event happens."""
    params = params or {}
    if event_type == "having_baby":
        # The birth parent: given, or whoever in the household is pregnant.
        who = params.get("birthParent")
        if who:
            birth_parent = _member_index(household, str(who))
        else:
            birth_parent = next(
                (i for i, m in enumerate(household.members) if m.is_pregnant and m in household.adults),
                None,
            )
        return NewChild(count=_int(params.get("numBabies", 1), "numBabies"), birth_parent=birth_parent)
    if event_type == "moving_states":
        new_state = str(params.get("newState", "TX")).upper()
        if new_state not in STATE_NAMES:
            raise ValueError(f"Unknown state: {new_state}")
        county, zip_code = _location(new_state, params.get("newCounty"), params.get("newZipCode"))
        return Move(new_state=new_state, new_county=county, new_zip_code=zip_code)
    if event_type == "getting_married":
        spouse_esi = bool(params.get("spouseHasESI", False))
        return Marriage(
            spouse_age=_int(params.get("spouseAge", 30), "spouseAge"),
            spouse_employment_income=_float(params.get("spouseIncome", 0), "spouseIncome"),
            spouse_children=[Person(age=_int(a, "spouseChildAges"), has_esi=spouse_esi)
                             for a in _list(params.get("spouseChildAges", []), "spouseChildAges")],
            spouse_has_esi=spouse_esi,
            spouse_esi_premium=_annual_premium(params, "spouseEsiPremium") if spouse_esi else 0.0,
            join_spouse_plan=spouse_esi and bool(params.get("joinSpousePlan", False)),
            spouse_esi_family_premium=(
                _optional_annual_premium(params, "spouseFamilyPremium") if spouse_esi else None
            ),
            family_premium=_optional_annual_premium(params, "familyPremium"),
        )
    if event_type == "changing_income":
        return IncomeChange(
            new_head_income=_optional_float(params, "newIncome"),
            new_spouse_income=_optional_float(params, "newSpouseIncome"),
            start_month=_start_month(params),
        )
    if event_type == "new_job":
        has_esi = bool(params.get("hasESI", False))
        return NewJob(
            member_index=_member_index(household, str(params.get("who", "you"))),
            new_employment_income=_number(params, "newIncome", 0, 0, MAX_INCOME),
            start_month=_start_month(params),
            has_esi=has_esi,
            esi_premium=_annual_premium(params, "esiPremium") if has_esi else 0.0,
            spouse_joins=bool(params.get("spouseJoins", True)),
            family_premium=_optional_annual_premium(params, "familyPremium") if has_esi else None,
        )
    if event_type == "losing_employment":
        quarters = params.get("quarterlyWages")
        weeks_worked = params.get("weeksWorked")
        return LosingEmployment(
            member_index=_member_index(household, str(params.get("who", "you"))),
            weeks_out_of_work=_int(params.get("weeksOut", 13), "weeksOut"),
            quarterly_wages=(
                None if quarters is None
                else [_float(q, "quarterlyWages") for q in _list(quarters, "quarterlyWages")]
            ),
            weeks_worked=None if weeks_worked is None else _int(weeks_worked, "weeksWorked"),
            hours_per_week=_float(params.get("hoursPerWeek", 40), "hoursPerWeek"),
            # partTimeWeeklyHours, sent by older links, is ignored: no state
            # model reads hours worked in a claimed week any more.
            part_time_weekly_earnings=_float(params.get("partTimeWeeklyEarnings", 0), "partTimeWeeklyEarnings"),
            claim_month=_int(params.get("claimMonth", 12), "claimMonth"),
            cobra=bool(params.get("cobra", False)),
            cobra_premium=_annual_premium(params, "cobraPremium"),
        )
    if event_type == "losing_esi":
        has_spouse = any(m.is_tax_unit_spouse for m in household.members)
        return LosingESI(who=ESILossType.BOTH if has_spouse else ESILossType.HEAD)
    if event_type == "divorce":
        children = [i for i, m in enumerate(household.members)
                    if not (m.is_tax_unit_head or m.is_tax_unit_spouse)]
        keeping = _int(params.get("childrenKeeping", len(children)), "childrenKeeping")
        if not 0 <= keeping <= len(children):
            raise ValueError("childrenKeeping must be between 0 and the number of children")
        return Divorce(children_leave_with_spouse=children[keeping:] or None)
    if event_type == "retiring":
        return Retirement()
    if event_type == "pregnancy":
        return Pregnancy(member_index=_member_index(household, str(params.get("who", "you"))))
    if event_type == "ending_pregnancy":
        who = params.get("who")
        if who:
            index = _member_index(household, str(who))
        else:
            index = next((i for i, m in enumerate(household.members) if m.is_pregnant), 0)
        return EndingPregnancy(member_index=index)
    if event_type == "unemployment":
        return Unemployment(unemployment_compensation=_float(params.get("unemploymentBenefits", 15000), "unemploymentBenefits"))
    if event_type == "medicare_transition":
        return MedicareTransition()
    if event_type == "child_aging_out":
        return ChildAgingOut()
    raise ValueError(f"Unknown event type: {event_type}")


def _events_from_request(data: dict, household: Household) -> list[LifeEvent]:
    raw = data.get("lifeEvents") or ([data["lifeEvent"]] if data.get("lifeEvent") else [])
    if not raw:
        raise ValueError("No life event provided")
    if len(raw) > MAX_EVENTS:
        raise ValueError(f"At most {MAX_EVENTS} life events")
    events = []
    current = household
    for i, evt in enumerate(raw):
        event = create_event_from_request(evt.get("type"), evt.get("params", {}), current)
        errors = event.validate(current)
        if errors:
            prefix = f"Change {i + 1} ({event.name}): " if len(raw) > 1 else ""
            raise ValueError(prefix + "; ".join(errors))
        events.append(event)
        current = event.apply_to_year(current)
    return events


def _totals(summary: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in summary.items() if k != "rows"}


def format_result_for_frontend(result, household: Household) -> dict[str, Any]:
    """The comparison in the shape the frontend reads."""
    before, after = result.before, result.after
    metrics = [
        {
            "name": name,
            "label": label,
            "category": category,
            "priority": priority,
            "inNet": category in IN_NET_CATEGORIES,
            "before": before["rows"][name],
            "after": after["rows"][name],
        }
        for name, label, category, priority in ROWS
    ]
    return {
        "before": _totals(before),
        "after": _totals(after),
        "diff": {
            "netIncome": round(after["netIncome"] - before["netIncome"], 2),
            "netIncomeBeforeHealth": round(after["netIncomeBeforeHealth"] - before["netIncomeBeforeHealth"], 2),
            "totalTax": round(after["totalTax"] - before["totalTax"], 2),
            "totalBenefits": round(after["totalBenefits"] - before["totalBenefits"], 2),
            "netPremiums": round(after["healthPremiums"]["netPremiums"]
                                 - before["healthPremiums"]["netPremiums"], 2),
        },
        "metrics": metrics,
        "unemployment": result.unemployment,
        "event": {"name": result.event.name, "description": result.event.description},
        "model": {"policyengineUs": POLICYENGINE_US_VERSION, "year": household.year},
    }


def simulate(data: dict) -> dict[str, Any]:
    """Handle a /simulate request. Errors come back as {"error": message}."""
    try:
        household = create_household_from_request(data.get("household", {}))
        events = _events_from_request(data, household)
        result = compare_multiple(household, events)
        return format_result_for_frontend(result, household)
    except (ValueError, TypeError, KeyError) as e:
        return {"error": str(e)}


def cliff(data: dict) -> dict[str, Any]:
    """Handle a /cliff request."""
    try:
        household = create_household_from_request(data.get("household", {}))
        income_min = int(_number(data, "incomeMin", 0, 0, MAX_INCOME))
        income_max = int(_number(data, "incomeMax", 150_000, 1, MAX_INCOME))
        if income_max <= income_min:
            raise ValueError("incomeMax must be above incomeMin")
        num_points = int(min(max(_int(data.get("numPoints", 30), "numPoints"), 2), 101))
        results = calculate_cliff_analysis(household, income_min, income_max, num_points)
        head = next(m for m in household.members if m.is_tax_unit_head)
        return {
            "data": results,
            "currentIncome": head.employment_income,
            "model": {"policyengineUs": POLICYENGINE_US_VERSION, "year": household.year},
        }
    except (ValueError, TypeError, KeyError) as e:
        return {"error": str(e)}
