# Agent Orders & Submissions API (`/api/v1`)

Machine-to-machine JSON REST API for external AI agents and integrations to search products and customers, inspect shipping options and live stock, create and manage sales orders and quotes, and execute every workflow submission step.

> Looking for a ready-to-paste prompt to connect an AI agent to this API? See [AGENT_ORDER_ASSISTANT_PROMPT.md](./AGENT_ORDER_ASSISTANT_PROMPT.md).

---

## Relationship to `/admin/orders/api/*`

Do **not** call `src/routes/admin/(protected)/orders/api/*` from an external agent:

- Those routes are protected by Supabase session cookies in `src/hooks.server.ts`; unauthenticated requests redirect `303` to `/admin/login`.
- Creating or editing orders in the Admin UI uses SvelteKit form actions (`src/routes/admin/(protected)/orders/new/+page.server.ts` and `[id]/+page.server.ts`), not JSON REST endpoints.
- External agents must use `/api/v1/*`, which authenticates with `SALES_AGENT_API_KEY` and accepts/returns JSON.

| Capability | Internal Admin UI | External Agent API (`/api/v1`) |
| --- | --- | --- |
| Product search (SKU / name) & batch SKU lookup | `GET/POST /admin/orders/api/products` | `GET /api/v1/products` |
| Product suggestions (store top / customer history) | `GET /admin/orders/api/products/suggestions` | `GET /api/v1/products/suggestions` |
| Live Maropost stock lookup | `POST /admin/orders/api/products/stock` | `POST /api/v1/products/stock` |
| Customer search & lookup | `GET /admin/orders/api/customers` | `GET /api/v1/customers` |
| Active shipping options & pricing tiers | Server page load | `GET /api/v1/shipping-options` |
| Create, list, read, update, delete orders | SvelteKit form actions | `GET/POST /api/v1/orders`, `GET/PATCH/DELETE /api/v1/orders/:id` |
| Workflow actions (review, send quote, Maropost push, cancel, reopen, notes) | `send-quote`, `maropost-order`, `history`, form actions | `POST /api/v1/orders/:id/submissions` |
| Maropost catalog management (`check-skus`, `refresh`, `create`, `brands`, `suppliers`, `emails`) | `POST/GET /admin/orders/api/*` | **Admin-UI-only** (not exposed on `/api/v1`) |

---

## Endpoints Overview

Base URL: `<SALES_API_BASE_URL>` (no trailing slash). All request/response bodies are JSON (`Content-Type: application/json`).

| Method | Path | API Key | Requestor Required | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/customers` | Required | No | Lookup by `id`, `username`, `email`, or search `q` (`limit` up to 50) |
| `GET` | `/api/v1/products` | Required | No | Batch exact lookup by `skus=A,B` (max 200) or hybrid search `q` (`limit` up to 50) |
| `GET` | `/api/v1/products/suggestions` | Required | No | Top or recent store-wide / customer-ordered products (`limit` up to 50) |
| `POST` | `/api/v1/products/stock` | Required | No | Live Maropost stock lookup for `{ "skus": [...] }` (max 200) |
| `GET` | `/api/v1/shipping-options` | Required | No | List active shipping options, pricing tiers, and default option |
| `GET` | `/api/v1/orders` | Required | No | List/filter orders (`q`, `status`, `customer_id`, `requestor_email`, `order_number`, `maropost_order_id`, `include_cancelled`, `limit`, `offset`) |
| `POST` | `/api/v1/orders` | Required | **Yes** | Create order/quote with smart auto-fill, skip flags, and optional `notify` |
| `GET` | `/api/v1/orders/:id` | Required | No | Get order by numeric `id` or `order_number` (e.g. `QO-000123`) |
| `PATCH` | `/api/v1/orders/:id` | Required | **Yes** | Partial/full order update (auto-syncs Maropost Quotes when applicable) |
| `DELETE` | `/api/v1/orders/:id` | Required | **Yes** | Delete a non-Maropost-managed order |
| `POST` | `/api/v1/orders/:id/submissions` | Required | **Yes** | Execute any of 13 workflow submission actions |

---

## Authentication

Every `/api/v1/*` endpoint requires the server-configured secret `SALES_AGENT_API_KEY`:

- `Authorization: Bearer <SALES_AGENT_API_KEY>` (recommended; checked first)
- or `X-API-Key: <SALES_AGENT_API_KEY>`

Keys are verified in constant time. Missing or invalid keys return `401 Unauthorized`. If `SALES_AGENT_API_KEY` or the server-side Supabase admin client is missing, endpoints return `503 Service Unavailable`.

Authenticated requests operate with **superadmin-level workflow authority** across all order actions. Treat this key as a high-privilege secret.

---

## Required Requestor Identity

All **write and submission endpoints** (`POST /api/v1/orders`, `PATCH /api/v1/orders/:id`, `DELETE /api/v1/orders/:id`, and `POST /api/v1/orders/:id/submissions`) require the human requestor's identity:

- `email_address` — valid email address, max `250` characters (stored lowercased)
- `profile_name` — non-empty string, max `160` characters

You may pass them in any of these places (precedence order, first match wins per field):

1. Nested in JSON body: `{ "requestor": { "email_address": "...", "profile_name": "..." } }`
2. Top-level in JSON body: `{ "email_address": "...", "profile_name": "..." }`
3. HTTP headers (convenient for `DELETE`):
   - `X-Requestor-Email: ...`
   - `X-Requestor-Name: ...`

Read-only `GET` endpoints and `POST /api/v1/products/stock` do **not** require requestor identity.

**How requestor identity is stored:**
- If `email_address` matches a row in `public.profiles` (case-insensitive), `orders.created_by` is linked to that user's `id` and their role is recorded on audit events.
- `orders.requestor_email` and `orders.requestor_name` are **always** persisted on API-created orders so unregistered requestors appear cleanly in the Admin UI, receive `Quote Ready` emails, and appear in order history.
- Every audit log entry records `actor_name = profile_name`, `actor_email = email_address`, and `metadata.viaAgentApi = true` (role defaults to `"agent"` if no matching profile exists).

---

## Error Format & Status Codes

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

| HTTP Status | Meaning |
| --- | --- |
| `400 Bad Request` | Invalid JSON body, missing/invalid requestor identity, validation failure (`fieldErrors`), unresolved requested SKUs on gated actions, invalid `target_status`/reason, or inactive/unknown `shipping_option` |
| `401 Unauthorized` | Missing or invalid `SALES_AGENT_API_KEY` |
| `403 Forbidden` | Order is Maropost-managed (read-only) or locally `Cancelled` (cannot `PATCH`; reopen first), or cannot override status on a Maropost-managed order |
| `404 Not Found` | Order, customer, or referenced resource not found |
| `409 Conflict` | Workflow action not valid for the order's current status (e.g., `start_review` when not `For Review`, `send_quote` when not in a sendable quote status, `mark_quote_approved` / `cancel` / `reopen` in disallowed state) |
| `500 Internal Server Error` | Unexpected database or server failure |
| `502 Bad Gateway` | Upstream Maropost or Microsoft Entra email failure |
| `503 Service Unavailable` | Missing server configuration (`SALES_AGENT_API_KEY`, Supabase admin client, or Entra email config on `send_quote`) |

---

## Order Lifecycle Flow

```mermaid
flowchart LR
    Lookup["Lookup: products, suggestions, stock, customers, shipping"] --> Create["POST /api/v1/orders"]
    Create -->|"default"| ForReview["For Review"]
    Create -->|"skip_review: true"| QuoteReady["Quote Ready"]
    Create -->|"skip_customer_confirmation: true"| QuoteApproved["Quote Approved"]
    ForReview -->|"start_review"| UnderReview["Under Review"]
    ForReview -->|"mark_quote_ready"| QuoteReady
    UnderReview -->|"mark_quote_ready"| QuoteReady
    QuoteReady -->|"send_quote"| QuoteSent["Quote Sent"]
    QuoteSent -->|"Customer approval link or mark_quote_approved"| QuoteApproved
    QuoteReady -->|"mark_quote_approved"| QuoteApproved
    QuoteSent -->|"Customer adjustment request"| QuoteAdj["Quote Adjustment"]
    QuoteAdj -->|"PATCH / send_quote / mark_quote_approved"| QuoteApproved
    QuoteApproved -->|"preview_maropost then push_maropost"| Push["Maropost Push"]
    Push -->|"Full / partial stock"| MPNew["New (Maropost)"]
    Push -->|"Zero stock / hold_whole_order"| Backorder["Backorder (Local)"]
    Backorder -->|"preview_maropost then push_maropost"| Push
    MPNew -->|"sync_from_maropost"| MPNew
    ForReview -->|"cancel"| Cancelled["Cancelled"]
    QuoteReady -->|"cancel"| Cancelled
    QuoteSent -->|"cancel"| Cancelled
    Cancelled -->|"reopen"| ForReview
```

> Synced Maropost Quotes (`Quote`, `Quote Sent`, `Quote Adjustment` with a `maropost_order_id`) can also be promoted directly via `convert_quote_to_new`.

---

## Product Search & Discovery Playbook (Agent-Focused)

Because an order-creation agent frequently translates messy SKU lists and natural-language product names into catalog lines, follow this sequence:

1. **Exact / Batch SKU Lookup First (`GET /api/v1/products?skus=...`)**
   - When the user supplies SKU codes, batch up to `200` comma-separated SKUs in one call.
   - Matches active catalog products only (`is_active = true`).
   - Implementation queries exact, `.toUpperCase()`, and `.toLowerCase()` variants for each SKU. If an unusual mixed-case SKU misses in `?skus=`, fall back to `?q=<sku>`.

2. **Hybrid Name / SKU Search (`GET /api/v1/products?q=...&limit=20`)**
   - Uses the Postgres RPC `search_active_products` (with automatic `ilike` fallback if the RPC errors).
   - Exact search behaviors implemented in `src/lib/orders/product-search.ts`:
     - **Out-of-order multi-word AND matching** up to **8 token groups** (e.g., `nitrile black gloves` matches `"Black Nitrile Gloves 100PK"`).
     - **Prefix-enabled English stemming** (`cleaners` ↔ `cleaner`, `gloves` ↔ `glove`).
     - **AU/US spelling normalization**: `microfiber`/`microfibre`, `sanitizer`/`sanitiser`, `odor`/`odour`, `mold`/`mould`, `color`/`colour`, `liter`/`litre`, `meter`/`metre`, `aluminum`/`aluminium`.
     - **Cleaning & packaging synonyms**:
       - `bin` / `garbage` / `trash` / `rubbish` + `liner` / `bag`
       - `toilet paper` / `toilet tissue` / `toilet roll`
       - `paper towel` / `hand towel`
       - `vacuum bag` / `vac bag` / `vacbag`
       - `dish soap` / `dish liquid` / `dishwash` / `detergent`
       - `bleach` ↔ `chlorine`, `degreaser` ↔ `degreasing`, `polisher` ↔ `buffer` ↔ `burnisher`, `squeegee` ↔ `wiper`, `cloth` ↔ `wipe` ↔ `rag`, `broom` ↔ `sweeper`, `pack` ↔ `pk` ↔ `pkt`, `carton` ↔ `ctn`, `hose` ↔ `tube`, `cable` ↔ `cord` ↔ `lead` ↔ `powercord`, `paper` ↔ `tissue`, `glove` ↔ `gloves`, `disinfectant` ↔ `disinfect`
     - **Spaced numeric unit normalization**: `5 litre` ↔ `5l`, `35 cm` ↔ `35cm`, `5 pack` ↔ `5pk` (also supports `ml`, `mm`, `m`, `kg`, `g`, `pkt`).
     - **Typo-tolerant fuzzy fallback** via Postgres `pg_trgm` (e.g., `disinfecant boronia` matches `"Disinfectant Boronia"`).
     - **Weighted ranking**: exact SKU → SKU prefix → model prefix → SKU substring → full-text/token match → fuzzy similarity.
   - If a query returns `0` results, progressively simplify it (drop filler adjectives, keep brand + core noun + size/unit) and search again.

3. **Repeat-Order & Top-Seller Suggestions (`GET /api/v1/products/suggestions`)**
   - Great when a user says *"their usual order"*, *"what they bought last time"*, or gives a vague product name for an existing customer.
   - Use `strict_customer=true` when you specifically want *only* that customer's history (otherwise it falls back to store-wide top sellers).

4. **Live Maropost Stock Check (`POST /api/v1/products/stock`)**
   - Check stock for all matched catalog SKUs (up to `200` per request) **before** confirming an order or quote.
   - **Important:** Keys in `stockBySku` are **lowercased SKUs** (e.g., `stockBySku["clean-5l"]`).
   - Backorder condition: `!stock.isVirtual && qty > stock.availableQty`.

5. **Non-Catalog ("Will be requested") Items**
   - If a product is not in the active catalog after searching, **do not guess a SKU** — ask the user to confirm before adding it as a non-catalog line (`from_catalog: false`).
   - On `For Review`, `unit_price` and `buy_price` may be `0` (or omitted).
   - On any active status **other than** `For Review` or `Cancelled`, non-catalog lines require `unit_price > 0` and `buy_price > 0`.
   - These gated actions reject unresolved requested SKUs with `400 Bad Request`:
     - `POST /api/v1/orders` with `skip_review: true` or `skip_customer_confirmation: true`
     - `POST /api/v1/orders/:id/submissions` with `mark_quote_ready`, `send_quote`, or `mark_quote_approved`
     - `PATCH /api/v1/orders/:id` when syncing an existing Maropost Quote (unless moving to `Cancelled`)

---

## Detailed Endpoint Reference

### 1. `GET /api/v1/customers`

Look up an existing customer (including saved shipping addresses). **API key only** (no requestor required).

**Query parameters (evaluated in precedence order):**

| Parameter | Behavior |
| --- | --- |
| `id` | Positive integer customer ID. Returns `{ ok: true, customer }` (`400` if not integer, `404` if not found). |
| `username` | Case-insensitive exact match. Returns `{ ok: true, customer }` (`404` if not found). |
| `email` | Case-insensitive exact match. Returns `{ ok: true, customer }` (`404` if not found). |
| `q` | Fuzzy search across customer records. Returns `{ ok: true, customers }`. |
| `limit` | Used with `q`. Integer `1..50`, default `10`. |

**`CustomerSearchOption` schema:**

```json
{
  "id": 77,
  "username": "acme_buyer",
  "company": "Acme Pty Ltd",
  "first_name": "Sam",
  "last_name": "Buyer",
  "email": "buyer@acme.com",
  "secondary_emails": null,
  "phone": "0400000000",
  "fax": null,
  "user_group": "Trade",
  "billing_street_address": "123 Example St",
  "billing_street_address_2": null,
  "billing_country": "Australia",
  "billing_postal_code": "2000",
  "billing_suburb_city": "Sydney",
  "billing_state": "NSW",
  "default_shipping_address_id": 14,
  "default_document_template": "Default",
  "default_invoice_terms": "30 Days",
  "default_discount_percentage": 0,
  "shipping_addresses": [
    {
      "id": 14,
      "title": "Main Warehouse",
      "contact_name": "Sam Buyer",
      "street_address": "123 Example St",
      "street_address_2": null,
      "suburb_city": "Sydney",
      "state": "NSW",
      "postal_code": "2000",
      "country": "Australia",
      "phone": "0400000000",
      "fax": null,
      "status": "active"
    }
  ]
}
```

**Examples:**

```bash
# Exact lookup by email
curl -G "$SALES_API_BASE_URL/api/v1/customers" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  --data-urlencode "email=buyer@acme.com"

# Fuzzy search
curl -G "$SALES_API_BASE_URL/api/v1/customers" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  --data-urlencode "q=acme sydney" \
  --data-urlencode "limit=10"
```

---

### 2. `GET /api/v1/products`

Search active catalog products or batch-lookup exact SKUs. **API key only.**

**Query parameters:**

| Parameter | Behavior |
| --- | --- |
| `skus` | Comma-separated list of SKUs (max `200`). Checked first; if non-empty, performs exact active catalog lookup (`sku`, upper, lower) and ignores `q`/`limit`. |
| `q` | Hybrid search query across `sku`, `model` (product name), and optional `search_keywords`. |
| `limit` | Used with `q`. Integer `1..50`, default `20`. |

**Response (`200 OK`) — `ProductSearchOption[]`:**

```json
{
  "ok": true,
  "products": [
    {
      "id": 1,
      "sku": "77560",
      "model": "RapidClean Image 2Ply 400S Toilet Paper Roll X48 (77560)(SIG-4002TR)",
      "default_price": 59.19,
      "default_purchase_price": 32.5,
      "tax_free": false,
      "image_url": null
    }
  ]
}
```

**Examples:**

```bash
# Batch exact SKU lookup
curl -G "$SALES_API_BASE_URL/api/v1/products" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  --data-urlencode "skus=77560,CLEAN-5L,MOP-PRO"

# Hybrid natural-language search
curl -G "$SALES_API_BASE_URL/api/v1/products" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  --data-urlencode "q=5 litre garbage bag" \
  --data-urlencode "limit=20"
```

---

### 3. `GET /api/v1/products/suggestions`

Return top-ordered or most recently ordered products from synced Maropost order history — either store-wide or scoped to a customer. Accepts both `snake_case` and `camelCase` query parameter names. **API key only.**

**Query parameters:**

| Parameter | Alias | Default | Behavior |
| --- | --- | --- | --- |
| `mode` | — | `top` | `top` (ranked by order count then total qty) or `recent` (most recent order date) |
| `limit` | — | `15` | Integer `1..50` |
| `customer_id` | `customerId` | — | Positive integer customer ID (`400` if invalid, `404` if not found; also matches history by username) |
| `customer_email` | `customerEmail` | — | Case-insensitive customer email lookup (`404` if not found) |
| `customer_username` | `customerUsername` | — | Matches synced history even if the username is not in `customers` |
| `strict_customer` | `strictCustomer` | `false` | `true` / `1` returns an empty `products` array if the customer has no history instead of falling back to store-wide top products |
| `fallback` | — | `none` | `catalog` falls back to active catalog items when no order history exists; otherwise `none` |

**Response (`200 OK`) — `SuggestedProductOption[]`:**

```json
{
  "ok": true,
  "mode": "recent",
  "scope": "customer",
  "customer_has_history": true,
  "has_any_history": true,
  "customer": {
    "id": 77,
    "username": "acme_buyer",
    "email": "buyer@acme.com",
    "company": "Acme Pty Ltd"
  },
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

`scope` is one of `"customer"`, `"store"`, or `"catalog"`.

**Example:**

```bash
curl -G "$SALES_API_BASE_URL/api/v1/products/suggestions" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  --data-urlencode "customer_email=buyer@acme.com" \
  --data-urlencode "mode=recent" \
  --data-urlencode "strict_customer=true" \
  --data-urlencode "limit=25"
```

---

### 4. `POST /api/v1/products/stock`

Fetch live inventory quantities from Maropost. **API key only** (no requestor required).

**Request body:**

```json
{
  "skus": ["CLEAN-5L", "MOP-PRO"]
}
```

- `skus` must be an array of strings (max `200` non-empty entries processed; deduplicated case-insensitively).

**Response (`200 OK`):**

```json
{
  "ok": true,
  "configured": true,
  "stockBySku": {
    "clean-5l": {
      "sku": "CLEAN-5L",
      "availableQty": 12,
      "warehouseQty": 15,
      "committedQty": 3,
      "preOrderQty": 0,
      "isVirtual": false
    },
    "mop-pro": {
      "sku": "MOP-PRO",
      "availableQty": 0,
      "warehouseQty": 0,
      "committedQty": 0,
      "preOrderQty": 0,
      "isVirtual": true
    }
  }
}
```

> **Note:** `stockBySku` keys are always **lowercased** (`sku.toLowerCase()`). If Maropost credentials are not configured on the server, returns `{ ok: true, configured: false, stockBySku: {} }`. Upstream Maropost errors return `502 Bad Gateway`.

**Backorder check rule:** A line is backordered when `!stock.isVirtual && orderedQty > stock.availableQty`.

---

### 5. `GET /api/v1/shipping-options`

List all active shipping options, their pricing mode, tier rules, and the default option. **API key only.**

**Response (`200 OK`):**

```json
{
  "ok": true,
  "default_option": {
    "id": 1,
    "name": "Local",
    "description": "Local delivery run",
    "pricing_mode": "subtotal_tiers",
    "default_cost": 0,
    "tax_free": false,
    "tax_inclusive": false,
    "is_active": true,
    "is_default": true,
    "sort_order": 10,
    "tiers": [
      {
        "id": 101,
        "min_subtotal": 0,
        "max_subtotal": 199.99,
        "shipping_cost": 15,
        "tax_inclusive": false,
        "sort_order": 0
      },
      {
        "id": 102,
        "min_subtotal": 200,
        "max_subtotal": null,
        "shipping_cost": 0,
        "tax_inclusive": false,
        "sort_order": 1
      }
    ]
  },
  "shipping_options": [ "..." ]
}
```

**Pricing modes (`pricing_mode`):**
- `subtotal_tiers` — server computes shipping cost from the net product subtotal and matching tier (`min_subtotal <= subtotal <= max_subtotal`, or `max_subtotal === null` for open-ended).
- `flat` — server uses `default_cost`.
- `manual` — server uses the order's `shipping_cost` if supplied (otherwise `default_cost`).

**Tax normalization:** When an order's `tax_inclusive` differs from the shipping option/tier's `tax_inclusive` (and `tax_free` is `false` and `tax_rate > 0`), the server automatically converts the resolved shipping cost to match the order's tax mode.

---

### 6. `GET /api/v1/orders`

List and filter orders, newest first. **API key only.**

**Query parameters:**

| Parameter | Default | Behavior |
| --- | --- | --- |
| `q` | — | Substring match across `order_number`, `maropost_order_id`, `billing_company`, `billing_first_name`, `billing_last_name`, `billing_email`, `shipping_company`, `shipping_first_name`, `shipping_last_name`, `purchase_order_number`, `requestor_email`, `requestor_name` |
| `status` | — | Exact status filter (overrides `include_cancelled`) |
| `customer_id` | — | Positive integer customer ID (`400` if invalid) |
| `requestor_email` | — | Case-insensitive match on `requestor_email` |
| `order_number` | — | Case-insensitive match on `order_number` |
| `maropost_order_id` | — | Case-insensitive match on `maropost_order_id` |
| `include_cancelled` | `true` | Pass `false` or `0` to exclude `Cancelled` orders |
| `limit` | `25` | Integer `1..100` |
| `offset` | `0` | Integer `>= 0` |

**Response (`200 OK`):**

```json
{
  "ok": true,
  "orders": [ "..." ],
  "total": 42,
  "limit": 25,
  "offset": 0
}
```

---

### 7. `POST /api/v1/orders`

Create a new order or quote with **smart auto-fill and explicit field overrides**. **API key + requestor required.**

#### Smart Auto-Fill & Override Precedence
1. **Customer:** Pass `customer_id`, `customer_username`, or `customer_email` (evaluated in that order; `404` if supplied and not found). Auto-fills billing fields, `doc_template`, and shipping fields (from `shipping_address_id` if it belongs to that customer, else the customer's `default_shipping_address_id`, else their first shipping address). Any explicit `billing_*` or `shipping_*` field in the request overrides the auto-filled value.
2. **Catalog lines:** For each line with a `sku` matching an active catalog product, the server auto-fills `sku` (canonical casing), `name` (`model`), `unit_price` (`default_price`), `buy_price` (`default_purchase_price`), `tax_free`, `image_url`, and sets `from_catalog: true`. Any explicit field on the line overrides the catalog default. Unmatched SKUs keep `from_catalog: false` (unless explicitly overridden) and are treated as requested items.
3. **Shipping:** Defaults to the active default shipping option (and its `default_cost` when `pricing_mode === "manual"`). The selected `shipping_option` must exist and be active (`400` otherwise).

#### Request Fields

**Workflow & Requestor:**

| Field | Type | Default | Rules |
| --- | --- | --- | --- |
| `requestor` | object | — | `{ "email_address": "...", "profile_name": "..." }` (or top-level / `X-Requestor-*` headers) |
| `skip_review` | boolean | `false` | `true` creates directly as `Quote Ready` (no review email). Blocked (`400`) if any line is an unresolved non-catalog SKU. |
| `skip_customer_confirmation` | boolean | `false` | `true` implies `skip_review: true` and creates directly as `Quote Approved` (no review email). Blocked (`400`) if any line is an unresolved non-catalog SKU. |
| `notify` | boolean | `true` | Pass `false` to suppress the `For Review` notification email. |

**Customer Lookup & Inline Creation:**

| Field | Type | Default | Rules |
| --- | --- | --- | --- |
| `customer_id` | number \| string | `null` | Existing customer ID |
| `customer_username` | string | `""` | Case-insensitive lookup (used if `customer_id` absent) |
| `customer_email` | string | `""` | Case-insensitive lookup (used if `customer_id` & `customer_username` absent) |
| `shipping_address_id` | number \| string | `null` | Selects a specific saved address on the matched customer |
| `create_new_customer` | boolean | `false` | Create a new customer inline with this order (ignores `customer_id`/`shipping_address_id`) |
| `new_customer_username` | string | `""` | Required when `create_new_customer: true`. **No spaces**, max `15` chars (`MAROPOST_USERNAME_MAX_LENGTH`). Checked for conflicts in Supabase and Maropost (`400`). |
| `new_customer_password` | string | `""` | Required when `create_new_customer: true`. Max `100` chars. |
| `new_customer_user_group` | string | `"List Price"` | `List Price`, `Trade`, `Wholesale`, `VIP`, `Retail` |
| `new_customer_internal_note` | string | `""` | Max `2000` chars |
| `new_customer_is_active` | boolean | `true` | Active flag for new customer |
| `save_to_account` | boolean | `false` | Save updated billing details to the customer account |
| `save_to_address_book` | boolean | `false` | Save shipping address to the customer's address book |

**Order Scalars, Billing & Shipping:**

| Field | Type | Required | Default / Limit / Allowed Values |
| --- | --- | --- | --- |
| `order_type` | string | No | Default `"Sales Order"`. Allowed: `"Sales Order"`, `"Quote"` |
| `sales_channel` | string | No | Default `"Control Panel"`. UI options: `"Control Panel"`, `"Website"`, `"Phone"`, `"Email"`, `"In-Store"` |
| `doc_template` | string | No | Default `"Default"`. UI options: `"Default"`, `"Tax Invoice"`, `"Commercial Invoice"`, `"Packing Slip"` |
| `billing_first_name` | string | **Yes\*** | Max `50` chars |
| `billing_last_name` | string | **Yes\*** | Max `50` chars |
| `billing_phone` | string | **Yes\*** | Max `30` chars |
| `billing_email` | string | **Yes\*** | Valid email, max `250` chars |
| `billing_company` | string | No | Max `100` chars |
| `billing_street_address` | string | No | Max `100` chars |
| `billing_street_address_2` | string | No | Max `100` chars |
| `billing_suburb_city` | string | No | Max `100` chars |
| `billing_state` | string | No | Max `50` chars |
| `billing_postal_code` | string | No | Max `20` chars |
| `billing_country` | string | No | Default `"Australia"` |
| `billing_fax` | string | No | Max `30` chars |
| `shipping_first_name` | string | **Yes\*** | Max `50` chars |
| `shipping_last_name` | string | **Yes\*** | Max `50` chars |
| `shipping_phone` | string | **Yes\*** | Max `30` chars |
| `shipping_company` | string | No | Max `100` chars |
| `shipping_street_address` | string | No | Max `100` chars |
| `shipping_street_address_2` | string | No | Max `100` chars |
| `shipping_suburb_city` | string | No | Max `100` chars |
| `shipping_state` | string | No | Max `50` chars |
| `shipping_postal_code` | string | No | Max `20` chars |
| `shipping_country` | string | No | Default `"Australia"` |
| `shipping_fax` | string | No | Max `30` chars |
| `purchase_order_number` | string | No | Max `100` chars |
| `date_required` | string | No | Valid ISO date `YYYY-MM-DD` |
| `tax_reference` | string | No | Max `50` chars |
| `customer_instructions` | string | No | Max `2000` chars |
| `internal_notes` | string | No | Max `2000` chars |
| `tax_inclusive` | boolean | No | Default `false` |
| `tax_rate` | number \| string | No | Default `"10.000"`. Range `0..100`. |
| `shipping_option` | string | No | Defaults to active default shipping option. Max `100` chars. Must match an active option. |
| `shipping_cost` | number \| string | No | `>= 0` (used when option's `pricing_mode` is `"manual"`). |
| `surcharge_percent` | number \| string | No | Default `"0.00"`. Range `0..100`. |
| `amount_paid` | number \| string | No | Default `"0.00"`. |

*\* Required unless auto-filled from a matched customer record (note: if the customer record itself is missing a required field such as `phone`, supply it explicitly).*

**`lines[]` item schema:**

| Field | Type | Default | Rules |
| --- | --- | --- | --- |
| `id` | number | `null` | Used on `PATCH` to update an existing line in place (omit for new lines) |
| `sku` | string | `""` | Required for non-blank lines; max `100` chars |
| `name` | string | catalog `model` | Required for non-blank lines; max `250` chars |
| `qty` | number \| string | `"1"` | Whole integer `>= 0`. If `qty === 0 && bko === 0`, the line is omitted/removed. |
| `bko` | number \| string | `""` | Whole integer `>= 0` |
| `unit_price` | number \| string | catalog `default_price` (else `"0.00"`) | `>= 0`. Must be `> 0` for non-catalog lines outside `For Review`/`Cancelled`. |
| `buy_price` | number \| string | catalog `default_purchase_price` (else `""`) | `>= 0`. Must be `> 0` for non-catalog lines outside `For Review`/`Cancelled`. |
| `discount_type` | string | inferred | `"percent"` or `"amount"`. If `discount_amount` is supplied without `discount_type` or `discount_percent`, defaults to `"amount"`. |
| `discount_percent` | number \| string | `"0.00"` | Range `0..100` (when `discount_type === "percent"`) |
| `discount_amount` | number \| string | `"0.00"` | `>= 0` (when `discount_type === "amount"`) |
| `coupon_discount` | number \| string | `"0.00"` | `>= 0` |
| `tax_free` | boolean | catalog `tax_free` (else `false`) | Line-level tax exemption |
| `warehouse` | string | `"Rapidclean"` | Default warehouse |
| `status` | string | `"New"` | Allowed: `"New"`, `"Backorder"`, `"Committed"`, `"Dispatched"`, `"Cancelled"` |
| `line_note` | string | `""` | Max `250` chars |
| `image_url` | string \| null | catalog `image_url` | Max `500` chars |
| `from_catalog` | boolean | auto-detected | Forced `true` when `sku` matches an active catalog product |
| `ignore_backorder` | boolean | `false` | When `true`, skips backorder split for this line on Maropost push |

#### Worked Examples

**Example A — Existing customer + catalog SKUs (`For Review`):**

```bash
curl -X POST "$SALES_API_BASE_URL/api/v1/orders" \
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
    "date_required": "2026-12-28",
    "skip_review": false,
    "skip_customer_confirmation": false,
    "notify": true,
    "lines": [
      { "sku": "CLEAN-5L", "qty": 4 },
      { "sku": "MOP-PRO", "qty": 2, "discount_percent": 10, "line_note": "Blue handles" }
    ]
  }'
```

**Example B — Mixed catalog + non-catalog requested item (must stay `For Review`):**

```bash
curl -X POST "$SALES_API_BASE_URL/api/v1/orders" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "requestor": {
      "email_address": "alex@company.com",
      "profile_name": "Alex Agent"
    },
    "customer_id": 77,
    "order_type": "Quote",
    "skip_review": false,
    "lines": [
      { "sku": "CLEAN-5L", "qty": 2 },
      { "sku": "REQ-CUSTOM-MAT", "name": "Custom Logo Entrance Mat 120x180", "qty": 1, "from_catalog": false, "line_note": "Requested after catalog search miss" }
    ]
  }'
```

**Example C — Inline new customer creation:**

```bash
curl -X POST "$SALES_API_BASE_URL/api/v1/orders" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "requestor": {
      "email_address": "alex@company.com",
      "profile_name": "Alex Agent"
    },
    "create_new_customer": true,
    "new_customer_username": "acme_new1",
    "new_customer_password": "ChangeMe123!",
    "new_customer_user_group": "Trade",
    "billing_first_name": "Jordan",
    "billing_last_name": "Lee",
    "billing_company": "Acme North Pty Ltd",
    "billing_phone": "0412345678",
    "billing_email": "jordan@acmenorth.com",
    "shipping_first_name": "Jordan",
    "shipping_last_name": "Lee",
    "shipping_phone": "0412345678",
    "order_type": "Sales Order",
    "lines": [
      { "sku": "77560", "qty": 5 }
    ]
  }'
```

**Response (`201 Created`):**

```json
{
  "ok": true,
  "order": {
    "id": 101,
    "order_number": "QO-000101",
    "status": "For Review"
  },
  "lines": [ "..." ],
  "notification": {
    "attempted": true,
    "sent": true,
    "recipients": ["review@company.com"],
    "warning": null
  }
}
```

(`notification` is `null` when `notify: false` or when `skip_review`/`skip_customer_confirmation` skips review.)

---

### 8. `GET /api/v1/orders/:id`

Fetch a single order and related records. `:id` accepts either the numeric `id` (e.g. `101`) or `order_number` (case-insensitive, e.g. `QO-000101`). **API key only.**

**Query parameters:**
- `include_history` — default `true`; pass `false` to omit `history` (returns `[]`).

**Response (`200 OK`):**

```json
{
  "ok": true,
  "order": { "..." : "..." },
  "lines": [ "..." ],
  "child_backorders": [
    {
      "id": 102,
      "order_number": "QO-000102",
      "status": "Backorder",
      "maropost_order_id": null,
      "grand_total": 120.5,
      "created_at": "2026-12-21T03:00:00.000Z"
    }
  ],
  "unresolved_requested_skus": [],
  "history": [ "..." ],
  "quote_approvals": [ "..." ],
  "quote_send_logs": [ "..." ]
}
```

---

### 9. `PATCH /api/v1/orders/:id`

Update header fields and/or lines on an existing order. **API key + requestor required.**

- Unspecified scalar fields preserve their existing values.
- **`lines` replacement semantics:** Omit `lines` to keep all existing lines unchanged. If you pass `lines`, it is treated as the **full desired line set**:
  - Lines with an existing `id` are updated in place.
  - Existing lines whose `id` is omitted are **deleted**.
  - Lines without `id` are inserted as new lines.
  - Lines with `qty: 0` and `bko: 0` are dropped/deleted.
- **Edit locks (`403 Forbidden`):**
  - Blocked for Maropost-managed orders (`maropost_order_id` set AND status in `New`, `Pending`, `Pick`, `Pack`, `Dispatched`, `Completed`, `Cancelled`).
  - Blocked for locally `Cancelled` orders (call `reopen` first).
- **Status preservation:** `PATCH` preserves the order's current `status` (use `POST /api/v1/orders/:id/submissions` for status transitions).
- **Auto-sync Maropost Quotes:** When editing a synced Maropost Quote (`Quote`, `Quote Sent`, or `Quote Adjustment` with a `maropost_order_id`), unresolved requested SKUs are blocked (`400`), and saving automatically syncs to Maropost (`update_in_place` or `replace_quote`). If Maropost sync fails after local save, the response returns the upstream status with `{ ok: false, error, maropost_error, saved_locally: true }`.
- **Shipping fallback:** If the existing order uses a now-inactive shipping option and you leave `shipping_option` unchanged, its existing option/cost/tax-free flag are preserved.

**Response (`200 OK`):**

```json
{
  "ok": true,
  "order": { "..." : "..." },
  "lines": [ "..." ],
  "diff": {
    "hasChanges": true,
    "summary": "Updated qty on CLEAN-5L",
    "fieldChanges": [ "..." ],
    "lineChanges": [ "..." ]
  },
  "maropost_result": null
}
```

When a synced Maropost quote is updated, `maropost_result` contains `{ action, maropostOrderId, previousMaropostOrderId, childBackorder, warnings }`.

---

### 10. `DELETE /api/v1/orders/:id`

Permanently delete a local order that is **not** Maropost-managed. **API key + requestor required.** (Returns `403` for Maropost-managed orders.)

The request body may be empty if requestor identity is provided via headers:

```bash
curl -X DELETE "$SALES_API_BASE_URL/api/v1/orders/QO-000101" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  -H "X-Requestor-Email: alex@company.com" \
  -H "X-Requestor-Name: Alex Agent"
```

**Response (`200 OK`):**

```json
{
  "ok": true,
  "deleted": true,
  "order_id": 101,
  "order_number": "QO-000101"
}
```

---

### 11. `POST /api/v1/orders/:id/submissions`

Execute any order workflow transition, quote email, Maropost operation, or history note. **API key + requestor + valid JSON body required.**

Every request requires:
- `action` — one of the 13 actions below
- `email_address` + `profile_name` (via `requestor`, top-level body, or `X-Requestor-*` headers)

| `action` | Allowed From / Preconditions | Extra Fields | Effect & Response Extras |
| --- | --- | --- | --- |
| `start_review` | `For Review` (idempotent if already `Under Review`) | — | Sets status to `Under Review` (`already_under_review: true` if unchanged) |
| `mark_quote_ready` | `For Review` or `Under Review`; no unresolved requested SKUs (`400`) | `notify?: boolean` (default `true`) | Sets status to `Quote Ready`; emails creator/requestor unless `notify: false`. Returns `notification`. |
| `submit_for_review` | `Quote Ready`, `Quote`, `Quote Sent`, `Quote Adjustment`, `Quote Approved`, `Backorder` (not Maropost-managed/Cancelled) | `notify?: boolean` (default `true`) | Moves to `For Review`, revokes open quote approval links, emails review team unless `notify: false`. Returns `notification`. |
| `send_quote` | `Quote Ready`, `Quote`, `Quote Sent`, `Quote Adjustment`; no unresolved requested SKUs (`400`); Entra email configured (`503`) | `to?: string \| string[]` (default `billing_email`), `cc?: string \| string[]`, `subject?: string` (max 200), `personal_message?: string`, `include_backorders?: boolean`, `expiry_days?: 7 \| 14 \| 30` (default `14`), `brochure_selections?: Array<number \| { brochure_id: number, force_link?: boolean }>` (max 20) | Emails customer quote with approval link, revokes prior open approval links, sets status to `Quote Sent`. Returns `quote: { status, sent_at, expires_at, approval_url, quote_log_id, sent_to, to_recipients, cc_recipients, from_email, brochure_count, warning }`. |
| `mark_quote_approved` | `Quote Ready`, `Quote Sent`, `Quote Adjustment`, or unlinked local `Quote`; no unresolved requested SKUs (`400`) | `purchase_order_number?: string` (max 100), `approval_note?: string` (max 1000) | Sets status to `Quote Approved`, optionally updates PO#, revokes open approval links. |
| `preview_maropost` | Order exists | — | Returns live Maropost stock/split preview in `preview` (`mode`: `full` / `partial` / `backorder_only`, `allocations`, `stockBySku`, totals). |
| `push_maropost` | Local `Quote Approved` or `Backorder` (no `maropost_order_id`) | `hold_whole_order?: boolean` (default `false`), `ignore_backorder_line_ids?: number[]` | Creates/splits order in Maropost or holds locally as `Backorder`. Returns `maropost_result`. |
| `convert_quote_to_new` | Synced Maropost Quote (`maropost_order_id` set & status in `Quote`, `Quote Sent`, `Quote Adjustment`) | — | Promotes the Maropost Quote to `New`. Returns `maropost_result`. |
| `sync_from_maropost` | Any order (skips cleanly if no `maropost_order_id`) | — | Pulls latest status and lines from Maropost. Returns `sync` (and `lines` when not skipped). |
| `cancel` | Any non-Cancelled, non-Maropost-managed order (also supports synced Maropost Quotes) | `reason?: string` (max 1000) | Cancels locally (and in Maropost for synced Quotes) and revokes open approval links. |
| `reopen` | Locally `Cancelled` order (no Maropost-managed lock) | `notify?: boolean` (default `true`) | Reopens to `For Review` and emails review team unless `notify: false`. Returns `notification`. |
| `override_status` | Non-Maropost-managed order | `target_status: string` (required, different from current), `reason: string` (required, `3..1000` chars) | Forces local status to one of: `For Review`, `Under Review`, `Quote Ready`, `Quote Sent`, `Quote Adjustment`, `Quote Approved`, `Backorder`, `Cancelled`. Revokes open approval links when setting `For Review` or `Cancelled`. |
| `add_note` | Order exists | `note: string` (required, `1..2000` chars) | Appends a note entry to `order_history_logs`. Returns `entry`. |

> Note: `send_quote` returns `409 Conflict` when status is not sendable, and `400 Bad Request` on invalid emails or unresolved requested SKUs.

**Example (`preview_maropost` → `push_maropost`):**

```bash
# 1. Always preview stock & split first
curl -X POST "$SALES_API_BASE_URL/api/v1/orders/QO-000101/submissions" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "preview_maropost",
    "email_address": "alex@company.com",
    "profile_name": "Alex Agent"
  }'

# 2. Push after user confirms preview
curl -X POST "$SALES_API_BASE_URL/api/v1/orders/QO-000101/submissions" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "push_maropost",
    "email_address": "alex@company.com",
    "profile_name": "Alex Agent",
    "hold_whole_order": false
  }'
```

**Example (`send_quote`):**

```bash
curl -X POST "$SALES_API_BASE_URL/api/v1/orders/QO-000101/submissions" \
  -H "Authorization: Bearer $SALES_AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "send_quote",
    "email_address": "alex@company.com",
    "profile_name": "Alex Agent",
    "personal_message": "Please let us know if you have any questions.",
    "expiry_days": 14
  }'
```

---

## Common Pitfalls

1. **`stockBySku` keys are lowercase:** Always look up `stockBySku[sku.toLowerCase()]`, never the original uppercase SKU.
2. **PATCH `lines` replaces the whole line list:** Always `GET /api/v1/orders/:id` first and preserve every line's `id` if you only want to add/change/remove one line — omitted existing `id`s are deleted.
3. **`new_customer_username` limit is 15 characters (no spaces):** Stricter than the local DB customer limit because Maropost enforces `15` chars.
4. **`skip_review` / `send_quote` / `mark_quote_approved` block non-catalog SKUs:** Orders containing unresolved requested items must stay `For Review` until resolved into active catalog products.
5. **Always `preview_maropost` before `push_maropost`:** Lets you surface zero-stock holds or partial backorder splits before creating an ERP order.
6. **URL-encode query params:** Product searches frequently contain spaces, slashes, quotes, or `%` signs — always use `curl -G --data-urlencode` or `encodeURIComponent`.
7. **`DELETE` needs requestor identity too:** Pass `X-Requestor-Email` and `X-Requestor-Name` headers (or a JSON body).

---

## Setup Checklist

1. Set `SALES_AGENT_API_KEY` in `.env` (local Vite dev), `.dev.vars` (Wrangler preview), and Cloudflare Worker secrets (`wrangler secret put SALES_AGENT_API_KEY` or dashboard).
2. Ensure `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) is configured so `/api/v1` can instantiate the Supabase admin client.
3. Ensure database migration `supabase/migrations/20261220000001_add_requestor_fields_to_orders.sql` is applied (`orders.requestor_email`, `orders.requestor_name`).
4. For `POST /api/v1/products/stock`, `preview_maropost`, `push_maropost`, and Maropost quote sync, ensure `MAROPOST_API_URL`, `MAROPOST_API_USERNAME`, and `MAROPOST_API_KEY` are configured.
5. For `send_quote` and email notifications, ensure `MS_ENTRA_TENANT_ID`, `MS_ENTRA_CLIENT_ID`, and `MS_ENTRA_CLIENT_SECRET` are configured.
