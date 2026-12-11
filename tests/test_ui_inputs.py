"""Wage-history derivation and per-state input mapping (no policyengine-us)."""

import pytest

from crossroads.config import UI_SUPPORTED_STATES, YEAR
from crossroads.ui_inputs import (
    MAPPED_STATES,
    Claim,
    WageHistory,
    all_state_inputs,
    benefit_variable,
    weeks_variable,
)


def test_every_supported_state_is_mapped():
    assert MAPPED_STATES == UI_SUPPORTED_STATES


def test_summary_from_uneven_quarters():
    w = WageHistory.from_quarters([2_000, 9_000, 0, 6_000])
    s = w.summary()
    assert s["base_period_wages"] == 17_000
    assert s["high_quarter_wages"] == 9_000
    assert s["second_high_quarter_wages"] == 6_000
    assert s["third_high_quarter_wages"] == 2_000
    assert s["quarters_with_wages"] == 3
    assert s["last_two_quarters_wages"] == 6_000
    assert s["highest_consecutive_two_quarter_wages"] == 11_000
    # Weeks worked default to 13 per quarter with wages; 40 hours a week.
    assert w.weeks_worked == 39
    assert s["base_period_hours"] == 39 * 40


def test_steady_wages_split_evenly():
    w = WageHistory.steady(52_000)
    assert w.quarters == (13_000, 13_000, 13_000, 13_000)
    assert w.weeks_worked == 52


@pytest.mark.parametrize("quarters", [[1, 2, 3], [-1, 0, 0, 0]])
def test_bad_quarters_rejected(quarters):
    with pytest.raises(ValueError):
        WageHistory.from_quarters(quarters)


def test_bad_weeks_worked_rejected():
    with pytest.raises(ValueError):
        WageHistory.from_quarters([1, 1, 1, 1], weeks_worked=53)


def test_claim_dates():
    f = Claim(year=YEAR, claim_month=12).fields()
    assert f["claim_month"] == 12
    assert f["claim_day_of_year"] == 335  # December 1 in a non-leap year
    assert f["claim_date_yyyymmdd"] == YEAR * 10_000 + 1201
    with pytest.raises(ValueError):
        Claim(year=YEAR, claim_month=13)


def test_california_inputs():
    inputs = all_state_inputs("CA", WageHistory.steady(40_000),
                              Claim(year=YEAR, part_time_weekly_earnings=100))
    assert inputs == {
        "ca_ui_base_period_wages": 40_000,
        "ca_ui_high_quarter_wages": 10_000,
        "ca_ui_gross_weekly_earnings": 100,
        # January 1: the shared benefit-year start, read by Wyoming.
        "unemployment_insurance_benefit_year_start_day": 1,
    }


def test_benefit_year_starts_on_the_claim_month():
    inputs = all_state_inputs("WY", WageHistory.steady(40_000), Claim(year=2026, claim_month=3))
    assert inputs["unemployment_insurance_benefit_year_start_day"] == 60  # March 1, 2026


def test_new_jersey_inputs():
    inputs = all_state_inputs(
        "NJ", WageHistory.steady(40_000),
        Claim(year=YEAR, children=2, has_spouse=True, part_time_weekly_earnings=50),
    )
    assert inputs["nj_ui_base_period_wages"] == 40_000
    assert inputs["nj_ui_base_weeks"] == 52
    assert inputs["nj_ui_gross_weekly_earnings"] == 50
    # A nonworking spouse and two children.
    assert inputs["nj_ui_dependent_count"] == 3


def test_new_jersey_working_spouse_removes_dependents():
    claim = Claim(year=YEAR, children=2, has_spouse=True, spouse_employed=True)
    inputs = all_state_inputs("NJ", WageHistory.steady(40_000), claim)
    assert inputs["nj_ui_dependent_count"] == 0


def test_pennsylvania_credit_weeks():
    inputs = all_state_inputs("PA", WageHistory.steady(40_000, weeks_worked=30), Claim(year=YEAR))
    assert inputs["pa_ui_credit_weeks"] == 30
    assert inputs["pa_ui_high_quarter_wages"] == 10_000


def test_oklahoma_taxable_wages_capped():
    inputs = all_state_inputs("OK", WageHistory.steady(80_000), Claim(year=YEAR),
                              ok_taxable_wage_base=25_000)
    assert inputs["ok_ui_base_period_wages"] == 80_000
    assert inputs["ok_ui_base_period_taxable_wages"] == 25_000
    assert inputs["ok_ui_high_quarter_taxable_wages"] == 20_000


def test_oklahoma_needs_wage_base():
    with pytest.raises(ValueError):
        all_state_inputs("OK", WageHistory.steady(1), Claim(year=YEAR))


def test_ohio_and_pennsylvania_weeks():
    w = WageHistory.from_quarters([5_000, 5_000, 5_000, 0])
    assert all_state_inputs("OH", w, Claim(year=YEAR))["oh_ui_qualifying_weeks"] == 39
    assert all_state_inputs("PA", w, Claim(year=YEAR))["pa_ui_credit_weeks"] == 39


def test_variable_names():
    assert benefit_variable("NJ") == "nj_ui"
    assert benefit_variable("PA") == "pa_ui"
    assert benefit_variable("TX") == "tx_ui"
    assert weeks_variable("UT") == "weeks_unemployed"
    assert weeks_variable("CA") == "weeks_unemployed"
