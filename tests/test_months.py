"""Changes that start partway through the year, and benefits by month."""

import pytest

from crossroads import Household, Person, compare
from crossroads.compare import compare_multiple, run_household
from crossroads.events import IncomeChange, LosingEmployment, Marriage, NewChild, NewJob

MD = dict(state="MD", county="BALTIMORE_COUNTY_MD")
TX = dict(state="TX", county="HARRIS_COUNTY_TX")


def _months(summary, index):
    entry = summary["coverage"][index]
    return [(m["coverage"], m["months"]) for m in entry.get("months", [])] or [(entry["coverage"], 12)]


def _single(income, esi=False, premium=0.0, where=MD):
    return Household(**where, members=[
        Person(age=30, employment_income=income, has_esi=esi, esi_premium=premium),
    ])


# Splitting the year (no simulation).

def test_a_change_from_october_keeps_the_old_pay_for_nine_months():
    after = IncomeChange(new_head_income=45_000, start_month=10).apply_to_year(_single(30_000))
    assert after.members[0].employment_income == pytest.approx(33_750)
    assert [m.members[0].employment_income for m in after.months] == [30_000] * 9 + [45_000] * 3
    assert [n for _, n in after.month_groups()] == [9, 3]
    # January is the whole year, with no split.
    whole = IncomeChange(new_head_income=45_000).apply_to_year(_single(30_000))
    assert whole.months is None and whole.members[0].employment_income == 45_000


def test_a_new_job_after_a_job_loss_ends_unemployment_pay():
    household = _single(60_000)
    lost = LosingEmployment(weeks_out_of_work=26).apply_to_year(household)
    rehired = NewJob(new_employment_income=70_000, start_month=11).apply_to_year(lost)
    rate = lost.months[11].members[0].unemployment_compensation
    assert rate > 0
    assert [m.members[0].employment_income for m in rehired.months[10:]] == [70_000, 70_000]
    assert [m.members[0].unemployment_compensation for m in rehired.months[10:]] == [0, 0]
    year = rehired.members[0]
    assert year.employment_income == pytest.approx(lost.members[0].employment_income + 70_000 * 2 / 12)
    assert year.unemployment_compensation == pytest.approx(
        lost.members[0].unemployment_compensation - 2 * rate / 12
    )


def _couple(**head):
    return Household(**MD, members=[
        Person(age=40, employment_income=50_000, **head),
        Person(age=38),
        Person(age=6),
    ])


def test_a_new_job_plan_takes_in_the_family():
    after = NewJob(has_esi=True, esi_premium=2_400, new_employment_income=50_000).apply(_couple())
    head, spouse, child = after.members
    assert head.holds_esi and head.esi_premium == 2_400
    assert spouse.has_esi and not spouse.holds_esi and child.has_esi
    alone = NewJob(has_esi=True, spouse_joins=False, family_premium=6_000).apply(_couple())
    assert not alone.members[1].has_esi and alone.members[2].has_esi
    assert alone.members[0].esi_family_premium == 6_000
    no_kids = _couple()
    no_kids.children_on_plan = False
    assert not NewJob(has_esi=True).apply(no_kids).members[2].has_esi


def test_a_new_job_without_a_plan_ends_the_old_one():
    covered = _couple(has_esi=True, esi_premium=1_200)
    covered.members[1].has_esi = True
    covered.members[1].esi_holder = False
    covered.members[2].has_esi = True
    after = NewJob(new_employment_income=65_000).apply(covered)
    assert not any(m.has_esi for m in after.members)
    assert after.members[0].esi_premium == 0


def test_children_off_the_plan_stay_off_it():
    household = _couple(has_esi=True)
    household.children_on_plan = False
    baby = NewChild().apply(household)
    assert not baby.members[-1].has_esi
    assert baby.children_on_plan is False


# Simulations.

def test_snap_follows_each_months_income():
    before = _single(30_000)
    later = compare(before, IncomeChange(new_head_income=45_000, start_month=10))
    whole = compare(before, IncomeChange(new_head_income=45_000))
    snap = later.before["rows"]["snap"]
    assert snap > 0
    # Nine months at the old pay keep their SNAP; at the new pay all year, none.
    assert later.after["rows"]["snap"] == pytest.approx(snap * 9 / 12, abs=1)
    assert whole.after["rows"]["snap"] == 0
    a = later.after
    assert a["netIncomeBeforeHealth"] == pytest.approx(
        a["marketIncome"] + a["totalBenefits"] - a["totalTax"], abs=1
    )


def test_snap_in_the_months_out_of_work():
    # A single parent out of work for 39 weeks: the three months at $60,000
    # a year get no SNAP, and the months out of work get more than the
    # year's average income would give. SNAP is linear in income where it
    # is paid, so the months only differ from the year where one hits zero.
    household = Household(**MD, members=[
        Person(age=30, employment_income=60_000), Person(age=1), Person(age=6),
    ])
    after = LosingEmployment(weeks_out_of_work=39).apply_to_year(household)
    year_only = after.copy()
    year_only.months = None
    by_month = run_household(after)["rows"]["snap"]
    assert by_month > run_household(year_only)["rows"]["snap"] + 200


def test_starting_a_job_in_july_with_a_plan():
    result = compare(_single(0, where=TX), NewJob(
        new_employment_income=36_000, start_month=7, has_esi=True, esi_premium=1_800,
    ))
    a = result.after
    assert a["rows"]["employment_income"] == pytest.approx(18_000)
    assert _months(a, 0) == [("marketplace", 6), ("employer", 6)]
    assert a["healthPremiums"]["employerPremiums"] == pytest.approx(900)


def test_changing_jobs_in_april_ends_the_plan():
    result = compare(_single(50_000, esi=True, premium=1_440), NewJob(new_employment_income=65_000, start_month=4))
    a = result.after
    assert a["rows"]["employment_income"] == pytest.approx(61_250)
    assert _months(a, 0) == [("employer", 3), ("marketplace", 9)]
    assert a["healthPremiums"]["employerPremiums"] == pytest.approx(360)


def test_job_loss_then_a_new_job():
    result = compare_multiple(_single(60_000, esi=True, premium=1_200), [
        LosingEmployment(weeks_out_of_work=26),
        NewJob(new_employment_income=70_000, start_month=11, has_esi=True, esi_premium=2_400),
    ])
    assert _months(result.after, 0) == [("employer", 8), ("marketplace", 4)]


def test_your_family_offer_at_marriage():
    household = _single(35_000, esi=True, premium=1_200)

    def married(family_premium):
        return compare(household, Marriage(spouse_age=30, family_premium=family_premium)).after

    # $200 a month is 7.1% of $33,800, under 9.96%.
    offered, untested = married(2_400), married(None)
    assert offered["employerOffer"]["holderLabel"] == "You" and offered["employerOffer"]["affordable"]
    assert offered["coverage"][1]["coverage"] == "marketplace"
    assert offered["healthPremiums"]["premiumTaxCredit"] == 0
    assert untested["healthPremiums"]["premiumTaxCredit"] > 0


def test_an_offer_for_part_of_the_year_says_how_many_months():
    household = Household(**TX, children_on_plan=False, members=[
        Person(age=35, employment_income=45_000, has_esi=True, esi_premium=1_200, esi_family_premium=3_600),
        Person(age=8),
        Person(age=15),
    ])
    result = compare(household, NewJob(new_employment_income=60_000, start_month=7, has_esi=True, esi_premium=3_000))
    assert result.before["employerOffer"]["months"] == 12
    # The new job's family premium wasn't entered: only the old job's offer, for six months.
    assert result.after["employerOffer"]["months"] == 6
