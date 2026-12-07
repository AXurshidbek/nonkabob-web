from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer

from .broadcast import restaurant_group, session_group


class StaffConsumer(AsyncJsonWebsocketConsumer):
    """Order/kitchen events for authenticated staff of one restaurant."""

    async def connect(self):
        user = self.scope.get("user")
        if not user or not user.is_authenticated:
            await self.close(code=4401)
            return
        restaurant_id = await self._resolve(user, self.scope["query"].get("restaurant"))
        if restaurant_id is None:
            await self.close(code=4403)
            return
        self.group = restaurant_group(restaurant_id)
        await self.channel_layer.group_add(self.group, self.channel_name)
        await self.accept()

    @database_sync_to_async
    def _resolve(self, user, slug):
        from apps.accounts.models import Employee
        from apps.core.access import has_permission

        qs = Employee.objects.select_related("restaurant").filter(user=user, is_active=True)
        if slug:
            qs = qs.filter(restaurant__slug=slug)
        employee = qs.first()
        if employee is None:
            return None
        if not any(has_permission(employee, m, "read") for m in ("orders", "kitchen", "pos")):
            return None
        return employee.restaurant_id

    async def disconnect(self, code):
        if hasattr(self, "group"):
            await self.channel_layer.group_discard(self.group, self.channel_name)

    async def domain_event(self, message):
        await self.send_json({"event": message["event"], "payload": message["payload"]})


class GuestConsumer(AsyncJsonWebsocketConsumer):
    """Order-status events for QR guests of one open table session."""

    async def connect(self):
        token = self.scope["url_route"]["kwargs"]["qr_token"]
        guest_token = self.scope["query"].get("guest")
        session_id = await self._resolve(token, guest_token)
        if session_id is None:
            await self.close(code=4403)
            return
        self.group = session_group(session_id)
        await self.channel_layer.group_add(self.group, self.channel_name)
        await self.accept()

    @database_sync_to_async
    def _resolve(self, token, guest_token):
        from apps.tables.services import resolve_guest

        try:
            _, session, _ = resolve_guest(token, guest_token)
        except Exception:
            return None
        return session.id

    async def disconnect(self, code):
        if hasattr(self, "group"):
            await self.channel_layer.group_discard(self.group, self.channel_name)

    async def domain_event(self, message):
        await self.send_json({"event": message["event"], "payload": message["payload"]})
