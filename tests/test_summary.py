"""Totals, rows and health netting from household values (no policyengine-us)."""

import pytest

from crossroads.compare import TOTAL_VARIABLES, summarize
from crossroads.health import coverage_label, health_premiums
from crossroads.metadata import (
    BENEFIT_ROWS,
    INCOME_ROWS,
    RESIDUAL_ROWS,
    ROW_VARIABLES,
    TAX_ROWS,
)
from crossroads.unemployment_insurance import read_curve


def _values(**overrides):
    values = {v: 0.0 for v in list(TOTAL_VARIABLES) + ROW_VARIABLES}
    values.update({
        "household_net_income": 48_001.14, "household_market_income": 30_000,
        "household_benefits": 10_701.81, "household_refundable_tax_credits": 9_987.32,
        "household_tax_before_refundable_credits": 2_687.99, "employment_income": 30_000,
        "total_unemployment_compensation": 4_620, "snap": 4_233, "income_tax": -9_987.32,
        "employee_payroll_tax": 2_685,
    })
    values.update(overrides)
    return values


def _in_net(rows, names):
    return sum(rows[n] for n in names)


def _before_health(rows):
    income = _in_net(rows, [n for n, *_ in INCOME_ROWS + BENEFIT_ROWS])
    income += rows["other_income"] + rows["other_benefits"]
    taxes = _in_net(rows, [n for n, *_ in TAX_ROWS]) + rows["other_taxes"]
    return income - taxes


def test_rows_sum_to_net_income():
    s = summarize(_values())
    assert _before_health(s["rows"]) == pytest.approx(s["netIncomeBeforeHealth"], abs=0.05)
    assert s["netIncome"] == pytest.approx(48_001.14)
    assert s["marketIncome"] - s["totalTax"] + s["totalBenefits"] == pytest.approx(
        s["netIncomeBeforeHealth"], abs=0.05)
    assert {n for n, *_ in RESIDUAL_ROWS} <= set(s["rows"])


def test_premium_tax_credit_leaves_the_tax_rows():
    # The credit is in household_refundable_tax_credits, not income_tax; it
    # nets against premiums instead of reading as a negative "other tax".
    s = summarize(_values(
        household_net_income=58_001.14, household_refundable_tax_credits=19_987.32,
        premium_tax_credit_in_force=10_000, selected_marketplace_plan_premium_proxy=12_000))
    assert s["rows"]["other_taxes"] == pytest.approx(2.99, abs=0.01)
    assert s["netIncomeBeforeHealth"] == pytest.approx(48_001.14)
    assert s["healthPremiums"]["netPremiums"] == pytest.approx(2_000)
    assert s["netIncome"] == pytest.approx(48_001.14 - 2_000)


def test_moving_to_medicaid_is_not_a_loss():
    # Before: benchmark premium $12,187 less an $8,750 credit. After: Medicaid,
    # no premium. Net income before health premiums is the same, so the
    # household is ahead by the $3,437 it no longer pays.
    before = summarize(_values(
        household_net_income=48_001.14 + 8_750,
        household_refundable_tax_credits=9_987.32 + 8_750,
        premium_tax_credit_in_force=8_750, selected_marketplace_plan_premium_proxy=12_187))
    after = summarize(_values())
    assert after["netIncome"] - before["netIncome"] == pytest.approx(3_437)


def test_state_premium_help_is_capped_at_the_premium_left():
    h = health_premiums(6_000, 2_000, 9_000)
    assert h["statePremiumAssistance"] == 4_000
    assert h["netPremiums"] == 0


def test_coverage_label_precedence():
    assert coverage_label(True, True, False, False, True, False) == "employer"
    assert coverage_label(False, True, True, False, True, True) == "medicaid"
    assert coverage_label(False, False, True, False, True, False) == "chip"
    assert coverage_label(False, False, False, True, False, False) == "basic_health_program"
    assert coverage_label(False, False, False, False, True, True) == "marketplace"
    assert coverage_label(False, False, False, False, False, True) == "medicare"
    assert coverage_label(False, False, False, False, False, False) == "none"
    assert coverage_label(False, False, False, False, False, False, below_poverty_line=True) == "coverage_gap"
    assert coverage_label(False, False, False, False, False, False, True, True) == "medicaid_work_requirement"


def test_read_curve_with_waiting_week():
    cumulative = [0, 0] + [385 * k for k in range(1, 27)] + [385 * 26] * 25
    c = read_curve(cumulative)
    assert c["eligible"] and c["weeklyBenefit"] == 385
    assert c["waitingWeeks"] == 1
    assert c["lastPaidWeek"] == 27
    assert c["benefitWeeks"] == 26.0
    assert c["maximumBenefit"] == 385 * 26


def test_read_curve_repaid_waiting_week():
    # Week 1 unpaid, repaid with week 3 (double payment), 12 weeks in all.
    payments = [0, 325, 650] + [325] * 9
    cumulative = [0]
    for p in payments:
        cumulative.append(cumulative[-1] + p)
    cumulative += [cumulative[-1]] * (53 - len(cumulative))
    c = read_curve(cumulative)
    assert c["weeklyBenefit"] == 325
    assert c["benefitWeeks"] == 12.0


def test_read_curve_ineligible():
    c = read_curve([0.0] * 53)
    assert not c["eligible"] and c["weeklyBenefit"] == 0 and c["benefitWeeks"] == 0
