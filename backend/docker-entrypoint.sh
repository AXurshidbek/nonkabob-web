#!/bin/sh
set -eu

role="${1:-web}"
[ "$#" -gt 0 ] && shift

case "$role" in
  web)
    # HTTP + WebSockets. Cloud Run injects PORT and terminates TLS in front of the container.
    exec daphne --bind 0.0.0.0 --port "${PORT:-8080}" --proxy-headers \
      --websocket_timeout -1 --application-close-timeout 30 config.asgi:application
    ;;
  migrate)
    exec python manage.py migrate --noinput
    ;;
  scheduled-tasks)
    # Periodic maintenance when no Celery beat is running (Cloud Run job + Cloud Scheduler).
    exec python manage.py run_scheduled_tasks "$@"
    ;;
  worker)
    exec celery -A config worker --loglevel "${CELERY_LOG_LEVEL:-info}" "$@"
    ;;
  beat)
    exec celery -A config beat --loglevel "${CELERY_LOG_LEVEL:-info}" --schedule /tmp/celerybeat-schedule "$@"
    ;;
  manage)
    exec python manage.py "$@"
    ;;
  *)
    exec "$role" "$@"
    ;;
esac
