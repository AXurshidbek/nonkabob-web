from django.db.models.fields.files import FieldFile
from django.forms.models import model_to_dict

from .models import AuditLog


def _client_ip(request) -> str | None:
    if request is None:
        return None
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR")


def record(*, restaurant, action: str, entity=None, entity_type: str = "", entity_id: str = "",
           user=None, request=None, summary: str = "", changes: dict | None = None) -> AuditLog:
    if entity is not None:
        entity_type = entity_type or entity.__class__.__name__
        entity_id = entity_id or str(entity.pk)
    if user is None and request is not None and getattr(request, "user", None) and request.user.is_authenticated:
        user = request.user
    return AuditLog.objects.create(
        restaurant=restaurant,
        user=user,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        summary=summary[:255],
        changes=changes or {},
        ip_address=_client_ip(request),
    )


def snapshot(instance, fields: list[str] | None = None) -> dict:
    data = model_to_dict(instance, fields=fields)
    # File fields are recorded by name only; touching `.url` on an empty file raises ValueError.
    return {k: (v.name or None) if isinstance(v, FieldFile)
            else (str(v) if v is not None and not isinstance(v, (int, bool, str, list, dict)) else v)
            for k, v in data.items()}


def diff(before: dict, after: dict) -> dict:
    return {k: [before.get(k), after.get(k)] for k in after if before.get(k) != after.get(k)}
