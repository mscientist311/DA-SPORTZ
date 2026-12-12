# Over Throw Box Cricket — Application Context

This document is a handoff brief for an AI assistant or developer who needs to
understand, explain, debug, or extend this project. It describes the code as it
currently exists, including known mismatches between documentation and runtime
behavior.

## 1. Product summary

Over Throw Box Cricket is a single-venue, 24/7 box-cricket turf reservation
application branded as **“A UNIT OF DA SPORTZ.”** It has:

- A customer booking experience at `/`.
- An admin dashboard at `/admin`, entered directly by URL and protected by a
  shared admin token.
- A React single-page frontend and an Express JSON API.
- SQLite persistence for hourly slot ownership, bookings, and pricing.
- WhatsApp OTP verification, with mock, Twilio, and Meta Cloud API adapters.
- Hourly booking, including bookings that cross midnight.
- Admin tools for pricing, discounts, slot blocking, booking search/filtering,
  rescheduling, extensions, cancellation, earnings, and notifications.

The configured venue is in Safilguda, Hyderabad, Telangana. The application
uses rupees (`₹`) and Indian locale formatting in the UI.

## 2. Technology stack

### Frontend

- React 19 with TypeScript and functional components/hooks.
- Vite 8 for development and production bundling.
- `lucide-react` for icons.
- Authored CSS in `src/index.css` and `src/App.css`; Tailwind CSS 4 and its Vite
  plugin are installed, but most visible styling is in the CSS files.
- Native browser `Date`, `Intl`, date inputs, and month inputs for date handling.
- No client-side routing library: `src/App.tsx` chooses the customer or admin
  view by checking `window.location.pathname`.

### Backend

- Node.js with TypeScript, Express 5, and `tsx` for development and scripts.
- SQLite accessed synchronously through `better-sqlite3`.
- `dotenv` loads `.env` configuration.
- WhatsApp provider adapter in `server/src/whatsapp.ts`.

### Development and checks

- `npm run dev`: runs the API and Vite client together.
- Vite proxies `/api` requests to `http://localhost:3001`.
- `npm run build`: builds the server TypeScript, type-checks/builds the client,
  and emits the production frontend into `dist/`.
- `npm run lint`: runs Oxlint.
- `npm test`: runs Node's test runner through `tsx` against
  `server/src/store.test.ts`.
- Node.js requirement in README: 20.19+ or 22.12+.

## 3. Project map

```text
src/
  App.tsx           Customer app, admin app, UI state, API calls, date helpers
  main.tsx          React entry point
  index.css         Main theme, page layout, responsive rules, splash styles
  App.css           Additional app styles
  assets/           Imported frontend assets

public/
  DA_Sportz-transparent.webp  Transparent animated intro logo
  favicon.svg
  icons.svg

server/src/
  index.ts          Express setup, API routes, validation, admin auth
  store.ts          SQLite schema, migrations, transactions, booking/pricing logic
  whatsapp.ts       Mock/Twilio/Meta WhatsApp delivery
  init-db.ts        Database initialization command
  store.test.ts     Booking store and concurrency tests

data/
  cricket.sqlite    Local runtime SQLite database
```

`src/App.tsx` currently contains most frontend behavior in one large component
and related components. The API/store separation is in `server/src`.

## 4. Important application behavior

### Customer booking

1. The customer selects a date, start hour, duration (1–24 hours), name, and
   WhatsApp phone number.
2. The UI computes every occupied `{ date, hour }`, including next-day hours.
3. The client posts the request to `/api/book/request-otp`.
4. The server validates the data and atomically claims every requested slot
   with a temporary three-minute hold.
5. The server sends a six-digit OTP through the selected WhatsApp adapter.
6. The customer submits the OTP to `/api/book/verify-otp`.
7. On success, the server confirms the booking and sends customer confirmation
   and an admin alert. OTP verification—not payment—is currently the booking
   confirmation step. Delivery errors after confirmation do not undo the
   booking; the customer response can include a warning.

For mock WhatsApp mode, messages are printed in the API terminal and the local
development response includes the OTP for testing. Do not treat this as
production OTP delivery.

The customer view polls the selected date and following date's slot state every
five seconds so blocked/booked slots update while the page remains open. It
also reloads public pricing every five seconds.

### Time and overnight bookings

- The turf is represented as 24 one-hour slots per calendar day: `00` through
  `23`.
- A start hour plus duration is converted into the sequence of dates/hours it
  occupies. For example, a 23:00 start lasting three hours occupies 23:00 on
  the selected date and 00:00 and 01:00 on the next date; the displayed end is
  02:00 next day.
- Each occupied hour is persisted against its own date. This is important for
  availability, admin blocks, earnings, and date/month filters.
- Date-specific admin booking filters include bookings touching that date;
  month filters include a booking if any occupied slot falls in the selected
  month. Both include overnight spans.
- The UI displays the start and end dates/times, and a “Spans Across
  Midnight” badge where appropriate.

### Slots and booking states

Slot states:

- `AVAILABLE`
- `PENDING_OTP`
- `CONFIRMED`
- `BLOCKED`

Booking states in the database:

- `PENDING_OTP`
- `CONFIRMED`
- `CANCELLED`
- `EXPIRED`

The admin booking list returns confirmed and cancelled bookings. Temporary
OTP holds and expired attempts are not part of that list.

### Pricing

- Pricing is per occupied hour, not just per booking start hour.
- Current implementation treats 06:00–17:00 as day rate and 18:00–05:00 as
  night rate.
- Defaults in code are ₹800/day hour and ₹1,200/night hour.
- Admin-configurable discount types are percentage and fixed rupee amount.
- Percentage discounts are capped by validation at 100%; fixed discounts are
  capped at the booking base amount when applied.
- The backend computes and persists the booking's per-hour prices, base amount,
  discount, and total. Do not trust a client-submitted total.
- Admin can toggle customer-facing strikethrough display.
- Existing bookings store their price breakdown; rescheduling/extensions
  recalculate according to the saved current pricing rules.

### Admin dashboard

The `/admin` page requires the configured admin token. It supports:

- Daily and monthly confirmed-booking earnings, and monthly day/night revenue.
- Customer booking search and status filtering.
- Customer bookings filtered by date, month, or all bookings; date shortcuts
  include yesterday, today, and tomorrow.
- Overnight-aware dates and a match count.
- Rescheduling a confirmed booking, with server-side collision checks.
- Extending an upcoming/active confirmed booking by additional hours, subject
  to the 24-hour total limit and availability of following slots.
- Cancelling a confirmed booking and releasing its slots.
- Blocking/unblocking individual hours. A held or confirmed slot cannot be
  blocked.
- Day/night rate and discount controls.
- A notification center that polls for recent confirmations.

The admin token is sent in the `x-admin-token` request header. In development,
the frontend pre-fills `local-admin-change-me`; production must configure a
strong `ADMIN_TOKEN`. This is a shared-token gate, not a user/account/role
system.

## 5. Concurrency and persistence invariants

These are core correctness rules; preserve them when changing booking logic:

- SQLite is the source of truth for slot ownership and booking status.
- The `slots` table has a database-level unique constraint on `(date, hour)`.
- Hold creation, OTP verification, cancellation, blocking, rescheduling, and
  extensions use `BEGIN IMMEDIATE` transactions.
- A three-minute OTP hold owns all selected hours together.
- Expired holds are released before availability is checked.
- Confirmation validates the OTP, hold expiration, and ownership of every
  requested slot.
- OTPs are stored as hashes, not plaintext, and verification uses a
  timing-safe comparison. Five incorrect attempts expire the hold and release
  its slots.
- The backend must remain authoritative for availability, validation, and
  pricing. Client-side checks are for user experience only.
- Current booking confirmation is based on successful OTP verification; it is
  not gated on a payment provider response.
- Schema creation and additive/constraint migrations occur in `BookingStore`
  initialization. `npm run db:init` can explicitly initialize the database.

## 6. API surface

All API routes are under `/api`. Admin endpoints require `x-admin-token`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/slots?date=YYYY-MM-DD` | Return all 24 slot states for a date |
| `GET` | `/api/pricing` | Return public pricing configuration |
| `POST` | `/api/book/request-otp` | Validate request and create a temporary slot hold |
| `POST` | `/api/book/verify-otp` | Verify OTP and confirm the held booking |
| `GET` | `/api/admin/bookings` | Return confirmed/cancelled bookings |
| `GET` | `/api/admin/earnings?date=YYYY-MM-DD&month=YYYY-MM` | Return daily/monthly earnings |
| `GET` | `/api/admin/notifications?since=<unix-ms>` | Return recent booking notifications |
| `POST` | `/api/admin/bookings/:id/cancel` | Cancel a confirmed booking |
| `POST` | `/api/admin/bookings/:id/reschedule` | Reschedule a confirmed booking |
| `POST` | `/api/admin/bookings/:id/extend` | Extend a confirmed booking |
| `PUT` | `/api/admin/pricing` | Save rates, discount, and strikethrough setting |
| `POST` | `/api/admin/block-slot` | Block/unblock one date/hour |

Typical booking request body:

```json
{
  "name": "Customer Name",
  "phone": "+919876543210",
  "date": "2026-11-20",
  "startHour": 23,
  "durationHours": 3
}
```

Admin examples:

```json
{ "date": "2026-11-20", "startHour": 23, "durationHours": 3 }
```

```json
{ "additionalHours": 1 }
```

```json
{ "date": "2026-11-20", "hour": 23, "action": "block" }
```

## 7. Environment variables

See `.env.example`. The backend reads:

- `PORT` (defaults to `3001`)
- `DATABASE_PATH` (defaults to `data/cricket.sqlite`)
- `OTP_SECRET`
- `ADMIN_TOKEN`
- `ADMIN_WHATSAPP_NUMBER`
- `WHATSAPP_PROVIDER` (`mock`, `twilio`, or `meta`)
- Twilio credentials: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
  `TWILIO_WHATSAPP_FROM`
- Meta credentials: `META_WHATSAPP_PHONE_NUMBER_ID`,
  `META_WHATSAPP_ACCESS_TOKEN`, `META_WHATSAPP_API_VERSION`

Never put `.env` values, tokens, OTP secrets, provider credentials, or customer
data into source code, prompts, logs, or generated documentation. Keep provider
credentials on the server; they must never be exposed in frontend code.

## 8. Known implementation notes and caveats

1. **Customer past-slot cutoff mismatch:** `src/App.tsx` currently allows a
   customer start time if it is no earlier than 1.5 hours (90 minutes) before
   the current time. `README.md` describes a two-hour window. The actual
   runtime behavior is 90 minutes unless this code is changed.
2. **Pricing boundary wording mismatch:** the current code uses night pricing
   for hours `18`–`23` and `00`–`05`; day pricing is `06`–`17`. Confirm this
   boundary before changing rates or customer copy.
3. **All bookings are loaded together:** `/api/admin/bookings` has no
   pagination. Date/month/search/status filtering is performed in the browser.
   This is simple for small datasets but can become expensive as history grows.
4. **Admin auth is a shared token:** there are no individual admin accounts,
   roles, or server-managed login sessions.
5. **No Razorpay or other online payment integration is present:** the app
   computes and records booking amounts but does not collect payment. There is
   no Razorpay checkout/order API, payment status, signature verification, or
   payment webhook. A booking is confirmed immediately after a valid WhatsApp
   OTP, regardless of whether any payment has been made. If payment-before-
   confirmation is required, implement a server-verified payment flow and
   change the booking lifecycle so successful payment is required before the
   booking becomes `CONFIRMED`; never treat a client-side success redirect as
   proof of payment.
6. **Date handling is local-venue oriented:** date strings and browser-local
   `Date` operations drive calendar behavior; the venue is in India. Test
   timezone boundaries carefully if deployment or users span timezones.
7. **Development defaults are not production secrets:** mock WhatsApp and
   local admin defaults are for local testing only. Configure secrets and a
   real provider before deployment.
8. **Database file is runtime data:** do not replace, delete, or commit a
   populated SQLite database while making source changes without an explicit
   request and a backup plan.

## 9. Development setup

From the project root in PowerShell:

```powershell
npm install
npm run db:init
npm run dev
```

Open the Vite URL printed in the terminal (normally `http://localhost:5173`).
The customer page is `/`; enter `/admin` directly for the admin panel. Mock
WhatsApp mode is the default.

Before handing off a code change, use the narrowest applicable check. The
standard project checks are:

```powershell
npm run lint
npm run build
npm test
```

The test suite currently exercises slot holds, overlapping requests, hold
expiry, OTP verification, pricing, midnight bookings, admin rescheduling and
extensions, database migrations, blocking, and cancellation.

## 10. Instructions for an AI assisting with this codebase

- First inspect the relevant code and tests; do not assume README descriptions
  always match runtime behavior.
- Preserve the invariants in section 5 and verify important behavior at the API
  and database layer, not only in the UI.
- Keep date-aware slot ownership correct across midnight and month boundaries.
- Keep pricing authoritative on the server.
- Keep the customer and admin views consistent with the same slot and pricing
  data, while retaining their intentionally different date/slot visibility.
- Do not expose secrets or customer data.
- Make focused changes, preserve the existing dark/yellow visual identity, and
  ensure responsive/mobile behavior.
- Run relevant tests plus lint/build when code changes warrant them.
- Ask before making product decisions that affect payments, booking policies,
  admin permissions, or customer-visible behavior.

### Reusable prompt

> You are helping with Over Throw Box Cricket, a single-venue 24/7 turf-booking
> SPA in this repository. Read `APPLICATION_CONTEXT.md` and the relevant source
> before answering or editing. The stack is React 19/TypeScript/Vite, Express 5,
> and SQLite via better-sqlite3. Customer booking and admin tools use the same
> API/database. Preserve transaction-based slot ownership, the unique
> `(date, hour)` constraint, server-authoritative pricing/availability, and
> overnight date handling. Do not expose secrets or customer data. Note that
> there are documented/runtime mismatches in the customer past-time cutoff and
> day/night pricing boundaries; verify code before relying on README claims.
> Explain changes in straightforward terms and validate them with the relevant
> project checks.
