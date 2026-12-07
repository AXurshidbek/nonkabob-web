from rest_framework.throttling import AnonRateThrottle


class QROrderThrottle(AnonRateThrottle):
    scope = "qr_order"


class JoinThrottle(AnonRateThrottle):
    scope = "qr_order"
