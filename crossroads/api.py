"""Flask app for running the Crossroads API locally (or in the Dockerfile).

Production runs modal_app.py; both call crossroads.service.
"""

from flask import Flask, jsonify, request
from flask_cors import CORS

from . import service
from .config import POLICYENGINE_US_VERSION

app = Flask(__name__)
CORS(app)


def _respond(result: dict):
    return jsonify(result), (400 if "error" in result else 200)


@app.route("/api/simulate", methods=["POST"])
def simulate():
    return _respond(service.simulate(request.get_json(silent=True) or {}))


@app.route("/api/cliff", methods=["POST"])
def cliff_analysis():
    return _respond(service.cliff(request.get_json(silent=True) or {}))


@app.route("/api/health", methods=["GET"])
def health():
    return jsonify({"status": "ok", "policyengineUs": POLICYENGINE_US_VERSION})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)
