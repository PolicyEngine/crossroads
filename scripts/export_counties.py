"""Write frontend/src/data/counties.json from the pinned policyengine-us.

Run after moving the policyengine-us pin:

    PYTHONPATH=. python scripts/export_counties.py

tests/test_counties.py checks the file matches the model.
"""

import json
from pathlib import Path

from crossroads.counties import counties_by_state

OUT = Path(__file__).resolve().parents[1] / "frontend/src/data/counties.json"


def main() -> None:
    data = {state: [list(pair) for pair in pairs] for state, pairs in counties_by_state().items()}
    OUT.write_text(json.dumps(data, separators=(",", ":"), sort_keys=True) + "\n")
    print(f"Wrote {sum(map(len, data.values()))} counties in {len(data)} states to {OUT}")


if __name__ == "__main__":
    main()
