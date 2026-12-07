# Caravan RMS

A restaurant management platform with five interfaces on one API:

| Interface | Route | Who uses it |
|---|---|---|
| Public website | `/` (`/menu`, `/cart`, `/checkout`, `/order/:id`, `/about`, `/gallery`, `/contact`) | Guests ordering pickup or delivery |
| Admin dashboard | `/admin/*` | Owners, managers, accountants |
| POS terminal | `/pos` | Cashiers and waiters |
| Kitchen display (KDS) | `/kds` | Kitchen staff |
| QR table ordering | `/qr/:token` | Guests seated at a table |

- **Backend:** Django 5, DRF, Channels, Celery, drf-spectacular, pytest.
- **Frontend:** React, TypeScript, Vite, Tailwind v4, TanStack Query, Zustand, React Router, i18next (uz / ru / en).

## Quick start (development)

```bash
# Backend
cd backend
python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
cp .env.example .env                       # then edit; .env is git-ignored
.venv/bin/python manage.py migrate
.venv/bin/python manage.py seed_demo --with-orders   # prints generated passwords once
.venv/bin/daphne -b 127.0.0.1 -p 8000 config.asgi:application   # HTTP + WebSockets

# Frontend (second terminal)
cd frontend
cp .env.example .env
npm install
npm run dev                                # http://localhost:5173
```

`seed_demo --password <pw>` sets one known password for every demo user. Without it, a random password is generated and printed once.

The demo users are owner, manager, cashier, waiter, chef, kitchen, courier and accountant.

## Configuration

All configuration comes from environment variables. The backend reads `backend/.env`.

| Variable | Default | Notes |
|---|---|---|
| `DJANGO_DEBUG` | `false` | |
| `DJANGO_SECRET_KEY` | — | **Required** when `DJANGO_DEBUG` is false. A dev-only key is used in debug mode and under pytest. |
| `DJANGO_ALLOWED_HOSTS` | `localhost,127.0.0.1` | Also used by the WebSocket origin check. |
| `DATABASE_URL` | SQLite file | **PostgreSQL is required in production**, e.g. `postgres://user:pass@host:5432/rms`. |
| `REDIS_URL` | unset | Enables Redis for the Channels layer, cache and Celery. Without it, in-process fallbacks run: realtime works for one process only and Celery tasks run eagerly. |
| `PUBLIC_APP_URL` | `http://localhost:5173` | Base URL encoded into table QR codes. |
| `CORS_ALLOWED_ORIGINS`, `DJANGO_CSRF_TRUSTED_ORIGINS` | | |
| `MEDIA_ROOT`, `DJANGO_TIME_ZONE` (`Asia/Tashkent`), `DB_CONN_MAX_AGE` | | |
| `VITE_BACKEND_URL` (frontend) | `http://127.0.0.1:8000` | Target of the dev proxy for `/api`, `/media` and `/ws`. |
| `VITE_DEFAULT_RESTAURANT` (frontend) | `caravan-kitchen` | Restaurant shown on `/` when the host is not a verified custom domain. |

In production, run Celery worker and beat alongside the app:

```bash
celery -A config worker -l info
celery -A config beat -l info
```

Beat runs two jobs: the low-stock scan and expiry of idle table sessions.

## Architecture notes

### Tenancy

All tenants share one schema. Every tenant-owned row carries `restaurant`. The active restaurant is resolved on the server from the user's `Employee` membership. The optional `X-Restaurant: <slug>` header is checked against that membership. Client-supplied foreign keys are validated against the tenant (`TenantPrimaryKeyRelatedField`).

### Permissions

Access is evaluated in this order:

1. The module must be enabled for the restaurant.
2. The user's roles grant permissions (Read, Create, Update or Delete on a module).
3. Per-user overrides then allow or deny on top of the roles.

The backend enforces this on every view through `ModulePermission`. The UI only mirrors it. The Owner role has every permission implicitly. Non-owners cannot grant permissions they do not hold, and the last owner cannot be removed.

### Prices and totals

All prices and totals are computed on the server (`apps/orders/pricing.py`). Client prices are ignored.

### Payments

- Payments and refunds require an `Idempotency-Key` header.
- Cash payments require an open cashier shift.
- Bills can be split equally or by items.

### Kitchen and stock

- Kitchen tickets are created per station, and the order's status is derived from them.
- Stock is consumed by recipe when an order is confirmed, and the consumption is reversed if the order is cancelled.

### QR ordering

- Table QR tokens can be revoked and regenerated.
- Guest tokens are stored hashed and are valid only while the table session is open.
- QR orders wait for staff approval unless `qr_auto_accept` is on.
- QR order endpoints are rate-limited.

### Realtime

- Staff clients connect to `/ws/staff/?token=…`.
- Guests connect to `/ws/qr/<token>/?guest=…`.
- Events are published after the database transaction commits.

### Languages

Staff and guest language preferences are stored separately (`rms-staff-lang` and `rms-guest-lang`).

## API

- OpenAPI schema: `/api/schema/`
- Swagger UI: `/api/docs/`
- All endpoints live under `/api/v1/`.

| Area | Endpoints |
|---|---|
| Auth | `auth/login`, `auth/refresh`, `auth/logout`, `auth/me` |
| Menu | `menu/categories`, `menu/products` (`availability`, `menu`), `menu/addons` |
| Tables | `tables/areas`, `tables/tables` (`status`, `regenerate-qr`, `revoke-qr`, `qr.png`, `open-session`, `transfer`, `merge`, `close-session`), `reservations` |
| Orders | `orders` (`add-items`, `edit`, `send`, `hold`, `approve`, `complete`, `discount`, `cancel`), `deliveries` (`assign`, `status`, `couriers`), `customers` |
| Kitchen | `kitchen/board`, `kitchen/orders/<id>/advance` |
| POS | `pos/sessions/<id>`, `pos/shifts` (`current`, `open`, `close`, `cash`, `summary`, `transactions`) |
| Finance | `finance/bills` (`pay`, `split-equal`, `split-items`, `items`, `invoice`, `receipt`, `print`), `finance/payments` (`refund`), `finance/invoices`, `finance/payment-methods`, `finance/cash-accounts` |
| Inventory | `inventory/warehouses`, `inventory/ingredients`, `inventory/stock` (`adjust`, `transfer`, `low`, `expiring`), `inventory/movements`, `inventory/recipes`, `inventory/suppliers`, `inventory/purchases` (`receive`, `mark-ordered`, `cancel`) |
| Staff | `staff/roles` (`permissions`), `staff/employees` (`activate`, `deactivate`, `overrides`), `staff/permission-catalog` |
| Reports | `reports/dashboard`, `reports/sales`, `reports/products`, `reports/payments`, `reports/inventory`, `reports/employees` |
| Settings | `settings/restaurant`, `settings/general`, `settings/modules`, `settings/branches`, `settings/domains`, `settings/audit-logs`, `website/gallery`, `notifications` |
| Public | `public/resolve-domain`, `public/r/<slug>/` (`menu`, `orders`, `orders/<uuid>`), `public/qr/<token>/` (`join`, `menu`, `orders`, `bill`, `call`) |

## Checks

```bash
cd backend && .venv/bin/python -m pytest -q && .venv/bin/python -m ruff check .
cd frontend && npx tsc -b --noEmit && npm run lint && npm run build
```

## Not included / needs configuration

- **Printers.** Receipts print through the browser via `BrowserPrintAdapter`. Direct ESC/POS or network printers need a new `PrintAdapter` implementation and device settings.
- **Online payment providers** (Payme, Click). They are seeded as payment methods that are recorded manually. No provider API integration exists, and one would need merchant credentials.
- **Custom domain verification.** Domains can be added, but nothing sets `is_verified` automatically. A DNS check job still has to be written.
- **PostgreSQL row-level security** is not enabled. Tenant isolation is enforced in the application layer and covered by tests.
- **Email and SMS notifications** are not configured. Notifications are only shown inside the app.
