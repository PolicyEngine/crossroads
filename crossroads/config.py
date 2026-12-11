"""Model pins, the default rules year and the state lists.

The pins are mirrored in pyproject.toml and modal_app.py, and the state lists
in frontend/src/lib/states.ts; tests/test_config.py checks they stay in sync.
"""

from __future__ import annotations

# Rules year the frontend models.
YEAR = 2026

# Tax years the site offers (frontend/src/lib/states.ts mirrors this).
TAX_YEARS = (2025, 2026, 2027)

# policyengine-us main at the merge of the state unemployment insurance batch
# (PRs #12084-#12141). PyPI is behind it (2.201.4 on 2026-12-10); switch to
# the PyPI release once a version at or above POLICYENGINE_US_VERSION is out.
POLICYENGINE_US_SHA = "8ac4be505a2f16a2251c02fe17667c2f928b25f7"
POLICYENGINE_US_VERSION = "2.222.0"
POLICYENGINE_US_PIN = (
    "policyengine-us @ git+https://github.com/PolicyEngine/policyengine-us"
    f"@{POLICYENGINE_US_SHA}"
)
POLICYENGINE_CORE_PIN = "policyengine-core==3.40.0"

STATE_NAMES = {
    "AL": "Alabama", "AK": "Alaska", "AZ": "Arizona", "AR": "Arkansas",
    "CA": "California", "CO": "Colorado", "CT": "Connecticut", "DE": "Delaware",
    "DC": "District of Columbia", "FL": "Florida", "GA": "Georgia", "HI": "Hawaii",
    "ID": "Idaho", "IL": "Illinois", "IN": "Indiana", "IA": "Iowa", "KS": "Kansas",
    "KY": "Kentucky", "LA": "Louisiana", "ME": "Maine", "MD": "Maryland",
    "MA": "Massachusetts", "MI": "Michigan", "MN": "Minnesota", "MS": "Mississippi",
    "MO": "Missouri", "MT": "Montana", "NE": "Nebraska", "NV": "Nevada",
    "NH": "New Hampshire", "NJ": "New Jersey", "NM": "New Mexico", "NY": "New York",
    "NC": "North Carolina", "ND": "North Dakota", "OH": "Ohio", "OK": "Oklahoma",
    "OR": "Oregon", "PA": "Pennsylvania", "RI": "Rhode Island", "SC": "South Carolina",
    "SD": "South Dakota", "TN": "Tennessee", "TX": "Texas", "UT": "Utah",
    "VT": "Vermont", "VA": "Virginia", "WA": "Washington", "WV": "West Virginia",
    "WI": "Wisconsin", "WY": "Wyoming",
}

ALL_STATES = tuple(sorted(STATE_NAMES))

# Every state and DC has unemployment insurance rules in the pinned model
# (Montana, the last, in policyengine-us #12140).
UI_SUPPORTED_STATES = ALL_STATES

# Tax years with every state's UI rules in the pinned model. Before 2026, some
# states' benefit formulas aren't parameterized and pay $0. For 2027 the model
# carries forward the latest published amounts.
UI_YEARS = (2026, 2027)
