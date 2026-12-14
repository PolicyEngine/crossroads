"""The rows Crossroads reports, with labels, categories and priorities.

Income, benefit and tax rows are components of net income: with the
"other" rows (residuals against policyengine-us's household totals) they sum
to net income before health premiums. Tax credit rows are shown for
information; they are already inside the tax rows.

Priority 1 rows are shown by default; priority 2 rows when they are nonzero
or the person asks for all programs.
"""

from __future__ import annotations

# (variable, label, category, priority)
INCOME_ROWS = [
    ("employment_income", "Earnings", "income", 1),
    ("self_employment_income", "Self-employment income", "income", 2),
]
BENEFIT_ROWS = [
    ("total_unemployment_compensation", "Unemployment insurance", "benefit", 1),
    ("social_security", "Social Security", "benefit", 1),
    ("ssi", "Supplemental Security Income", "benefit", 1),
    ("snap", "SNAP", "benefit", 1),
    ("wic", "WIC", "benefit", 1),
    ("tanf", "TANF", "benefit", 1),
    ("free_school_meals", "Free school meals", "benefit", 2),
    ("reduced_price_school_meals", "Reduced-price school meals", "benefit", 2),
    ("housing_assistance", "Housing assistance", "benefit", 2),
    ("household_state_benefits", "State benefits", "benefit", 2),
]
TAX_ROWS = [
    ("income_tax", "Federal income tax", "tax", 1),
    ("state_income_tax", "State income tax", "tax", 1),
    ("employee_payroll_tax", "Payroll tax", "tax", 1),
    ("self_employment_tax", "Self-employment tax", "tax", 2),
]
CREDIT_ROWS = [
    ("eitc", "Earned Income Tax Credit", "credit", 1),
    ("ctc", "Child Tax Credit", "credit", 1),
    ("cdcc", "Child and dependent care credit", "credit", 2),
    ("savers_credit", "Saver's credit", "credit", 2),
    ("american_opportunity_credit", "American opportunity credit", "credit", 2),
    ("lifetime_learning_credit", "Lifetime learning credit", "credit", 2),
    ("state_eitc", "State Earned Income Tax Credit", "state_credit", 1),
    ("state_ctc", "State Child Tax Credit", "state_credit", 1),
]
# Residuals so each category sums to policyengine-us's household total.
RESIDUAL_ROWS = [
    ("other_income", "Other income", "income", 2),
    ("other_benefits", "Other benefits", "benefit", 2),
    ("other_taxes", "Other taxes", "tax", 2),
]
# Marketplace premiums minus the premium tax credit and state premium help,
# and the employee's share of employer plan premiums.
HEALTH_ROWS = [
    ("marketplace_premiums", "Marketplace premiums (after credits)", "health", 1),
    ("employer_premiums", "Employer plan premiums", "health", 1),
    ("cobra_premiums", "COBRA premiums", "health", 1),
    ("chip_premiums", "CHIP premiums and enrollment fees", "health", 1),
]

ROWS = INCOME_ROWS + BENEFIT_ROWS + TAX_ROWS + CREDIT_ROWS + RESIDUAL_ROWS + HEALTH_ROWS
VARIABLE_METADATA = {name: (label, category, priority) for name, label, category, priority in ROWS}

# policyengine-us variables the rows read (residual and health rows are derived).
ROW_VARIABLES = [name for name, *_ in INCOME_ROWS + BENEFIT_ROWS + TAX_ROWS + CREDIT_ROWS]

# Categories whose rows sum to net income after health premiums.
IN_NET_CATEGORIES = ("income", "benefit", "tax", "health")


def get_label(var_name: str) -> str:
    """Human-readable label for a row."""
    return VARIABLE_METADATA.get(var_name, (var_name, "benefit", 2))[0]


def get_category(var_name: str) -> str:
    """Category of a row (income, benefit, tax, credit, state_credit or health)."""
    return VARIABLE_METADATA.get(var_name, (var_name, "benefit", 2))[1]


def get_priority(var_name: str) -> int:
    """Display priority of a row (1 = primary, 2 = secondary)."""
    return VARIABLE_METADATA.get(var_name, (var_name, "benefit", 2))[2]
