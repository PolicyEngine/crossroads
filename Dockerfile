# Local or self-hosted API (production runs modal_app.py on Modal).
FROM python:3.12-slim

WORKDIR /app

# gcc for wheels that build from source; git for the policyengine-us git pin.
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc git \
    && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml README.md ./
COPY crossroads/ crossroads/

RUN pip install --no-cache-dir -e .

EXPOSE 8080

CMD ["gunicorn", "--bind", "0.0.0.0:8080", "--timeout", "300", "crossroads.api:app"]
