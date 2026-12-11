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
    # working; 39 weeks out of work are 9 months, on Medicaid by that
    # month's income, so only the 3 working months carry a premium.
    result = compare(_single(), LosingEmployment(weeks_out_of_work=39))
    b, a = result.before, result.after
    assert b["coverage"][0]["coverage"] == "marketplace"
    assert a["coverage"][0]["coverage"] == "medicaid"
    assert _months(a, 0) == [("marketplace", 3), ("medicaid", 9)]
    assert a["healthPremiums"]["marketplacePremiums"] == pytest.approx(
        b["healthPremiums"]["marketplacePremiums"] * 3 / 12, abs=0.1
    )
    change_before_health = a["netIncomeBeforeHealth"] - b["netIncomeBeforeHealth"]
    premium_change = a["healthPremiums"]["netPremiums"] - b["healthPremiums"]["netPremiums"]
    assert premium_change < 0
    assert result.net_income_change == pytest.approx(change_before_health - premium_change, abs=0.1)


def _months(summary, index):
    entry = summary["coverage"][index]
    return [(m["coverage"], m["months"]) for m in entry.get("months", [])] or [(entry["coverage"], 12)]


MD = dict(state="MD", county="BALTIMORE_COUNTY_MD")


def _md_single(income, esi=True, premium=0.0):
    return Household(**MD, members=[
        Person(age=27, employment_income=income, has_esi=esi, esi_premium=premium),
    ])


def test_a_year_split_into_identical_months_matches_the_whole_year():
    household = Household(**MD, members=[
        Person(age=40, employment_income=45_000),
        Person(age=38, employment_income=20_000, has_esi=True, esi_premium=3_000),
        Person(age=6, has_esi=True),
    ])
    split = household.copy()
    split.months = [household.copy()] * 12
    whole, parts = run_household(household), run_household(split)
    assert parts["netIncome"] == pytest.approx(whole["netIncome"], abs=0.05)
    assert parts["healthPremiums"] == pytest.approx(whole["healthPremiums"], abs=0.05)
    assert parts["coverage"] == whole["coverage"]


def test_employer_premiums_are_paid_before_tax():
    without, with_premium = run_household(_md_single(60_000)), run_household(_md_single(60_000, premium=1_800))
    assert with_premium["healthPremiums"]["employerPremiums"] == 1_800
    assert with_premium["rows"]["employer_premiums"] == 1_800
    tax_saved = without["totalTax"] - with_premium["totalTax"]
    # Federal and Maryland income tax plus payroll tax on $1,800.
    assert 300 < tax_saved < 700
    assert with_premium["netIncome"] == pytest.approx(without["netIncome"] - 1_800 + tax_saved, abs=0.1)


def test_job_loss_ends_the_employer_plan_for_the_months_out():
    # Maryland, $60,000: 13 weeks out are 3 months; UI of about $430 a week
    # is above Medicaid's limit, so those months are on the marketplace.
    before = _md_single(60_000, premium=1_800)
    result = compare(before, LosingEmployment(weeks_out_of_work=13))
    a = result.after
    assert _months(result.before, 0) == [("employer", 12)]
    assert _months(a, 0) == [("employer", 9), ("marketplace", 3)]
    assert a["healthPremiums"]["employerPremiums"] == pytest.approx(1_350)
    full_year = run_household(_md_single(60_000, esi=False))
    assert a["healthPremiums"]["marketplacePremiums"] == pytest.approx(
        full_year["healthPremiums"]["marketplacePremiums"] * 3 / 12, abs=0.1
    )


def test_medicaid_when_the_months_out_of_work_qualify():
    # $30,000: UI at the month's rate is below 138% of the poverty line.
    result = compare(_md_single(30_000, premium=1_200), LosingEmployment(weeks_out_of_work=26))
    assert _months(result.after, 0) == [("employer", 6), ("medicaid", 6)]
    assert result.after["healthPremiums"]["marketplacePremiums"] == 0
    assert result.after["healthPremiums"]["employerPremiums"] == pytest.approx(600)


def test_medicaid_after_unemployment_insurance_runs_out():
    # 39 weeks out: 6 months of UI (Maryland pays 26 weeks) on the
    # marketplace, with the credit from the year's income, then 3 months
    # with no income on Medicaid.
    result = compare(_md_single(60_000), LosingEmployment(weeks_out_of_work=39))
    a = result.after
    assert _months(a, 0) == [("employer", 3), ("marketplace", 6), ("medicaid", 3)]
    assert a["healthPremiums"]["premiumTaxCredit"] > 0


def test_children_stay_on_the_other_parents_plan():
    household = Household(**MD, members=[
        Person(age=40, employment_income=60_000, has_esi=True),
        Person(age=38, employment_income=50_000, has_esi=True),
        Person(age=6, has_esi=True),
    ])
    a = compare(household, LosingEmployment(weeks_out_of_work=26)).after
    assert _months(a, 0) == [("employer", 6), ("marketplace", 6)]
    assert _months(a, 1) == [("employer", 12)]
    assert _months(a, 2) == [("employer", 12)]


def test_a_spouse_on_the_others_plan_loses_it_with_the_job():
    household = Household(**MD, members=[
        Person(age=40, employment_income=60_000, has_esi=True),
        Person(age=38, employment_income=50_000, has_esi=True, esi_holder=False),
    ])
    a = compare(household, LosingEmployment(weeks_out_of_work=26)).after
    assert _months(a, 0) == [("employer", 6), ("marketplace", 6)]
    assert _months(a, 1) == [("employer", 6), ("marketplace", 6)]
    # The spouse losing their own job changes no coverage.
    a = compare(household, LosingEmployment(member_index=1, weeks_out_of_work=26)).after
    assert _months(a, 1) == [("employer", 12)]


TX = dict(state="TX", county="HARRIS_COUNTY_TX")


def _tx_family(**head):
    return Household(**TX, members=[
        Person(age=40, employment_income=45_000, has_esi=True, esi_premium=6_000, **head),
        Person(age=38),
        Person(age=4, has_esi=True),
        Person(age=9, has_esi=True),
    ])


def test_coverage_gap_is_named():
    # Texas didn't expand Medicaid: a single adult at $12,000 is under the
    # poverty line, too low for the premium tax credit.
    single = Household(**TX, members=[Person(age=40, employment_income=12_000)])
    assert run_household(single)["coverage"][0]["coverage"] == "coverage_gap"


def test_credit_paid_on_expected_income_survives_a_year_under_the_poverty_line():
    # The spouse enrolled with the credit on $45,000 expected; after 26 weeks
    # out of work the year ends under the poverty line. 26 CFR
    # 1.36B-2(b)(6) keeps the credit, for the head's months on the
    # marketplace too.
    result = compare(_tx_family(), LosingEmployment(weeks_out_of_work=26))
    a = result.after
    assert a.get("belowPovertyLineCreditKept") is True
    assert _months(a, 0) == [("employer", 6), ("marketplace", 6)]
    assert _months(a, 1) == [("marketplace", 12)]
    assert a["healthPremiums"]["premiumTaxCredit"] > result.before["healthPremiums"]["premiumTaxCredit"]
    # With no credit paid at the start of the year, the gap stays.
    alone = Household(**TX, members=[Person(age=40, employment_income=16_000, has_esi=True)])
    a = compare(alone, LosingEmployment(weeks_out_of_work=26)).after
    assert "belowPovertyLineCreditKept" not in a
    assert _months(a, 0) == [("employer", 6), ("coverage_gap", 6)]


def test_an_affordable_family_offer_bars_the_credit():
    # The head's family coverage costs $3,600 a year, under 9.96% of the
    # $39,000 household income, so the spouse who doesn't take it pays the
    # full marketplace premium.
    offered = run_household(_tx_family(esi_family_premium=3_600))
    not_offered = run_household(_tx_family())
    offer = offered["employerOffer"]
    assert offer["affordable"] and offer["holderLabel"] == "You"
    assert offer["threshold"] == pytest.approx(0.0996)
    assert offered["coverage"][1]["coverage"] == "marketplace"
    assert offered["healthPremiums"]["premiumTaxCredit"] == 0
    assert offered["healthPremiums"]["marketplacePremiums"] == pytest.approx(
        not_offered["healthPremiums"]["marketplacePremiums"]
    )
    assert not_offered["healthPremiums"]["premiumTaxCredit"] > 0
    # Above the threshold the offer isn't affordable and the credit stays.
    pricey = run_household(_tx_family(esi_family_premium=6_000))
    assert not pricey["employerOffer"]["affordable"]
    assert pricey["healthPremiums"]["premiumTaxCredit"] == pytest.approx(
        not_offered["healthPremiums"]["premiumTaxCredit"]
    )


def test_cobra_keeps_the_plan_at_its_premium():
    before = _md_single(60_000, premium=1_800)
    result = compare(before, LosingEmployment(weeks_out_of_work=26, cobra=True, cobra_premium=9_600))
    a = result.after
    assert _months(a, 0) == [("employer", 6), ("cobra", 6)]
    assert a["healthPremiums"]["cobraPremiums"] == pytest.approx(4_800)
    assert a["healthPremiums"]["employerPremiums"] == pytest.approx(900)
    assert a["healthPremiums"]["marketplacePremiums"] == 0
    assert a["rows"]["cobra_premiums"] == pytest.approx(4_800)
    errors = LosingEmployment(cobra=True).validate(before)
    assert "Enter the COBRA premium" in errors
    errors = LosingEmployment(cobra=True, cobra_premium=1).validate(_md_single(60_000, esi=False))
    assert "COBRA needs an employer plan through this job" in errors
