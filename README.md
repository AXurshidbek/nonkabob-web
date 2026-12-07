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
| `GS_BUCKET_NAME` | unset | Stores uploads in Google Cloud Storage. Required on Cloud Run. |
| `CELERY_TASK_ALWAYS_EAGER` | on unless a Redis/AMQP broker is set | Set `true` when no Celery worker runs, e.g. on Cloud Run. |
| `WEBSOCKET_ALLOWED_ORIGINS` | — | Extra WebSocket origins. `ALLOWED_HOSTS` and `CORS_ALLOWED_ORIGINS` are already allowed. |
| `SECURE_SSL_REDIRECT`, `SECURE_HSTS_SECONDS` | off | HTTPS hardening; enable once the domain is HTTPS-only. |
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

## Deploying the backend to Google Cloud Run

`backend/Dockerfile` builds a single image. The command passed to the container selects its role (see `backend/docker-entrypoint.sh`):

| Role | What it runs | Use on Cloud Run as |
|---|---|---|
| `web` (default) | daphne on `$PORT`: HTTP API, WebSockets, static files | Service |
| `migrate` | `manage.py migrate` | Job, run on every release |
| `scheduled-tasks` | Low-stock scan and idle table-session expiry, once | Job, triggered by Cloud Scheduler |
| `manage <args>` | Any management command, e.g. `create_restaurant` | Job, run once |
| `worker`, `beat` | Celery | Only if you run a Celery worker elsewhere; not needed on Cloud Run |

### What Cloud Run needs from the environment

- **Cloud SQL for PostgreSQL**, connected through the Cloud SQL socket.
- **A Cloud Storage bucket** for uploaded images. The container's disk is wiped on every restart, so set `GS_BUCKET_NAME`. Images are served as public object URLs, so the bucket needs public read access.
- **Memorystore for Redis** (recommended). Without it, each Cloud Run instance has its own in-memory channel layer. Live updates would then only reach clients connected to the same instance, which works reliably only with `--max-instances 1`.
- **`CELERY_TASK_ALWAYS_EAGER=true`.** Cloud Run runs no Celery worker, so background tasks run inside the request. The periodic tasks run from the `scheduled-tasks` job.

### Commands

```bash
PROJECT=your-project-id
REGION=europe-west1
IMAGE=$REGION-docker.pkg.dev/$PROJECT/rms/backend:$(git rev-parse --short HEAD)
SQL_INSTANCE=$PROJECT:$REGION:rms-db
BUCKET=$PROJECT-rms-media
SA=rms-backend@$PROJECT.iam.gserviceaccount.com

# 1. One-time setup
gcloud services enable run.googleapis.com sqladmin.googleapis.com artifactregistry.googleapis.com \
  cloudbuild.googleapis.com secretmanager.googleapis.com cloudscheduler.googleapis.com redis.googleapis.com
gcloud artifacts repositories create rms --repository-format=docker --location=$REGION
gcloud iam service-accounts create rms-backend
gcloud projects add-iam-policy-binding $PROJECT --member=serviceAccount:$SA --role=roles/cloudsql.client
gcloud projects add-iam-policy-binding $PROJECT --member=serviceAccount:$SA --role=roles/secretmanager.secretAccessor
gcloud projects add-iam-policy-binding $PROJECT --member=serviceAccount:$SA --role=roles/run.invoker

gcloud sql instances create rms-db --database-version=POSTGRES_16 --region=$REGION --tier=db-g1-small
gcloud sql databases create rms --instance=rms-db
gcloud sql users create rms --instance=rms-db --password='<db-password>'

gcloud storage buckets create gs://$BUCKET --location=$REGION --uniform-bucket-level-access
gcloud storage buckets add-iam-policy-binding gs://$BUCKET --member=allUsers --role=roles/storage.objectViewer
gcloud storage buckets add-iam-policy-binding gs://$BUCKET --member=serviceAccount:$SA --role=roles/storage.objectAdmin

# Secrets. The database URL uses the Cloud SQL unix socket; the socket path is percent-encoded as the host.
python -c "import secrets; print(secrets.token_urlsafe(50))" | gcloud secrets create django-secret-key --data-file=-
printf 'postgres://rms:<db-password>@%%2Fcloudsql%%2F%s/rms' "$SQL_INSTANCE" | gcloud secrets create database-url --data-file=-

# 2. Build the image (run from the repository root)
gcloud builds submit backend --tag $IMAGE
```

Create `cloudrun.env.yaml`. It holds no secrets; secrets come from Secret Manager:

```yaml
DJANGO_DEBUG: "false"
DJANGO_ALLOWED_HOSTS: "rms-backend-xxxxx.a.run.app,api.example.com"   # Cloud Run URL host (+ custom domain)
DJANGO_CSRF_TRUSTED_ORIGINS: "https://rms-backend-xxxxx.a.run.app"
CORS_ALLOWED_ORIGINS: "https://your-frontend.example.com"             # also allowed to open WebSockets
PUBLIC_APP_URL: "https://your-frontend.example.com"                   # printed into table QR codes
GS_BUCKET_NAME: "your-project-id-rms-media"
CELERY_TASK_ALWAYS_EAGER: "true"
# REDIS_URL: "redis://10.0.0.3:6379/0"                                # Memorystore private IP
```

The Cloud Run URL only exists after the first deploy. Deploy once, put the host into `DJANGO_ALLOWED_HOSTS`, and deploy again.

```bash
COMMON="--region=$REGION --service-account=$SA --set-cloudsql-instances=$SQL_INSTANCE \
  --set-secrets=DJANGO_SECRET_KEY=django-secret-key:latest,DATABASE_URL=database-url:latest \
  --env-vars-file=cloudrun.env.yaml"

# 3. Migrations: create once, then run on every release after updating the image
gcloud run jobs create rms-migrate --image=$IMAGE --args=migrate $COMMON
gcloud run jobs update rms-migrate --image=$IMAGE --region=$REGION && \
  gcloud run jobs execute rms-migrate --region=$REGION --wait

# 4. Web service. A 3600 s timeout keeps WebSockets open up to an hour; clients reconnect after that.
gcloud run deploy rms-backend --image=$IMAGE $COMMON --port=8080 --allow-unauthenticated \
  --timeout=3600 --session-affinity --cpu=1 --memory=512Mi --min-instances=1
#   With Memorystore, add: --network=default --subnet=default --vpc-egress=private-ranges-only

# 5. Periodic tasks every 15 minutes
gcloud run jobs create rms-scheduled --image=$IMAGE --args=scheduled-tasks $COMMON
gcloud scheduler jobs create http rms-scheduled --location=$REGION --schedule="*/15 * * * *" \
  --uri="https://run.googleapis.com/v2/projects/$PROJECT/locations/$REGION/jobs/rms-scheduled:run" \
  --http-method=POST --oauth-service-account-email=$SA

# 6. First restaurant and owner. The password is read from a secret, never from arguments.
printf '%s' '<owner-password>' | gcloud secrets create owner-password --data-file=-
gcloud run jobs create rms-create-restaurant --image=$IMAGE $COMMON \
  --update-secrets=OWNER_PASSWORD=owner-password:latest \
  --args="manage,create_restaurant,--name,My Restaurant,--slug,my-restaurant,--owner-username,owner"
gcloud run jobs execute rms-create-restaurant --region=$REGION --wait
```

Once the final domain is confirmed HTTPS-only, you can set `SECURE_SSL_REDIRECT=true` and `SECURE_HSTS_SECONDS` in the env file.

When you deploy a new image, update `rms-scheduled` the same way as `rms-migrate` (`gcloud run jobs update … --image=$IMAGE`).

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
