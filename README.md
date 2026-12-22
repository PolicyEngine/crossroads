# Crossroads

Crossroads shows how a life change, such as having a baby, moving, losing a job or losing employer health coverage, changes a household's taxes, benefits and health premiums. It runs [PolicyEngine US](https://github.com/PolicyEngine/policyengine-us) for one household before and after the change.

- `crossroads/`: the Python package (households, life events, comparisons, the request service)
- `modal_app.py`: the production API on Modal
- `crossroads/api.py`: the same API on Flask, for local development
- `frontend/`: the Next.js site

## Model pins

The package, the Modal image and CI install policyengine-us at an exact commit. The pin lives in three places, which `tests/test_config.py` keeps in sync:

- `crossroads/config.py` (`POLICYENGINE_US_SHA`, `POLICYENGINE_US_VERSION`, `POLICYENGINE_CORE_PIN`)
- `pyproject.toml`
- `modal_app.py`

To move the pin, change all three, run the tests, and:

- map any new or renamed state unemployment insurance input in `crossroads/ui_inputs.py`, or list it in `DEFAULTED_INPUTS` with a reason (`tests/test_unemployment_insurance.py` names the ones it doesn't know);
- sort any new program in the model's health benefits list into `crossroads/health.py` (`tests/test_health.py` names it);
- update `UI_YEARS` in `crossroads/config.py` and `frontend/src/lib/states.ts` if the years with every state's rules changed;
- run `PYTHONPATH=. python scripts/export_counties.py` to refresh the county list (`tests/test_counties.py` fails until you do).

## Python quick start

```bash
uv venv --python 3.12 && source .venv/bin/activate
uv pip install -e ".[dev]"
```

```python
from crossroads import Household, Person, compare
from crossroads.events import LosingEmployment

household = Household(
    state="CA",
    county="Los Angeles County",  # or LOS_ANGELES_COUNTY_CA; sets the rating area
    members=[Person(age=50, employment_income=40_000)],
)

result = compare(household, LosingEmployment(weeks_out_of_work=39))

print(result.after["netIncome"] - result.before["netIncome"])  # after health premiums
print(result.unemployment[0]["weeklyBenefit"])
```

Without a county, marketplace premiums use the state's first county in the model. The site asks for a county, and for a ZIP code only in Los Angeles County, the one county the model splits into rating areas by ZIP code.

## Life events

| Event | What it changes |
| --- | --- |
| `IncomeChange` | The head's and spouse's annual earnings, from a start month (`startMonth`; January, the default, is the whole year) |
| `NewJob` | A new job for the head or spouse from a start month, replacing any current pay, with or without the new job's employer plan (`hasESI`, `esiPremium`, `spouseJoins`, `familyPremium`); a plan through the old job ends when the new one has none |
| `LosingEmployment` | Weeks without pay for one earner, with state unemployment insurance estimated from the state's benefit formula and the wages given; optional part-time pay. Coverage follows the months out of work, or a plan through the job continues through COBRA (`cobra`, `cobraPremium`) (see Health coverage below). |
| `LosingESI` | Ends employer coverage for the head, the spouse or both; children, and a spouse on the other's plan, lose it when no adult keeps a plan through their own job |
| `NewChild` | Adds one to three newborns. A birth parent (`birthParent`; by default whoever in the household is pregnant) is no longer pregnant and starts the postpartum period; with none (an adoption), no one does |
| `Pregnancy`, `EndingPregnancy` | A member becomes pregnant (`who`) or is no longer pregnant with no birth. The household's `pregnant` (`you` or `spouse`) marks a pregnancy at the start |
| `Marriage`, `Divorce` | Combines or splits households |
| `Move` | Moves to another county or state |
| `JobChange`, `Unemployment`, `Retirement`, `MedicareTransition`, `ChildAgingOut` | Available in the package, not offered on the site |

`Unemployment` takes a benefit amount as given; `LosingEmployment` computes it. Unemployment insurance is modeled for the 2026 and 2027 tax years in all 50 states and DC. policyengine-us adds its own estimate of state unemployment insurance to income when a person reports none; `LosingEmployment` reports the benefit it computes, so it is counted once. For 2027, states that haven't published 2027 benefit amounts use their latest values. The site offers tax years 2025 to 2027.

## What the results count

- **Net income after health premiums**: market income plus benefits, minus taxes after credits, minus marketplace premiums after the premium tax credit and any state premium help, minus employer plan and COBRA premiums, minus CHIP premiums and enrollment fees. The premium tax credit is netted against premiums, not counted as a tax credit.
- **Medicaid and CHIP** are not given a dollar value. Moving from a marketplace plan to Medicaid shows as the premium saved, not as a loss of the tax credit.
- **CHIP premiums and enrollment fees** come from policyengine-us's `chip_premium`, in the 17 states it models them for, capped at 5% of family income (42 CFR 457.560). policyengine-us counts them in `household_health_costs`, which its net income leaves out unless health benefits are counted, so Crossroads subtracts them itself.
- **Marketplace plans**: the household picks the benchmark silver plan (the default) or the lowest-cost bronze plan (`marketplacePlan`). policyengine-us prices the plan (`selected_marketplace_plan_category`; bronze from `lcbp`) and limits the credit to its premium (26 U.S.C. 36B(b)(2)). Each side also returns `planPrices`: both plans' premiums before and after the credit (`aca_ptc`, set by the silver benchmark) for the months on the marketplace. Deductibles and other cost sharing are not modeled.
- **Pregnancy** counts for the whole year: Medicaid's pregnancy group, with higher income limits and the unborn child in the household size, and WIC. After a birth, the parent is postpartum (`under_12_months_postpartum`): Medicaid's pregnancy coverage continues through the state's postpartum period, and WIC serves postpartum mothers.
- **Employer coverage** (`has_esi`) makes the person ineligible for the premium tax credit. Employer plan premiums count only when entered (the employee's share, monthly in requests and links); policyengine-us takes them out of taxable wages, since they are paid before tax. When both spouses are on one plan, `sharedPlan` (`you` or `spouse`) says whose job it comes through, so a job loss ends it for both.
- **An employer offer not taken**: when someone holds a plan and a spouse or the children aren't on it (`childrenOnPlan: false`; children are on an adult's plan by default), the family coverage premium (`esiFamilyPremium`, `spouseEsiFamilyPremium`; at marriage `familyPremium` for your plan or `spouseFamilyPremium` for the spouse's; `familyPremium` on a new job) is tested against the required contribution percentage of household income: 9.02% for 2025, 9.96% for 2026 and 10.22% for 2027 (Rev. Procs. 2024-35, 2025-25 and 2026-26). An affordable offer bars the credit for family members who don't take it (26 CFR 1.36B-2(c)(3)(v)); they are shown on the marketplace at the full premium. policyengine-us has no parameter for the percentage yet (policyengine-us #12326), so it lives in `crossroads/health.py`. Without an entered premium, no offer is tested. When coverage changes during the year, the results report the latest offer and the months it stands.
- **COBRA**: a job loss can keep the plan through COBRA for the months out of work at the premium entered (after tax), instead of moving to the marketplace or Medicaid.
- **Coverage gap**: an adult under the poverty line in a state that hasn't expanded Medicaid gets neither Medicaid nor the credit; the results name this, and the Medicaid work requirement, rather than showing no coverage.
- **Marriage** can move you and your children onto the spouse's employer plan (`joinSpousePlan`), whichever order it and a new baby come in. Links made before the choice existed keep their result: no joining.
- **Coverage during the year**: a household is the same all year unless an event splits the year into months (`Household.months`). A new job or income change from a later month does: the months before keep the household as it was (`events.base.apply_from_month`). Losing employment does too: the months out of work are weeks × 12 / 52, rounded; a plan through the lost job ends for them, for everyone on it, and returns with the job. Each month's Medicaid, CHIP and Basic Health Program eligibility comes from that month's income at its annual rate (42 CFR 435.603(h)), so UI months and months after UI runs out are tested separately. The premium tax credit uses the year's income and counts only the months of marketplace coverage (26 CFR 1.36B-3). SNAP, WIC, SSI and TANF are figured month by month the same way (SNAP: 7 CFR 273.10(e)(1); WIC: 7 CFR 246.7(d)(2)(i); SSI: 20 CFR 416.1100; SSI's two-month lag isn't modeled) and summed over the year. Taxes, tax credits and other benefits use the year's actual income. The results list each person's months by coverage type. When a household had the credit paid in advance at the start of the year, on income at or over the poverty line, and the year's income ends under it, the credit is kept (26 CFR 1.36B-2(b)(6)); the first month's income stands in for the income expected at enrollment. policyengine-us has no input for this yet (policyengine-us #12327), so Crossroads sets its below-poverty-line immigration exception variable, which has the same effect.
- Tax credits are listed for reference but are already inside the tax rows.

## API

Both the Modal app and the Flask app take the same JSON.

| Modal | Flask | |
| --- | --- | --- |
| `POST /simulate` | `POST /api/simulate` | Before and after for one household and up to five changes |
| `POST /cliff` | `POST /api/cliff` | Net income across a range of the head's earnings |
| `GET /health` | `GET /api/health` | Status and the policyengine-us version |

```json
{
  "household": {
    "state": "CA", "county": "LOS_ANGELES_COUNTY_CA", "year": 2026,
    "filingStatus": "single", "age": 50,
    "income": 40000, "hasESI": false, "childAges": []
  },
  "lifeEvents": [
    { "type": "losing_employment", "params": { "who": "you", "weeksOut": 39 } }
  ]
}
```

The response holds `before`, `after`, `diff`, `metrics` (one row per income, benefit, tax, credit and premium line, with `inNet` marking rows inside net income), `unemployment` (one estimate per job loss) and `model` (`policyengineUs`, `year`). Validation errors return status 400 with `{"error": "..."}`. The API stores nothing; the Modal app keeps an in-memory cache keyed by the request and the model version.

## Usage tracking

Google Analytics is off the page for now, so none of this is sent. With it on, the site reports usage to PolicyEngine's Google Analytics property, which Teamverse's tool report reads, grouped by `tool_name` (`crossroads`). `frontend/src/lib/analytics.ts` sends `wizard_complete`, `life_event_selected`, `simulation_run` (with `source`: the form, a shared link or a plan switch), `simulation_complete`, `simulation_error`, `share_click`, `plan_picked` and `cliff_chart_opened`; the tag in `app/layout.tsx` adds page views, scroll depth, time on the tool and outbound clicks. Events carry change types, state and tax year only, never incomes, ages, premiums, counties or results. The address holds the household for sharing, so the page view is sent without the query, and the site updates the address with the browser's own `replaceState`, which the tag doesn't see (it would otherwise send the full address as a new page view).

## Deep links

The address always holds the household and its changes, so any result can be shared, cited or edited by hand:

```
?state=CA&county=LOS_ANGELES_COUNTY_CA&year=2026&filing=single&age=50&income=40000
 &change=losing_employment&losing_employment.weeksOut=39
```

- Household: `state`, `county`, `zip`, `year`, `filing` (`single`, `married_jointly`, `married_separately`, `head_of_household`), `age`, `income`, and for married households `spouse_age` and `spouse_income`. `children=4,9` lists child ages; `esi=you|spouse|both` marks employer coverage, `esi_plan=you|spouse` says whose job one shared plan comes through, `esi_premium` and `spouse_esi_premium` give the monthly premiums paid for it, `esi_family_premium` and `spouse_esi_family_premium` the monthly cost of family coverage for those not on the plan, and `children_on_plan=no` says the children aren't on it. `pregnant=you|spouse` marks a pregnancy, and `plan=bronze` picks the bronze marketplace plan.
- Changes: one `change=<type>` per change, in order. Each setting is `<type>.<setting>`, using the API's parameter names, such as `moving_states.newState=TX`.
- A link with a household and no change opens the change step.
- Older `?s=` links still open.

## Local development

```bash
# API on port 8080
PYTHONPATH=. python -m crossroads.api

# Site on port 3000, pointed at the local API
cd frontend
npm ci
CROSSROADS_API_URL=http://localhost:8080/api npm run dev
```

`CROSSROADS_API_URL` is the API's base URL; the site adds `/simulate` or `/cliff`. The older `BACKEND_URL` variable still works.

## Tests

```bash
pytest -q                  # Python, with the pinned model (about 2 minutes)
cd frontend && npm test    # frontend helpers
```

CI runs both, plus lint, type checks and a production build of the site.

## Deploying

1. API: `modal deploy modal_app.py` deploys the `crossroads-api` app. Deploy before merging any change to the request or response.
2. Site: Vercel builds `frontend/` from `main`. Set `CROSSROADS_API_URL` to the Modal app's URL.

## License

MIT
