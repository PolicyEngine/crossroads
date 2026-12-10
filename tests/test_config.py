"""Pins and state lists stay in sync across files."""

import re
from pathlib import Path

from crossroads import config

ROOT = Path(__file__).resolve().parents[1]


def test_pins_in_sync():
    assert config.POLICYENGINE_US_SHA in config.POLICYENGINE_US_PIN
    for path in ["pyproject.toml", "modal_app.py"]:
        text = (ROOT / path).read_text()
        assert config.POLICYENGINE_US_SHA in text, f"{path} lacks the policyengine-us SHA"
        assert config.POLICYENGINE_CORE_PIN in text, f"{path} lacks the core pin"


def test_frontend_states_match():
    text = (ROOT / "frontend/src/lib/states.ts").read_text()
    pending = re.search(r"UI_PENDING_STATES[^=]*=\s*\[([^\]]*)\]", text).group(1)
    assert sorted(re.findall(r"'([A-Z]{2})'", pending)) == sorted(config.UI_PENDING_STATES)
    for name in ("UI_YEARS", "TAX_YEARS"):
        years = re.search(name + r"[^=]*=\s*\[([^\]]*)\]", text).group(1)
        assert [int(y) for y in re.findall(r"\d{4}", years)] == list(getattr(config, name)), name


def test_frontend_state_list_matches():
    text = (ROOT / "frontend/src/types/index.ts").read_text()
    codes = re.findall(r"code: '([A-Z]{2})'", text)
    assert sorted(codes) == sorted(config.ALL_STATES)

