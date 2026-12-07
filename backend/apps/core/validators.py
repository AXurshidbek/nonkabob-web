from django.conf import settings
from django.core.exceptions import ValidationError
from PIL import Image

ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP"}


def validate_image_upload(f) -> None:
    """Rejects oversized or non-image uploads by inspecting the actual bytes."""
    if f.size > settings.MAX_IMAGE_UPLOAD_BYTES:
        raise ValidationError(f"Image exceeds {settings.MAX_IMAGE_UPLOAD_BYTES // (1024 * 1024)} MB.")
    try:
        pos = f.tell()
        with Image.open(f) as img:
            fmt = img.format
            img.verify()
        f.seek(pos)
    except Exception as exc:
        raise ValidationError("Uploaded file is not a valid image.") from exc
    if fmt not in ALLOWED_IMAGE_FORMATS:
        raise ValidationError("Only JPEG, PNG and WEBP images are allowed.")
