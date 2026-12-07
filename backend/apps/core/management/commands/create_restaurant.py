"""Creates a restaurant with its default setup and an owner account.

The owner's password is read from an environment variable (default OWNER_PASSWORD) so it can
be injected from a secret store and never appears in command arguments or logs.
"""

import os

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction


class Command(BaseCommand):
    help = "Create a restaurant (tenant, branch, roles, payment methods) and its owner user."

    def add_arguments(self, parser):
        parser.add_argument("--name", required=True, help="Restaurant name.")
        parser.add_argument("--slug", help="URL slug (defaults to the slugified name).")
        parser.add_argument("--owner-username", required=True)
        parser.add_argument("--owner-email", default="")
        parser.add_argument("--currency", default="UZS")
        parser.add_argument("--password-env", default="OWNER_PASSWORD",
                            help="Environment variable holding the owner's password.")

    @transaction.atomic
    def handle(self, *args, **opts):
        from apps.accounts.models import User
        from apps.core.models import Restaurant
        from apps.core.onboarding import provision_restaurant

        password = os.environ.get(opts["password_env"], "")
        if not password:
            raise CommandError(f"Set the owner's password in the {opts['password_env']} environment variable.")
        if User.objects.filter(username=opts["owner_username"]).exists():
            raise CommandError(f"User {opts['owner_username']!r} already exists.")
        owner = User(username=opts["owner_username"], email=opts["owner_email"] or None)
        try:
            validate_password(password, owner)
        except ValidationError as exc:
            raise CommandError(" ".join(exc.messages)) from exc
        owner.set_password(password)
        owner.save()

        slug = opts.get("slug")
        if slug and Restaurant.objects.filter(slug=slug).exists():
            raise CommandError(f"A restaurant with slug {slug!r} already exists.")
        restaurant = provision_restaurant(tenant_name=opts["name"], restaurant_name=opts["name"], slug=slug,
                                          owner_user=owner, currency=opts["currency"].upper())
        self.stdout.write(self.style.SUCCESS(
            f"Created {restaurant.name} (slug: {restaurant.slug}) with owner {owner.username}."))
