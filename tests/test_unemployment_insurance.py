"""State unemployment insurance against the pinned policyengine-us."""

import glob
import os
import re

import pytest

policyengine_us = pytest.importorskip("policyengine_us")

from crossroads import Household, Person, compare  # noqa: E402
from crossroads.config import ALL_STATES, UI_SUPPORTED_STATES, YEAR  # noqa: E402
from crossroads.events import LosingEmployment  # noqa: E402
from crossroads.simulation import get_system  # noqa: E402
from crossroads.ui_inputs import (  # noqa: E402
    DEFAULTED_INPUTS,
    Claim,
    WageHistory,
    all_state_inputs,
    benefit_variable,
    weeks_variable,
)
from crossroads.unemployment_insurance import ok_taxable_wage_base  # noqa: E402


def _state_input_variables(state):
    """Input variables (no formula) in a state's UI folder."""
    root = os.path.dirname(policyengine_us.__file__)
    names = []
    for path in glob.glob(f"{root}/variables/gov/states/{state.lower()}/*/unemployment_insurance/**/*.py",
                          recursive=True):
        if os.path.basename(path).startswith("_"):
            continue  # helper modules, such as Montana's _exact.py
        text = open(path).read()
        if not re.search(r"def formula|adds\s*=|subtracts\s*=", text):
            names.append(os.path.basename(path)[:-3])
    return names


@pytest.mark.parametrize("state", UI_SUPPORTED_STATES)
def test_mapping_matches_model(state):
    variables = get_system().variables
    inputs = all_state_inputs(state, WageHistory.steady(52_000), Claim(year=YEAR),
                              ok_taxable_wage_base(YEAR))
    for name in list(inputs) + [benefit_variable(state), weeks_variable(state)]:
        assert name in variables, f"{name} is not in policyengine-us"
    unmapped = [v for v in _state_input_variables(state)
                if v not in inputs and v not in DEFAULTED_INPUTS]
    assert not unmapped, f"{state} inputs neither mapped nor defaulted: {unmapped}"


def test_every_state_is_supported():
    assert UI_SUPPORTED_STATES == ALL_STATES


def test_every_state_counts_in_modeled_ui():
    # policyengine-us adds modeled state UI to income when none is reported;
    # each state's program must be in that list for the before-and-after
    # households to be consistent.
    programs = get_system().parameters(f"{YEAR}-01-01").gov.states.household.modeled_state_unemployment_compensation
    assert sorted(programs) == sorted(benefit_variable(s) for s in ALL_STATES)


def _single(state, income, age=35):
    return Household(state=state, members=[Person(age=age, employment_income=income)])


def test_california_worked_example():
    # $10,000 high quarter: 50% / 13 = $384.62, rounded up to $385 (UIC 1280(c));
    # maximum = min(26 x 385, 50% of $40,000) = $10,010; one waiting week.
    event = LosingEmployment(weeks_out_of_work=13)
    result = compare(_single("CA", 40_000), event)
    ui = result.unemployment[0]
    assert ui["weeklyBenefit"] == 385
    assert ui["maximumBenefit"] == 10_010
    assert ui["waitingWeeks"] == 1
    assert ui["benefitForWeeksOut"] == 12 * 385
    assert result.after["rows"]["total_unemployment_compensation"] == 12 * 385
    assert result.after["rows"]["employment_income"] == pytest.approx(30_000)


@pytest.mark.parametrize("state", UI_SUPPORTED_STATES)
def test_every_state_pays_a_steady_worker(state):
    result = compare(_single(state, 52_000, age=40), LosingEmployment(weeks_out_of_work=26))
    ui = result.unemployment[0]
    assert ui["eligible"]
    assert 0 < ui["weeklyBenefit"] <= 1_000 + 1  # every state's base weekly cap is below this
    assert 0 < ui["replacementRate"] < 1
    # Counted once: the reported benefit replaces policyengine-us's modeled
    # UI, and the household had none before.
    assert result.before["rows"]["total_unemployment_compensation"] == 0
    assert result.after["rows"]["total_unemployment_compensation"] == pytest.approx(
        ui["benefitForWeeksOut"])


def test_new_jersey_dependency_allowance():
    # $52,000 over 52 base weeks: 60% of $1,000 = $600 a week. A nonworking
    # spouse and two children (three dependents) add 7% + 4% + 4%: $690. A
    # working spouse removes the allowance (N.J.S.A. 43:21-3(c)(2)(B)).
    def weekly(spouse_income):
        household = Household(state="NJ", members=[
            Person(age=40, employment_income=52_000, is_tax_unit_head=True),
            Person(age=40, employment_income=spouse_income, is_tax_unit_spouse=True),
            Person(age=8), Person(age=5),
        ])
        return compare(household, LosingEmployment(weeks_out_of_work=13)).unemployment[0]["weeklyBenefit"]

    assert weekly(spouse_income=0) == 690
    assert weekly(spouse_income=30_000) == 600


def test_spouse_claims_in_their_own_name():
    household = Household(state="CA", members=[
        Person(age=40, employment_income=80_000, is_tax_unit_head=True),
        Person(age=38, employment_income=40_000, is_tax_unit_spouse=True),
    ])
    result = compare(household, LosingEmployment(member_index=1, weeks_out_of_work=13))
    assert result.unemployment[0]["weeklyBenefit"] == 385
    assert result.unemployment[0]["memberIndex"] == 1
    head, spouse = result.after_situation["people"]["person_0"], result.after_situation["people"]["person_1"]
    assert head["employment_income"][YEAR] == 80_000
    assert spouse["employment_income"][YEAR] == pytest.approx(30_000)


def test_part_time_pay_counts_as_earnings():
    event = LosingEmployment(weeks_out_of_work=10, part_time_weekly_earnings=200)
    result = compare(_single("CA", 52_000), event)
    assert result.after["rows"]["employment_income"] == pytest.approx(52_000 * 42 / 52 + 2_000)


def test_years_before_2026_are_refused():
    household = _single("CA", 52_000)
    household.year = 2025
    with pytest.raises(ValueError, match="2026 and 2027 tax years only"):
        compare(household, LosingEmployment())


def test_no_earnings_is_refused():
    with pytest.raises(ValueError, match="no employment income"):
        compare(_single("TX", 0), LosingEmployment())
