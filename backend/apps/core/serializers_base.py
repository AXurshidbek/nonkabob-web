from rest_framework import serializers


class TenantPrimaryKeyRelatedField(serializers.PrimaryKeyRelatedField):
    """PK field whose queryset is limited to the current request's restaurant.

    Prevents referencing another tenant's records by guessing IDs.
    """

    def get_queryset(self):
        qs = super().get_queryset()
        restaurant = self.context.get("restaurant")
        if restaurant is None:
            return qs.none()
        return qs.filter(restaurant=restaurant)


class TranslationsField(serializers.JSONField):
    """{lang: text} restricted to supported languages."""

    def to_internal_value(self, data):
        from django.conf import settings

        value = super().to_internal_value(data)
        if not isinstance(value, dict):
            raise serializers.ValidationError("Expected an object keyed by language code.")
        unknown = set(value) - set(settings.SUPPORTED_LANGUAGES)
        if unknown:
            raise serializers.ValidationError(f"Unsupported languages: {', '.join(sorted(unknown))}")
        return {k: str(v) for k, v in value.items()}
