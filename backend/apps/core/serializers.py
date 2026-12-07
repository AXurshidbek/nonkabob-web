from django.conf import settings as dj_settings
from rest_framework import serializers

from .models import AuditLog, Branch, Domain, GalleryImage, Notification, Restaurant, RestaurantSettings
from .serializers_base import TranslationsField
from .validators import validate_image_upload


class RestaurantProfileSerializer(serializers.ModelSerializer):
    tagline = TranslationsField(required=False)
    about = TranslationsField(required=False)
    delivery_info = TranslationsField(required=False)

    class Meta:
        model = Restaurant
        fields = ["id", "name", "slug", "legal_name", "tagline", "about", "delivery_info", "logo", "cover_image",
                  "primary_color", "accent_color", "phone", "email", "address", "latitude", "longitude",
                  "social_links", "working_hours"]
        read_only_fields = ["id", "slug"]

    def validate_logo(self, f):
        validate_image_upload(f)
        return f

    def validate_cover_image(self, f):
        validate_image_upload(f)
        return f

    def validate_working_hours(self, value):
        if not isinstance(value, list):
            raise serializers.ValidationError("Expected a list.")
        for row in value:
            if not isinstance(row, dict) or not (0 <= int(row.get("day", -1)) <= 6):
                raise serializers.ValidationError("Each entry needs day 0–6, open and close.")
        return value


class RestaurantSettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = RestaurantSettings
        exclude = ["id", "restaurant", "created_at", "updated_at"]

    def validate_enabled_languages(self, value):
        if not value or set(value) - set(dj_settings.SUPPORTED_LANGUAGES):
            raise serializers.ValidationError("Choose at least one of: uz, ru, en.")
        return value

    def validate_default_warehouse(self, wh):
        if wh and wh.restaurant_id != self.context["restaurant"].id:
            raise serializers.ValidationError("Warehouse not found.")
        return wh


class BranchSerializer(serializers.ModelSerializer):
    class Meta:
        model = Branch
        fields = ["id", "name", "code", "address", "phone", "is_main", "is_active"]


class DomainSerializer(serializers.ModelSerializer):
    class Meta:
        model = Domain
        fields = ["id", "host", "is_primary", "is_verified"]
        read_only_fields = ["is_verified"]


class AuditLogSerializer(serializers.ModelSerializer):
    user_name = serializers.CharField(source="user.display_name", default=None, read_only=True)

    class Meta:
        model = AuditLog
        fields = ["id", "action", "entity_type", "entity_id", "summary", "changes", "user_name", "ip_address",
                  "created_at"]


class NotificationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Notification
        fields = ["id", "module", "kind", "level", "title", "body", "data", "read_at", "created_at"]


class GalleryImageSerializer(serializers.ModelSerializer):
    caption = TranslationsField(required=False)

    class Meta:
        model = GalleryImage
        fields = ["id", "image", "caption", "sort_order"]

    def validate_image(self, f):
        validate_image_upload(f)
        return f
