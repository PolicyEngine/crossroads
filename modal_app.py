"""Modal web endpoint for Crossroads.

Deploy (prints the URL to set as CROSSROADS_API_URL in Vercel):

    modal deploy modal_app.py

Endpoints:
    GET  /health    -> {"status": "ok", "policyengineUs": ..., "policyengineUsSha": ...}
    POST /simulate  -> before/after comparison (crossroads.service.simulate)
    POST /cliff     -> net income across the head's earnings (crossroads.service.cliff)

Cold starts restore a memory snapshot taken after the policyengine-us system
is built and warmed. Requests are not logged or stored; repeat requests are
answered from a small in-memory cache that lives as long as the container.
"""

import modal

# Exact pins: keep in sync with crossroads/config.py and pyproject.toml
# (tests/test_config.py checks).
POLICYENGINE_US_SHA = "8ac4be505a2f16a2251c02fe17667c2f928b25f7"
POLICYENGINE_US_PIN = (
    "policyengine-us @ git+https://github.com/PolicyEngine/policyengine-us"
    f"@{POLICYENGINE_US_SHA}"
)
POLICYENGINE_CORE_PIN = "policyengine-core==3.40.0"

app = modal.App("crossroads-api")

image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("git")
    .pip_install(POLICYENGINE_US_PIN, POLICYENGINE_CORE_PIN, "fastapi[standard]")
    .add_local_python_source("crossroads")
)

WARMUP_REQUEST = {
    "household": {"state": "CA", "filingStatus": "married_jointly", "age": 35, "spouseAge": 35,
                  "income": 40_000, "spouseIncome": 20_000, "childAges": [4], "year": 2026},
    "lifeEvents": [{"type": "losing_employment", "params": {"who": "you", "weeksOut": 13}}],
}
CACHE_SIZE = 256


@app.cls(
    image=image,
    cpu=2,
    memory=4096,
    enable_memory_snapshot=True,
    scaledown_window=15 * 60,
    timeout=300,
    startup_timeout=15 * 60,
    max_containers=10,
)
class CrossroadsApi:
    @modal.enter(snap=True)
    def load(self):
        from crossroads import service
        from crossroads.simulation import get_system

        get_system()
        service.simulate(WARMUP_REQUEST)
        service.cliff({"household": WARMUP_REQUEST["household"], "numPoints": 5})

    @modal.asgi_app()
    def web(self):
        import json
        from collections import OrderedDict

        from fastapi import FastAPI
        from fastapi.middleware.cors import CORSMiddleware
        from fastapi.responses import JSONResponse

        from crossroads import service
        from crossroads.config import POLICYENGINE_US_VERSION

        api = FastAPI(title="Crossroads", docs_url=None, redoc_url=None)
        api.add_middleware(
            CORSMiddleware,
            allow_origins=["*"],
            allow_methods=["GET", "POST", "OPTIONS"],
            allow_headers=["*"],
        )
        cache: OrderedDict = OrderedDict()

        def cached(kind, handler, payload):
            key = json.dumps([kind, service.RESPONSE_VERSION, POLICYENGINE_US_VERSION, payload],
                             sort_keys=True)
            if key in cache:
                cache.move_to_end(key)
                return cache[key]
            result = handler(payload)
            if "error" not in result:
                cache[key] = result
                if len(cache) > CACHE_SIZE:
                    cache.popitem(last=False)
            return result

        def respond(result):
            return JSONResponse(result, status_code=400 if "error" in result else 200)

        @api.get("/health")
        def health():
            return {"status": "ok", "policyengineUs": POLICYENGINE_US_VERSION,
                    "policyengineUsSha": POLICYENGINE_US_SHA}

        # async: runs on the main thread, whose stack fits the deep benefit
        # chains (see crossroads.simulation); one request per container.
        @api.post("/simulate")
        async def simulate(payload: dict):
            return respond(cached("simulate", service.simulate, payload))

        @api.post("/cliff")
        async def cliff(payload: dict):
            return respond(cached("cliff", service.cliff, payload))

        return api
