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
    "is_medicaid_ineligible_due_to_work_requirement",
)

COVERAGE_TYPES = (
    "employer",
    "cobra",
    "medicaid",
    "chip",
    "basic_health_program",
    "marketplace",
    "medicare",
    # No coverage: Medicaid's work requirement (from 2027) bars both
    # Medicaid and the premium tax credit.
    "medicaid_work_requirement",
    # No coverage: income under the poverty line, too low for the premium
    # tax credit, and no Medicaid (a state that didn't expand it).
    "coverage_gap",
    "none",
)


def coverage_label(
    employer: bool,
    medicaid: bool,
    chip: bool,
    basic_health_program: bool,
    marketplace: bool,
    medicare: bool,
    work_requirement: bool = False,
    below_poverty_line: bool = False,
) -> str:
    """One coverage type per person, in the order the programs take precedence.

    below_poverty_line: the tax unit's income is under the poverty line with
    no exception that keeps the premium tax credit.
    """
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
    if work_requirement:
        return "medicaid_work_requirement"
    if below_poverty_line:
        return "coverage_gap"
    return "none"


# The Required Contribution Percentage: employer coverage is affordable when
# the employee's share of its premium is at most this share of household
# income (26 U.S.C. 36B(c)(2)(C)(i)(II); 26 CFR 1.36B-2(c)(3)(v)). For family
# members, the share is for family coverage (since 2023). Not yet a
# policyengine-us parameter.
ESI_AFFORDABILITY = {
    2025: 0.0902,  # Rev. Proc. 2024-35, section 3.02
    2026: 0.0996,  # Rev. Proc. 2025-25, section 3.02
    2027: 0.1022,  # Rev. Proc. 2026-26, section 3.02
}


def affordable_offer(members, household_income: float, year: int) -> dict | None:
    """An employer offer of family coverage that some members don't take.

    members: the household's people (household.Person) in one month. An
    adult with a plan through their own job and a known family premium
    offers it to everyone in the tax unit not on an employer plan. The
    offer is affordable when the cheapest such family premium is at most
    ESI_AFFORDABILITY of household income; those members then can't get
    the premium tax credit (26 CFR 1.36B-2(c)(3)(v)(A)(2)), even if they
    don't enroll.

    Returns None when no one has such an offer, else the holder's index,
    the family premium (a year's worth), the threshold, whether the offer
    is affordable and the members it bars when it is.
    """
    offers = [
        (m.esi_family_premium, i) for i, m in enumerate(members)
        if m.holds_esi and not m.on_cobra and m.esi_family_premium is not None
    ]
    offered = [i for i, m in enumerate(members) if not m.has_esi]
    if not offers or not offered:
        return None
    premium, holder = min(offers)
    threshold = ESI_AFFORDABILITY[year]
    affordable = household_income > 0 and premium <= threshold * household_income
    return {
        "holder": holder,
        "familyPremium": round(premium, 2),
        "householdIncome": round(household_income, 2),
        "threshold": threshold,
        "affordable": bool(affordable),
        "barred": offered if affordable else [],
    }


def health_premiums(premiums: float, ptc: float, state_assistance: float,
                    employer: float = 0.0, cobra: float = 0.0, chip: float = 0.0) -> dict[str, float]:
    """Marketplace premium, the credit and state help (capped at the premium
    left after the credit), the premium left to pay, employer plan and COBRA
    premiums, CHIP premiums and enrollment fees, and the total the household
    pays."""
    state_help = min(state_assistance, max(premiums - ptc, 0.0))
    marketplace = premiums - ptc - state_help
    return {
        "marketplacePremiums": round(premiums, 2),
        "premiumTaxCredit": round(ptc, 2),
        "statePremiumAssistance": round(state_help, 2),
        "marketplaceNetPremiums": round(marketplace, 2),
        "employerPremiums": round(employer, 2),
        "cobraPremiums": round(cobra, 2),
        "chipPremiums": round(chip, 2),
        "netPremiums": round(marketplace + employer + cobra + chip, 2),
    }


def plan_prices(silver: float, bronze: float, credit: float, selected: str) -> dict | None:
    """What the benchmark silver plan and the lowest-cost bronze plan cost
    the household's marketplace enrollees over their months on the
    marketplace, before and after the premium tax credit. The credit is set
    by the silver benchmark whichever plan is picked, and can't exceed the
    picked plan's premium (26 U.S.C. 36B(b)(2)). None when no one is on the
    marketplace."""
    if silver <= 0:
        return None

    def plan(premium: float) -> dict[str, float] | None:
        if premium <= 0:
            return None
        return {"premium": round(premium, 2), "afterCredit": round(max(premium - credit, 0.0), 2)}

    return {"selected": selected, "credit": round(credit, 2), "silver": plan(silver), "bronze": plan(bronze)}
