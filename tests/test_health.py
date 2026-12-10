"""Health coverage and premiums against the pinned policyengine-us."""

import pytest

pytest.importorskip("policyengine_us")

from crossroads import Household, Person, compare  # noqa: E402
from crossroads.compare import run_household  # noqa: E402
from crossroads.config import YEAR  # noqa: E402
from crossroads.events import ESILossType, LosingEmployment, LosingESI  # noqa: E402
from crossroads.health import COVERAGE_VALUE_PROGRAMS, STATE_PREMIUM_ASSISTANCE  # noqa: E402
from crossroads.simulation import get_system  # noqa: E402


def test_health_program_split_covers_the_model_list():
    listed = set(get_system().parameters(f"{YEAR}-01-01").gov.household.household_health_benefits)
    split = set(COVERAGE_VALUE_PROGRAMS) | set(STATE_PREMIUM_ASSISTANCE)
    assert not set(COVERAGE_VALUE_PROGRAMS) & set(STATE_PREMIUM_ASSISTANCE)
    assert listed == split, f"classify: {sorted(listed - split)}; stale: {sorted(split - listed)}"


def _single(esi=False, income=40_000):
    return Household(state="CA", members=[Person(age=50, employment_income=income, has_esi=esi)])


def test_employer_coverage_bars_the_premium_tax_credit():
    with_esi, without = run_household(_single(esi=True)), run_household(_single())
    assert with_esi["coverage"][0]["coverage"] == "employer"
    assert with_esi["healthPremiums"]["premiumTaxCredit"] == 0
    assert with_esi["healthPremiums"]["marketplacePremiums"] == 0
    assert without["coverage"][0]["coverage"] == "marketplace"
    assert without["healthPremiums"]["premiumTaxCredit"] > 0


def test_losing_employer_coverage_costs_the_net_premium():
    result = compare(_single(esi=True), LosingESI())
    assert result.after["coverage"][0]["coverage"] == "marketplace"
    net = result.after["healthPremiums"]["netPremiums"]
    assert net > 0
    assert result.net_income_change == pytest.approx(-net, abs=0.1)


def test_children_leave_the_employer_plan_with_the_last_covered_adult():
    household = Household(state="CA", members=[
        Person(age=40, employment_income=60_000, is_tax_unit_head=True, has_esi=True),
        Person(age=38, employment_income=0, is_tax_unit_spouse=True),
        Person(age=8, has_esi=True),
    ])
    after = LosingESI(who=ESILossType.HEAD).apply(household)
    assert [m.has_esi for m in after.members] == [False, False, False]
    with pytest.raises(ValueError, match="employer-sponsored"):
        compare(household, LosingESI(who=ESILossType.SPOUSE))


def test_marketplace_to_medicaid_counts_the_premium_saved():
    # California, single, $40,000: benchmark premium with a credit while
    # working; Medicaid (no premium) after 39 weeks out of work.
    result = compare(_single(), LosingEmployment(weeks_out_of_work=39))
    b, a = result.before, result.after
    assert b["coverage"][0]["coverage"] == "marketplace"
    assert a["coverage"][0]["coverage"] == "medicaid"
    assert a["healthPremiums"]["marketplacePremiums"] == 0
    net_premium = b["healthPremiums"]["netPremiums"]
    assert net_premium > 0
    change_before_health = a["netIncomeBeforeHealth"] - b["netIncomeBeforeHealth"]
    assert result.net_income_change == pytest.approx(change_before_health + net_premium, abs=0.1)
