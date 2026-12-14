"""Pregnancy, CHIP enrollment fees and the marketplace plan picked."""

import pytest

from crossroads import Household, Person, service
from crossroads.events import EndingPregnancy, NewChild, Pregnancy
from crossroads.health import health_premiums, plan_prices

TX = {"state": "TX", "county": "HARRIS_COUNTY_TX", "year": 2026}


def _simulate(household, *events):
    result = service.simulate({"household": household, "lifeEvents": list(events)})
    assert "error" not in result, result.get("error")
    return result


def _coverage(side):
    return [c["coverage"] for c in side["coverage"]]


# Events and parsing (no simulation).

def _single(**person):
    return Household(state="TX", members=[Person(age=25, employment_income=20_000, **person)])


def test_pregnancy_events():
    household = _single()
    pregnant = Pregnancy().apply(household)
    assert pregnant.members[0].is_pregnant
    assert Pregnancy().validate(pregnant) == ["Member is already pregnant"]
    assert not EndingPregnancy().apply(pregnant).members[0].is_pregnant
    assert EndingPregnancy().validate(household) == ["No one in the household is pregnant"]


def test_a_birth_ends_the_pregnancy_and_starts_the_postpartum_period():
    born = NewChild(birth_parent=0).apply(_single(is_pregnant=True))
    parent, baby = born.members
    assert not parent.is_pregnant and parent.postpartum and baby.age == 0
    assert born.to_situation()["people"]["person_0"]["under_12_months_postpartum"] == {2026: True}
    # An adoption: no birth parent.
    assert not NewChild().apply(_single()).members[0].postpartum
    assert NewChild(birth_parent=1).validate(NewChild().apply(_single())) == [
        "The birth parent must be you or your spouse"
    ]


def test_service_reads_pregnancy_and_the_plan():
    household = service.create_household_from_request(
        {**TX, "filingStatus": "married_jointly", "pregnant": "spouse", "marketplacePlan": "bronze"})
    assert [m.is_pregnant for m in household.members] == [False, True]
    assert household.marketplace_plan == "bronze"
    assert household.to_situation()["tax_units"]["tax_unit"]["selected_marketplace_plan_category"] == {2026: "BRONZE"}
    assert "selected_marketplace_plan_category" not in service.create_household_from_request(TX).to_situation()["tax_units"]["tax_unit"]
    # A birth defaults to the pregnant spouse; birthParent picks someone else.
    assert service.create_event_from_request("having_baby", {}, household).birth_parent == 1
    assert service.create_event_from_request("having_baby", {"birthParent": "you"}, household).birth_parent == 0
    assert service.create_event_from_request("having_baby", {}, service.create_household_from_request(TX)).birth_parent is None
    assert service.create_event_from_request("ending_pregnancy", {}, household).member_index == 1
    assert service.create_event_from_request("pregnancy", {"who": "spouse"}, household).member_index == 1
    for bad in ({"pregnant": "child"}, {"marketplacePlan": "gold"}, {"pregnant": "spouse"}):
        with pytest.raises(ValueError):
            service.create_household_from_request({**TX, **bad})


def test_premium_totals():
    health = health_premiums(1_000, 400, 0, employer=100, cobra=0, chip=35)
    assert health["chipPremiums"] == 35 and health["netPremiums"] == 600 + 100 + 35
    prices = plan_prices(8_000, 5_000, 6_000, "bronze")
    assert prices["silver"] == {"premium": 8_000, "afterCredit": 2_000}
    assert prices["bronze"] == {"premium": 5_000, "afterCredit": 0}
    assert plan_prices(0, 0, 0, "silver") is None
    assert plan_prices(8_000, 0, 0, "silver")["bronze"] is None


# Simulations.

def test_pregnancy_opens_medicaid():
    # Texas covers pregnant people up to 198% of the poverty line, counting
    # the unborn child, but not other adults without children.
    household = {**TX, "filingStatus": "single", "age": 25, "income": 20_000}
    result = _simulate(household, {"type": "pregnancy", "params": {}})
    assert _coverage(result["before"]) == ["marketplace"]
    assert _coverage(result["after"]) == ["medicaid"]
    assert "planPrices" in result["before"] and "planPrices" not in result["after"]
    ended = _simulate({**household, "pregnant": "you"}, {"type": "ending_pregnancy", "params": {}})
    assert _coverage(ended["before"]) == ["medicaid"] and _coverage(ended["after"]) == ["marketplace"]
    # A birth keeps the parent's Medicaid through the postpartum period.
    born = _simulate({**household, "pregnant": "you"}, {"type": "having_baby", "params": {}})
    assert _coverage(born["after"]) == ["medicaid", "medicaid"]


def test_chip_enrollment_fee():
    # Texas charges $35 a year for CHIP above 151% of the poverty line.
    household = {**TX, "filingStatus": "head_of_household", "age": 35, "income": 40_000, "childAges": [8, 12]}
    result = _simulate(household, {"type": "changing_income", "params": {"newIncome": 42_000}})
    before, after = result["before"], result["after"]
    assert _coverage(after) == ["marketplace", "chip", "chip"]
    assert before["healthPremiums"]["chipPremiums"] == 0
    assert after["healthPremiums"]["chipPremiums"] == 35
    hp = after["healthPremiums"]
    assert hp["netPremiums"] == pytest.approx(
        hp["marketplaceNetPremiums"] + hp["employerPremiums"] + hp["cobraPremiums"] + 35)
    assert after["netIncome"] == pytest.approx(after["netIncomeBeforeHealth"] - hp["netPremiums"], abs=0.02)
    row = next(m for m in result["metrics"] if m["name"] == "chip_premiums")
    assert (row["before"], row["after"]) == (0, 35)


def test_bronze_plan():
    household = {**TX, "filingStatus": "single", "age": 40, "income": 30_000}
    change = {"type": "changing_income", "params": {"newIncome": 32_000}}
    silver = _simulate(household, change)["before"]
    bronze = _simulate({**household, "marketplacePlan": "bronze"}, change)["before"]
    prices = silver["planPrices"]
    assert prices["selected"] == "silver" and bronze["planPrices"]["selected"] == "bronze"
    assert 0 < prices["bronze"]["premium"] < prices["silver"]["premium"]
    # Same prices whichever plan is picked; the picked one goes into the results.
    assert {k: v for k, v in bronze["planPrices"].items() if k != "selected"} == {
        k: v for k, v in prices.items() if k != "selected"}
    assert silver["healthPremiums"]["marketplacePremiums"] == pytest.approx(prices["silver"]["premium"])
    assert bronze["healthPremiums"]["marketplacePremiums"] == pytest.approx(prices["bronze"]["premium"])
    # The credit can't exceed the bronze premium, so bronze costs nothing here.
    assert bronze["healthPremiums"]["premiumTaxCredit"] == pytest.approx(prices["bronze"]["premium"])
    assert bronze["healthPremiums"]["marketplaceNetPremiums"] == pytest.approx(0)
    assert silver["healthPremiums"]["marketplaceNetPremiums"] == pytest.approx(prices["silver"]["afterCredit"])


def test_plan_prices_count_only_marketplace_months():
    # Out of work for 39 weeks: Medicaid for the last three months.
    household = {"state": "MD", "county": "BALTIMORE_COUNTY_MD", "year": 2026,
                 "filingStatus": "single", "age": 30, "income": 60_000}
    result = _simulate(household, {"type": "losing_employment", "params": {"weeksOut": 39}})
    before, after = result["before"]["planPrices"], result["after"]["planPrices"]
    assert after["silver"]["premium"] == pytest.approx(before["silver"]["premium"] * 9 / 12, rel=1e-3)
