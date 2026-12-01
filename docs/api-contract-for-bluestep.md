# Payroll API and webhooks: what BlueStep needs to host

Status: code written and tested in `manager-dashboard` (merged into main). It cannot be switched on without BlueStep because the sandbox cannot create endpoints, scheduled jobs or secret storage. This page says exactly what BlueStep has to provide. Plain words first, details after.

(Copy this file to `Manager Dashboard/.claude/specs/time-attendance/api-contract-for-bluestep.md` next to the other time and attendance specs.)

## In one paragraph

A payroll company (or any program) asks a web address under `/api/v1/` for approved payroll, timecards, employees and adjustments, and tells us when it has imported a file. All the rules (who is allowed, which community's data, paging, repeat protection, rate limits, the audit log, the signed webhook messages) are already written as plain functions. BlueStep only has to (1) put one endpoint in front of them, (2) give them somewhere to read and write data, and (3) run one small repeating job that sends webhooks.

## What is already done (nothing to build)

| Thing | Where | Tested |
|---|---|---|
| The request handler `handleApiRequest(request, deps)` | `src/lib/timekeeping/api/handlers.ts` | yes |
| Route table (the one list the handler and the published spec both use) | `api/routes.ts` | yes |
| Client credentials, salted secret hashes, signed tokens | `api/auth.ts` | yes |
| Webhook signing, verification, delivery, retries, switching off a broken one | `api/webhooks.ts` | yes |
| The published OpenAPI spec (built from the route table) | `api/openapi.ts`, also served at `/api/v1/openapi.json` | yes |
| Payroll connector interface (`push`, `status`) and the file connector | `api/connector.ts` | yes |
| Admin screens (API clients, webhooks, spec, tester) | Payroll > "API and webhooks" | built, checked on sandbox data |

The tests are in `tests/api.test.ts` (103 tests). The code uses only `crypto.subtle`, `TextEncoder`, `btoa` and `atob`.

## 1. The endpoint BlueStep provides

| Public address | Method | Hand to |
|---|---|---|
| `/api/v1/oauth/token` | POST | `handleApiRequest` |
| `/api/v1/openapi.json` | GET | `handleApiRequest` (no token needed) |
| `/api/v1/pay-periods` | GET | `handleApiRequest` |
| `/api/v1/pay-periods/{id}/payroll` | GET | `handleApiRequest` |
| `/api/v1/pay-periods/{id}/timecards` | GET | `handleApiRequest` |
| `/api/v1/employees` | GET | `handleApiRequest` |
| `/api/v1/adjustments` | GET | `handleApiRequest` |
| `/api/v1/pay-periods/{id}/acknowledge` | POST (needs `Idempotency-Key`) | `handleApiRequest` |

One endpoint can serve all of them: turn the incoming call into an `ApiRequest` and send back the `ApiResponse` as it is.

```
ApiRequest  = { method, path, query: {name: value}, headers: {name: value}, body: parsedJSON, ip }
ApiResponse = { status, headers: {name: value}, body: object }   // send body as JSON
```

- `path` may include or leave out `/api/v1`. Query values are strings. Header names can be any case.
- The token endpoint also accepts a form-encoded body: give the handler the parsed fields as the `body` object.
- HTTPS only. Please add `Strict-Transport-Security`.
- Answer shape for errors: `{ "error": { "code": "...", "message": "..." } }` with status 400, 401, 403, 404, 405, 409, 422, 429 or 500.

## 2. What the handler is given (`ApiDeps`)

| Item | What it is |
|---|---|
| `store` | An `ApiStore` (section 3). |
| `signingKey` | A long random secret kept only on the server. It signs access tokens and paging cursors. Changing it logs every partner out (they just ask for a new token). Keep it in BlueStep's secret storage, never in code. |
| `now()` | The current time in milliseconds. |
| `newRequestId()` | Optional. Any unique string. |

## 3. The `ApiStore` BlueStep implements

Every method that touches community data takes the **community id first** and must return **only that community's rows**. The handler always passes the community from the verified token, never from the request. `MemoryApiStore` in `api/store.ts` is the reference for what each method does.

| Method | Does |
|---|---|
| `clientByClientId(clientId)` | Find an API client by its public id (any community). |
| `touchClient(communityId, clientId, at)` | Record "last used". |
| `listPeriods`, `getPeriod` | Pay periods of one community. |
| `listExports(communityId, periodId)` | Every export version of the period, each with its frozen payroll snapshot. |
| `listTimecards(communityId, periodId)` | Saved approved timecards with daily lines. |
| `listEmployees(communityId)` | Payroll ID, name, position, current hourly rate, status, last-changed time. |
| `listAdjustments(communityId)` | Payroll adjustments. |
| `saveAcknowledgement(communityId, exportId, reference, at)` | The only thing a partner can change: marks an export acknowledged. |
| `getIdempotency`, `putIdempotency` | Remember the first answer to a POST by key (keep at least 24 hours). The key is already prefixed with community and client. |
| `incrementRate(counterKey, windowStart)` | Add 1 to a counter for a client for one minute and return the new count. Needs an atomic add. Old windows can be deleted. |
| `appendAudit(entry)` | Write one audit row per call (see section 6). |
| `listSubscriptions`, `saveSubscription` | Webhook subscriptions (section 5). |
| `appendDelivery`, `dueDeliveries(now)`, `closeDelivery(id)`, `listDeliveries` | Webhook delivery log and retry queue. |

The list methods return whole lists and the handler pages them. That is fine for the sizes here (tens of periods, hundreds of employees). If a list ever gets large, add paging to the store method and keep the handler's cursor format.

Where the data lives today (sandbox forms, all in the Employment folder on the Community record):

| API data | Platform form |
|---|---|
| Pay periods | Pay Periods |
| Exports and snapshots | Payroll Exports (memo "Snapshot" holds the frozen JSON) |
| Timecards | Pay Timecards (memos "Totals" and "Lines" hold the saved JSON) |
| Employees | The HR employee record (payroll ID, position, pay rate, status) |
| Adjustments | Payroll Adjustments |
| API clients | API Clients |
| Webhooks | Webhook Subscriptions |

`src/lib/timekeeping/api/adapters.ts` shows how to read all of these (it builds a `MemoryApiStore` from them for the in-page tester).

Things the sandbox does not give us and BlueStep must supply:
- **Employee "last changed" time** (for `?changed_since=`). Use the record's modified time or the audit trail. Until it exists employees have `updated_at: null` and are left out of a `changed_since` query.
- **Real UTC times.** The sandbox keeps "wall clock minutes". The API expects true UTC epoch milliseconds.
- **An audit table, an idempotency table and a rate counter** (no sandbox forms for these).

## 4. Client secrets and tokens

- Client secrets are stored only as `salt:hash` (salted SHA-256). The form field is "Secret Hash". The screen shows the real secret once, when it is made.
- Access tokens last 1 hour. They are signed with `signingKey` and carry the client id, community and scopes. A token stops working immediately if the client is turned off, moved, or loses a scope.
- Scopes: `payroll:read`, `timecards:read`, `employees:read`, `adjustments:read`, `payroll:acknowledge`.
- BlueStep may prefer its own platform API-key store instead of the form. If so, implement `clientByClientId` over it and return the same `ApiClient` shape (and replace `verifySecret` if the verifier is not a salted SHA-256).

## 5. Webhooks: the sender and the retry job

Events: `timecard.approved`, `pay_period.ready_for_export`, `pay_period.exported`, `employee.updated`, `employee.terminated`.

| BlueStep provides | Detail |
|---|---|
| A `WebhookTransport` | `send({ url, headers, body }) -> { status }`. Plain HTTPS POST with a **10 second timeout**. Resolve with the HTTP status. Throw on a network error or timeout. Block private and internal addresses (no calls to localhost, 10.x, 169.254.x and so on). Do not follow redirects. |
| Event triggers | When a timecard gets its director sign-off, a period becomes ready, an export is created, or an employee record changes or is terminated, call `dispatch(store, makeEvent(type, communityId, data, now), transport, now)`. The event data shapes are in the OpenAPI document. |
| A repeating job | Every minute call `retryDue(store, transport, now)`. It resends deliveries that are due, with the same body signed again. |
| Storing the secret | The platform form keeps only the last 4 characters. The real shared secret must be kept by BlueStep on the server (returned in `WebhookSubscription.secret`). |

Behaviour already coded: signature header `X-TimeClock-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`; receivers should reject a timestamp older than 5 minutes; retries after 1 min, 5 min, 30 min, 2 h, 6 h then dropped; a webhook is switched off after 10 failures in a row; an event is only sent to subscriptions of its own community.

## 6. Audit log

One row for **every** call, including refused ones. Fields are in `AuditEntry`: time, request id, community id, client id (empty when nobody was identified), method, path, status code, caller address. Tokens, secrets and response bodies are never written. Keep at least 1 year. HR should be able to read it; nobody should be able to edit it.

## 7. Limits to set on the platform side as well

- Request body size: 64 KB.
- Request time limit: 15 seconds.
- Rate limits are inside the handler (per client, per minute, set on each client; token requests are limited to 20 per minute per client id). An outer per-address limit is a good extra.

## 8. Not included in this step

- SFTP and expiring-email-link delivery of the payroll file. The screen offers "download" only.
- Direct provider connectors (Everee, Paycor, Paycom, ADP, ...). `PayrollConnector` (`api/connector.ts`) is the interface; each provider gets its own class once we have that provider's current API documentation and sandbox credentials. Nothing is guessed.
- Real sending of webhooks over the internet (section 5).

## 9. How to check it works once hosted

1. Create a client on Payroll > API and webhooks and save the secret.
2. `POST /api/v1/oauth/token` with `grant_type=client_credentials`, `client_id`, `client_secret`: expect 200 and an `access_token`.
3. `GET /api/v1/pay-periods` with `Authorization: Bearer <token>`: expect your periods only.
4. `GET /api/v1/pay-periods/{id}/payroll` on an exported period: expect the approved totals that match the CSV.
5. `POST /api/v1/pay-periods/{id}/acknowledge` with an `Idempotency-Key`: expect 200; repeat it: expect the same answer with header `Idempotent-Replayed: true`.
6. Use a second community's client: it must never see the first community's data (404 for its period ids).
7. Run the tests: `node_modules/.bin/rolldown tests/api.test.ts --format cjs --platform node --file "$TEMP/api.test.cjs" && node "$TEMP/api.test.cjs"` (expect 103 passed).
