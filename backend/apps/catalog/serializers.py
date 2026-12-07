from django.conf import settings as dj_settings
from django.db import transaction
from rest_framework import serializers

from apps.core.i18n import pick
from apps.core.serializers_base import TenantPrimaryKeyRelatedField, TranslationsField
from apps.core.validators import validate_image_upload

from .models import Addon, Category, CategoryTranslation, Product, ProductTranslation, ProductVariant


class CategorySerializer(serializers.ModelSerializer):
    translations = serializers.DictField(child=serializers.CharField(max_length=120), required=False, write_only=True,
                                         help_text="{lang: name}")
    product_count = serializers.IntegerField(read_only=True, required=False)

    class Meta:
        model = Category
        fields = ["id", "name", "translations", "icon", "image", "sort_order", "is_active", "default_station",
                  "product_count"]

    def validate_translations(self, value):
        if set(value) - set(dj_settings.SUPPORTED_LANGUAGES):
            raise serializers.ValidationError("Unsupported language.")
        return value

    def validate_image(self, f):
        validate_image_upload(f)
        return f

    def to_representation(self, obj):
        data = super().to_representation(obj)
        data["translations"] = {t.language: t.name for t in obj.translations.all()}
        return data

    @transaction.atomic
    def save(self, **kwargs):
        translations = self.validated_data.pop("translations", None)
        obj = super().save(**kwargs)
        if translations is not None:
            obj.translations.all().delete()
            CategoryTranslation.objects.bulk_create(
                [CategoryTranslation(category=obj, language=k, name=v) for k, v in translations.items() if v]
            )
        return obj


class AddonSerializer(serializers.ModelSerializer):
    name_translations = TranslationsField(required=False)

    class Meta:
        model = Addon
        fields = ["id", "name", "name_translations", "price", "is_available"]


class VariantSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(required=False)
    name_translations = TranslationsField(required=False)

    class Meta:
        model = ProductVariant
        fields = ["id", "name", "name_translations", "price_delta", "is_default", "is_available", "sort_order"]


class ProductTranslationSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=160)
    description = serializers.CharField(required=False, allow_blank=True)


class ProductSerializer(serializers.ModelSerializer):
    category = TenantPrimaryKeyRelatedField(queryset=Category.objects.all())
    category_name = serializers.CharField(source="category.name", read_only=True)
    translations = serializers.DictField(child=ProductTranslationSerializer(), required=False, write_only=True)
    variants = VariantSerializer(many=True, required=False)
    addon_ids = TenantPrimaryKeyRelatedField(queryset=Addon.objects.all(), many=True, required=False,
                                             source="addons")
    effective_price = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)

    class Meta:
        model = Product
        fields = ["id", "category", "category_name", "name", "description", "translations", "sku",
                  "shortcut_code", "price", "discount_percent", "effective_price", "image", "station",
                  "prep_minutes", "is_available", "is_active", "is_featured", "show_on_website", "show_on_qr",
                  "sort_order", "variants", "addon_ids", "created_at", "updated_at"]
        read_only_fields = ["created_at", "updated_at"]

    def validate_translations(self, value):
        if set(value) - set(dj_settings.SUPPORTED_LANGUAGES):
            raise serializers.ValidationError("Unsupported language.")
        return value

    def validate_image(self, f):
        validate_image_upload(f)
        return f

    def to_representation(self, obj):
        data = super().to_representation(obj)
        data["translations"] = {t.language: {"name": t.name, "description": t.description}
                                for t in obj.translations.all()}
        return data

    @transaction.atomic
    def save(self, **kwargs):
        translations = self.validated_data.pop("translations", None)
        variants = self.validated_data.pop("variants", None)
        obj = super().save(**kwargs)
        if translations is not None:
            obj.translations.all().delete()
            ProductTranslation.objects.bulk_create([
                ProductTranslation(product=obj, language=lang, name=t["name"], description=t.get("description", ""))
                for lang, t in translations.items()
            ])
        if variants is not None:
            keep = []
            for v in variants:
                vid = v.pop("id", None)
                if vid:
                    updated = ProductVariant.objects.filter(product=obj, id=vid).update(**v)
                    if updated:
                        keep.append(vid)
                        continue
                keep.append(ProductVariant.objects.create(product=obj, **v).id)
            # Variants referenced by past orders are protected; mark them unavailable instead.
            for variant in obj.variants.exclude(id__in=keep):
                if variant.orderitem_set.exists():
                    variant.is_available = False
                    variant.save(update_fields=["is_available"])
                else:
                    variant.delete()
        return obj


class MenuProductSerializer(serializers.ModelSerializer):
    """Localized, read-only product projection for POS, QR and website menus."""

    name = serializers.SerializerMethodField()
    description = serializers.SerializerMethodField()
    variants = serializers.SerializerMethodField()
    addons = serializers.SerializerMethodField()
    effective_price = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)

    class Meta:
        model = Product
        fields = ["id", "category", "name", "description", "price", "discount_percent", "effective_price", "image",
                  "station", "prep_minutes", "is_available", "is_featured", "shortcut_code", "variants", "addons"]

    def _lang(self):
        return self.context.get("lang", "en")

    def _tr(self, obj):
        for t in obj.translations.all():
            if t.language == self._lang():
                return t
        return None

    def get_name(self, obj):
        t = self._tr(obj)
        return t.name if t else obj.name

    def get_description(self, obj):
        t = self._tr(obj)
        return t.description if t and t.description else obj.description

    def get_variants(self, obj):
        return [{"id": v.id, "name": pick(v.name_translations, self._lang(), v.name), "price_delta": str(v.price_delta),
                 "is_default": v.is_default} for v in obj.variants.all() if v.is_available]

    def get_addons(self, obj):
        return [{"id": a.id, "name": pick(a.name_translations, self._lang(), a.name), "price": str(a.price)}
                for a in obj.addons.all() if a.is_available]


class MenuCategorySerializer(serializers.ModelSerializer):
    name = serializers.SerializerMethodField()

    class Meta:
        model = Category
        fields = ["id", "name", "icon", "image", "sort_order"]

    def get_name(self, obj):
        lang = self.context.get("lang", "en")
        for t in obj.translations.all():
            if t.language == lang:
                return t.name
        return obj.name
