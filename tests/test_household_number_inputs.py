"""The routes give the model numbers and refuse other text."""

import copy

import pytest

from crossroads import service, simulation
from crossroads.api import app
from crossroads.number_inputs import NumberInputError

HOUSEHOLD = {"state": "CA", "filingStatus": "married_jointly", "age": 35, "spouseAge": 33,
             "income": 60_000, "spouseIncome": 30_000, "childAges": [4], "year": 2026}


@pytest.fixture
def given_to_the_model(monkeypatch):
    received = []
    monkeypatch.setattr("policyengine_us.Simulation",
                        lambda situation, **_: received.append(situation))
    return received


def test_an_ordinary_household_is_unchanged(given_to_the_model):
    situation = service.create_household_from_request(HOUSEHOLD).to_situation()
    before = copy.deepcopy(situation)
    simulation.simulation(situation)
    assert given_to_the_model == [before]


def test_number_text_reaches_the_model_as_a_number(given_to_the_model):
    simulation.simulation({"people": {"you": {"age": {"2026": "35"}}}})
    assert given_to_the_model == [{"people": {"you": {"age": {"2026": 35}}}}]


@pytest.mark.parametrize("text", ["abc", "12 apples", "1,200", "nan", ""])
def test_other_text_is_refused_before_the_model(given_to_the_model, text):
    situation = {"people": {"you": {"employment_income": {"2026": text}}}}
    with pytest.raises(NumberInputError, match="people/you/employment_income/2026` must be a number"):
        simulation.simulation(situation)
    assert given_to_the_model == []


def test_the_visitor_sees_why_an_input_was_refused(monkeypatch):
    def compare(*_):
        simulation.simulation({"people": {"you": {"age": {"2026": "abc"}}}})

    monkeypatch.setattr(service, "compare_multiple", compare)
    event = {"type": "changing_income", "params": {"newIncome": 70_000}}
    result = service.simulate({"household": HOUSEHOLD, "lifeEvent": event})
    assert result == {"error": "Value at `people/you/age/2026` must be a number, but it is text."}


def test_number_text_in_a_request_gives_the_same_household():
    text = {"age": "35", "income": " 60000 ", "spouseIncome": "3e4", "childAges": ["4"]}
    assert (service.create_household_from_request(HOUSEHOLD | text)
            == service.create_household_from_request(HOUSEHOLD))


@pytest.mark.parametrize("route", ["/api/cliff", "/api/simulate"])
@pytest.mark.parametrize("field", ["age", "income"])
def test_a_request_with_other_text_gets_a_clear_error(route, field):
    response = app.test_client().post(route, json={"household": HOUSEHOLD | {field: "abc"}})
    assert response.status_code == 400
    assert response.get_json() == {"error": f"{field} must be a number"}


@pytest.mark.parametrize(
    ("household", "event", "message"),
    [
        ({"childAges": ["abc"]}, {"type": "retiring"}, "childAges must be a whole number"),
        ({"year": "abc"}, {"type": "retiring"}, "year must be a whole number"),
        ({}, {"type": "changing_income", "params": {"newIncome": "1,200"}},
         "newIncome must be a number"),
        ({}, {"type": "changing_income", "params": {"newIncome": "nan"}},
         "newIncome must be a number"),
        ({}, {"type": "changing_income", "params": {"newIncome": 10**400}},
         "newIncome must be a number"),
        ({"spouseIncome": "nan"}, {"type": "retiring"}, "spouseIncome must be a number"),
        ({}, {"type": "losing_employment", "params": {"quarterlyWages": [9000, "abc"]}},
         "quarterlyWages must be a number"),
        ({}, {"type": "losing_employment", "params": {"weeksOut": "abc"}},
         "weeksOut must be a whole number"),
        ({"childAges": "12"}, {"type": "retiring"}, "childAges must be a list"),
        ({}, {"type": "getting_married", "params": {"spouseChildAges": "12"}},
         "spouseChildAges must be a list"),
        ({}, {"type": "losing_employment", "params": {"quarterlyWages": "9000"}},
         "quarterlyWages must be a list"),
        ({}, {"type": "having_baby", "params": {"numBabies": None}},
         "numBabies must be a whole number"),
    ],
)
def test_the_message_names_the_input(household, event, message):
    data = {"household": HOUSEHOLD | household, "lifeEvent": event}
    assert service.simulate(data) == {"error": message}
