# Over Throw Box Cricket

A local-first cricket turf booking portal with a React/Vite customer experience, Express API, SQLite slot ledger, temporary OTP holds, and a separately routed admin dashboard. Brand tagline: **A UNIT OF DA SPORTZ**.

For a detailed developer/AI handoff covering architecture, behavior, API routes, invariants, and current caveats, see [APPLICATION_CONTEXT.md](./APPLICATION_CONTEXT.md).

## Requirements

- Node.js 20.19+ or 22.12+
- npm

## Install and run

From the project root in PowerShell:

```powershell
npm install
npm run db:init
npm run dev
```

Open the Vite URL printed by the dev server (normally `http://localhost:5173`). The customer portal is `/`; the admin panel is available at `/admin` and is not linked from the customer navbar. The API is proxied to `http://localhost:3001`. SQLite is stored at `data/cricket.sqlite`; the API also initializes and migrates the schema automatically on startup.

Mock WhatsApp mode is the default. Requesting an OTP writes the message to the API terminal and displays the OTP in the local UI. Confirming a booking logs both the customer confirmation and admin alert. In development, the admin token is `local-admin-change-me` and the admin notification number defaults to `+10000000000` until configured.

## WhatsApp providers and configuration

Copy `.env.example` to `.env` and set a long random `OTP_SECRET`, `ADMIN_TOKEN`, and `ADMIN_WHATSAPP_NUMBER`. Keep `.env` private; it is ignored by Git. To use a provider, set `WHATSAPP_PROVIDER` to `twilio` or `meta` and supply its credentials from `.env`:

- Twilio: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`
- Meta Cloud API: `META_WHATSAPP_PHONE_NUMBER_ID`, `META_WHATSAPP_ACCESS_TOKEN`, optionally `META_WHATSAPP_API_VERSION`

Meta may require approved templates for messages outside an active customer-service window. Use mock mode for local development without provider credentials. Provider secrets are read only by the backend.

## Booking and concurrency model

The turf runs 24/7 with 24 hourly slots (`00:00` through `23:00`). The customer calendar shows all future hours and only the most recent two hours of past starts; the admin calendar always shows all 24 hours. Customers choose a start hour and a duration from 1–24 hours. Bookings continue across midnight, and each occupied hour is stored against its own calendar date. Day hours (`00:00`–`15:00`) and night hours (`16:00`–`23:00`) use configurable rates. Percentage or fixed discounts are applied by the backend, not accepted from the browser. The `slots` table has a database-level `UNIQUE(date, hour)` constraint. Hold creation, OTP verification, admin blocking, rescheduling, extensions, and cancellation run inside SQLite `BEGIN IMMEDIATE` transactions. A hold owns every selected hour for 3 minutes; the transaction releases expired holds before checking availability. Confirmation requires the correct OTP, an unexpired booking, and ownership of every requested hour. OTPs are hashed in SQLite, expire with the hold, and lock after five incorrect attempts. Existing databases receive additive pricing and cross-midnight booking columns plus operating-hour constraint migrations during initialization.

## Admin

Open `/admin` directly and enter the admin token. The local development token is `local-admin-change-me`; set `ADMIN_TOKEN` before production use. The dashboard shows confirmed-only daily/monthly earnings and day/night revenue, lists confirmed and cancelled bookings with date-aware start/end times and totals, supports searching and status filtering, and can configure hourly rates, discounts, and customer-facing strikethrough pricing. Admins can cancel or reschedule confirmed bookings, extend active/upcoming bookings into available consecutive hours, and block/unblock any of the 24 operating hours. Pending holds and confirmed bookings cannot be blocked. An authenticated notification center polls for new confirmations and shows unread alerts; the admin also receives a WhatsApp alert. The intro-stamp coin can be flipped from either route.

## API

- `GET /api/slots?date=YYYY-MM-DD`
- `GET /api/pricing`
- `POST /api/book/request-otp` with `date`, `startHour` (0–23), and `durationHours` (1–24)
- `POST /api/book/verify-otp`
- `GET /api/admin/bookings` with `x-admin-token`
- `GET /api/admin/earnings?date=YYYY-MM-DD&month=YYYY-MM` with `x-admin-token`
- `GET /api/admin/notifications?since=<unix-ms>` with `x-admin-token`
- `POST /api/admin/bookings/:id/cancel` with `x-admin-token`
- `POST /api/admin/bookings/:id/reschedule` with `x-admin-token` and `{ "date", "startHour", "durationHours" }`
- `POST /api/admin/bookings/:id/extend` with `x-admin-token` and `{ "additionalHours" }`
- `PUT /api/admin/pricing` with `x-admin-token` and pricing settings
- `POST /api/admin/block-slot` with `x-admin-token` and `{ "date", "hour", "action": "block" | "unblock" }`

## Checks

```powershell
npm test
npm run build
```

The store tests cover active overlapping holds, expiry and slot release, and OTP confirmation rules.

## Project layout

```text
server/src/       Express API, SQLite store, WhatsApp adapter, and tests
src/              React customer portal and admin dashboard
data/             Local SQLite database (created at runtime, git-ignored)
```
