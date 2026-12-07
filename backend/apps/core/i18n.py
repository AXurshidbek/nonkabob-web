from django.conf import settings


def pick(translations: dict | None, lang: str, fallback: str = "") -> str:
    if not translations:
        return fallback
    for code in (lang, "en", "uz", "ru"):
        if translations.get(code):
            return translations[code]
    return fallback


def request_language(request) -> str:
    lang = (request.query_params.get("lang") if hasattr(request, "query_params") else None) or ""
    if not lang:
        header = request.headers.get("Accept-Language", "")
        lang = header.split(",")[0].split("-")[0].strip().lower()
    return lang if lang in settings.SUPPORTED_LANGUAGES else "en"
