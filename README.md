# VITravels Backend

Backend API for VITravels, a ride-sharing application for VIT Bhopal
students. This service owns users, authentication, rides, bookings, ride
membership, and the integration contract used by the separate OueChat
microservice.

Live API:

```text
https://vitravel-backend.onrender.com
```

## What this service provides

- Email OTP verification and user registration
- JWT authentication using an HTTP-only cookie or a bearer token
- User profile management and public profile lookup for authenticated users
- Ride creation, search, update, cancellation, and lifecycle completion
- Atomic booking creation and cancellation with seat updates
- Chat-session token creation for the separate OueChat service
- Internal membership checks and a change notification stream for OueChat
- Authenticated Google Places lookups and proximity search

The frontend must never connect directly to MongoDB. It communicates with
this API over HTTP and JSON.

## System architecture

The Next.js frontend, this Express API and OueChat deploy independently.
The ride API owns membership decisions. OueChat owns sockets and messages.

```mermaid
flowchart LR
    Web[Next.js frontend] -->|HTTPS JSON| API[Ride API]
    API -->|Users, rides, bookings, quotas| RideDB[(Ride MongoDB)]
    RideDB -->|Change streams| API
    Web -->|Socket.IO and chat token| Chat[OueChat]
    Chat -->|Membership checks| API
    API -->|SSE notifications| Chat
    Chat --> ChatDB[(Chat MongoDB)]
    API -->|OTP email| Brevo
    API -->|Server key| Places[Places API New]
    Web -->|Browser key| Embed[Maps Embed API]
    Web -->|Navigation link| Maps[Google Maps]
```

See [authentication](#authentication-api), [ride search](#nearby-ride-search),
[bookings](#booking-api) and [chat](#ouechat-integration) for the request flows.

## Technology and runtime requirements

- Node.js `20.19.0` or newer
- Express `5`
- MongoDB and Mongoose `9`
- JSON Web Tokens (`jsonwebtoken`)
- `bcrypt` for password hashing
- Brevo REST API for email OTP delivery
- `express-rate-limit` for OTP and login limits

Use a MongoDB replica set or sharded cluster supporting multi-document
transactions and database change streams. For local development, a single-node
replica set is sufficient. The API database user needs permission to watch
changes on the ride database as well as read and write application records.

## Project structure

```text
VITravel_Backend/
├── src/
│   ├── app.js
│   ├── config/
│   │   ├── db.js
│   │   └── mail.config.js
│   ├── controllers/
│   │   ├── auth.controller.js
│   │   ├── booking.controller.js
│   │   ├── chat.controller.js
│   │   ├── ride.controller.js
│   │   └── user.controller.js
│   ├── middlewares/
│   │   ├── auth.middleware.js
│   │   ├── chatServiceAuth.middleware.js
│   │   ├── error.middleware.js
│   │   └── rateLimiter.middleware.js
│   ├── models/
│   │   ├── booking.model.js
│   │   ├── emailVerification.model.js
│   │   ├── passwordReset.model.js
│   │   ├── placeSchema.js
│   │   ├── ride.model.js
│   │   └── user.model.js
│   ├── routes/
│   │   ├── auth.routes.js
│   │   ├── booking.routes.js
│   │   ├── chat.routes.js
│   │   ├── places.routes.js
│   │   ├── ride.routes.js
│   │   └── user.routes.js
│   └── services/
│       ├── chatEvents.service.js
│       ├── chatMembership.service.js
│       ├── otpAuth.service.js
│       ├── passwordReset.service.js
│       ├── places.service.js
│       └── rideStatus.service.js
├── test/
├── compose.yaml
├── Dockerfile
├── server.js
├── package.json
└── README.md
```

`server.js` loads environment variables, connects to MongoDB, starts the
ride maintenance loop, and starts Express without waiting for its first pass. `src/app.js` configures
middleware and mounts the API route groups.

## Configuration

Create a `.env` file in the repository root. Do not commit it.

```env
NODE_ENV=development
PORT=5000
MONGODB_URI=<mongodb-connection-string>
JWT_SECRET=<long-random-jwt-secret>
EMAIL_USER=<sender-email-address>
BREVO_API_KEY=<brevo-api-key>
FRONTEND_URL=http://localhost:3000
SEARCH_RADIUS_KM=40

# Optional Places integration. These example limits are lower than the defaults.
GOOGLE_PLACES_API_KEY=<server-key>
PLACES_AUTOCOMPLETE_LIMIT=500
PLACES_DETAILS_LIMIT=500

# These two values must match the corresponding values in OueChat.
CHAT_TOKEN_SECRET=<shared-chat-token-secret>
CHAT_SERVICE_SECRET=<shared-chat-service-secret>
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `NODE_ENV` | No | Uses production cookie settings when set to `production`. |
| `PORT` | No | Express port. Defaults to `5000`. |
| `MONGODB_URI` | Yes | MongoDB connection string for ride application data. |
| `JWT_SECRET` | Yes | Signs and verifies ride-application JWTs. |
| `EMAIL_USER` | Yes for OTP | Sender address used by Brevo. |
| `BREVO_API_KEY` | Yes for OTP | Brevo API credential used to send OTP emails. |
| `FRONTEND_URL` | Set explicitly | Single origin allowed by credentialed CORS. |
| `SEARCH_RADIUS_KM` | No | Default search radius in km. Use a positive number. |
| `GOOGLE_PLACES_API_KEY` | Places integration | Server key for both Places routes. |
| `PLACES_AUTOCOMPLETE_LIMIT` | No | Autocomplete budget over 33 UTC days. |
| `PLACES_DETAILS_LIMIT` | No | Separate details budget over the same window. |
| `CHAT_TOKEN_SECRET` | Chat integration | Shared with OueChat to sign and verify chat tokens. |
| `CHAT_SERVICE_SECRET` | Chat integration | Shared with OueChat for internal membership requests. |

Set `FRONTEND_URL` to the exact browser origin, including scheme and any
nonstandard port, without a path or trailing slash. Express uses a single
origin in every environment and defaults to `http://localhost:5173` if unset.
For the Next.js development server use `http://localhost:3000` on both APIs.

## Install and run

```powershell
npm ci
npm run dev
```

For production-style startup:

```powershell
npm start
```

The current scripts are:

```json
{
  "start": "node server.js",
  "dev": "nodemon server.js",
  "test": "node --test"
}
```

The server connects to MongoDB and starts the ride-status service before it
begins accepting HTTP requests. If the database connection fails, startup
exits.

Basic availability check:

```http
GET /
```

Response:

```text
VITravels Backend Running
```

### Docker Compose

Create the backend `.env` first. Use a MongoDB address reachable from the
container. Compose starts only the API and its in-process maintenance loop.

```sh
docker compose config --quiet
docker compose up --build -d backend
docker compose logs --tail=50 backend
```

The container listens on port `5000`. Compose maps host `PORT` (default
`5000`) to that port. For example, `PORT=5100` exposes the API at
`http://localhost:5100`. Update both clients' backend URLs accordingly.

### Automated tests

Run `npm test` after installing dependencies. The Node test suites cover
chat tokens, membership checks, change notifications, Places budgets and
failures, ride edits, search filters, completion and coordinate cleanup.
The tests use isolated fixtures and mocks. Run the deployment checks below
against a staging environment to verify external integrations.

## Request and response conventions

- Send request bodies as JSON with `Content-Type: application/json`.
- Cookie-authenticated frontend requests must use `credentials: "include"`.
- The auth middleware also accepts `Authorization: Bearer <token>`.
- Most error responses use the shape `{ "message": "..." }`.
- Always check `response.ok` or the HTTP status before using response data.
- IDs are MongoDB ObjectId strings.

Example authenticated request:

```js
const response = await fetch(`${API_URL}/api/rides`, {
    credentials: "include"
});

const data = await response.json();

if (!response.ok) {
    throw new Error(data.message || "Request failed");
}
```

Common statuses:

| Status | Meaning |
| --- | --- |
| `200` | Successful request |
| `201` | Resource created |
| `400` | Invalid input or invalid state transition |
| `401` | Missing, invalid, or revoked authentication |
| `403` | Authenticated user is not allowed |
| `404` | Resource not found |
| `409` | Duplicate or conflicting request |
| `429` | Rate limit exceeded |
| `500` | Server or dependency failure |

## Authentication API

Authentication routes are mounted under `/api/auth`.

```mermaid
sequenceDiagram
    participant Web as Frontend
    participant API as Ride API
    participant Mail as Brevo
    Web->>API: POST send-otp
    API->>Mail: Send verification code
    Web->>API: POST verify-otp
    Web->>API: POST register with verified email
    Web->>API: POST login
    API-->>Web: HTTP-only token cookie
    Web->>API: Authenticated requests with credentials
    Web->>API: POST logout
    API-->>Web: Clear cookie and invalidate issued tokens
```

### Send registration OTP

```http
POST /api/auth/send-otp
```

Request body:

```json
{
  "email": "student@example.com"
}
```

The email is normalized to lowercase. The current implementation does not
enforce a VIT email domain. Existing registered emails are rejected.

Success: `200`

```json
{
  "message": "OTP sent successfully"
}
```

The OTP is six digits, expires after five minutes, and is stored hashed. This
route is limited to 10 requests per IP per 15 minutes.

### Verify registration OTP

```http
POST /api/auth/verify-otp
```

Request body:

```json
{
  "email": "student@example.com",
  "otp": "123456"
}
```

Success: `200`

```json
{
  "message": "Email verified successfully"
}
```

Verification attempts are limited to 10 per IP per 15 minutes.

### Forgot password

```http
POST /api/auth/forgot-password
```

Request body:

```json
{
  "email": "student@example.com"
}
```

The endpoint always returns a generic success message. If the email belongs to a
user, the backend sends a six-digit OTP that expires after five minutes. OTP
requests are limited to five per IP per 15 minutes.

Success: `200`

```json
{
  "message": "If the email is registered, a password-reset OTP has been sent."
}
```

### Verify password-reset OTP

```http
POST /api/auth/verify-password-reset-otp
```

Request body:

```json
{
  "email": "student@example.com",
  "otp": "123456"
}
```

Success: `200`

```json
{
  "message": "OTP verified successfully",
  "resetSessionToken": "<short-lived-token>",
  "expiresIn": 600
}
```

The reset session token is required for the next step. OTP verification is
limited to five attempts per reset record and ten requests per IP per 15 minutes.

### Reset password

```http
POST /api/auth/reset-password
```

Request body:

```json
{
  "resetSessionToken": "<short-lived-token>",
  "newPassword": "new-password"
}
```

Success: `200`

```json
{
  "message": "Password reset successfully. Please log in again."
}
```

The reset session token expires after ten minutes and can be used only once.
Successful password resets increment the user's `tokenVersion`, revoking existing
cookie and bearer-token sessions. The frontend should redirect the user to login
after receiving the success response.

### Register

```http
POST /api/auth/register
```

Request body:

```json
{
  "name": "Test User",
  "username": "testuser",
  "email": "student@example.com",
  "password": "password123"
}
```

The email must have been verified first. The password is hashed by the
backend. On success, the backend creates the user and sets the authentication
cookie.

Success: `201`

```json
{
  "message": "User registered successfully",
  "status": "success"
}
```

### Login

```http
POST /api/auth/login
```

Request body:

```json
{
  "username": "testuser",
  "password": "password123"
}
```

Success: `200`

```json
{
  "message": "Login successful",
  "status": "success"
}
```

The token is set in the HTTP-only `token` cookie and is not returned in the
JSON response. Blacklisted users cannot log in. Login is limited to 10
requests per IP per 15 minutes.

### Logout

```http
POST /api/auth/logout
```

This route clears the `token` cookie. When a valid cookie or bearer token is
available, it increments the user's `tokenVersion`, revoking previously
issued tokens. Logout is intentionally safe for missing, expired, or
malformed tokens.

Success: `200`

```json
{
  "message": "User logged out successfully"
}
```

## User API

User routes are mounted under `/api/user` and require authentication.

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| `GET` | `/api/user/me` | None | `{ "user": ... }` |
| `PATCH` | `/api/user/me` | `{ "name": "New Name" }` | `{ "message": ..., "user": ... }` |
| `GET` | `/api/user/:id` | None | `{ "user": { "name", "username" } }` |

`PATCH /api/user/me` updates only the name. The user ID profile route is
authenticated even though it returns public fields. Passwords are excluded
from normal user queries by the model and are never returned by these routes.

## Ride API

Ride routes are mounted under `/api/rides` and require authentication.

### Google Maps configuration

Use separate API keys for the two deployments. Never expose the backend key to
the browser. No key is needed for the external Google Maps navigation link.

| Deployment | Variable | Purpose |
| --- | --- | --- |
| Backend | `GOOGLE_PLACES_API_KEY` | Server key restricted to Places API (New). Restrict to backend egress IPs where supported. |
| Frontend | `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY` | Browser key restricted to Maps Embed API and the frontend website origins. Set before building. |
| Backend | `PLACES_AUTOCOMPLETE_LIMIT` | Optional shared autocomplete cap. Default and maximum 9000. |
| Backend | `PLACES_DETAILS_LIMIT` | Optional shared Place Details Essentials cap. Default and maximum 9000. |

Set either limit to 0 to stop that request type. Both limits count attempts
over today and the previous 32 UTC days. Each Google request must first reserve
a slot with a majority-acknowledged MongoDB write. Errors and aborted requests
consume their slots. All replicas must share the same database and preserve
the `places_usage` collection across deployments. No browser-side Places,
Dynamic Maps or Routes API requests are required.

Before enabling either Places endpoint, check [Google pricing](https://developers.google.com/maps/billing-and-pricing/pricing)
and usage across the billing account. Reduce both limits to leave room for
existing usage and other projects, including deployments using another database.
These counters cannot enforce Google account-wide billing limits. Do not reuse
the server key elsewhere. Set provider quotas where available and monitor usage.

The authenticated endpoints accept JSON via POST. Start with
`/api/places/autocomplete` using an input of at least three characters and
a fresh UUID sessionToken. For `/api/places/details`, send the selected
place ID as input with the same token. Start a new session after selection.
No Google requests are made for ride listings, bookings or proximity queries.

New Google coordinates expire after 29 days. Keep the background worker running
to remove them. The ride and place IDs remain available for navigation.
Reselect an expired place to include it in proximity searches again.
Review [Places usage policies](https://developers.google.com/maps/documentation/places/web-service/policies)
for attribution and retention before deploying.

#### Places requests

```mermaid
sequenceDiagram
    participant Web as Frontend
    participant API as Ride API
    participant Google as Places API
    Web->>API: POST autocomplete with input and sessionToken
    API->>Google: Predict after reserving quota
    Google-->>API: Place IDs and labels
    API-->>Web: suggestions
    Web->>API: POST details with selected ID and same token
    API->>Google: Request id and location after reserving quota
    API-->>Web: placeId, location, coordinatesExpireAt
    Web->>API: Create ride with label and details for each endpoint
```

Example body for `POST /api/places/autocomplete`:

```json
{
  "input": "Bhopal Junction",
  "sessionToken": "75a47f30-9d03-41e0-8961-307b32154d61"
}
```

Autocomplete accepts 3–200 characters and returns `suggestions` containing
`placeId` and `label`. For `POST /api/places/details`, replace `input` with
the selected `placeId`. Merge its response with the original suggestion label.
Both routes require authentication and share a per-user limit of 30 requests
per minute per API instance. Handle `400` for invalid input, `429` for rate
or usage limits and `503` for missing configuration or an unavailable dependency.
Responses use `Cache-Control: no-store`.

### Nearby ride search

`GET /api/rides/search?fromLng=77&fromLat=23&toLng=78&toLat=24&radiusKm=5`
accepts either or both complete coordinate pairs. Both endpoints must match
when both are provided. The frontend defaults to 5 km and allows 2–40 km.
Price, date and minimum seats work as on the general listing. Results include
straight-line distances in km (`startKm`, `endKm`) for the selected endpoints.

MongoDB uses `2dsphere` indexes on both location fields. Results sort by
the sum of the requested distances, then by departure. An incomplete coordinate
pair or invalid radius returns `400`. The API defaults to `SEARCH_RADIUS_KM`
(40 km if unset) and accepts positive radii up to the larger of 40 km and
the configured default. Date filters on this route use the IST calendar day.

### Create a ride

```http
POST /api/rides/ride
```

Request body:

```json
{
  "from": { "placeId": "example-from", "label": "VIT Bhopal", "location": { "type": "Point", "coordinates": [77, 23] } },
  "destination": { "placeId": "example-destination", "label": "Bhopal Railway Station", "location": { "type": "Point", "coordinates": [78, 23] } },
  "date": "2027-08-01",
  "time": "10:30",
  "availableSeats": 3,
  "price": 100
}
```

Pass through the `coordinatesExpireAt` timestamp for Places results. Coordinates use longitude first.
All fields are required. `availableSeats` and `price` must be greater than
zero at creation. Source and destination cannot be the same. The combined
date and time must be in the future.

Success: `201` with the created ride document.

### Search active rides

```http
GET /api/rides
```

Optional query parameters:

```text
from=<text>
destination=<text>
date=YYYY-MM-DD
availableSeats=<minimum>
minPrice=<minimum>
maxPrice=<maximum>
```

The endpoint returns only active rides with more than zero available seats.
Only future `departureAt` values match. Results sort by departure.
`from` and `destination` match case-insensitive literal text in the place labels.

Success: `200`

```json
{
  "count": 1,
  "rides": [
    {
      "_id": "...",
      "creator": {
        "_id": "...",
        "name": "Test User",
        "username": "testuser"
      },
      "from": { "placeId": "example-from", "label": "VIT Bhopal", "location": { "type": "Point", "coordinates": [77, 23] } },
      "destination": { "placeId": "example-destination", "label": "Bhopal Railway Station", "location": { "type": "Point", "coordinates": [78, 23] } },
      "date": "2027-08-01T00:00:00.000Z",
      "time": "10:30",
      "availableSeats": 3,
      "status": "active",
      "price": 100,
      "passengers": []
    }
  ]
}
```

### Get the current user's rides

```http
GET /api/rides/my-rides
```

Success: `200` with `{ "count": number, "rides": [] }`.

### Get a ride by ID

```http
GET /api/rides/rides/:id
```

Success: `200` with the ride document. `creator` and `passengers` are
populated with `name` and `username`.

### Update a ride

```http
PATCH /api/rides/rides/:id
```

The creator may update any supplied field:

```json
{
  "from": { "placeId": "example-from", "label": "VIT Bhopal", "location": { "type": "Point", "coordinates": [77, 23] } },
  "destination": { "placeId": "example-airport", "label": "Airport", "location": { "type": "Point", "coordinates": [77.3, 23.3] } },
  "date": "2027-08-02",
  "time": "11:00",
  "availableSeats": 4,
  "expectedAvailableSeats": 3,
  "price": 120
}
```

Only active rides can be updated. A new date/time must be in the future,
price must be greater than zero, and seat changes require the original
`expectedAvailableSeats` count. Omit unchanged fields. A seat count of zero
is valid on edits. A missing or invalid original count returns `400`.
A stale seat count returns `409`. Reload the ride before retrying so a price
edit cannot overwrite a new booking. A price-only update needs only `price`.

Success: `200`

```json
{
  "message": "Ride updated successfully",
  "ride": { }
}
```

### Cancel a ride

```http
PATCH /api/rides/rides/:id/cancel
```

Only the creator can cancel an active ride. The ride and all confirmed
bookings are updated in one MongoDB transaction.

Success: `200`

```json
{
  "message": "Ride canceled successfully",
  "ride": { "status": "cancelled" },
  "cancelledBookingCount": 1
}
```

Cancelled rides cannot be booked again.

### Ride and booking statuses

Ride status values are `active`, `completed`, and `cancelled`.

Booking status values are `confirmed`, `completed`, and `cancelled`.

The ride model combines `date` and `time` as Indian Standard Time
(UTC+05:30) and stores the instant in indexed `departureAt`. Booking,
editing and chat access check departure even between maintenance runs.

```mermaid
flowchart TD
    Run[Startup or 60-second tick] --> Clear[Unset expired pickup and destination points]
    Clear --> Select[Select up to 100 due active rides]
    Select -->|Batch found| Complete[Complete rides and confirmed bookings in one transaction]
    Complete -->|Full batch| Select
    Complete -->|Partial batch| Wait[Wait for next tick]
    Select -->|No rides| Wait
```

Each API process skips overlapping runs. Coordinate cleanup removes only the
expired endpoint's `location`, preserving labels, IDs and the ride. A cleanup
error is logged and completion still runs. Completion checks both active status
and `departureAt` when writing. A failed run can retry on the next tick.

## Booking API

Booking routes are mounted under `/api/bookings` and require authentication.

```mermaid
sequenceDiagram
    participant Web as Frontend
    participant API as Ride API
    participant DB as MongoDB
    Web->>API: POST /api/bookings/create
    API->>DB: Begin transaction and check ride and booking
    API->>DB: Reserve one available seat and add passenger
    alt Seat reserved
        API->>DB: Create or reactivate booking and commit
        API-->>Web: 201 with booking
    else No seat available
        API->>DB: Abort transaction
        API-->>Web: 400 ride unavailable
    end
```

### Create or rebook a ride

```http
POST /api/bookings/create
```

Request body:

```json
{
  "rideId": "665abc123456789012345678"
}
```

The request is rejected when the ride is missing, inactive, expired, full, or
owned by the requesting user. A user cannot have two bookings for the same
ride. If the existing booking is cancelled, it is reactivated instead of
creating a duplicate document.

Booking creation, seat decrement, and passenger insertion run in one
transaction. The seat update is conditional on `availableSeats > 0`, so
concurrent requests cannot reserve the same final seat.

Success: `201`

```json
{
  "message": "Ride booked successfully",
  "booking": { }
}
```

### Get the current user's bookings

```http
GET /api/bookings/my-bookings
```

Success: `200` with `{ "bookings": [] }`. Each ride is populated and its
creator includes `name` and `username`.

### Get a booking by ID

```http
GET /api/bookings/:id
```

Users can access only their own booking. The ride and its creator are
populated in the response.

### Cancel a booking

```http
PATCH /api/bookings/:id/cancel
```

Only the booking owner can cancel a confirmed booking. The booking status is
changed to `cancelled`, one seat is restored, and the user is removed from the
ride's passenger list in one transaction. Cancellation is rejected for an
inactive or already-started ride.

Success: `200`

```json
{
  "message": "Booking cancelled successfully",
  "booking": { "status": "cancelled" }
}
```

## OueChat integration

OueChat is a separate chat microservice with its own server and MongoDB. The
ride backend does not create chat messages or access the chat database. It
authenticates users, checks membership, issues tokens and streams changes.

### Create a chat session

```http
POST /api/chat/session
Authorization: Bearer <ride-app-jwt>
```

The normal ride authentication middleware verifies the authenticated user,
blacklist state, and token version. This endpoint issues a short-lived,
user-scoped token. It does not require a ride ID because OueChat validates
membership independently for every ride that the socket requests.

Success: `200`

```json
{
  "userId": "665def123456789012345678",
  "chatToken": "<short-lived-jwt>",
  "expiresAt": "2027-08-01T05:35:00.000Z"
}
```

The chat token expires after five minutes and contains the following claims:

```json
{
  "sub": "<userId>",
  "name": "<sender display name>",
  "aud": "ouechat",
  "scope": "chat",
  "iat": "<issued timestamp>",
  "exp": "<expiry timestamp>"
}
```

It is signed with `CHAT_TOKEN_SECRET`. The `name` claim is the trusted sender
display name that OueChat includes with each chat message. Never expose
`CHAT_TOKEN_SECRET` to the frontend or place it in a `NEXT_PUBLIC_*` variable.

The previous endpoint remains available temporarily for compatibility:

```http
POST /api/chat/rides/:rideId/session
Authorization: Bearer <ride-app-jwt>
```

It still validates the requested ride before returning a session and retains
the legacy response metadata, but its `chatToken` now uses the same
user-scoped claims above and contains no ride ID or role. New frontend code
should use `POST /api/chat/session`.

The frontend uses `chatToken` to connect to OueChat through Socket.IO. The
frontend must not call the membership endpoint below directly.

### Internal membership validation

OueChat calls this ride-backend endpoint before allowing a user to join, load
messages, or send a message:

```http
POST /api/chat/membership/validate
Content-Type: application/json
x-chat-service-secret: <CHAT_SERVICE_SECRET>
```

Request body:

```json
{
  "rideId": "665abc123456789012345678",
  "userId": "665def123456789012345678"
}
```

Response:

```json
{
  "allowed": true,
  "role": "passenger",
  "rideStatus": "active",
  "bookingStatus": "confirmed"
}
```

This endpoint is protected by `CHAT_SERVICE_SECRET` and is intended only for
server-to-server communication. The two chat secrets must match between this
backend and OueChat.

### Internal membership event stream

```http
GET /api/chat/membership/events
Accept: text/event-stream
x-chat-service-secret: <CHAT_SERVICE_SECRET>
```

Keep the service secret on the servers. The API watches committed changes
to rides, bookings and users. Each SSE `data:` line carries a recheck hint
with `rideId`, `userId`, both identifiers, or an empty object for a full check.
A hint alone does not revoke access. The authoritative check requires an
existing, unblocked user and an active, future ride where the user is the
creator or has a confirmed booking.

```mermaid
sequenceDiagram
    participant Web as Frontend
    participant Chat as OueChat
    participant API as Ride API
    participant DB as MongoDB
    Chat->>API: Open authenticated SSE stream
    Web->>API: POST /api/chat/session
    API-->>Web: Five-minute chat token
    Web->>Chat: Connect with token and join ride
    Chat->>API: Validate membership
    API-->>Chat: Allow or deny
    DB-->>API: Booking, ride or blacklist change
    API-->>Chat: SSE recheck hint
    Chat->>API: Revalidate affected subscriptions
    API-->>Chat: Current membership
    opt Access lost
        Chat-->>Web: Leave room and emit chat_access_revoked
    end
```

Deploy the matching OueChat listener to consume these events. It opens one
stream per instance, checks subscriptions on reconnect and rechecks periodically
(default 15 seconds). It also checks recipients before delivering messages.
The API sends heartbeat comments every 15 seconds. The listener aborts after
45 seconds without data and retries after 5 seconds. Configure proxies to
forward the stream without buffering. There is no event replay.

For the complete OueChat Socket.IO contract and deployment instructions, see
the OueChat repository's `README.md`.

## Authentication and security rules

- The authentication cookie is named `token`, is HTTP-only, and lasts two
  days.
- Production cookies use `secure: true` and `SameSite=None`; development uses
  `secure: false` and `SameSite=Lax`.
- Logout increments `tokenVersion` so existing cookie and bearer tokens can be
  revoked.
- Blacklisted users are rejected by authentication and cannot issue chat
  sessions.
- Chat sessions are user-scoped and short-lived. OueChat, rather than the
  browser or the session token, decides whether the user may access each ride.
- Passwords are stored hashed and excluded from normal user queries with
  `select: false`.
- Never put `JWT_SECRET`, `MONGODB_URI`, Brevo credentials, or chat secrets in
  frontend `NEXT_PUBLIC_*` variables.
- CORS and frontend button visibility are not authorization. Backend
  middleware and services perform the actual checks.
- Use HTTPS in production.

## Frontend integration

The frontend is a separate project. Configure its API base URL using an
environment variable:

```env
NEXT_PUBLIC_BACKEND_API=http://localhost:5000
NEXT_PUBLIC_OUECHAT_URL=http://localhost:4000
NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY=<website-restricted-embed-key>
```

Set these in the Next.js project before building. The backend URL is the
origin without `/api`. Use `const API_URL = process.env.NEXT_PUBLIC_BACKEND_API`
in the frontend examples. For cookie authentication, use:

```js
fetch(`${API_URL}/api/auth/login`, {
    method: "POST",
    headers: {
        "Content-Type": "application/json"
    },
    credentials: "include",
    body: JSON.stringify({ username, password })
});
```

For the chat feature, first call the chat-session endpoint on this backend,
then pass the returned token to the separate OueChat server. Do not place the
chat token in a URL or persist it longer than needed.

## Deployment checklist

1. Configure each deployment separately. Use a transaction-capable MongoDB
   replica set or cluster, verify change stream access and preserve `places_usage`.
   Check that existing rides have a valid `departureAt` and the indexes defined
   in `src/models/ride.model.js` before switching traffic.
2. Set `NODE_ENV=production` on the API. Check the HTTPS origin, cookie flow
   and proxy topology. Express trusts one proxy hop for client IP detection.
3. Configure OueChat with its own `CHAT_MONGODB_URI`, `PORT`, `FRONTEND_URL`
   and `RIDE_BACKEND_URL` (API origin without `/api`). Match `CHAT_TOKEN_SECRET`
   and `CHAT_SERVICE_SECRET` across both servers. Allow long-lived SSE and
   WebSocket connections. `CHAT_MEMBERSHIP_RECHECK_INTERVAL_MS` controls the
   periodic OueChat check (default `15000`).
4. Verify website restrictions on the Embed key, server restrictions on the
   Places key and both usage budgets. Build the frontend with the deployed
   URLs from [Frontend integration](#frontend-integration).
5. Coordinate releases. Make the ride API endpoints available before enabling
   the OueChat listener and new frontend flows. Older clients that always
   submit `availableSeats` without `expectedAvailableSeats` receive `400`
   even on price edits. Refresh stale clients and confirm the edited payload.

### Staging smoke test

- Check `GET /`, then log in from the deployed frontend and call `GET /api/user/me`
  with credentials. The root endpoint alone does not verify integrations.
- With a test organizer, select two places, create a future ride, verify map
  rendering and test a nearby search. Places requests consume the configured budget.
- Use a second account to book the last seat. Verify a stale seat edit returns
  `409` and a price-only edit preserves the booking.
- Exchange chat messages, refresh the session, then cancel the booking.
  Confirm the passenger loses chat access and the seat becomes available.
  Check the SSE stream for heartbeats if revocation is delayed.
- Remove test data and check logs for maintenance, database and chat errors.

## Current limitations and implementation notes

- The API has no global error handler mounted; route controllers return their
  own `{ message }` error responses.
- The current ride routes use `/api/rides/ride` for creation and
  `/api/rides/rides/:id` for detail, update, and cancellation. Frontend code
  must use these exact paths.
