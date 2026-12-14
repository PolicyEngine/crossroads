"""County list, county and ZIP inputs, and moves."""

import json
from pathlib import Path

import pytest

pytest.importorskip("policyengine_us")

from crossroads import compare, service  # noqa: E402
from crossroads.config import YEAR  # noqa: E402
from crossroads.config import ALL_STATES  # noqa: E402
from crossroads.counties import counties_by_state  # noqa: E402
from crossroads.simulation import simulation  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
HOUSEHOLD = {"state": "CA", "year": 2026, "filingStatus": "single", "age": 50,
             "income": 150_000, "childAges": []}


def test_frontend_county_list_matches_the_model():
    # Regenerate with scripts/export_counties.py after moving the pin.
    exported = json.loads((ROOT / "frontend/src/data/counties.json").read_text())
    model = {s: [list(p) for p in pairs] for s, pairs in counties_by_state().items()}
    assert exported == model
    assert sorted(exported) == sorted(ALL_STATES)


def _rating_area_and_benchmark(**fields):
    household = service.create_household_from_request({**HOUSEHOLD, **fields})
    sim = simulation(household.to_situation())
    return int(sim.calculate("slcsp_rating_area", 2026)[0]), float(sim.calculate("slcsp", 2026)[0])


def test_county_sets_the_rating_area():
    # Without a county the model uses the state's first county (Alameda).
    assert _rating_area_and_benchmark()[0] == 6
    la_area, la_benchmark = _rating_area_and_benchmark(county="LOS_ANGELES_COUNTY_CA")
    sf_area, sf_benchmark = _rating_area_and_benchmark(county="San Francisco County")
    assert (la_area, sf_area) == (16, 4)
    assert la_benchmark < sf_benchmark


def test_zip_splits_los_angeles_county():
    assert _rating_area_and_benchmark(county="LOS_ANGELES_COUNTY_CA", zipCode="90001")[0] == 16
    assert _rating_area_and_benchmark(county="LOS_ANGELES_COUNTY_CA", zipCode="91001")[0] == 15


@pytest.mark.parametrize("fields,message", [
    ({"state": "TX", "county": "LOS_ANGELES_COUNTY_CA"}, "Unknown county for Texas"),
    ({"county": "Nowhere County"}, "Unknown county for California"),
    ({"zipCode": "9000"}, "ZIP code must be 5 digits"),
    ({"year": 2024}, "Tax year must be 2025, 2026 or 2027"),
])
def test_bad_location_or_year(fields, message):
    with pytest.raises(ValueError, match=message):
        service.create_household_from_request({**HOUSEHOLD, **fields})


def test_move_takes_the_new_county_and_drops_the_old_zip():
    event = service.create_event_from_request(
        "moving_states", {"newState": "TX", "newCounty": "HARRIS_COUNTY_TX"},
        service.create_household_from_request(HOUSEHOLD))
    moved = event.apply(service.create_household_from_request(
        {**HOUSEHOLD, "county": "LOS_ANGELES_COUNTY_CA", "zipCode": "90001"}))
    assert (moved.state, moved.county, moved.zip_code) == ("TX", "HARRIS_COUNTY_TX", None)


def test_move_within_a_state_changes_the_county():
    # Los Angeles County (rating area 16) to San Francisco (rating area 4):
    # same state, so taxes and benefits rules stay; premiums change.
    household = service.create_household_from_request(
        {**HOUSEHOLD, "age": 50, "income": 150_000, "county": "LOS_ANGELES_COUNTY_CA"})
    event = service.create_event_from_request(
        "moving_states", {"newState": "CA", "newCounty": "SAN_FRANCISCO_COUNTY_CA"}, household)
    result = compare(household, event)
    assert result.before_situation["households"]["household"]["county"] == {YEAR: "LOS_ANGELES_COUNTY_CA"}
    assert result.after_situation["households"]["household"]["county"] == {YEAR: "SAN_FRANCISCO_COUNTY_CA"}
    assert result.after["healthPremiums"]["marketplacePremiums"] > result.before["healthPremiums"]["marketplacePremiums"]


def test_move_to_the_same_county_is_refused():
    household = service.create_household_from_request({**HOUSEHOLD, "county": "LOS_ANGELES_COUNTY_CA"})
    event = service.create_event_from_request(
        "moving_states", {"newState": "CA", "newCounty": "LOS_ANGELES_COUNTY_CA"}, household)
    with pytest.raises(ValueError, match="same as the current one"):
        compare(household, event)


def test_move_to_a_county_in_another_state_is_refused():
    with pytest.raises(ValueError, match="Unknown county for Texas"):
        service.create_event_from_request(
            "moving_states", {"newState": "TX", "newCounty": "LOS_ANGELES_COUNTY_CA"},
            service.create_household_from_request(HOUSEHOLD))
