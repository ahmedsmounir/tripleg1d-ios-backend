# TripleG1D Spaces — Native iOS (Swift / SwiftUI) Backend API Handover

> **Backend Stack:** Node.js + Express 5 (`express@^5.3.0`) + Prisma ORM (`@prisma/client@6.16.2`) + MySQL / TiDB Cloud  
> **Primary Entry Point:** `backend/server.js`  
> **API Base Path:** `/api`  
> **Target Audience:** Native iOS (Swift / SwiftUI) Developers & DevOps / Cloud Deployment Engineers

---

## Table of Contents

1. [Server & Cloud Deployment Readiness Audit](#1-server--cloud-deployment-readiness-audit)
2. [Authentication, Roles & Validation Rules](#2-authentication-roles--validation-rules)
3. [Complete API Endpoint Reference](#3-complete-api-endpoint-reference)
   - [Health & Status](#30-health--status)
   - [Module 1: Facilities & Dynamic Venue States](#31-module-1-facilities--dynamic-venue-states)
   - [Module 2: Authentication, Profile & Wallet](#32-module-2-authentication-profile--wallet)
   - [Module 3: Availability Engine, Friday Hours & Waitlist](#33-module-3-availability-engine-friday-hours--waitlist)
   - [Module 4: Bookings (1-Slot & 2-Slot Holds, Hold Release, Checkout, Reschedule & Cancel)](#34-module-4-bookings-1-slot--2-slot-holds-hold-release-checkout-reschedule--cancel)
   - [Module 5: QR Gate Passes, Check-In, SOS, Tasks, Analytics, Users & Admin Reports](#35-module-5-qr-gate-passes-check-in-sos-tasks-analytics-users--admin-reports)
   - [Module 6: Training Programs & Enrollments](#36-module-6-training-programs--enrollments)
   - [Module 7: Campus Events & Tournaments](#37-module-7-campus-events--tournaments)
   - [Module 8: Rewards, Persistent Offers & Promo Code Engine](#38-module-8-rewards-persistent-offers--promo-code-engine)
4. [iOS / SwiftUI Integration Notes](#4-ios--swiftui-integration-notes)
5. [Test Accounts Table (Roles Only)](#5-test-accounts-table-roles-only)

---

## 1. Server & Cloud Deployment Readiness Audit

### Runtime Configuration (`backend/server.js`)

| Setting | Current Implementation | Notes for iOS / Cloud |
| --- | --- | --- |
| **Port** | `process.env.PORT \|\| 5000` | Binds via `app.listen(PORT)` (Node binds to all interfaces `::` / `0.0.0.0` by default — compatible with Render & Railway). |
| **Base Path** | `/api` | Example local URL: `http://localhost:5000/api`. Production URL: `https://<your-service>.onrender.com/api` or `https://<your-service>.up.railway.app/api`. |
| **Health Check Route** | `GET /api/status` (also `GET /`) | **Always use `GET /api/status`** for Render/Railway health checks. `GET /` is shadowed by `express.static('../frontend')` whenever the `frontend/` directory exists on disk. |
| **CORS** | `app.use(cors())` | Wide-open CORS (`*`). Native `URLSession` ignores CORS, while web previews work without extra configuration. |
| **Body Payload Limit** | `express.json({ limit: '25mb' })` & `express.urlencoded({ extended: true, limit: '25mb' })` | Large limit accommodates Base64 image uploads for facilities, programs, and events. |
| **Rate Limiter** | In-memory IP limiter in `authMiddleware.js`: **120 req/min per IP** | Returns HTTP `429` when exceeded. **Cloud Proxy Caveat:** `app.set('trust proxy', 1)` is not currently set in `server.js`, so behind a reverse proxy (Render/Railway) multiple clients may share the proxy IP bucket if traffic spikes. |
| **OWASP Headers** | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `X-XSS-Protection: 1; mode=block` | Set globally on every response. |
| **Background Cron Jobs** | `initCronJobs()` via `node-cron` | Runs in-process: (1) on startup + every 60s cleans expired/orphaned `PENDING_PAYMENT` holds and lifts expired 1-day bans; (2) daily at `00:00` assigns `WELCOME-BACK-20` to inactive students/staff (21+ days). Deploy as a **single instance** to avoid duplicate cron execution. |

### Render / Railway Readiness Check (`backend/package.json`)

| Check | Status | Details & Action Required at Deploy Time |
| --- | --- | --- |
| **`start` script** | **READY** | `"start": "node server.js"` works cleanly out of the box. |
| **`prisma generate` during build** | **ACTION REQUIRED** | `backend/package.json` currently has **no** `"postinstall"` or `"build"` script, and `prisma` is listed under `devDependencies` (`"prisma": "6.16.2"`). On **Render** or **Railway**, configure: <br>• **Root Directory:** `backend` <br>• **Build Command:** `npm install --include=dev && npx prisma generate` <br>• **Start Command:** `npm start` |
| **Runtime Dependencies** | **READY** | All `require(...)` packages (`@prisma/client`, `bcryptjs`, `cors`, `dotenv`, `express`, `jsonwebtoken`, `node-cron`, `qrcode`) are declared in `dependencies`. Zero missing packages (`nodemailer` is installed though currently unused). |
| **Database Schema Push** | **MANUAL / CI** | Do **not** run destructive resets (`prisma migrate reset`). Schema updates use `npx prisma db push` against TiDB Cloud. |
| **App Transport Security (iOS ATS)** | **HTTPS REQUIRED** | iOS blocks plain HTTP in production builds. Deploy backend over HTTPS (Render/Railway provide automatic TLS) and only allow `localhost` exceptions in Debug builds if testing locally. |

### Required Environment Variables (Names Only — Never Commit Secrets)

Configure the following environment variables in Render / Railway (for the `backend` service):

| Variable Name | Required? | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | **Required** | MySQL / TiDB Cloud connection string (including SSL/TLS query parameters required by TiDB Cloud). |
| `JWT_SECRET` | **Required in Production** | Signing key for JWT auth tokens and HMAC-SHA256 QR gate pass signatures. Falls back to `'fallback-secret'` if unset — **must** be set to a strong random secret in production. |
| `PORT` | Optional | Listening port. Automatically injected by Render and Railway; defaults to `5000` locally. |

---

## 2. Authentication, Roles & Validation Rules

### JWT Authentication Flow

1. Authenticate via `POST /api/auth/register` or `POST /api/auth/login`.
2. Both endpoints return `{ token, user }`. Store `token` securely in **iOS Keychain** (never `UserDefaults`).
3. Send the token on all authenticated requests:
   ```http
   Authorization: Bearer <jwt_token>
   Content-Type: application/json
   Accept: application/json
   ```
4. **Token Lifetime:** `24h` (`expiresIn: '24h'`). There is currently no refresh-token endpoint — if any call returns HTTP `401`, clear the Keychain token and route the user back to the Login screen.
5. **JWT Payload Claims:** `{ id: Int, role: String, campus: String, currency: String, iat: Int, exp: Int }`.
6. **Fallback Note:** `server.js` decodes `Authorization: Bearer <token>` into `req.user`. If no valid Bearer token is provided, it falls back to `req.body.userId` or `req.query.userId` for backwards compatibility with legacy web calls. **Native iOS must always send `Authorization: Bearer <token>`.**

### Platform Enums

- **`Role`:** `STUDENT`, `STAFF`, `COACH`, `FACILITY_STAFF`, `EXTERNAL_GUEST`, `ADMIN`
- **`Campus`:** `GIU`, `GUC`, `BERLIN`, `ULM`
- **`VenueState`:** `OPEN`, `EXAM_HALL`, `EVENT`, `TOURNAMENT`, `MAINTENANCE`
- **`BookingStatus`:** `PENDING_PAYMENT`, `CONFIRMED`, `CHECKED_IN`, `COMPLETED`, `CANCELLED`, `EXPIRED`, `NO_SHOW`
- **`PaymentStatus`:** `PENDING`, `COMPLETED`, `PAID`, `FAILED`, `REFUNDED`, `CANCELLED`
- **`PaymentMethod`:** `UNIVERSITY_CREDIT`, `WALLET`, `CARD`, `VISA`, `MOBILE_WALLET`, `CASH`, `FREE_VISIT`
- **`TaskType`:** `PREP`, `CLEAN_UP`, `MAINTENANCE_INSPECTION`, `EMERGENCY_SOS`
- **Offer `audience`:** `ALL`, `INTERNAL` (non-guests), `EXTERNAL` (`EXTERNAL_GUEST` only)
- **Offer `appliesTo`:** `ALL`, `BOOKING`, `PROGRAM`, `EVENT`, `TOURNAMENT`

### Registration & Profile Validation Rules (`authController.js`)

| Field | Rule | Failure Status |
| --- | --- | --- |
| `fullName` | Required. Letters (English, Latin extended, Arabic) and spaces only (`/^[A-Za-z\u00C0-\u024F\u0600-\u06FF\s]+$/`), must contain at least one letter. No digits or symbols. | `400` |
| `email` | Required, valid email format, unique across all users. | `400` (register) / `409` (profile update) |
| `phone` | Required. **Strictly 11 numeric digits starting with `0`** (`/^0\d{10}$/`, e.g., `01012345678`). Spaces are stripped before validation. Must be unique across all users. | `400` (format) / `409` (duplicate) |
| `password` | Required. Minimum **8 characters**, at least **1 uppercase letter (`A-Z`)**, **1 digit (`0-9`)**, and **1 symbol** (non-alphanumeric, non-space, e.g., `!@#$%^&*`). | `400` |
| `universityId` | Required for `STUDENT`, `STAFF`, and `COACH`. Must be unique across all users. | `400` (missing) / `409` (duplicate) |
| `nationalId` | Required for `EXTERNAL_GUEST`. | `400` |
| `campus` | `GIU`, `GUC`, `BERLIN`, or `ULM`. `EXTERNAL_GUEST` defaults to `GIU`. Sets user `currency` (`EUR` for `BERLIN`/`ULM`, `EGP` for `GIU`/`GUC`). | — |
| **Starting Wallet Balance** | Every newly registered user starts with `universityCredit: 0.00` (no signup credit bonus). | — |

### Global Error Response Shape

Controllers return JSON errors with a human-readable `message` (and optional Arabic `messageAr` / `error` / `field`):

```json
{
  "message": "Phone number must be exactly 11 digits starting with 0 (e.g. 01012345678)."
}
```

> **Note:** `scheduleController.js` validation errors use `{ "error": "..." }`, and `500` errors include both `"message"` and `"error"`. Global Prisma conflicts (`P2002`) return `409` `{ "message": "...", "field": [...] }`, missing records (`P2025`) return `404`, and rate limit violations return `429`. Always decode `message ?? error` on iOS!

---

## 3. Complete API Endpoint Reference

### 3.0 Health & Status

#### `GET /api/status` *(Alias: `GET /`)*
- **Auth:** Public
- **Headers / Query:** None
- **Success Response (`200 OK`):**
```json
{
  "system": "TripleG1D Multi-Campus Facility Booking Engine (REST API)",
  "status": "ONLINE",
  "campuses": ["GIU", "GUC", "BERLIN", "ULM"],
  "bridgeUrl": "http://localhost:5000/apiBridge.js",
  "endpoints": {
    "facilities": "GET /api/public/facilities",
    "login": "POST /api/auth/login",
    "register": "POST /api/auth/register",
    "schedules": "GET /api/schedules/:facilityId",
    "holdSlot": "POST /api/bookings/hold",
    "checkout": "POST /api/bookings/checkout",
    "reschedule": "PATCH /api/bookings/:bookingId/reschedule",
    "programStudents": "GET /api/programs/:programId/students",
    "analytics": "GET /api/operations/analytics",
    "reports": "GET /api/admin/reports",
    "validateCode": "POST /api/rewards/validate-code"
  }
}
```
- **Errors:** `429`

---

### 3.1 Module 1: Facilities & Dynamic Venue States

> **Categories supported:** `sport`, `tutorial`, `labs`, `study`, `lecture`, `events`, `work`, `print` (Stationery & Printing Space — always free `isFree: true`), `music` (Theater & Music Studio).

#### `GET /api/public/facilities` *(Alias: `GET /api/admin/facilities`)*
- **Auth:** Public
- **Query Parameters:**
  - `campus` (optional): `GIU` | `GUC` | `BERLIN` | `ULM` | `ALL`
  - `category` (optional): e.g. `sport`, `tutorial`, `labs`, `lecture`, `events`, `work`, `print`, `music`, `ALL`
  - `lang` (optional, default `en`): `en` | `ar`
- **Success Response (`200 OK`):**
```json
{
  "message": "Multi-campus facilities fetched successfully",
  "count": 1,
  "data": [
    {
      "id": 1,
      "name": "GIU Padel Court 1",
      "nameAr": "ملعب بادل ١ - الجامعة الألمانية الدولية",
      "category": "sport",
      "sportType": "Padel",
      "campus": "GIU",
      "currency": "EGP",
      "isFree": false,
      "location": "GIU Athletics Complex • Court 1",
      "building": null,
      "floor": null,
      "room": null,
      "capacity": 4,
      "description": "Panoramic championship padel court...",
      "imageUrl": "data:image/svg+xml;utf8,...",
      "image": "data:image/svg+xml;utf8,...",
      "venueState": "OPEN",
      "rules": "Non-marking court shoes required.",
      "rulesAr": "يلزم ارتداء حذاء رياضي مناسب للملعب.",
      "announcement": "Open for students, staff, and external commercial bookings.",
      "announcementAr": "مفتوح للطلاب والموظفين والحجوزات الخارجية.",
      "studentPrice": 100,
      "staffPrice": 100,
      "guestPrice": 350,
      "externalPrice": 350,
      "twoSlotStudentPrice": 180,
      "twoSlotStaffPrice": 180,
      "twoSlotGuestPrice": 650,
      "twoSlotExternalPrice": 650,
      "studentPrice2Slots": 180,
      "staffPrice2Slots": 180,
      "guestPrice2Slots": 650,
      "externalPrice2Slots": 650,
      "peakSurcharge": 0,
      "hoursPlayed": 4,
      "maintenanceLimit": 50,
      "isActive": true,
      "createdAt": "2026-12-01T10:00:00.000Z"
    }
  ]
}
```
- **Errors:** `429`, `500`

#### `POST /api/public/facilities` *(Alias: `POST /api/admin/facilities`)*
- **Auth:** `ADMIN` (send `Authorization: Bearer <token>`)
- **Request Body:**
```json
{
  "name": "Room M.204",
  "category": "tutorial",
  "sportType": "Tutorial Rooms and Labs",
  "campus": "GIU",
  "location": "Building M · 2nd floor · Room M.204",
  "building": "M",
  "floor": "2",
  "room": "Room M.204",
  "capacity": 30,
  "venueState": "OPEN",
  "description": "Smart tutorial room with projector.",
  "rules": "No food or drinks.",
  "imageUrl": "data:image/jpeg;base64,...",
  "isFree": false,
  "studentPrice": 50,
  "staffPrice": 50,
  "guestPrice": 150,
  "externalPrice": 150,
  "twoSlotStudentPrice": 85,
  "twoSlotStaffPrice": 85,
  "twoSlotGuestPrice": 260,
  "twoSlotExternalPrice": 260,
  "peakSurcharge": 0
}
```
  - Required: `name`. Optional: `building`, `floor`, `room`, `nameAr`, `rules`, `rulesAr`, `announcement`, `announcementAr`, `capacity`, `venueState`, `imageUrl`/`image`, `isFree`, `maintenanceLimit`.
  - When `category` is `"print"` or `isFree: true`, all prices default to `0` automatically.
  - Auto-generates initial 7 days of hourly schedule slots (Friday 08:00–23:00; Sat–Thu 17:00–23:00).
- **Success Response (`201 Created`):**
```json
{
  "message": "Facility created successfully and initial schedule slots generated.",
  "facility": { "id": 12, "name": "Room M.204", "campus": "GIU", "currency": "EGP", "...": "..." },
  "data": { "id": 12, "name": "Room M.204", "campus": "GIU", "currency": "EGP", "...": "..." }
}
```
- **Errors:** `400`, `429`, `500`

#### `PATCH /api/public/facilities/:id` *(Aliases: `PUT /api/public/facilities/:id`, `PATCH`/`PUT /api/admin/facilities/:id`)*
- **Auth:** `ADMIN`
- **Request Body (all fields optional — send only fields to update):**
```json
{
  "name": "GIU Padel Court 1",
  "campus": "GIU",
  "building": null,
  "floor": null,
  "room": null,
  "studentPrice": 120,
  "staffPrice": 120,
  "guestPrice": 380,
  "externalPrice": 380,
  "twoSlotStudentPrice": 200,
  "twoSlotStaffPrice": 200,
  "twoSlotGuestPrice": 680,
  "twoSlotExternalPrice": 680,
  "venueState": "OPEN"
}
```
- **Success Response (`200 OK`):**
```json
{
  "message": "Facility \"GIU Padel Court 1\" updated successfully.",
  "facility": { "id": 1, "...": "..." },
  "data": { "id": 1, "...": "..." }
}
```
- **Errors:** `400`, `404`, `429`, `500`

#### `DELETE /api/public/facilities/:id` *(Alias: `DELETE /api/admin/facilities/:id`)*
- **Auth:** `ADMIN`
- **Success Response (`200 OK`):**
```json
{
  "message": "Facility \"Room M.204\" and its schedules/bookings were deleted successfully.",
  "deletedId": 12
}
```
- **Errors:** `400`, `404`, `429`, `500`

#### `PATCH /api/public/facilities/:id/state`
- **Auth:** `ADMIN` / `FACILITY_STAFF`
- **Request Body:**
```json
{
  "venueState": "MAINTENANCE",
  "announcement": "Closed for turf resurfacing",
  "announcementAr": "مغلق للصيانة"
}
```
- **Success Response (`200 OK`):**
```json
{
  "message": "Facility state changed to MAINTENANCE. Bookings automatically adjusted.",
  "messageAr": "تم تغيير حالة المرفق إلى MAINTENANCE",
  "facility": { "id": 1, "venueState": "MAINTENANCE", "...": "..." }
}
```
- **Errors:** `404`, `429`, `500`

#### `POST /api/public/seed`
- **Auth:** Internal / Dev Seed Only (**WARNING:** calls `facility.deleteMany()` before inserting default 3 facilities — do NOT expose in iOS app!)
- **Success Response (`201 Created`):** `{ "message": "Bilingual (EN/AR) facilities seeded...", "result": { "count": 3 } }`

---

### 3.2 Module 2: Authentication, Profile & Wallet

#### `POST /api/auth/register`
- **Auth:** Public
- **Request Body:**
```json
{
  "fullName": "Jana Mohamed",
  "email": "jana.mohamed@student.giu-uni.de",
  "password": "Password1!",
  "role": "STUDENT",
  "campus": "GIU",
  "universityId": "13004422",
  "faculty": "Computer Science",
  "phone": "01012345678",
  "nationalId": null
}
```
  - Required: `fullName`, `email`, `password`, `phone`, plus `universityId` (for `STUDENT`/`STAFF`/`COACH`) OR `nationalId` (for `EXTERNAL_GUEST`).
  - Optional: `role` (default `STUDENT`), `campus` (default `GIU`), `faculty`.
- **Success Response (`201 Created`):**
```json
{
  "message": "Account created successfully! Please sign in.",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": 105,
    "fullName": "Jana Mohamed",
    "email": "jana.mohamed@student.giu-uni.de",
    "role": "STUDENT",
    "campus": "GIU",
    "currency": "EGP",
    "universityId": "13004422",
    "faculty": "Computer Science",
    "phone": "01012345678",
    "nationalId": null,
    "universityCredit": 0,
    "penaltyFee": 0,
    "cancellationCount": 0,
    "bannedUntil": null,
    "discountCode": null,
    "preferredLang": "en",
    "bonusPoints": 0,
    "enrolledPrograms": 0
  }
}
```
- **Errors:** `400` (validation/duplicate email), `409` (duplicate phone or universityId), `429`, `500`

#### `POST /api/auth/login`
- **Auth:** Public
- **Request Body:**
```json
{
  "email": "jana.mohamed@student.giu-uni.de",
  "password": "Password1!"
}
```
- **Success Response (`200 OK`):**
```json
{
  "message": "Login successful",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": 105,
    "fullName": "Jana Mohamed",
    "email": "jana.mohamed@student.giu-uni.de",
    "role": "STUDENT",
    "campus": "GIU",
    "currency": "EGP",
    "universityId": "13004422",
    "faculty": "Computer Science",
    "phone": "01012345678",
    "nationalId": null,
    "universityCredit": 250,
    "penaltyFee": 0,
    "cancellationCount": 0,
    "bannedUntil": null,
    "discountCode": null,
    "preferredLang": "en",
    "bonusPoints": 50,
    "enrolledPrograms": 1
  }
}
```
- **Errors:** `401` (`Invalid email or password`), `429`, `500`

#### `GET /api/auth/me`
- **Auth:** Any Authenticated (`Authorization: Bearer <token>`)
- **Success Response (`200 OK`):**
```json
{
  "user": {
    "id": 105,
    "fullName": "Jana Mohamed",
    "email": "jana.mohamed@student.giu-uni.de",
    "role": "STUDENT",
    "campus": "GIU",
    "currency": "EGP",
    "universityId": "13004422",
    "faculty": "Computer Science",
    "phone": "01012345678",
    "nationalId": null,
    "universityCredit": 250,
    "penaltyFee": 0,
    "cancellationCount": 0,
    "bannedUntil": null,
    "discountCode": null,
    "preferredLang": "en",
    "bonusPoints": 50,
    "enrolledPrograms": 1
  }
}
```
- **Errors:** `401`, `404`, `429`, `500`

#### `PATCH /api/auth/profile` *(Aliases: `PUT /api/users/profile`, `PATCH /api/users/settings`)*
- **Auth:** Any Authenticated
- **Request Body (all optional — send only fields to update):**
```json
{
  "fullName": "Jana Mohamed",
  "email": "jana.new@student.giu-uni.de",
  "phone": "01099887766",
  "faculty": "Engineering",
  "campus": "BERLIN",
  "universityId": "13004422",
  "preferredLang": "en",
  "currentPassword": "Password1!",
  "newPassword": "NewPassword2@"
}
```
  - Note: Changing `campus` to `BERLIN` or `ULM` automatically updates `user.currency` to `"EUR"`.
- **Success Response (`200 OK`):** `{ "message": "Profile and settings updated successfully.", "user": { ... } }`
- **Errors:** `400` (validation / wrong currentPassword), `401`, `404`, `409` (email/phone/universityId conflict), `429`, `500`

#### `POST /api/wallet/topup` *(Alias: `POST /api/users/wallet/topup`)*
- **Auth:** Any Authenticated
- **Request Body:**
```json
{
  "amount": 250,
  "cardHolderName": "Jana Mohamed",
  "cardNumber": "4111111111111234",
  "expiry": "12/28",
  "cvv": "123"
}
```
  - Validations: `amount` `10..50000`, `cardHolderName` >= 3 chars, `cardNumber` 16 digits, `expiry` future `MM/YY`, `cvv` 3 digits. Currency matches user's campus (`EUR` for `BERLIN`/`ULM`, `EGP` otherwise).
- **Success Response (`200 OK`):**
```json
{
  "message": "Added EGP 250.00 to your wallet via Visa •••• 1234.",
  "currency": "EGP",
  "amountAdded": 250,
  "universityCredit": 250,
  "user": {
    "id": 105,
    "fullName": "Jana Mohamed",
    "email": "jana.mohamed@student.giu-uni.de",
    "role": "STUDENT",
    "campus": "GIU",
    "currency": "EGP",
    "universityCredit": 250,
    "penaltyFee": 0,
    "bonusPoints": 0
  },
  "transaction": {
    "id": "topup-44",
    "rawId": 44,
    "title": "Visa Top-Up •••• 1234",
    "description": "Visa Top-Up •••• 1234",
    "amount": 250,
    "price": 250,
    "currency": "EGP",
    "paymentMethod": "Visa •••• 1234",
    "paymentStatus": "PAID",
    "transactionRef": "TOPUP-VISA-1234-1765580000000-412",
    "createdAt": "2026-12-13T12:00:00.000Z",
    "startsAt": "2026-12-13T12:00:00.000Z",
    "isTopUp": true
  }
}
```
- **Errors:** `400`, `401`, `404`, `429`, `500`

#### `GET /api/wallet/transactions` *(Alias: `GET /api/users/wallet/transactions`)*
- **Auth:** Any Authenticated
- **Returns:** Only wallet top-up history (excludes program/event/booking charges).
- **Success Response (`200 OK`):**
```json
{
  "message": "Wallet transactions fetched successfully",
  "count": 1,
  "data": [
    {
      "id": "topup-44",
      "rawId": 44,
      "title": "Visa Top-Up •••• 1234",
      "description": "Visa Top-Up •••• 1234",
      "amount": 250,
      "price": 250,
      "currency": "EGP",
      "paymentMethod": "Visa Top-Up •••• 1234",
      "paymentStatus": "PAID",
      "transactionRef": "TOPUP-VISA-1234-1765580000000-412",
      "createdAt": "2026-12-13T12:00:00.000Z",
      "startsAt": "2026-12-13T12:00:00.000Z",
      "isTopUp": true
    }
  ]
}
```
- **Errors:** `429`, `500`

---

### 3.3 Module 3: Availability Engine, Friday Hours & Waitlist

#### `GET /api/schedules/:facilityId`
- **Auth:** Public
- **Query Parameters:**
  - `date` (optional, default today in `Africa/Cairo`): `YYYY-MM-DD`
- **Operating Hours Rule:**
  - **Fridays ONLY:** Auto-generates & returns **15 hourly slots from `08:00` to `23:00`** (`08:00–09:00` through `22:00–23:00`).
  - **Saturday through Thursday:** Auto-generates & returns **6 hourly slots from `17:00` to `23:00`** (`17:00–18:00` through `22:00–23:00`).
  - Past dates or elapsed slots on today (`Africa/Cairo` time) return `isAvailable: false` with `blockReason: "Past date"` or `"Passed"`.
  - Free `Stationery & Printing Space` (`category: "print"`) remains `isAvailable: true` for multiple concurrent visitors and reports `visitCount`.
- **Success Response (`200 OK`):**
```json
{
  "facilityId": 1,
  "date": "2026-12-25",
  "isFriday": true,
  "openingHours": "08:00 - 23:00",
  "bookingWindowDays": null,
  "unlimitedAdvanceBooking": true,
  "totalSlots": 15,
  "schedules": [
    {
      "id": 901,
      "facilityId": 1,
      "date": "2026-12-25T00:00:00.000Z",
      "startTime": "08:00",
      "endTime": "09:00",
      "durationHrs": 1,
      "isAvailable": true,
      "blockReason": null,
      "visitCount": 0
    }
  ]
}
```
- **Errors:** `400` (`{ "error": "Invalid facilityId" }` or invalid date format), `429`, `500`

#### `POST /api/schedules/admin/add`
- **Auth:** `ADMIN`
- **Request Body:**
```json
{
  "facilityId": 1,
  "date": "2026-12-25",
  "startTime": "14:00",
  "endTime": "15:00",
  "durationHrs": 1
}
```
- **Success Response (`201 Created`):** `{ "message": "Schedule slot created", "slot": { ... } }`
- **Errors:** `409` (duplicate slot), `429`, `500`

#### `POST /api/schedules/admin/tournament-block`
- **Auth:** `ADMIN`
- **Request Body:**
```json
{
  "facilityId": 1,
  "startDate": "2026-12-20",
  "endDate": "2026-12-22",
  "blockReason": "GIU Open Padel Championship"
}
```
- **Success Response (`200 OK`):** `{ "message": "Facility switched to TOURNAMENT mode and schedules locked.", "slotsBlocked": 18 }`
- **Errors:** `404`, `429`, `500`

#### `POST /api/schedules/waitlist`
- **Auth:** Any Authenticated
- **Request Body:** `{ "scheduleId": 901 }`
- **Success Response (`201 Created`):**
```json
{
  "message": "Added to waitlist. You will be notified immediately if this slot is cancelled.",
  "waitlistEntry": {
    "id": 7,
    "userId": 105,
    "scheduleId": 901,
    "notified": false,
    "createdAt": "2026-12-13T12:15:00.000Z"
  }
}
```
- **Errors:** `429`, `500`

---

### 3.4 Module 4: Bookings (1-Slot & 2-Slot Holds, Hold Release, Checkout, Reschedule & Cancel)

> **Pricing Rule:**
> - **1 slot:** Uses the facility's explicit 1-slot price for the user's role (Internal for `STUDENT`/`STAFF`/`COACH`/`FACILITY_STAFF`/`ADMIN`; External for `EXTERNAL_GUEST`).
> - **2 consecutive slots:** Uses the facility's explicit **2-slot price** (`twoSlotStudentPrice`/`twoSlotGuestPrice`); falls back to `2 × 1-slot price` only if an unedited legacy venue has `2-slot price <= 0`.
> - **Free Stationery & Printing Space (`isFree: true`):** `totalAmount = 0`, bypasses payment checks & wallet deduction, keeps slot open for additional visitors.

#### `POST /api/bookings/hold`
- **Auth:** Any Authenticated
- **Behavior:** Atomically locks **1 slot** OR **2 consecutive hourly slots** for 5 minutes (`lockedUntil`). Returns authoritative server pricing for the Payment Sheet.
- **Request Body (1 slot OR 2 consecutive slots):**
```json
{
  "facilityId": 1,
  "scheduleId": 901,
  "scheduleIds": [901, 902]
}
```
  - You may pass either `scheduleId` (single Int or `[Int, Int]`) or `scheduleIds` (`[Int]` or `[Int, Int]`). Max 2 slots; must be on the same facility, same date, and consecutive (`slot1.endTime == slot2.startTime`).
- **Success Response (`201 Created`):**
```json
{
  "message": "2 consecutive slots held for 5 minutes! Complete payment before lock expires.",
  "messageAr": "تم حجز الموعد مؤقتاً لمدة ٥ دقائق لإتمام الدفع.",
  "data": {
    "id": 512,
    "userId": 105,
    "facilityId": 1,
    "scheduleId": 901,
    "secondScheduleId": 902,
    "slotCount": 2,
    "currency": "EGP",
    "scheduleIds": [901, 902],
    "status": "PENDING_PAYMENT",
    "lockedUntil": "2026-12-13T12:25:00.000Z",
    "schedule": {
      "id": 901,
      "date": "2026-12-25T00:00:00.000Z",
      "startTime": "08:00",
      "endTime": "10:00",
      "durationHrs": 2
    },
    "facility": { "...": "..." }
  },
  "booking": { "...same as data..." },
  "scheduleIds": [901, 902],
  "slotCount": 2,
  "currency": "EGP",
  "pricing": {
    "isFree": false,
    "slotCount": 2,
    "currency": "EGP",
    "basePrice": 180,
    "isPeakHour": false,
    "peakFee": 0,
    "penaltyFee": 0,
    "subtotal": 180,
    "totalAmount": 180
  }
}
```
- **Errors:** `400` (past slot / non-consecutive / locked venue), `401`, `403` (active 1-day cancellation ban), `404`, `409` (slot already held/booked), `429`, `500`

#### `DELETE /api/bookings/hold/:bookingId` *(Alias: `POST /api/bookings/hold/:bookingId/release`)*
- **Auth:** Owner or `ADMIN`
- **Behavior:** Immediately deletes an unpaid `PENDING_PAYMENT` hold and unlocks both `scheduleId` and `secondScheduleId` (`isAvailable: true`) with **zero penalty** and **zero `cancellationCount` increment**. Call this whenever the iOS user dismisses the payment sheet without paying!
- **Success Response (`200 OK`):**
```json
{
  "message": "Unpaid slot hold released and time slot(s) unlocked with zero penalty.",
  "released": true,
  "bookingId": 512,
  "unlockedScheduleIds": [901, 902]
}
```
- **Errors:** `400`, `403`, `429`, `500`

#### `POST /api/bookings/checkout`
- **Auth:** Any Authenticated
- **Behavior:** Finalizes a held booking (`bookingId`) OR directly books 1–2 slots (`scheduleIds`). Enforces `appliesTo: "BOOKING"` on any submitted `discountCode`, computes discounted total before checking wallet balance, records 20%/80% maintenance split, marks promo code used atomically, and schedules ground-staff PREP/CLEAN_UP tasks.
- **Supported Payment Methods:**
  - `UNIVERSITY_CREDIT` (Wallet — deducts `totalAmount` from `user.universityCredit`, fails `400` if insufficient)
  - `CARD` / `VISA` (Marks `PAID`, does not deduct wallet)
  - `MOBILE_WALLET` (Requires `mobileWalletPhone` matching `/^0\d{10}$/`, marks `PAID`, stores masked phone `010****5678`, does not deduct wallet)
  - `CASH` (Marks `PENDING`, pay at venue, does not deduct wallet)
  - `FREE_VISIT` (Automatic for free Stationery & Printing Space)
- **Request Body:**
```json
{
  "facilityId": 1,
  "bookingId": 512,
  "scheduleId": 901,
  "scheduleIds": [901, 902],
  "paymentMethod": "MOBILE_WALLET",
  "mobileWalletPhone": "01012345678",
  "cardLast4": null,
  "discountCode": "SUMMER20"
}
```
  - Required: `bookingId` OR `scheduleIds`/`scheduleId`; plus `mobileWalletPhone` when `paymentMethod === "MOBILE_WALLET"`.
  - Optional: `discountCode`, `cardLast4`, `paymentGateway` (alias of `paymentMethod`).
- **Success Response (`201 Created`):**
```json
{
  "message": "Booking confirmed, payment processed, and ground staff tasks scheduled!",
  "messageAr": "تم تأكيد الحجز وإتمام الدفع وجدولة مهام فريق العمل بنجاح!",
  "user": {
    "id": 105,
    "universityCredit": 250,
    "penaltyFee": 0,
    "discountCode": null,
    "currency": "EGP"
  },
  "data": {
    "booking": {
      "id": 512,
      "userId": 105,
      "facilityId": 1,
      "scheduleId": 901,
      "secondScheduleId": 902,
      "slotCount": 2,
      "currency": "EGP",
      "scheduleIds": [901, 902],
      "status": "CONFIRMED",
      "lockedUntil": null,
      "qrCodeHash": null,
      "schedule": { "startTime": "08:00", "endTime": "10:00", "durationHrs": 2, "date": "2026-12-25T00:00:00.000Z" },
      "facility": { "...": "..." },
      "transaction": {
        "id": 88,
        "amount": "144.00",
        "currency": "EGP",
        "discountCode": "SUMMER20",
        "discountAmount": "36.00",
        "maintenanceFundCut": "28.80",
        "netFacilityRevenue": "115.20",
        "paymentMethod": "MOBILE_WALLET",
        "paymentMethodType": "MOBILE_WALLET",
        "mobileWalletPhone": "010****5678",
        "paymentStatus": "PAID",
        "transactionRef": "MOBILE_WALLET-512-1765580500000-231"
      }
    },
    "transaction": { "...same as booking.transaction..." },
    "user": { "...": "..." },
    "pricingBreakdown": {
      "slotCount": 2,
      "currency": "EGP",
      "basePrice": 180,
      "isPeakHour": false,
      "peakFee": 0,
      "penaltyFee": 0,
      "subtotal": 180,
      "discountCode": "SUMMER20",
      "discountPercent": 20,
      "discountAmount": 36,
      "totalAmount": 144,
      "gatewayUsed": "MOBILE_WALLET",
      "maintenanceFundCut": 28.8,
      "netFacilityRevenue": 115.2
    },
    "maintenanceAutoLocked": false
  }
}
```
- **Errors:** `400` (insufficient balance / invalid mobile phone / wrong `appliesTo` scope / expired code), `401`, `403`, `404`, `409` (code already used / slot already booked), `429`

#### `GET /api/bookings/my-bookings`
- **Auth:** Any Authenticated
- **Behavior:** Returns all real bookings for the authenticated user (`CONFIRMED`, `CHECKED_IN`, `COMPLETED`, `CANCELLED`, `NO_SHOW`). **Never returns unpaid `PENDING_PAYMENT` or `EXPIRED` ghost holds.** For 2-slot bookings, `schedule.startTime` is slot 1's start and `schedule.endTime` is slot 2's end (`durationHrs: 2`).
- **Success Response (`200 OK`):**
```json
{
  "message": "User bookings fetched successfully",
  "messageAr": "تم جلب حجوزاتك بنجاح",
  "count": 1,
  "data": [
    {
      "id": 512,
      "userId": 105,
      "facilityId": 1,
      "scheduleId": 901,
      "secondScheduleId": 902,
      "slotCount": 2,
      "currency": "EGP",
      "scheduleIds": [901, 902],
      "status": "CONFIRMED",
      "qrCodeHash": "G1D-512-ab12cd34...",
      "checkedInAt": null,
      "createdAt": "2026-12-13T12:20:00.000Z",
      "facility": { "id": 1, "name": "GIU Padel Court 1", "campus": "GIU", "category": "sport", "isFree": false, "...": "..." },
      "schedule": { "id": 901, "date": "2026-12-25T00:00:00.000Z", "startTime": "08:00", "endTime": "10:00", "durationHrs": 2 },
      "transaction": { "id": 88, "amount": "144.00", "currency": "EGP", "paymentMethod": "MOBILE_WALLET", "paymentStatus": "PAID" }
    }
  ]
}
```
- **Errors:** `429`, `500`

#### `PATCH /api/bookings/:bookingId/reschedule` *(Aliases: `PUT`, `POST`)*
- **Auth:** Owner or `ADMIN`
- **Behavior:** Atomically releases old 1 or 2 schedule slot(s) and locks new 1 or 2 consecutive slot(s) with no double-charge and no cancellation penalty.
- **Request Body:**
```json
{
  "scheduleId": 905,
  "scheduleIds": [905, 906]
}
```
  - Alternative: `{ "date": "2026-12-26", "startTime": "18:00", "endTime": "19:00" }`
- **Success Response (`200 OK`):**
```json
{
  "message": "Booking rescheduled to 2026-12-25 (12:00 – 14:00). No additional fee or penalty applied.",
  "messageAr": "تم تغيير موعد الحجز بنجاح دون أي رسوم إضافية.",
  "data": { "id": 512, "scheduleId": 905, "secondScheduleId": 906, "slotCount": 2, "...": "..." },
  "booking": { "...same as data..." }
}
```
- **Errors:** `400`, `403`, `404`, `409` (target slot unavailable), `429`, `500`

#### `DELETE /api/bookings/:bookingId/cancel`
- **Auth:** Owner or `ADMIN`
- **Business Rules:**
  - Unlocks both `scheduleId` and `secondScheduleId` and notifies waitlisted users.
  - **Refund Policy:** Paid bookings (`UNIVERSITY_CREDIT`, `CARD`, `MOBILE_WALLET`) refund **100%** to `user.universityCredit` if cancelled **> 3 hours** before start, or **50%** if cancelled **<= 3 hours** before start. `CASH` and `FREE_VISIT` refund `0`.
  - **Ban Policy:** Increments `cancellationCount`; triggers a **24-hour booking ban** (`bannedUntil`) on every 5th cancellation (`cancellationCount % 5 === 0`).
- **Success Response (`200 OK`):**
```json
{
  "message": "Booking cancelled more than 3 hours in advance. 100% refund (144.00 EGP) returned to your wallet. (Cancellations: 1/5 before a 1-day ban).",
  "messageAr": "...",
  "currency": "EGP",
  "isFreeBooking": false,
  "isCashBooking": false,
  "isLateCancel": false,
  "hoursUntilSlot": 288.5,
  "refundAmount": 144,
  "deductionAmount": 0,
  "cancellationCount": 1,
  "bannedUntil": null,
  "user": {
    "id": 105,
    "universityCredit": 394,
    "penaltyFee": 0,
    "cancellationCount": 1,
    "bannedUntil": null,
    "currency": "EGP"
  },
  "waitlistAlertsSent": []
}
```
- **Errors:** `400` (already cancelled), `403`, `404`, `429`, `500`

---

### 3.5 Module 5: QR Gate Passes, Check-In, SOS, Tasks, Analytics, Users & Admin Reports

#### `GET /api/bookings/ticket/:bookingId`
- **Auth:** Booking Owner or `ADMIN`
- **Success Response (`200 OK`):**
```json
{
  "message": "HMAC-SHA256 signed gate pass generated successfully",
  "messageAr": "تم إنشاء تصريح البوابة المشفر بنجاح",
  "ticketDetails": {
    "bookingId": 512,
    "qrCodeHash": "G1D-512-9a8b7c6d5e4f3a2b1c0d9e8f",
    "signatureAlgorithm": "HMAC-SHA256",
    "facility": "GIU Padel Court 1",
    "campus": "GIU",
    "date": "2026-12-25T00:00:00.000Z",
    "time": "08:00-10:00",
    "slotCount": 2,
    "status": "CONFIRMED"
  },
  "qrCode": "data:image/png;base64,iVBORw0KGgo...",
  "qrCodeImage": "data:image/png;base64,iVBORw0KGgo..."
}
```
- **Errors:** `404`, `429`, `500`

#### `POST /api/bookings/check-in`
- **Auth:** `FACILITY_STAFF` / `ADMIN`
- **Request Body:** `{ "bookingId": 512 }`
- **Success Response (`200 OK`):**
```json
{
  "message": "Gate check-in successful! Turnstile unlocked.",
  "messageAr": "تم تسجيل الدخول بنجاح! تم فتح البوابة.",
  "data": {
    "bookingId": 512,
    "memberName": "Jana Mohamed",
    "role": "STUDENT",
    "facility": "GIU Padel Court 1",
    "campus": "GIU",
    "status": "CHECKED_IN",
    "checkedInAt": "2026-12-25T07:55:00.000Z"
  }
}
```
- **Errors:** `400` (anti-replay: already checked in, or status not `CONFIRMED`), `404`, `429`, `500`

#### `POST /api/operations/sos`
- **Auth:** Any Authenticated
- **Request Body:** `{ "facilityId": 1, "bookingId": 512, "description": "Player ankle injury on court" }` (all optional; defaults to first facility & standard text)
- **Success Response (`201 Created`):** `{ "message": "EMERGENCY SOS SENT!...", "emergencyTask": { "id": 14, "taskType": "EMERGENCY_SOS", "isResolved": false, "...": "..." } }`
- **Errors:** `404`, `429`, `500`

#### `POST /api/operations/tasks`
- **Auth:** `FACILITY_STAFF` / `ADMIN`
- **Request Body:** `{ "facilityId": 1, "taskType": "PREP", "description": "Check floodlights" }` (`taskType`: `PREP` | `CLEAN_UP` | `MAINTENANCE_INSPECTION` | `EMERGENCY_SOS`)
- **Success Response (`201 Created`):** `{ "message": "Operations task created successfully.", "task": { ... } }`
- **Errors:** `400`, `429`, `500`

#### `PATCH /api/operations/tasks/:taskId/resolve`
- **Auth:** `FACILITY_STAFF` / `ADMIN`
- **Behavior:** Marks task `isResolved: true`. If `taskType === "MAINTENANCE_INSPECTION"`, automatically resets `facility.hoursPlayed = 0` and reopens `facility.venueState = "OPEN"`.
- **Success Response (`200 OK`):** `{ "message": "Staff task marked as resolved...", "task": { "id": 14, "isResolved": true, "...": "..." } }`
- **Errors:** `404`, `429`, `500`

#### `GET /api/operations/analytics`
- **Auth:** `ADMIN` / `FACILITY_STAFF`
- **Behavior:** Counts only legitimate paid transactions (excludes `CANCELLED`, `REFUNDED`, unpaid `PENDING` cash, and `TOPUP` transfers), converts `EUR` → `EGP` at `EUR_TO_EGP_RATE = 55`.
- **Success Response (`200 OK`):**
```json
{
  "message": "TripleG1D Executive Operations & Financial Ledger",
  "financialSummary": {
    "totalTransactions": 14,
    "grossRevenueEGP": 1200,
    "bookingsRevenueEGP": 1200,
    "programsRevenueEGP": 450,
    "eventsRevenueEGP": 200,
    "totalPlatformGrossRevenueEGP": 1850,
    "maintenanceFundCut20PercentEGP": 370,
    "netUniversityRevenueEGP": 1480,
    "eurToEgpRate": 55,
    "byCurrency": {
      "EGP": 1300,
      "EUR": 10,
      "EURConvertedToEGP": 550
    }
  },
  "operationsSummary": {
    "pendingStaffTasks": 3,
    "resolvedStaffTasks": 1,
    "emergencySosAlerts": 0,
    "activeWaitlistSubscriptions": 2,
    "totalUsers": 112,
    "totalPrograms": 16,
    "totalEvents": 4,
    "totalBookings": 23,
    "programsRevenueEGP": 450
  },
  "facilityHealthTracker": [ "...formatted facilities..." ],
  "recentStaffTasks": [ "...last 30 tasks..." ],
  "recentBookings": [ "...last 25 non-pending bookings..." ]
}
```
- **Errors:** `429`, `500`

#### `GET /api/operations/bookings`
- **Auth:** `ADMIN` / `FACILITY_STAFF`
- **Success Response (`200 OK`):** `{ "count": 25, "data": [ "...latest 50 real bookings (excludes PENDING_PAYMENT/EXPIRED)..." ] }`

#### `GET /api/admin/users`
- **Auth:** `ADMIN`
- **Success Response (`200 OK`):**
```json
{
  "count": 112,
  "data": [
    {
      "id": 105,
      "fullName": "Jana Mohamed",
      "email": "jana.mohamed@student.giu-uni.de",
      "role": "STUDENT",
      "campus": "GIU",
      "currency": "EGP",
      "universityId": "13004422",
      "faculty": "Computer Science",
      "phone": "01012345678",
      "nationalId": null,
      "universityCredit": "250.00",
      "penaltyFee": "0.00",
      "cancellationCount": 0,
      "bannedUntil": null,
      "discountCode": null,
      "bonusPoints": 50,
      "createdAt": "2026-12-01T10:00:00.000Z",
      "_count": { "bookings": 3, "programEnrollments": 1 }
    }
  ]
}
```

#### `PATCH /api/admin/users/:userId`
- **Auth:** `ADMIN`
- **Request Body (all optional):**
```json
{
  "addCredit": 100,
  "clearBan": true,
  "addBonusPoints": 50,
  "discountCode": "VIP20",
  "role": "STUDENT",
  "campus": "GIU"
}
```
- **Success Response (`200 OK`):** `{ "message": "Updated account for Jana Mohamed.", "user": { ... } }`
- **Errors:** `400`, `404`, `409`, `429`, `500`

#### `GET /api/admin/reports` *(Aliases: `GET /api/api/admin/reports`, `GET /api/reports`)*
- **Auth:** `ADMIN`
- **Query Parameters:**
  - `campus` (optional, default `GIU`): `GIU` | `GUC` | `BERLIN` | `ULM` | `ALL` (`EUR` returned for `BERLIN`/`ULM`, `EGP` for `GIU`/`GUC`/`ALL`)
  - Date range via EITHER `from=YYYY-MM-DD&to=YYYY-MM-DD` OR `period=1|3|6|12&month=0..11&year=YYYY`
- **Success Response (`200 OK`):**
```json
{
  "campus": "GIU",
  "currency": "EGP",
  "eurToEgpRate": 55,
  "from": "2026-12-01",
  "to": "2026-12-31",
  "bookings": {
    "total": 23,
    "byMonth": [{ "month": "2026-12", "count": 23 }],
    "status": { "completed": 15, "active": 6, "cancelled": 2 },
    "topFacilities": [{ "name": "GIU Padel Court 1", "reservations": 14 }],
    "peakHours": [{ "hour": 19, "count": 8 }],
    "list": [{ "id": 512, "facilityId": 1, "facilityName": "GIU Padel Court 1", "date": "2026-12-25", "startTime": "08:00", "endTime": "10:00", "slotCount": 2, "status": "CONFIRMED", "amount": 144, "currency": "EGP", "paymentMethod": "MOBILE_WALLET" }]
  },
  "revenue": {
    "currency": "EGP",
    "byMonth": [{ "month": "2026-12", "gross": 1650 }],
    "gross": 1650,
    "maintenance": 330,
    "net": 1320,
    "byPaymentMethod": { "UNIVERSITY_CREDIT": 1200, "CARD": 450 },
    "byActivity": { "bookings": 1200, "programs": 450, "events": 0 },
    "byFacility": [{ "name": "GIU Padel Court 1", "revenue": 1200 }]
  },
  "users": {
    "byRole": { "students": 35, "staff": 10, "external": 5, "coaches": 2 },
    "registrations": 8,
    "active": 14,
    "banned": 0,
    "cancelledBookings": 2,
    "registrationsByMonth": [{ "month": "2026-12", "count": 8 }],
    "topBookers": [{ "userId": 105, "fullName": "Jana Mohamed", "email": "...", "role": "STUDENT", "bookingsCount": 5 }]
  },
  "activities": {
    "programs": { "totalRegistrations": 6, "activeParticipants": 6, "completed": 1 },
    "events": { "totalRegistrations": 12, "fillRate": 24 },
    "tournaments": { "totalRegistrations": 8, "active": 2, "fillRate": 25 },
    "offers": { "claimed": 4, "redeemed": 2, "pointsSpent": 350 }
  }
}
```
- **Errors:** `429`, `500`

---

### 3.6 Module 6: Training Programs & Enrollments

#### `GET /api/programs`
- **Auth:** Public / Optional Authenticated (role determines effective `cost` — `EXTERNAL_GUEST` sees `externalCost`, internal users see `studentCost`, and `isEnrolled` reflects logged-in user)
- **Query Parameters:** `university` (or `campus`): `GIU`|`GUC`|`BERLIN`|`ULM`|`ALL`, `category`: e.g. `SPORT`|`WORKSHOP`|`ALL`
- **Success Response (`200 OK`):**
```json
{
  "message": "Training programs fetched successfully",
  "count": 1,
  "data": [
    {
      "id": 1,
      "coachId": 12,
      "coachName": "Coach Karim Mansour",
      "title": "GIU Pro Padel Clinic & Matchplay",
      "description": "Master glass rebounds...",
      "image": "data:image/svg+xml;utf8,...",
      "category": "SPORT",
      "categoryLabel": "Sport facilities",
      "sessions": 8,
      "capacity": 16,
      "enrolledCount": 3,
      "spotsLeft": 13,
      "isEnrolled": false,
      "startDate": "2026-11-20",
      "endDate": "2026-12-18",
      "daysPerWeek": 2,
      "days": ["Mon", "Wed"],
      "startTime": "16:00",
      "endTime": "17:30",
      "university": "GIU",
      "campus": "GIU",
      "currency": "EGP",
      "where": "PADDLE",
      "whereLabel": "Paddle court",
      "floor": "",
      "room": "",
      "cost": 450,
      "price": 450,
      "effectivePrice": 450,
      "effectiveCost": 450,
      "studentCost": 450,
      "studentPrice": 450,
      "staffCost": 450,
      "staffPrice": 450,
      "externalCost": 650,
      "externalPrice": 650,
      "createdAt": "2026-11-01T10:00:00.000Z",
      "enrolledStudents": []
    }
  ]
}
```

#### `GET /api/programs/:programId`
- **Auth:** Public / Optional Authenticated
- **Success Response (`200 OK`):** `{ "message": "Training program fetched successfully", "data": { ... }, "program": { ... } }`
- **Errors:** `400`, `404`, `429`, `500`

#### `GET /api/programs/coach`
- **Auth:** `COACH` / `ADMIN`
- **Success Response (`200 OK`):** `{ "message": "Coach programs fetched successfully", "count": 4, "data": [ ... ] }`

#### `GET /api/programs/enrolled`
- **Auth:** Any Authenticated
- **Success Response (`200 OK`):** `{ "message": "Enrolled programs fetched successfully", "count": 1, "data": [ { "...program...", "enrollmentId": 9, "enrollmentStatus": "ACTIVE", "paymentMethod": "UNIVERSITY_CREDIT", "amountPaid": 450, "enrolledAt": "2026-12-01T10:00:00.000Z" } ] }`

#### `GET /api/programs/:programId/students`
- **Auth:** Strictly **`COACH` (owner)** or **`ADMIN`** (returns `403` for `STUDENT`, `STAFF`, `EXTERNAL_GUEST`, or another coach)
- **Success Response (`200 OK`):**
```json
{
  "message": "Enrolled students fetched successfully",
  "program": { "id": 1, "title": "...", "capacity": 16, "enrolledCount": 1, "spotsLeft": 15 },
  "enrolledCount": 1,
  "capacity": 16,
  "count": 1,
  "students": [
    {
      "id": 105,
      "enrollmentId": 9,
      "userId": 105,
      "fullName": "Jana Mohamed",
      "name": "Jana Mohamed",
      "email": "jana.mohamed@student.giu-uni.de",
      "phone": "01012345678",
      "role": "STUDENT",
      "universityId": "13004422",
      "faculty": "Computer Science",
      "campus": "GIU",
      "enrolledAt": "2026-12-01T10:00:00.000Z",
      "amountPaid": 450,
      "paymentMethod": "UNIVERSITY_CREDIT",
      "status": "ACTIVE"
    }
  ],
  "data": [ "...same as students..." ]
}
```
- **Errors:** `400`, `401`, `403`, `404`, `429`, `500`

#### `POST /api/programs`
- **Auth:** `COACH` / `ADMIN`
- **Behavior:** Enforces coach schedule clash detection (HTTP `409` if date range, weekdays, AND time overlap with coach's own active program).
- **Request Body:**
```json
{
  "title": "Berlin Winter Table Tennis Clinic",
  "description": "Intensive footwork and spin mastery.",
  "image": "data:image/jpeg;base64,...",
  "category": "SPORT",
  "categoryLabel": "Sports facilities",
  "sessions": 8,
  "capacity": 16,
  "startDate": "2026-12-20",
  "endDate": "2027-01-20",
  "daysPerWeek": 2,
  "days": ["Mon", "Wed"],
  "startTime": "16:00",
  "endTime": "17:30",
  "university": "BERLIN",
  "where": "TABLE_TENNIS_AREA",
  "whereLabel": "Table tennis area",
  "floor": "",
  "room": "",
  "cost": 60,
  "externalCost": 90
}
```
- **Success Response (`201 Created`):** `{ "message": "Training program published successfully!", "data": { ... } }`
- **Errors:** `400`, `409` (coach schedule conflict), `429`, `500`

#### `DELETE /api/programs/:programId`
- **Auth:** `COACH` / `ADMIN`
- **Success Response (`200 OK`):** `{ "message": "Program deleted successfully." }`

#### `POST /api/programs/:programId/enroll`
- **Auth:** Any Authenticated
- **Behavior:** Enforces `appliesTo: "PROGRAM"` on `discountCode`; supports `UNIVERSITY_CREDIT`, `CARD`, `MOBILE_WALLET` (requires 11-digit `mobileWalletPhone` starting with `0`), and `CASH`; awards `+50` bonus points.
- **Request Body:**
```json
{
  "paymentMethod": "UNIVERSITY_CREDIT",
  "mobileWalletPhone": null,
  "discountCode": "PROG15"
}
```
- **Success Response (`201 Created`):**
```json
{
  "message": "Enrolled in GIU Pro Padel Clinic & Matchplay! +50 reward points earned.",
  "amountCharged": 382.5,
  "currency": "EGP",
  "discountApplied": { "code": "PROG15", "discountPercent": 15, "discountAmount": 67.5 },
  "enrollment": { "id": 15, "userId": 105, "programId": 1, "status": "ACTIVE", "paymentMethod": "UNIVERSITY_CREDIT", "amountPaid": "382.50" },
  "user": { "id": 105, "universityCredit": 117.5, "bonusPoints": 100, "discountCode": null, "currency": "EGP" }
}
```
- **Errors:** `400` (already enrolled / full / insufficient credit / invalid phone / wrong scope), `401`, `404`, `409` (code already used), `429`, `500`

#### `DELETE /api/programs/:programId/enroll`
- **Auth:** Any Authenticated
- **Behavior:** Cancels active enrollment, refunds non-cash `amountPaid` to wallet, and marks program transaction `REFUNDED`/`CANCELLED`.
- **Success Response (`200 OK`):** `{ "message": "Unenrolled from ... 382.50 EGP refunded to your wallet.", "currency": "EGP", "refundAmount": 382.5, "user": { "universityCredit": 500, "currency": "EGP" } }`
- **Errors:** `404`, `429`, `500`

---

### 3.7 Module 7: Campus Events & Tournaments

#### `GET /api/events` *(Alias: `GET /api/tournaments` sets `isTournament=true`)*
- **Auth:** Public / Optional Authenticated
- **Query Parameters:** `campus` (`GIU`|`GUC`|`BERLIN`|`ULM`|`ALL`), `category`, `type`/`kind` (`EVENT`|`TOURNAMENT`), `isTournament` (`true`|`false`), `status` (`OPEN`|`ACTIVE`|`COMPLETED`|`ALL`)
- **Success Response (`200 OK`):**
```json
{
  "message": "Campus events fetched successfully",
  "count": 1,
  "data": [
    {
      "id": 1,
      "title": "GIU Open Padel Championship 2026",
      "description": "Double-elimination collegiate padel championship...",
      "category": "TOURNAMENT",
      "categoryLabel": "Tennis & Padel Tournament",
      "kind": "TOURNAMENT",
      "type": "TOURNAMENT",
      "eventType": "TOURNAMENT",
      "isTournament": true,
      "campus": "GIU",
      "currency": "EGP",
      "venue": "GIU Padel Court 1",
      "date": "2026-12-28",
      "startDate": "2026-12-28",
      "endDate": "2026-12-28",
      "startTime": "14:00",
      "endTime": "19:00",
      "capacity": 32,
      "registeredCount": 4,
      "spotsLeft": 28,
      "isFree": false,
      "entryFee": 100,
      "studentPrice": 100,
      "staffPrice": 100,
      "externalPrice": 200,
      "studentCost": 100,
      "externalCost": 200,
      "revenue": 400,
      "revenueEGP": 400,
      "prizePool": "10,000 EGP + Championship Cup",
      "image": "data:image/svg+xml;utf8,...",
      "organizer": "GIU Athletics Council",
      "status": "OPEN",
      "lifecycleStatus": "ACTIVE",
      "isCompleted": false,
      "isRegistered": false,
      "teamName": null,
      "registrations": [],
      "createdAt": "2026-11-20T10:00:00.000Z"
    }
  ]
}
```

#### `GET /api/events/:eventId`
- **Auth:** Public / Optional Authenticated
- **Success Response (`200 OK`):** `{ "message": "Event fetched successfully", "data": { ... }, "event": { ... } }`
- **Errors:** `400`, `404`, `429`, `500`

#### `POST /api/events` *(Alias: `POST /api/tournaments` sets `category: "TOURNAMENT", isTournament: true`)*
- **Auth:** `ADMIN`
- **Request Body:**
```json
{
  "title": "GIU Winter Basketball Cup",
  "description": "3x3 campus tournament.",
  "category": "TOURNAMENT",
  "categoryLabel": "Basketball Tournament",
  "campus": "GIU",
  "venue": "GIU Main Arena",
  "date": "2026-12-29",
  "endDate": "2026-12-30",
  "startTime": "16:00",
  "endTime": "21:00",
  "capacity": 48,
  "isFree": false,
  "studentPrice": 75,
  "staffPrice": 75,
  "externalPrice": 150,
  "image": "data:image/jpeg;base64,..."
}
```
- **Success Response (`201 Created`):** `{ "message": "Tournament created successfully!", "data": { ... }, "event": { ... } }`
- **Errors:** `400`, `429`, `500`

#### `PATCH /api/events/:eventId` *(Aliases: `PUT /api/events/:eventId`, `PATCH`/`PUT /api/tournaments/:eventId`)*
- **Auth:** `ADMIN`
- **Request Body:** Any updatable event/tournament fields.
- **Success Response (`200 OK`):** `{ "message": "\"...\" updated successfully.", "data": { ... }, "event": { ... } }`

#### `PATCH /api/events/:eventId/status` *(Alias: `PATCH /api/tournaments/:eventId/status`)*
- **Auth:** `ADMIN`
- **Request Body:** `{ "status": "CLOSED" }` (`OPEN` | `CLOSED` | `COMPLETED` | `CANCELLED`; toggles `OPEN <-> COMPLETED` if omitted).
- **Success Response (`200 OK`):** `{ "message": "Event status updated to CLOSED.", "data": { ... }, "event": { ... } }`

#### `POST /api/events/:eventId/register`
- **Auth:** Any Authenticated
- **Behavior:** Enforces `appliesTo: "TOURNAMENT"` (for tournaments) or `appliesTo: "EVENT"` (for non-tournament events) on `discountCode`; supports `UNIVERSITY_CREDIT`, `CARD`, `MOBILE_WALLET` (requires 11-digit `mobileWalletPhone`), `CASH`, and free events; awards `+25` bonus points.
- **Request Body:**
```json
{
  "teamName": "GIU Falcons",
  "paymentMethod": "CARD",
  "mobileWalletPhone": null,
  "discountCode": "CUP20"
}
```
- **Success Response (`201 Created`):**
```json
{
  "message": "Registered for GIU Open Padel Championship 2026! +25 reward points earned.",
  "amountCharged": 80,
  "currency": "EGP",
  "discountApplied": { "code": "CUP20", "discountPercent": 20, "discountAmount": 20 },
  "registration": { "id": 11, "userId": 105, "eventId": 1, "teamName": "GIU Falcons", "status": "REGISTERED" },
  "user": { "id": 105, "universityCredit": 250, "bonusPoints": 75, "discountCode": null, "currency": "EGP" }
}
```
- **Errors:** `400` (not open / already registered / full / insufficient credit / invalid phone / wrong scope), `401`, `404`, `409` (code already used), `429`, `500`

#### `DELETE /api/events/:eventId/register`
- **Auth:** Any Authenticated
- **Behavior:** Cancels registration, refunds actual paid non-cash amount to wallet, and updates transaction status to `REFUNDED`/`CANCELLED`.
- **Success Response (`200 OK`):** `{ "message": "Cancelled registration... 80.00 EGP refunded.", "currency": "EGP", "refundAmount": 80, "user": { "universityCredit": 330, "currency": "EGP" } }`
- **Errors:** `404`, `429`, `500`

#### `DELETE /api/events/:eventId` *(Alias: `DELETE /api/tournaments/:eventId`)*
- **Auth:** `ADMIN`
- **Success Response (`200 OK`):** `{ "message": "\"...\" deleted successfully.", "deletedId": 1 }`

---

### 3.8 Module 8: Rewards, Persistent Offers & Promo Code Engine

#### `GET /api/rewards` *(Alias: `GET /api/offers`)*
- **Auth:** Public / Authenticated (when authenticated, filters by role `audience`, hides expired offers, and joins `RewardRedemption` to return persistent `claimed`/`isClaimed`/`used`/`code` state from TiDB Cloud!)
- **Success Response (`200 OK`):**
```json
{
  "message": "Rewards catalog and points fetched successfully",
  "pointsSummary": {
    "earnedPoints": 200,
    "redeemedPoints": 50,
    "availablePoints": 150,
    "completedSessions": 3,
    "bonusPoints": 50
  },
  "items": [
    {
      "id": 1,
      "title": "20% Off Facility Bookings",
      "description": "20% off with code COURT20",
      "code": "COURT20",
      "discountPercent": 20,
      "appliesTo": "BOOKING",
      "oneUsePerUser": true,
      "pointsCost": 50,
      "rewardType": "DISCOUNT_CODE",
      "rewardValue": "20",
      "audience": "INTERNAL",
      "expiresAt": "2027-01-31",
      "stock": 99999,
      "isActive": true,
      "claimed": true,
      "isClaimed": true,
      "used": false,
      "isUsed": false,
      "usedAt": null,
      "claimedAt": "2026-12-12T18:00:00.000Z",
      "redemptionId": 4,
      "isExpired": false
    }
  ],
  "offers": [ "...subset of items where rewardType === 'DISCOUNT_CODE'..." ],
  "myRedemptions": [ "...logged-in user's redemptions..." ],
  "myClaims": [ "...same as myRedemptions..." ],
  "allRedemptions": [ "...last 30 platform redemptions..." ]
}
```

#### `GET /api/offers/my`
- **Auth:** Any Authenticated
- **Success Response (`200 OK`):** `{ "count": 1, "data": [ { "id": 4, "rewardItemId": 1, "offerId": "1", "title": "...", "code": "COURT20", "discountPercent": 20, "appliesTo": "BOOKING", "pointsSpent": 50, "expiresAt": "2027-01-31", "isExpired": false, "claimed": true, "isClaimed": true, "used": false, "isUsed": false, "usedAt": null, "claimedAt": "..." } ], "myClaims": [ ... ] }`

#### `POST /api/rewards/redeem` *(Aliases: `POST /api/offers/claim`, `POST /api/offers/:id/claim`)*
- **Auth:** Any Authenticated
- **Behavior:** Atomically deducts `pointsCost`, creates a persistent `RewardRedemption`, prevents duplicate claiming (`409`), and returns the offer's shared `code`.
- **Request Body:** `{ "rewardItemId": 1 }` (or `:id` path param on `/api/offers/:id/claim`)
- **Success Response (`201 Created`):**
```json
{
  "message": "Claimed \"20% Off Facility Bookings\"!",
  "code": "COURT20",
  "discountPercent": 20,
  "appliesTo": "BOOKING",
  "claimed": true,
  "isClaimed": true,
  "used": false,
  "isUsed": false,
  "redemption": { "id": 4, "userId": 105, "rewardItemId": 1, "pointsSpent": 50, "codeIssued": "COURT20", "appliesTo": "BOOKING", "isUsed": false },
  "pointsSummary": { "earnedPoints": 200, "redeemedPoints": 50, "availablePoints": 150, "completedSessions": 3, "bonusPoints": 50 },
  "user": { "id": 105, "universityCredit": 250, "discountCode": "COURT20", "penaltyFee": 0, "bannedUntil": null, "bonusPoints": 50, "currency": "EGP" }
}
```
- **Errors:** `400` (insufficient points / expired / out of stock), `401`, `403` (audience mismatch), `404`, `409` (`You have already claimed this offer.`), `429`, `500`

#### `POST /api/rewards/validate-code` *(Aliases: `POST /api/offers/validate`, `POST /api/offers/validate-code`)*
- **Auth:** Any Authenticated
- **Behavior:** Live pre-checkout validation for iOS Payment Sheet. Validates active status, expiry, `audience`, **`appliesTo` vs `checkoutType`**, and **one-time-use-per-member**!
- **Request Body:**
```json
{
  "code": "COURT20",
  "amount": 180,
  "checkoutType": "BOOKING"
}
```
  - `checkoutType`: `"BOOKING"` | `"PROGRAM"` | `"EVENT"` | `"TOURNAMENT"`
- **Success Response (`200 OK`):**
```json
{
  "valid": true,
  "message": "Discount code COURT20 applied (20% off).",
  "code": "COURT20",
  "appliesTo": "BOOKING",
  "offerTitle": "20% Off Facility Bookings",
  "discountPercent": 20,
  "discountAmount": 36,
  "discountedTotal": 144,
  "expiresAt": "2027-01-31"
}
```
- **Errors:** `400` (invalid / expired / wrong audience / scope mismatch e.g. `"This offer code is only valid for Tournaments."`), `401`, `404`, `409` (`"You have already used this discount code."`), `429`, `500`

#### `POST /api/rewards/items`
- **Auth:** `ADMIN`
- **Request Body:**
```json
{
  "title": "20% Off Facility Bookings",
  "description": "20% off with code COURT20",
  "code": "COURT20",
  "oneUsePerUser": true,
  "discountPercent": 20,
  "pointsCost": 50,
  "rewardType": "DISCOUNT_CODE",
  "rewardValue": "20",
  "audience": "INTERNAL",
  "appliesTo": "BOOKING",
  "expiresAt": "2027-01-31",
  "stock": 100000
}
```
- **Success Response (`201 Created`):** `{ "message": "Reward item added to catalog.", "item": { ... } }`

#### `PATCH /api/rewards/items/:id`
- **Auth:** `ADMIN`
- **Request Body:** Any updatable `RewardItem` fields (`title`, `description`, `code`, `discountPercent`, `pointsCost`, `audience`, `appliesTo`, `expiresAt`, `stock`, `isActive`).
- **Success Response (`200 OK`):** `{ "message": "Reward item updated.", "item": { ... } }`

#### `DELETE /api/rewards/items/:id`
- **Auth:** `ADMIN`
- **Success Response (`200 OK`):** `{ "message": "Reward item removed." }`

#### `POST /api/rewards/grant`
- **Auth:** `ADMIN`
- **Request Body:** `{ "userId": 105, "bonusPoints": 100, "discountCode": "WELCOME-BACK-20", "addCredit": 50 }` (accepts `userId` or `email`).
- **Success Response (`200 OK`):** `{ "message": "Granted reward to Jana Mohamed.", "user": { ... } }`
- **Errors:** `404`, `429`, `500`

---

## 4. iOS / SwiftUI Integration Notes

### 4.1 Handling Prisma `Decimal` Fields (String vs Number in JSON!)

Prisma serializes `Decimal(10, 2)` columns as **JSON strings** (e.g., `"144.00"`) whenever raw Prisma models are returned (such as `booking.transaction.amount`, `booking.facility.studentPrice`, `GET /api/admin/users` `universityCredit`, and `enrollment.amountPaid`), whereas formatted controller responses return JSON **numbers** (e.g., `144`).

Use a resilient `Codable` wrapper in Swift to prevent `DecodingError.typeMismatch`:

```swift
struct FlexibleDouble: Codable, Hashable {
    let value: Double

    init(_ value: Double) { self.value = value }

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let d = try? container.decode(Double.self) {
            self.value = d
        } else if let s = try? container.decode(String.self), let d = Double(s) {
            self.value = d
        } else if container.decodeNil() {
            self.value = 0.0
        } else {
            throw DecodingError.typeMismatch(
                Double.self,
                .init(codingPath: decoder.codingPath, debugDescription: "Expected Double or numeric String")
            )
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(value)
    }
}
```

### 4.2 Dates, Times & Cairo Timezone Safety

- **Calendar Dates (`"YYYY-MM-DD"` or `"YYYY-MM-DDT00:00:00.000Z"`):**
  - Schedule `date` (from Prisma `@db.Date`) arrives as `"2026-12-25T00:00:00.000Z"`. Event/Program `startDate`/`endDate` and Offer `expiresAt` arrive as `"2026-12-25"`.
  - **CRITICAL:** Never convert `@db.Date` UTC midnight strings to the device's local timezone directly (users in negative UTC offsets would see the previous day!). Always extract the calendar prefix `String(rawDate.prefix(10))` (`"YYYY-MM-DD"`) and parse with a `DateFormatter` pinned to `en_US_POSIX`.
- **Slot Time Strings (`"HH:mm"`):** 24-hour strings (`"08:00"`–`"23:00"` on Fridays; `"17:00"`–`"23:00"` Sat–Thu), evaluated in `Africa/Cairo`.
- **Full Timestamps (`createdAt`, `lockedUntil`, `bannedUntil`, `checkedInAt`, `enrolledAt`, `redeemedAt`, `usedAt`):**
  - Arrive in ISO-8601 with milliseconds (`"2026-12-13T12:25:00.000Z"`). Configure `JSONDecoder` with an `ISO8601DateFormatter` having `.formatOptions = [.withInternetDateTime, .withFractionalSeconds]` (falling back to `.withInternetDateTime` if fractional seconds are omitted).

### 4.3 Multi-Currency Rules (`EGP` vs `EUR`)

- **`GIU` & `GUC`** operate in **`EGP`**.
- **`BERLIN` (GIU Berlin) & `ULM` (GU in Ulm)** operate in **`EUR`**.
- Every `User`, `Facility`, `TrainingProgram`, `CampusEvent`, `Booking`, `PricingBreakdown`, and `Transaction` returns a `"currency"` string (`"EGP"` or `"EUR"`). Always display prices using the record's `currency` field rather than hardcoding `"EGP"`.
- Platform-wide Admin Analytics (`GET /api/operations/analytics`) converts `EUR` transactions to `EGP` using the fixed constant `EUR_TO_EGP_RATE = 55`.

### 4.4 Images & Cryptographic QR Codes

- **Facility / Program / Event Images (`image` / `imageUrl`):**
  1. Standard `https://...` URL -> load via `AsyncImage` / Kingfisher.
  2. Base64 bitmap (`data:image/jpeg;base64,...` or `data:image/png;base64,...`) -> strip up to the first comma, decode `Data(base64Encoded:)`, construct `UIImage(data:)`.
  3. Fallback SVG banner (`data:image/svg+xml;utf8,...`) -> default seeded venues/events/programs use inline URL-encoded SVGs. Render using a native SwiftUI gradient card fallback or an SVG library (e.g., `SVGKit` / `SDWebImageSVGCoder`).
  4. When uploading images from iOS (`POST /api/public/facilities`, `POST /api/programs`, `POST /api/events`), resize/compress to JPEG (~1000px max edge, quality `0.8`) and prefix with `data:image/jpeg;base64,`.
- **QR Gate Pass (`GET /api/bookings/ticket/:bookingId`):**
  - Returns `qrCodeImage` / `qrCode` as `"data:image/png;base64,..."` — decode the Base64 PNG directly into `UIImage(data:)` and also display `ticketDetails.qrCodeHash` underneath.

### 4.5 Booking Hold Lifecycle on iOS (Preventing Ghost Locks)

1. User selects a date & 1 or 2 consecutive slots locally in SwiftUI (**do NOT call `/api/bookings/hold` yet**).
2. When user taps **Book & Pay**, call `POST /api/bookings/hold` -> store `heldBookingId` and open the Payment Sheet displaying `pricing.totalAmount` and `pricing.currency`.
3. If the user dismisses the Payment Sheet (`onDismiss`, Cancel button, back navigation, or app termination) **before checkout succeeds**, immediately fire `POST /api/bookings/hold/\(heldBookingId)/release` (or `DELETE /api/bookings/hold/\(heldBookingId)`).
4. Once `POST /api/bookings/checkout` succeeds, clear `heldBookingId` immediately so `onDismiss` never releases a confirmed booking.

### 4.6 Unified Error Decoding in Swift

```swift
struct APIErrorResponse: Decodable {
    let message: String?
    let messageAr: String?
    let error: String?

    var displayMessage: String {
        message ?? error ?? "An unexpected server error occurred."
    }
}
```

---

## 5. Test Accounts Table (Roles Only)

> **Security Note:** No `.env` secrets, JWT keys, or database passwords are included in this document. Demo passwords below reference only the non-sensitive seed script (`backend/seedThesisData.js`); verify or provision role accounts in the live TiDB Cloud database before QA testing.

| Role | Campus | Demo / Seed Email Pattern (`seedThesisData.js`) | Notes / Status |
| --- | --- | --- | --- |
| `STUDENT` | `GIU` | `ahmed.sherif@student.giu-uni.de` *(or register new)* | `currency: EGP`, Internal pricing |
| `STUDENT` | `GUC` | `ahmed.abobakr@student.guc.edu.eg` *(or register new)* | `currency: EGP`, Internal pricing |
| `STUDENT` | `BERLIN` | `lukas.mueller@student.giu-berlin.de` *(or register new)* | `currency: EUR`, Internal pricing |
| `STAFF` | `GIU` | `laila.mansour@giu-uni.de` *(or register new)* | `currency: EGP`, Internal pricing |
| `EXTERNAL_GUEST` | `GIU` | `maged.fahmy@gmail.com` *(or register new)* | External pricing, requires `nationalId` on signup |
| `COACH` | `GIU` | *(Provision via `POST /api/auth/register` with `role: "COACH"` or fill in live QA email)* | Access to Coach programs & `/api/programs/:id/students` |
| `FACILITY_STAFF` | `GIU` | *(Assign via `PATCH /api/admin/users/:id` with `role: "FACILITY_STAFF"` or fill in live QA email)* | Gate check-in, venue states, staff tasks |
| `ADMIN` | `GIU` | *(Fill in live QA Admin account email from TiDB Cloud)* | Full access to Facilities, Events, Offers, Users, Analytics & Reports |

> **Tip for iOS QA:** Any new `STUDENT`, `STAFF`, `COACH`, or `EXTERNAL_GUEST` account can be created instantly via `POST /api/auth/register` (starts with `0.00` wallet balance; use `POST /api/wallet/topup` with any 16-digit Visa number & future `MM/YY` to load test funds).
