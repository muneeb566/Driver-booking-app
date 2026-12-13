# Driver Booking

On-demand, hourly drivers who drive the **customer's own car**. Launch city: Bengaluru.

| App | Folder | Dev URL | Who |
|---|---|---|---|
| Customer PWA | `apps/customer` | http://localhost:5173 | Car owners: book, share OTPs, pay |
| Driver PWA | `apps/driver` | http://localhost:5174 | Drivers: onboard, go online, accept, run trips |
| Ops dashboard | `apps/admin` | http://localhost:5175 | You: approve drivers, assign, pricing, payouts |
| API | `apps/server` | http://localhost:4000 | Fastify + SQLite (built into Node) + Socket.IO |

Shared code: `packages/shared` (types, fare calculation, booking state machine, geo) is used by both
server and apps; `packages/web` (API client, hooks, UI pieces, styles) is used by the three web apps.

## Run locally

Needs Node 22.13+ (uses the built-in `node:sqlite`, so there's nothing native to compile).

```powershell
npm install
copy .env.example .env      # DEV_MODE=true is fine locally
npm run dev:server
npm run dev:customer        # each in its own terminal
npm run dev:driver
npm run dev:admin
```

With `DEV_MODE=true` and no Google/Razorpay/SMS keys you can run the whole flow:

1. **Driver** (5174): dev login (or Google), then verify a mobile number. The OTP appears on screen (and in the server log). Fill in the profile, upload 4 documents, submit.
2. **Ops** (5175): use the dev login, then go to Drivers → pending → Approve.
3. **Driver**: Go online (allow location).
4. **Customer** (5173): dev login, verify phone (OTP on screen), add a car, then book. The location has to be inside Bengaluru. When testing from elsewhere, use your browser's DevTools → Sensors to set a Bengaluru location.
5. **Driver**: accept, then *I've arrived*, then enter the start OTP shown in the customer app. To end the trip, enter the end OTP.
6. **Customer**: pay. In dev the payment is simulated. Then rate the driver.
7. **Ops**: Driver payables → *Mark paid* after you transfer the money.

Tests: `npm test` (runs the full booking flow against an in-memory database).

## How it works

**Booking states**

```
requested → driver_assigned → driver_arrived → in_progress → completed → paid
    ↑ driver releases ┘            ┘
requested / driver_assigned / driver_arrived → cancelled (customer or ops)
```

Every change is an atomic conditional `UPDATE … WHERE status IN (…)`, so two drivers can't both
accept the same booking. Every change is also written to `booking_events` as an audit trail.

**Matching**: a new booking is offered to every approved, online, free driver within
`matchRadiusKm` who can drive that transmission and has sent a location in the last 10 minutes.
The first driver to accept gets it. Drivers who come online later also get open requests near them. If
nobody accepts within `offerTimeoutSec`, the booking turns amber in the ops dashboard, where
someone can assign any free driver by hand.

**Trip OTPs**: each booking has a 4-digit start OTP and a different end OTP. Only the customer's
app shows them, and only while they're needed. Five wrong attempts lock that booking's OTP for 15 minutes.

**Pricing** (editable in ops; every booking keeps a snapshot of the pricing it was booked at):
base fare for the first N minutes, plus a charge per started 15 minutes after that, plus a flat
night surcharge if any part of the trip falls between night start and end (IST). Commission
is a percentage of the total. All money is in integer paise.

**Payments**: the customer pays the actual fare after the trip ends, using Razorpay Checkout. The server
verifies the checkout signature, and the webhook (`/api/webhooks/razorpay`) covers customers who close
the app mid-payment. Customers with an unpaid trip can't book again. Driver payouts are settled by hand
(UPI or bank transfer) and recorded under Driver payables.

**Realtime**: Socket.IO events only signal that something changed, and the apps then refetch over
HTTP. The apps also poll every 15–20 s, so a dropped socket never leaves anyone stuck.

## Deploy to the Ubuntu VPS

One-time setup (Ubuntu 24.04):

```bash
# Node 24 LTS + Caddy
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt install -y nodejs git
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy

sudo useradd --system --create-home --home-dir /opt/driver-booking driverbooking
sudo -u driverbooking git clone <your-repo> /opt/driver-booking/app
sudo -u driverbooking mkdir -p /opt/driver-booking/data
cd /opt/driver-booking/app && sudo -u driverbooking cp .env.example .env
# edit .env: DEV_MODE=false, DATA_DIR=/opt/driver-booking/data, JWT_SECRET, Google, Razorpay, MSG91 keys
sudo -u driverbooking bash -c 'npm ci && npm run build'

sudo cp deploy/driver-booking.service /etc/systemd/system/
sudo systemctl enable --now driver-booking
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile   # edit the domains first
sudo systemctl reload caddy
```

Then set up backups: install [Litestream](https://litestream.io/install/) and use `deploy/litestream.yml`.
Later updates: `deploy/deploy.sh`.

Domains: `app.` (customer), `driver.`, `ops.` each serve their own app and proxy `/api` and `/socket.io`
to the same API, so there's no CORS to configure. Add all three as Authorized JavaScript origins on the Google
OAuth client.

## Before going live

- [ ] Razorpay live keys + webhook, with auto-capture turned on in Razorpay settings
- [ ] MSG91 (or another provider) with a DLT-registered OTP template
- [ ] Terms, privacy policy and a damage/liability policy (needed for Razorpay KYC too)
- [ ] GST registration and invoices, if applicable
- [ ] Real app icons (`node scripts/make-icons.mjs` only makes placeholders)
- [ ] Off-site backups running (Litestream) and a tested restore
- [ ] Turn offline caching back on: `selfDestroying: false` in the customer and driver `vite.config.ts`, once the test password is removed

## Next iterations (not built yet)

Scheduled bookings · outstation / one-way trips · cancellation fees · Razorpay Route for automatic
driver payouts · push notifications · masked calling · in-trip live location · native apps (React Native / Expo,
reusing `packages/shared`). The native driver app should come first, because a PWA can't report location in the background.
