# Agent Orders & Submissions API (`/api/v1`)

Machine-to-machine REST API for external agents to look up customers/products/shipping, create and manage sales orders and quotes, and execute every workflow submission step.

## Authentication

All `/api/v1/*` endpoints require a static server-configured API key stored in `SALES_AGENT_API_KEY`:

- `Authorization: Bearer <SALES_AGENT_API_KEY>` (recommended)
- or `X-API-Key: <SALES_AGENT_API_KEY>`

Keys are verified in constant time. Missing or invalid keys return `401 Unauthorized`. If `SALES_AGENT_API_KEY` or the Supabase admin client is not configured on the server, endpoints return `503 Service Unavailable`.

Authenticated API requests operate with **superadmin-level workflow authority** across all order actions.

## Required Requestor Identity

All **write and submission endpoints** (`POST /api/v1/orders`, `PATCH /api/v1/orders/:id`, `DELETE /api/v1/orders/:id`, and `POST /api/v1/orders/:id/submissions`) require the requestor's identity:

- `email_address` (valid email, max 250 chars)
- `profile_name` (non-empty string, max 160 chars)

You may supply them in any of these formats (first match wins):

1. Nested in JSON body: `{ "requestor": { "email_address": "...", "profile_name": "..." } }`
2. Top-level in JSON body: `{ "email_address": "...", "profile_name": "..." }`
3. HTTP headers (handy for `DELETE`):
   - `X-Requestor-Email: ...`
   - `X-Requestor-Name: ...`

Read-only `GET` lookup endpoints and `POST /api/v1/products/stock` only require the API key.

**How requestor identity is stored:**
- If `email_address` matches an existing row in `public.profiles` (case-insensitive), `orders.created_by` is linked to that user's `id` and their role is attached to audit events.
- `orders.requestor_email` and `orders.requestor_name` are **always** persisted on API-created orders so unregistered requestors appear cleanly in the Admin UI, receive `Quote Ready` emails, and appear in order history.
- Every history log entry records `actor_name = profile_name`, `actor_email = email_address`, and `metadata.viaAgentApi = true`.

## Error Response Format

Errors return JSON with `ok: false`:

```json
{
  "ok": false,
  "error": "Human-readable message",
  "fieldErrors": {
    "email_address": "Optional per-field validation detail"
  }
}
```

## Endpoints Overview

| Method | Path | Auth | Requestor Required | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/customers` | API key | No | Lookup by `id`, `username`, `email`, or search `q` (`limit` up to 50) |
| `GET` | `/api/v1/products` | API key | No | Exact lookup by `skus=A,B` or search `q` (`limit` up to 50) |
| `GET` | `/api/v1/products/suggestions` | API key | No | Top/recent store-wide or customer-ordered products (`limit` up to 50) |
| `POST` | `/api/v1/products/stock` | API key | No | Live Maropost stock lookup for `{ "skus": [...] }` (max 200) |
| `GET` | `/api/v1/shipping-options` | API key | No | List active shipping options, pricing tiers, and default option |
| `GET` | `/api/v1/orders` | API key | No | List/filter orders (`q`, `status`, `customer_id`, `requestor_email`, `order_number`, `maropost_order_id`, `include_cancelled`, `limit`, `offset`) |
| `POST` | `/api/v1/orders` | API key | **Yes** | Create order/quote with smart auto-fill, optional skip flags & `notify` |
| `GET` | `/api/v1/orders/:id` | API key | No | Get order by numeric `id` or `order_number` (e.g. `QO-000123`) |
| `PATCH` | `/api/v1/orders/:id` | API key | **Yes** | Partial or full order update (auto-syncs Maropost quotes when applicable) |
| `DELETE` | `/api/v1/orders/:id` | API key | **Yes** | Delete non-Maropost-managed order |
| `POST` | `/api/v1/orders/:id/submissions` | API key | **Yes** | Execute any workflow submission action on the order |

---

## Lookup Endpoints

### `GET /api/v1/customers`
Query parameters:
- `id` — numeric customer ID -> returns `{ ok: true, customer }` (`404` if missing)
- `username` — case-insensitive exact match -> returns `{ ok: true, customer }`
- `email` — case-insensitive exact match -> returns `{ ok: true, customer }`
- `q` + `limit` (default `10`, max `50`) — fuzzy search -> returns `{ ok: true, customers }`

### `GET /api/v1/products`
Query parameters:
- `skus` — comma-separated list (max `200`) -> exact active catalog lookup
- `q` + `limit` (default `20`, max `50`) — **hybrid product search** across `sku`, `model` (product name), and optional `search_keywords`

Hybrid search supports:
- **Multi-word out-of-order matching** (e.g., `nitrile black gloves` matches `"Black Nitrile Gloves 100PK"`)
- **English stemming** (`cleaners` ↔ `cleaner`, `gloves` ↔ `glove`)
- **AU/US spelling & cleaning/unit synonyms** (`microfiber` ↔ `microfibre`, `sanitizer` ↔ `sanitiser`, `garbage bag` ↔ `bin liner`, `vacuum bag` ↔ `vacbag`, `5 litre` ↔ `5l`, `35 cm` ↔ `35cm`, `5 pack` ↔ `5pk`)
- **Typo-tolerant fuzzy fallback** via Postgres `pg_trgm` (e.g., `disinfecant boronia` matches `"Disinfectant Boronia"`)
- **Weighted ranking**: exact SKU → SKU prefix → product name prefix → SKU substring → full-text/token match → fuzzy similarity

Returns `{ ok: true, products }`.

### `GET /api/v1/products/suggestions`
Returns top or most recently ordered products — either store-wide or for a selected customer (based on synced Maropost order history). Accepts both `snake_case` and `camelCase` query parameters.

Query parameters:
- `mode` — `top` (default, ranked by order count then total qty) or `recent` (ranked by most recent order date)
- `limit` — integer `1..50` (default `15`)
- `customer_id` / `customerId` — optional numeric customer ID (`404` if not found; also matches history rows by that customer's username)
- `customer_email` / `customerEmail` — optional customer email lookup (`404` if not found)
- `customer_username` / `customerUsername` — optional customer username (matches synced history even if not present in `customers`)
- `strict_customer` / `strictCustomer` — `true` / `1` returns an empty `products` array instead of falling back to store-wide top products when the customer has no order history (default `false`)
- `fallback` — `catalog` or `none` (default `none`); if no order history exists, falls back to active catalog items

Examples:

```bash
# Store-wide top 20 products
curl "https://your-app.example.com/api/v1/products/suggestions?mode=top&limit=20" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY"

# Products previously ordered by a specific customer (no store-wide fallback)
curl "https://your-app.example.com/api/v1/products/suggestions?customer_email=buyer@acme.com&mode=recent&strict_customer=true&limit=25" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY"
```

Returns:

```json
{
  "ok": true,
  "mode": "recent",
  "scope": "customer",
  "customer_has_history": true,
  "has_any_history": true,
  "customer": { "id": 77, "username": "acme_buyer", "email": "buyer@acme.com", "company": "Acme Pty Ltd" },
  "products": [
    {
      "id": 1,
      "sku": "77560",
      "model": "RapidClean Image 2Ply 400S Toilet Paper Roll X48 (77560)(SIG-4002TR)",
      "default_price": 59.19,
      "default_purchase_price": 32.5,
      "tax_free": false,
      "image_url": null,
      "order_count": 12,
      "total_qty": 48,
      "last_ordered_at": "2026-12-15T02:30:41.000Z",
      "last_unit_price": 59.19,
      "last_qty": 4
    }
  ]
}
```

### `POST /api/v1/products/stock`
Request: `{ "skus": ["SKU-1", "SKU-2"] }` (max `200`).
Returns `{ ok: true, ...stockResult }` from Maropost (`502` on upstream failure).

### `GET /api/v1/shipping-options`
Returns `{ ok: true, default_option, shipping_options }`.

---

## Orders CRUD

### `GET /api/v1/orders`
Query parameters:
- `q` — matches order number, Maropost order ID, billing/shipping company/name/email, PO#, requestor email/name
- `status` — exact status filter
- `customer_id` — numeric customer ID
- `requestor_email` — case-insensitive match
- `order_number` — case-insensitive match
- `maropost_order_id` — case-insensitive match
- `include_cancelled` — default `true` (`false`/`0` excludes `Cancelled`)
- `limit` — default `25`, max `100`
- `offset` — default `0`

Returns `{ ok: true, orders, total, limit, offset }`.

### `POST /api/v1/orders`
Supports **smart auto-fill with explicit overrides**:
- **Customer lookup:** pass `customer_id`, `customer_username`, or `customer_email` to auto-fill billing & shipping details (and optionally `shipping_address_id`). Any explicit `billing_*` or `shipping_*` field overrides the auto-filled value.
- **Catalog line items:** pass `{ "sku": "ABC-123", "qty": 2 }` to auto-fill `name`, `unit_price`, `buy_price`, `tax_free`, `image_url`, and `from_catalog: true`. Any explicit field on the line overrides the catalog default. Non-catalog SKUs are stored as requested items (`from_catalog: false`).
  - If `discount_amount` is provided without `discount_type` or `discount_percent`, `discount_type` defaults to `"amount"`.
- **Shipping:** defaults to the active default shipping option and tier cost unless `shipping_option` / `shipping_cost` are explicitly supplied.
- **Skip flags:**
  - Default (`skip_review: false`, `skip_customer_confirmation: false`) -> creates as `For Review` (emails review team unless `notify: false`).
  - `skip_review: true` -> creates directly as `Quote Ready` (no review email).
  - `skip_customer_confirmation: true` -> auto-implies `skip_review: true` and creates directly as `Quote Approved` (no review email).
  - Both skip flags are rejected with `400` if any line SKU is not an active catalog product.
- **Notifications:** `notify` defaults to `true`; pass `notify: false` to suppress the `For Review` email.

Example:

```bash
curl -X POST "https://your-app.example.com/api/v1/orders" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "requestor": {
      "email_address": "alex@company.com",
      "profile_name": "Alex Agent"
    },
    "customer_email": "buyer@acme.com",
    "order_type": "Quote",
    "purchase_order_number": "PO-1042",
    "skip_review": false,
    "skip_customer_confirmation": false,
    "notify": true,
    "lines": [
      { "sku": "CLEAN-5L", "qty": 4 },
      { "sku": "MOP-PRO", "qty": 2, "discount_percent": 10 }
    ]
  }'
```

Returns `201 Created`:

```json
{
  "ok": true,
  "order": { "id": 101, "order_number": "QO-000101", "status": "For Review", "..." : "..." },
  "lines": [ "..." ],
  "notification": { "attempted": true, "sent": true, "recipients": ["..."], "warning": null }
}
```

### `GET /api/v1/orders/:id`
`:id` accepts either numeric `id` (`101`) or `order_number` (`QO-000101`).
Add `?include_history=false` to omit `history`.

Returns `{ ok: true, order, lines, child_backorders, unresolved_requested_skus, history, quote_approvals, quote_send_logs }`.

### `PATCH /api/v1/orders/:id`
Updates existing fields (preserving unspecified fields and lines).
- Pass `lines` to replace/update the line set (existing line `id`s are updated in place; omitted existing line `id`s are deleted; lines without `id` are inserted).
- Blocked (`403`) for Maropost-managed orders or locally `Cancelled` orders.
- Automatically syncs Maropost Quotes (`update_in_place` or `replace_quote`) when applicable.

Returns `{ ok: true, order, lines, diff, maropost_result }`.

### `DELETE /api/v1/orders/:id`
Deletes a local non-Maropost-managed order. Supply requestor via JSON body or `X-Requestor-Email` / `X-Requestor-Name` headers.

```bash
curl -X DELETE "https://your-app.example.com/api/v1/orders/QO-000101" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  -H "X-Requestor-Email: alex@company.com" \
  -H "X-Requestor-Name: Alex Agent"
```

---

## Workflow Submissions (`POST /api/v1/orders/:id/submissions`)

All actions require `action`, `email_address`, and `profile_name`.

| `action` | Extra Fields | Description |
| --- | --- | --- |
| `start_review` | — | `For Review` -> `Under Review` (idempotent if already `Under Review`) |
| `mark_quote_ready` | `notify?: boolean` | `For Review` / `Under Review` -> `Quote Ready` (blocks unresolved SKUs; emails requestor unless `notify: false`) |
| `submit_for_review` | `notify?: boolean` | Re-submits quote/order to `For Review`, revokes open approval links |
| `send_quote` | `to?: string \| string[]`, `cc?: string \| string[]`, `subject?: string`, `personal_message?: string`, `include_backorders?: boolean`, `expiry_days?: number`, `brochure_selections?: Array<number \| { brochure_id, force_link? }>` | Sends quote email with customer approval link (`to` defaults to `billing_email`); returns `quote.approval_url` |
| `mark_quote_approved` | `purchase_order_number?: string`, `approval_note?: string` | Marks quote as `Quote Approved` (blocks unresolved SKUs; revokes open approval links) |
| `preview_maropost` | — | Returns live Maropost stock/backorder split preview |
| `push_maropost` | `hold_whole_order?: boolean`, `ignore_backorder_line_ids?: number[]` | Creates/splits order in Maropost or holds locally as `Backorder` |
| `convert_quote_to_new` | — | Converts a synced Maropost Quote to `New` |
| `sync_from_maropost` | — | Pulls latest status & lines from Maropost |
| `cancel` | `reason?: string` | Cancels local or Maropost-synced quote and revokes open approval links |
| `reopen` | `notify?: boolean` | Reopens a locally `Cancelled` order to `For Review` |
| `override_status` | `target_status: string`, `reason: string` (3–1000 chars) | Overrides local status to another local workflow status |
| `add_note` | `note: string` (1–2000 chars) | Appends a note entry to `order_history_logs` |

Example (`send_quote`):

```bash
curl -X POST "https://your-app.example.com/api/v1/orders/QO-000101/submissions" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "send_quote",
    "email_address": "alex@company.com",
    "profile_name": "Alex Agent",
    "personal_message": "Please let us know if you have any questions."
  }'
```

## Setup Checklist

1. Set `SALES_AGENT_API_KEY` in `.env` (local dev) and Cloudflare Worker secrets (`wrangler secret put SALES_AGENT_API_KEY` or dashboard).
2. Ensure `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) is configured so the API can access Supabase as admin.
3. Database migration `supabase/migrations/20261220000001_add_requestor_fields_to_orders.sql` must be applied (adds `orders.requestor_email` and `orders.requestor_name`).
