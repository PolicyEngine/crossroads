"""Request handling: frontend fields to households and events, and the response."""

import pytest

from crossroads import service
from crossroads.events import Divorce, IncomeChange, LosingEmployment, NewChild

HOUSEHOLD = {"state": "CA", "filingStatus": "married_jointly", "age": 35, "spouseAge": 33,
             "income": 60_000, "spouseIncome": 30_000, "childAges": [4, 9], "year": 2026,
             "hasESI": True, "spouseHasESI": False}


def test_household_fields():
    h = service.create_household_from_request(HOUSEHOLD)
    assert [m.age for m in h.members] == [35, 33, 4, 9]
    assert h.members[0].is_tax_unit_head and h.members[1].is_tax_unit_spouse
    # Children are on the employer plan of the adult who has one.
    assert [m.has_esi for m in h.members] == [True, False, True, True]


@pytest.mark.parametrize("bad", [
    {"state": "ZZ"}, {"age": 200}, {"income": -1}, {"childAges": [30]},
    {"childAges": list(range(11))},
])
def test_bad_households_rejected(bad):
    with pytest.raises(ValueError):
        service.create_household_from_request({**HOUSEHOLD, **bad})


def test_events_read_their_parameters():
    h = service.create_household_from_request(HOUSEHOLD)
    baby = service.create_event_from_request("having_baby", {"numBabies": 2}, h)
    assert isinstance(baby, NewChild) and len(baby.apply(h).members) == 6
    divorce = service.create_event_from_request("divorce", {"childrenKeeping": 1}, h)
    assert isinstance(divorce, Divorce)
    assert [m.age for m in divorce.apply(h).members] == [35, 4]
    income = service.create_event_from_request("changing_income", {"newIncome": 70_000}, h)
    assert isinstance(income, IncomeChange)
    assert income.apply(h).members[0].employment_income == 70_000
    job = service.create_event_from_request(
        "losing_employment", {"who": "spouse", "weeksOut": 20, "partTimeWeeklyEarnings": 100}, h)
    assert isinstance(job, LosingEmployment)
    assert job.member_index == 1 and job.weeks_out_of_work == 20
    assert job.part_time_weekly_earnings == 100


def test_unknown_event_is_an_error():
    assert service.simulate({"household": HOUSEHOLD, "lifeEvent": {"type": "winning_lottery"}}) == {
        "error": "Unknown event type: winning_lottery"}


def test_missing_event_is_an_error():
    assert "error" in service.simulate({"household": HOUSEHOLD})


def test_old_part_time_hours_param_is_ignored():
    # Links made before hours were dropped still open.
    r = service.simulate({"household": {**HOUSEHOLD, "state": "MT"},
                          "lifeEvent": {"type": "losing_employment",
                                        "params": {"partTimeWeeklyHours": 20}}})
    assert "error" not in r
    assert r["unemployment"][0]["stateName"] == "Montana"


def test_response_adds_up():
    pytest.importorskip("policyengine_us")
    r = service.simulate({"household": HOUSEHOLD, "lifeEvents": [
        {"type": "losing_employment", "params": {"who": "you", "weeksOut": 26}},
        {"type": "losing_esi", "params": {}},
    ]})
    assert "error" not in r, r.get("error")
    assert r["model"]["policyengineUs"]
    assert len(r["unemployment"]) == 1
    for side in ("before", "after"):
        in_net = sum(
            (m[side] if m["category"] in ("income", "benefit") else -m[side])
            for m in r["metrics"] if m["inNet"]
        )
        assert in_net == pytest.approx(r[side]["netIncome"], abs=0.5)
    assert [c["coverage"] for c in r["before"]["coverage"]][:1] == ["employer"]
    assert r["after"]["coverage"][0]["coverage"] != "employer"


def test_employer_premiums_are_monthly_in_requests():
    household = service.create_household_from_request({
        "state": "MD", "filingStatus": "married_jointly", "income": 50_000, "hasESI": True,
        "esiPremium": 150, "spouseHasESI": True, "spouseEsiPremium": 400,
    })
    assert [m.esi_premium for m in household.members] == [1_800, 4_800]
    with pytest.raises(ValueError, match="esiPremium"):
        service.create_household_from_request({"state": "MD", "hasESI": True, "esiPremium": -1})


def test_marriage_reads_the_join_choice():
    household = service.create_household_from_request({"state": "MD", "income": 60_000})
    event = service.create_event_from_request("getting_married", {
        "spouseHasESI": True, "joinSpousePlan": True, "spouseEsiPremium": 600,
    }, household)
    assert event.join_spouse_plan and event.spouse_esi_premium == 7_200
    # Links from before the choice existed keep the old result: no joining.
    old = service.create_event_from_request("getting_married", {"spouseHasESI": True}, household)
    assert not old.join_spouse_plan
    no_plan = service.create_event_from_request("getting_married", {"joinSpousePlan": True}, household)
    assert not no_plan.join_spouse_plan and no_plan.spouse_esi_premium == 0


def test_shared_plan_says_whose_job_it_comes_through():
    data = {"state": "MD", "filingStatus": "married_jointly", "income": 60_000, "spouseIncome": 50_000,
            "hasESI": True, "spouseHasESI": True, "sharedPlan": "spouse", "spouseEsiFamilyPremium": 500}
    head, spouse = service.create_household_from_request(data).members
    assert not head.holds_esi and spouse.holds_esi
    # The family premium goes with a plan through one's own job only.
    assert head.esi_family_premium is None and spouse.esi_family_premium == 6_000
    with pytest.raises(ValueError, match="sharedPlan"):
        service.create_household_from_request({**data, "spouseHasESI": False})


def test_job_loss_reads_cobra():
    household = service.create_household_from_request({"state": "MD", "income": 60_000, "hasESI": True})
    event = service.create_event_from_request(
        "losing_employment", {"weeksOut": 26, "cobra": True, "cobraPremium": 800}, household)
    assert event.cobra and event.cobra_premium == 9_600


def test_children_off_the_plan_and_new_job_fields():
    household = service.create_household_from_request(
        {"state": "TX", "income": 45_000, "hasESI": True, "childAges": [8], "childrenOnPlan": False,
         "esiFamilyPremium": 300})
    assert household.children_on_plan is False
    assert not household.members[1].has_esi
    assert household.members[0].esi_family_premium == 3_600
    job = service.create_event_from_request("new_job", {
        "newIncome": 50_000, "startMonth": 7, "hasESI": True, "esiPremium": 200,
        "spouseJoins": False, "familyPremium": 500}, household)
    assert (job.new_employment_income, job.start_month, job.esi_premium, job.family_premium) == (50_000, 7, 2_400, 6_000)
    raise_ = service.create_event_from_request("changing_income", {"newIncome": 50_000, "startMonth": 10}, household)
    assert raise_.start_month == 10
    with pytest.raises(ValueError, match="startMonth"):
        service.create_event_from_request("changing_income", {"newIncome": 1, "startMonth": 13}, household)
    marriage = service.create_event_from_request("getting_married", {"spouseAge": 30, "familyPremium": 250}, household)
    assert marriage.family_premium == 3_000
