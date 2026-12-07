# syntax=docker/dockerfile:1
# Backend image for Google Cloud Run (also runs anywhere Docker does).
# One image, several roles — see docker-entrypoint.sh:
#   web (default) · migrate · scheduled-tasks · worker · beat · manage <args>

ARG PYTHON_VERSION=3.12

FROM python:${PYTHON_VERSION}-slim AS builder
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /build
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
COPY requirements.txt requirements.lock.txt ./
# Runtime dependencies only, pinned to the versions the test suite ran against.
RUN pip install -r requirements.txt -c requirements.lock.txt

FROM python:${PYTHON_VERSION}-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    DJANGO_SETTINGS_MODULE=config.settings \
    PORT=8080
WORKDIR /app

RUN groupadd --system app && useradd --system --gid app --home-dir /app --no-create-home app
COPY --from=builder /opt/venv /opt/venv
COPY --chown=app:app . .

# Collect static files (Django admin, API docs) at build time. The throwaway key is used
# only for this step and never at runtime; runtime refuses to start without DJANGO_SECRET_KEY.
RUN DJANGO_ALLOW_INSECURE_KEY=true python manage.py collectstatic --noinput \
    && chmod +x docker-entrypoint.sh \
    && chown -R app:app /app/staticfiles

USER app
EXPOSE 8080
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["web"]
