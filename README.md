# GoTrip — Premium Edition

A MakeMyTrip-inspired travel booking platform with a real Node.js backend. This is the **premium upgrade** of the existing GoTrip project — the same backend, database, JWT auth, OTP, blockchain ledger, and Razorpay-style payment engine were kept and extended; the whole experience was redesigned to look and feel like a production travel site.

## What's new in this upgrade

- **Home page**: animated hero, auto-scrolling destination carousel, popular flight deals, hotel offers, holiday packages, bus & train offers, travel inspiration strip, customer reviews, FAQ accordion, newsletter signup, premium multi-column footer.
- **Flight results**: airline logos, visual flight timeline, departure/arrival terminals, duration, layovers, refundable badge, meal availability, baggage allowance, carbon emission estimate, aircraft type, fare policy, seat availability, and a live price-tick simulation while browsing.
- **Hotel results & detail pages**: image gallery with thumbnails, 5-star UI, guest rating + review count, amenity icons (WiFi, pool, spa, restaurant, parking, gym, breakfast), free cancellation & couple-friendly badges, location + map preview, discount badge, full price breakdown, wishlist heart, Book Now, and a detailed hotel page/modal.
- **Advanced search filters**: price range slider, stops, airline, departure/arrival time window, refundable-only, duration, hotel star rating, amenities, location, and sort options.
- **Payment page** (Razorpay/MMT-style): UPI (Google Pay, PhonePe, Paytm, BHIM), Cards (Visa/Mastercard/RuPay/Amex with full form + save card), Net Banking bank list, Wallets (Paytm/Amazon Pay/Mobikwik), EMI plans, coupon codes, gift cards, reward-point redemption, full fare summary (base fare, taxes, convenience fee, insurance, discount, coupon discount, final amount), booking summary, secure-payment badges, lock icon, success animation, failed page, and pending page with live polling.
- **PDF ticket**: redesigned to look like a real airline ticket — colored header, airline & company logo marks, PNR, QR code, barcode, passenger name, flight number, terminal, gate, boarding time, seat, class, baggage, meal, booking date, payment status, GST details, customer support info, terms & conditions, print-ready A4 layout.
- **Profile dashboard**: profile (with photo upload), booking history, saved travellers, wishlist, wallet & reward points, coupons, notifications, security (password change), and settings — as separate tabs.
- **Reviews**: write, edit, delete, star ratings, and image uploads.
- **AI travel assistant**: destination recommendations, hotel/flight suggestions, budget planning, trip planning, FAQ, demo weather notes, and nearby attractions, all answered from the site's real inventory.
- **UI**: glassmorphism cards, modern shadows/gradients, smooth animations, loading skeletons, and fully responsive layouts for mobile, tablet, and desktop, in both dark and light mode.

All of this was built directly into the existing project — the original `server.js`, `lib/*.js` modules, and `public/index.html` were extended in place, not replaced. JWT auth, OTP verification, booking history, reviews, wishlist, the AI assistant, PDF tickets, the blockchain ledger, and the Razorpay-style flow all still work exactly as before, just with a much richer UI and more data behind them.

## ⚠️ Important: this sandbox has no internet access

This project was built and tested inside a sandbox with **no outbound network access** (no real MongoDB Atlas, Razorpay, email/SMTP, or AI API could be reached, and no real payment gateway, QR/barcode scanner, or map tiles could be loaded). So that every feature you asked for still works end-to-end, the following pieces are **fully working, real code, but simulated locally instead of calling a real third-party service**:

| Feature | What's real | What's simulated |
|---|---|---|
| 🗄️ MongoDB database | Real document-store API: `find`, `findOne`, `insertOne`, `updateOne`, `deleteOne`, ObjectId-style ids (`lib/mongo.js`) | Backed by a local JSON file (`data/mongo.json`) instead of a real MongoDB server |
| 🔐 JWT login | Genuine 3-part JWT (header.payload.signature, HS256, base64url, `iat`/`exp` claims), built with Node's `crypto` (`lib/auth.js`) | Self-issued with a local secret instead of a hosted auth provider |
| 📧 Email OTP verification | Real 6-digit OTP generation, 10-minute expiry, resend flow (`lib/otp.js`) | Shown directly in the API response / UI as a "demo inbox" instead of actually emailed |
| 💳 Razorpay payment (UPI/Cards/Net Banking/Wallets/EMI) | Real order → payment → HMAC signature verification flow, same shape as the real Razorpay Checkout integration (`lib/razorpay.js`), plus success/failed/pending outcomes with live polling | Uses a fake test key and a mock "pay" step instead of contacting Razorpay or any bank/UPI app |
| 🎟️ Coupons, gift cards & reward points | Real validation, discount math, and wallet/points ledger (`lib/pricing.js`) | Coupon and gift-card codes are seeded locally, not looked up from a live promotions service |
| 🧾 QR code / barcode on PDF ticket | Rendered on the ticket for visual authenticity | Decorative graphics, not scannable real QR/barcode data |
| 🤖 AI travel assistant | Understands natural questions and recommends real options from the site's own inventory, including budget/trip planning and demo weather notes | Rule-based recommender, not a hosted LLM |
| ⛓️ Blockchain ledger | Real hash-chained, proof-of-work block structure (`lib/blockchain.js`) — mined, tamper-evident, verifiable | Local-only chain, not connected to Bitcoin/Ethereum or any public network |
| 🗺️ Map preview | Static styled map placeholder on hotel cards | Not a live Google Maps/Mapbox embed (no external map tiles reachable) |

Everything else — search & filters, hotel/flight detail pages, reviews & ratings, wishlist, profile dashboard & booking history, PDF ticket generation, live booking status, dark/light mode, mobile-responsive UI — is fully functional, real logic with no simulation involved.

If you run this on your own machine **with internet access**, you can swap in real credentials with minimal changes: point `lib/mongo.js` at a real MongoDB connection string, add your real Razorpay keys as env vars, wire `lib/otp.js` to a real email provider, and swap the QR/barcode graphics for a real code-generation library.

## Requirements

- [Node.js](https://nodejs.org) 18+ (no npm install needed — everything uses Node's built-in modules only).

## Running it

```bash
cd gotrip-fullstack
node server.js
```

Then open **http://localhost:4000** in your browser. (Change the port with `PORT=5000 node server.js`.)

## Try the full flow

1. Browse the home page: hero, destination carousel, flight deals, hotel offers, packages, bus/train offers, reviews, and FAQ.
2. Search a route with the advanced filters (price, stops, airline, refundable, duration, rating, amenities, sort).
3. Open a flight/hotel result to see the full detail view (timeline, terminals, baggage, amenities, gallery, map preview).
4. Click **Book Now** — sign up (check the on-screen **demo inbox** for your OTP) or log in.
5. In the payment modal, try UPI/Cards/Net Banking/Wallets/EMI, apply a coupon or gift card, redeem reward points, and review the full fare summary before paying.
6. Choose a simulated outcome (success/failed/pending) and watch the success animation, failure screen, or pending-with-live-polling screen.
7. Download your **PDF ticket** (real PDF, A4, print-ready), check **live booking status**, add items to your **wishlist**, leave a **review** with a photo, toggle **dark mode**, or ask the **AI assistant** (bottom-right) for trip/budget planning.
8. Visit your **profile dashboard** to manage your photo, saved travellers, wallet & points, coupons, notifications, security, and settings, and to see your full booking history.

## Project structure

```
gotrip-fullstack/
  server.js            Node http server + all API routes
  lib/
    mongo.js           simulated MongoDB-style document store (data/mongo.json)
    auth.js            password hashing (PBKDF2) + real JWT sign/verify
    otp.js             email OTP generation + expiry
    razorpay.js        Razorpay-style order/payment/signature simulation
    pricing.js         fare breakdown, coupons, gift cards, EMI plans, reward points
    pdfTicket.js       zero-dependency, airline-style PDF ticket generator
    blockchain.js      hash-chained, proof-of-work ledger
    ledger.js          bridges bookings/payments to the blockchain ledger
    inventory.js       flights/hotels/trains/buses/packages with rich detail fields & filters
  public/
    index.html         the GoTrip site (frontend: home, search, booking, payment, profile, assistant, dark mode)
    images/            destination & hero photos
  data/
    mongo.json         created automatically on first run (users, bookings, reviews, wishlist, orders, ledger)
```

## API reference

| Method | Route | Auth | Description |
|---|---|---|---|
| GET | `/api/health` | — | Health check |
| POST | `/api/auth/signup` | — | `{ name, email, password, phone }` → `{ pendingId, demoInbox }` |
| POST | `/api/auth/verify-otp` | — | `{ pendingId, otp }` → `{ token, user }` |
| POST | `/api/auth/resend-otp` | — | `{ pendingId }` → new `demoInbox` code |
| POST | `/api/auth/login` | — | `{ email, password }` → `{ token, user }` |
| GET | `/api/auth/me` | Bearer token | Current user |
| PUT | `/api/profile` | Bearer token | `{ name, phone, avatar }` → updated user |
| POST | `/api/security/change-password` | Bearer token | Change password |
| GET | `/api/search?type=&from=&to=&minPrice=&maxPrice=&maxStops=&minRating=&sort=&airlines=&refundableOnly=&amenities=` | — | Search with advanced filters |
| GET | `/api/reviews?itemName=` | — | Reviews + rating summary for an item |
| POST | `/api/reviews` | Bearer token | `{ itemName, rating, comment, images }` |
| PUT | `/api/reviews/:id` | Bearer token | Edit your review |
| DELETE | `/api/reviews/:id` | Bearer token | Delete your review |
| GET | `/api/wishlist` | Bearer token | Your wishlist |
| POST | `/api/wishlist` | Bearer token | `{ itemName, type, price }` → toggles wishlist item |
| GET | `/api/fare-breakdown?amount=` | — | Base fare / taxes / fees / insurance breakdown |
| POST | `/api/coupons/apply` | Bearer token | `{ code, amount }` → discount |
| POST | `/api/giftcards/apply` | Bearer token | `{ code }` → gift card balance |
| GET | `/api/travelers` / POST / PUT / DELETE | Bearer token | Manage saved travellers |
| GET | `/api/wallet` | Bearer token | Wallet balance & points |
| POST | `/api/wallet/topup` | Bearer token | Add money to wallet |
| GET | `/api/notifications` / POST `/api/notifications/:id/read` | Bearer token | Notifications |
| POST | `/api/payments/order` | Bearer token | `{ amount, itemName }` → fake Razorpay order |
| POST | `/api/payments/mock-complete` | Bearer token | `{ orderId, outcome }` → simulated payment (success/fail/pending) + signature |
| GET | `/api/payments/:orderId/pending-status` | Bearer token | Poll a pending payment until it resolves |
| POST | `/api/payments/verify` | Bearer token | `{ orderId, paymentId, signature }` → verifies signature |
| POST | `/api/bookings` | Bearer token | `{ type, itemName, amount, from, to, orderId, details, fareBreakdown, redeemPoints }` → creates booking + mines a ledger block |
| GET | `/api/bookings` | Bearer token | Lists your bookings with live status |
| GET | `/api/bookings/:id/status` | Bearer token | Computed live status for one booking |
| GET | `/api/bookings/:id/ticket.pdf` | Bearer token | Downloads a real, airline-style PDF ticket |
| GET | `/api/ledger` | — | Full blockchain ledger + validity check |
| POST | `/api/assistant` | — | `{ message }` → AI recommendation (destinations, hotels, flights, budget/trip planning, weather demo, FAQ) |

## Quality checks performed on this build

- Ran an automated Playwright suite covering signup+OTP, search+filters (incl. filter reset), flight/hotel detail view, wishlist, review write/edit, full payment flow (success, failed, and pending-with-polling outcomes), coupon apply, every profile dashboard tab, avatar upload, dark mode toggle, AI assistant reply, and both mobile (390×844) and tablet (800×1024) viewports — final run completed with **zero console errors and zero failed API requests**.
- Verified real PDF output end-to-end via a full signup → payment → booking → ticket-download flow (`file` reports a valid `PDF document, version 1.4`).
- Verified all destination/hotel images load correctly (valid JPEGs in `public/images/`).

## Notes

- All data (`data/mongo.json`) lives in a plain JSON file on your machine — delete it to reset the app.
- This is a demo/portfolio project. Don't use the auth, payment, or OTP code as-is for a real production app handling real money or real user data — swap in real MongoDB/Razorpay/email credentials first.
