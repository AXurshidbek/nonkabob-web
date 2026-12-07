from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.models import AbstractUser
from django.db import models

from apps.core.models import TenantOwnedModel, TimeStampedModel


class User(AbstractUser):
    """Global identity. Restaurant access is granted through `Employee` memberships."""

    email = models.EmailField(unique=True, null=True, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    preferred_language = models.CharField(max_length=5, default="en")

    def save(self, *args, **kwargs):
        # Blank emails must be NULL so the unique constraint only applies to real addresses.
        if not self.email:
            self.email = None
        super().save(*args, **kwargs)

    @property
    def display_name(self) -> str:
        return self.get_full_name() or self.username


class Permission(models.Model):
    """Global catalog: one row per (module, action)."""

    module = models.ForeignKey("core.Module", on_delete=models.CASCADE, related_name="permissions")
    action = models.CharField(max_length=20)

    class Meta:
        unique_together = [("module", "action")]
        ordering = ["module__sort_order", "action"]

    def __str__(self) -> str:
        return self.code

    @property
    def code(self) -> str:
        return f"{self.module_id}.{self.action}"


class Role(TenantOwnedModel):
    name = models.CharField(max_length=100)
    code = models.SlugField(max_length=50)
    description = models.CharField(max_length=255, blank=True)
    is_system = models.BooleanField(default=False, help_text="Default role; cannot be deleted.")
    is_owner = models.BooleanField(default=False, help_text="Implicitly holds every permission.")
    permissions = models.ManyToManyField(Permission, through="RolePermission", blank=True)

    class Meta:
        unique_together = [("restaurant", "code")]
        ordering = ["-is_owner", "name"]

    def __str__(self) -> str:
        return self.name


class RolePermission(models.Model):
    role = models.ForeignKey(Role, on_delete=models.CASCADE, related_name="role_permissions")
    permission = models.ForeignKey(Permission, on_delete=models.CASCADE)

    class Meta:
        unique_together = [("role", "permission")]


class Employee(TenantOwnedModel):
    """Membership of a user in a restaurant. The single source of tenant access."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="employments")
    branch = models.ForeignKey("core.Branch", null=True, blank=True, on_delete=models.SET_NULL)
    position = models.CharField(max_length=100, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    hired_at = models.DateField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    pin_hash = models.CharField(max_length=128, blank=True, help_text="Hashed POS quick-login PIN.")
    roles = models.ManyToManyField(Role, through="EmployeeRole", blank=True, related_name="employees")

    class Meta:
        unique_together = [("restaurant", "user")]
        ordering = ["user__first_name", "user__last_name"]

    def __str__(self) -> str:
        return self.user.display_name

    def set_pin(self, pin: str) -> None:
        self.pin_hash = make_password(pin)

    def check_pin(self, pin: str) -> bool:
        return bool(self.pin_hash) and check_password(pin, self.pin_hash)


class EmployeeRole(TimeStampedModel):
    employee = models.ForeignKey(Employee, on_delete=models.CASCADE)
    role = models.ForeignKey(Role, on_delete=models.CASCADE)

    class Meta:
        unique_together = [("employee", "role")]


class EmployeePermissionOverride(TimeStampedModel):
    """Per-employee grant (allow=True) or revoke (allow=False) on top of role permissions."""

    employee = models.ForeignKey(Employee, on_delete=models.CASCADE, related_name="permission_overrides")
    permission = models.ForeignKey(Permission, on_delete=models.CASCADE)
    allow = models.BooleanField()

    class Meta:
        unique_together = [("employee", "permission")]
