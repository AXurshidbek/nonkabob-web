from django.conf import settings
from rest_framework import serializers

from apps.core.models import Branch
from apps.core.serializers_base import TenantPrimaryKeyRelatedField

from .models import Employee, Role, User


class UserSerializer(serializers.ModelSerializer):
    display_name = serializers.CharField(read_only=True)

    class Meta:
        model = User
        fields = ["id", "username", "first_name", "last_name", "email", "phone", "preferred_language",
                  "display_name"]
        read_only_fields = ["id", "username"]

    def validate_preferred_language(self, value):
        if value not in settings.SUPPORTED_LANGUAGES:
            raise serializers.ValidationError("Unsupported language.")
        return value


class RoleSerializer(serializers.ModelSerializer):
    permissions = serializers.SerializerMethodField()
    employee_count = serializers.SerializerMethodField()

    class Meta:
        model = Role
        fields = ["id", "name", "code", "description", "is_system", "is_owner", "permissions", "employee_count"]
        read_only_fields = ["is_system", "is_owner"]

    def get_permissions(self, role) -> list[str]:
        if role.is_owner:
            return ["*"]
        return [f"{m}.{a}" for m, a in role.role_permissions.values_list("permission__module_id",
                                                                         "permission__action")]

    def get_employee_count(self, role) -> int:
        return role.employees.filter(is_active=True).count()

    def validate_code(self, value):
        restaurant = self.context["restaurant"]
        qs = Role.objects.filter(restaurant=restaurant, code=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("A role with this code already exists.")
        return value


class RolePermissionsSerializer(serializers.Serializer):
    permissions = serializers.ListField(child=serializers.CharField(), allow_empty=True)


class EmployeeSerializer(serializers.ModelSerializer):
    user = UserSerializer(read_only=True)
    roles = serializers.SerializerMethodField()
    branch = TenantPrimaryKeyRelatedField(queryset=Branch.objects.all(), allow_null=True, required=False)
    overrides = serializers.SerializerMethodField()

    class Meta:
        model = Employee
        fields = ["id", "user", "branch", "position", "phone", "hired_at", "is_active", "roles", "overrides",
                  "created_at"]
        read_only_fields = ["is_active", "created_at"]

    def get_roles(self, employee) -> list[dict]:
        return [{"id": r.id, "name": r.name, "code": r.code, "is_owner": r.is_owner} for r in employee.roles.all()]

    def get_overrides(self, employee) -> dict[str, bool]:
        return {f"{o.permission.module_id}.{o.permission.action}": o.allow
                for o in employee.permission_overrides.select_related("permission")}


class EmployeeCreateSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=150)
    password = serializers.CharField(write_only=True, min_length=8)
    first_name = serializers.CharField(max_length=150)
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    email = serializers.EmailField(required=False, allow_blank=True)
    phone = serializers.CharField(max_length=40, required=False, allow_blank=True)
    position = serializers.CharField(max_length=100, required=False, allow_blank=True)
    branch = TenantPrimaryKeyRelatedField(queryset=Branch.objects.all(), allow_null=True, required=False)
    role_ids = TenantPrimaryKeyRelatedField(queryset=Role.objects.all(), many=True)


class EmployeeUpdateSerializer(serializers.Serializer):
    first_name = serializers.CharField(max_length=150, required=False)
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    email = serializers.EmailField(required=False, allow_blank=True)
    phone = serializers.CharField(max_length=40, required=False, allow_blank=True)
    position = serializers.CharField(max_length=100, required=False, allow_blank=True)
    branch = TenantPrimaryKeyRelatedField(queryset=Branch.objects.all(), allow_null=True, required=False)
    role_ids = TenantPrimaryKeyRelatedField(queryset=Role.objects.all(), many=True, required=False)


class OverridesSerializer(serializers.Serializer):
    overrides = serializers.DictField(child=serializers.BooleanField())


class LoginSerializer(serializers.Serializer):
    username = serializers.CharField()
    password = serializers.CharField(write_only=True)
