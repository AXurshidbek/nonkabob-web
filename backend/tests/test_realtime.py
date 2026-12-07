import pytest
from asgiref.sync import async_to_sync
from channels.testing import WebsocketCommunicator
from rest_framework_simplejwt.tokens import AccessToken

from config.asgi import application

pytestmark = pytest.mark.django_db(transaction=True)
HEADERS = [(b"host", b"localhost"), (b"origin", b"http://localhost:5173")]


async def _staff_flow(token: str, create_order):
    comm = WebsocketCommunicator(application, f"/ws/staff/?token={token}", headers=HEADERS)
    connected, _ = await comm.connect()
    assert connected
    await create_order()
    message = await comm.receive_json_from(timeout=5)
    await comm.disconnect()
    return message


def test_staff_socket_receives_new_orders(world):
    from channels.db import database_sync_to_async

    from apps.orders import services
    from apps.orders.pricing import ItemInput

    token = str(AccessToken.for_user(world.staff["chef"].user))

    @database_sync_to_async
    def create_order():
        services.create_order(world.restaurant, order_type="takeaway", customer=services.CustomerInput("A"),
                              items=[ItemInput(world.samsa.id, 1)])

    message = async_to_sync(_staff_flow)(token, create_order)
    assert message["event"] == "order.created"
    assert message["payload"]["order_type"] == "takeaway"


async def _connect(path):
    comm = WebsocketCommunicator(application, path, headers=HEADERS)
    connected, code = await comm.connect()
    await comm.disconnect()
    return connected, code


def test_socket_rejects_anonymous_and_bad_guest_tokens(world):
    connected, _ = async_to_sync(_connect)("/ws/staff/")
    assert not connected
    connected, _ = async_to_sync(_connect)(f"/ws/qr/{world.qr.token}/?guest=forged")
    assert not connected


async def _connect_from(origin: bytes, token: str):
    comm = WebsocketCommunicator(application, f"/ws/staff/?token={token}",
                                 headers=[(b"host", b"api.example.test"), (b"origin", origin)])
    connected, _ = await comm.connect()
    await comm.disconnect()
    return connected


def test_staff_socket_origin_allowlist(world):
    token = str(AccessToken.for_user(world.staff["chef"].user))
    # The configured frontend origin (CORS_ALLOWED_ORIGINS) may connect; unknown sites may not.
    assert async_to_sync(_connect_from)(b"http://localhost:5173", token)
    assert not async_to_sync(_connect_from)(b"https://evil.example", token)
