"""Uniform API error envelope: {"error": {"code", "message", "details"}}."""
from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.core.exceptions import ValidationError as DjangoValidationError
from django.http import Http404
from rest_framework import exceptions, status
from rest_framework.response import Response
from rest_framework.views import exception_handler


class BusinessRuleError(exceptions.APIException):
    """Raised by service-layer code when a domain rule rejects an operation."""

    status_code = status.HTTP_409_CONFLICT
    default_code = "business_rule"
    default_detail = "Operation not allowed."

    def __init__(self, message: str, code: str | None = None, details: dict | None = None):
        super().__init__(detail=message, code=code or self.default_code)
        self.error_code = code or self.default_code
        self.details = details or {}


def api_exception_handler(exc, context):
    if isinstance(exc, DjangoValidationError):
        exc = exceptions.ValidationError(
            exc.message_dict if hasattr(exc, "message_dict") else exc.messages
        )
    elif isinstance(exc, Http404):
        exc = exceptions.NotFound()
    elif isinstance(exc, DjangoPermissionDenied):
        exc = exceptions.PermissionDenied()

    response = exception_handler(exc, context)
    if response is None:
        return None

    if isinstance(exc, BusinessRuleError):
        payload = {"code": exc.error_code, "message": str(exc.detail), "details": exc.details}
    elif isinstance(exc, exceptions.ValidationError):
        payload = {"code": "validation_error", "message": "Invalid input.", "details": response.data}
    else:
        detail = response.data.get("detail", "") if isinstance(response.data, dict) else response.data
        code = getattr(detail, "code", None) or getattr(exc, "default_code", "error")
        payload = {"code": code, "message": str(detail), "details": {}}
    return Response({"error": payload}, status=response.status_code, headers=response.headers)
