"""Runs the periodic maintenance tasks once, synchronously.

Use this where no Celery beat/worker is running (for example a Cloud Run job triggered
by Cloud Scheduler). With a worker available, Celery beat schedules the same tasks.
"""

from django.core.management.base import BaseCommand, CommandError

from apps.inventory.tasks import scan_low_stock
from apps.tables.tasks import expire_idle_sessions

TASKS = {
    "low-stock-scan": scan_low_stock,
    "expire-idle-table-sessions": expire_idle_sessions,
}


class Command(BaseCommand):
    help = "Run periodic maintenance tasks once (low-stock scan, idle table session expiry)."

    def add_arguments(self, parser):
        parser.add_argument("tasks", nargs="*", metavar="TASK", help=f"Any of: {', '.join(TASKS)} (default: all).")

    def handle(self, *args, **options):
        names = options["tasks"] or list(TASKS)
        unknown = set(names) - set(TASKS)
        if unknown:
            raise CommandError(f"Unknown task(s): {', '.join(sorted(unknown))}")
        for name in names:
            result = TASKS[name].apply().get()
            self.stdout.write(f"{name}: {result}")
