"""Health coverage and premiums.

policyengine-us's household_net_income counts the premium tax credit (a
refundable credit) but not Medicaid, CHIP or state premium help, and
subtracts no premiums. Counted that way, a move from subsidized marketplace
coverage to Medicaid reads as a loss of the credit, though Medicaid charges
no premium. Crossroads nets premiums instead: net income after health
premiums is household_net_income minus the marketplace premium plus state
premium help (the credit is already in household_net_income).

Marketplace premiums are policyengine-us's benchmark (second-lowest-cost
silver) premium, which it assigns to everyone not on Medicaid, CHIP, a Basic
Health Program, Medicare or employer coverage. Employer plan premiums are
the employee's share the household enters; Crossroads subtracts them too,
and policyengine-us takes them out of taxable wages (they are paid before
tax).

Coverage can change during the year. When an event splits the year into
months (Losing employment), compare.run_household sets each month's
Medicaid, CHIP and Basic Health Program eligibility from that month's income,
as those programs do (42 CFR 435.603(h)), and the premium tax credit from
the year's income over the months of marketplace coverage, as 26 CFR
1.36B-3 does.
"""

from __future__ import annotations

# Programs in gov.household.household_health_benefits, which policyengine-us
# adds to net income only when gov.simulation.include_health_benefits_in_net_
# income is on. Each is either coverage Crossroads counts with no premium (no
# dollar value) or help with marketplace premiums, netted against them.
# tests/test_health.py checks this split covers the whole list.
COVERAGE_VALUE_PROGRAMS = (
    "medicaid_cost",
    "msp_cost",
    "part_d_lis",  # Medicare Part D Extra Help, valued at an average subsidy
    "chip",
    "basic_health_program",
    "or_healthier_oregon_cost",
)
STATE_PREMIUM_ASSISTANCE = (
    "assigned_ca_premium_subsidy",
    "co_omnisalud",
    "assigned_co_premium_assistance",
    "ct_covered_connecticut",
    "assigned_ct_temporary_premium_assistance",
    "ma_connector_care",
    "md_premium_assistance",
    "nj_njhps",
    "assigned_nm_premium_assistance",
    "assigned_nm_puente_health_premium_assistance",
    "assigned_ri_rimap",
    "vt_premium_assistance",
    "wa_cascade_care_savings",
)

# Person-level flags read for the coverage label, in coverage_label's order.
COVERAGE_FLAGS = (
    "has_esi",
    "medicaid_enrolled",
    "chip_enrolled",
    "basic_health_program_enrolled",
    "is_aca_marketplace_enrollee",
    "is_medicare_eligible",
)

COVERAGE_TYPES = (
    "employer",
    "medicaid",
    "chip",
    "basic_health_program",
    "marketplace",
    "medicare",
    "other",
)


def coverage_label(
    employer: bool,
    medicaid: bool,
    chip: bool,
    basic_health_program: bool,
    marketplace: bool,
    medicare: bool,
) -> str:
    """One coverage type per person, in the order the programs take precedence."""
    if employer:
        return "employer"
    if medicaid:
        return "medicaid"
    if chip:
        return "chip"
    if basic_health_program:
        return "basic_health_program"
    if marketplace:
        return "marketplace"
    if medicare:
        return "medicare"
    return "other"


def health_premiums(premiums: float, ptc: float, state_assistance: float,
                    employer: float = 0.0) -> dict[str, float]:
    """Marketplace premium, the credit and state help (capped at the premium
    left after the credit), the premium left to pay, employer plan premiums
    and the total the household pays."""
    state_help = min(state_assistance, max(premiums - ptc, 0.0))
    marketplace = premiums - ptc - state_help
    return {
        "marketplacePremiums": round(premiums, 2),
        "premiumTaxCredit": round(ptc, 2),
        "statePremiumAssistance": round(state_help, 2),
        "marketplaceNetPremiums": round(marketplace, 2),
        "employerPremiums": round(employer, 2),
        "netPremiums": round(marketplace + employer, 2),
    }
