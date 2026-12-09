# MediBuddy

MediBuddy is a local development prototype with a React/Vite interface and a Node.js + PostgreSQL backend. The patient, doctor, pharmacy, and admin portals connect to the local API for their implemented workflows. Synthetic records are provided for engineering demonstrations only.

## Local setup

Requirements: Node.js 22+, pnpm (via Corepack), and the configured local PostgreSQL instance. Docker Compose is an alternative.

### One-command local launch

1. Install frontend and backend dependencies: `corepack pnpm install && cd backend && npm ci && npm run build && cd ..`.
2. Copy `.env.example` to `.env` if needed. For local testing, use `NODE_ENV=development` and `API_PORT=3002`.
3. Run `corepack pnpm dev:full` from the repository root and open **http://localhost:5175**. The API health check is **http://localhost:3002/api/health**.
4. Press Ctrl+C to stop. To start again, run `corepack pnpm dev:full`.

OTP delivery is simulated for four allowlisted demo phone numbers, and the generated code is returned to the client by the current demo API. This is not a production authentication flow. Role self-assignment is restricted to `NODE_ENV=development`; production accounts require provisioned roles. Do not use real patient data in this prototype.

`corepack pnpm dev:stop` stops a launcher started with `dev:full`.

1. Copy `.env.example` to `.env`.
2. For a Docker database/API use `docker compose up --build db api`; the standalone Vite server is started with `corepack pnpm dev`. Set the Vite proxy's `API_PORT` to `3001` for this Docker API configuration.
3. Sign-in uses a six-digit, 10-minute email code. Phone is a contact field and is not SMS-verified. Email OTP is limited to one per minute and five per hour per phone/email pair.

For a non-container API process, copy `backend/.env.example` to `backend/.env`, start PostgreSQL with matching credentials, then run `cd backend && npm ci && npm run migrate && npm run dev`. Run frontend Vite separately.

## Production deployment

The repository includes deployment configuration for a Vercel frontend and Render API:

- [`vercel.json`](./vercel.json) builds and serves the Vite frontend.
- [`render.yaml`](./render.yaml) builds the API, runs idempotent migrations on startup, and exposes `/api/health`.

Create a managed PostgreSQL database and set the Render service variables `DATABASE_URL`, `JWT_SECRET`, and `WEB_ORIGIN`. `WEB_ORIGIN` must be the exact Vercel URL, including `https://`, for example `https://medibuddy.vercel.app`. Set `DATABASE_SSL=true` for a hosted database.

In Vercel, set `VITE_API_BASE_URL` to the public Render API URL followed by `/api`, for example `https://medibuddy-api.onrender.com/api`. Do not put database credentials or JWT secrets in Vercel variables or committed files.

Production requires `NODE_ENV=production`, HTTPS, and a production database. This demo intentionally uses a server-returned OTP for the four approved numbers and is not suitable for real user authentication without an SMS provider.

If Render logs show `Running 'yarn start'`, the existing Render service is using stale dashboard settings instead of [`render.yaml`](./render.yaml). In the Render service settings, set **Root Directory** to `backend`, **Build Command** to `npm ci && npm run build`, and **Start Command** to `npm run migrate && npm start`. Do not use `yarn start`. Save the settings and trigger a manual redeploy.

## Backend phase status

### Implemented in Phase 1

- Node.js/TypeScript API in `backend/`, PostgreSQL 15-compatible migration, local Compose service, health check, and OpenAPI JSON document.
- Relational tables for users/roles, patient/doctor/seller profiles, organizations, appointments, encounters, prescriptions, vaccinations, medicines, timestamped stock entries, consent, audit, sync queue, and triage/model metadata.
- Patient-only password registration, Argon2id password hashes, login, short-lived signed access cookies, rotating refresh cookies, logout revocation, and role middleware.
- Allowlisted demo OTP (delivery is not configured), Argon2id password registration/login, rotating refresh sessions, server-side role checks, and audited patient profile creation. Phone is a contact field and is not phone-verified.
- Appointment requests are persisted in PostgreSQL. Patients can list/request/cancel their own appointments; doctors can list only their assigned appointments, approve/reschedule/cancel them. Reads and writes are audited.
- Patient/doctor records, doctor prescription creation, pharmacy inventory/catalog, and aggregated admin analytics are connected to API endpoints. Synthea physicians can be browsed for demo appointments while their synthetic login identities stay disabled.
- Permission matrix and threat model: [`docs/permission_matrix.md`](docs/permission_matrix.md), [`docs/threat_model.md`](docs/threat_model.md), and [`docs/er_diagram.md`](docs/er_diagram.md).

### Implemented in Phase 2

- Deny-by-default role checks now require the JWT role to match a current `user_roles` assignment. Demo role self-assignment is restricted to `NODE_ENV=development`; imported Synthea access is not available in tests or production.
- Patient consent API and UI support purpose-bound `patient_records` and `assisted_access` grants with mandatory expiry and revocation. Every protected request rechecks current consent; revocation blocks the next request.
- Admins can view pseudonymous account IDs/status/roles, activate or deactivate accounts, and assign/revoke patient, doctor, seller or ASHA roles. The API does not expose account contacts or patient records to this management view, and admins cannot grant/remove the admin role or deactivate themselves.
- Doctors can route prescriptions to an active pharmacy. Pharmacy queue and detail reads are scoped to `prescriptions.seller_id` for that seller.
- ASHA is an account role with a dedicated assisted-access portal. ASHA can read records and manage appointment requests only for patients with active `assisted_access` consent; it does not impersonate a patient.
- The 89-case Supertest/Vitest authorization suite is traced in [`docs/permission_matrix.md`](docs/permission_matrix.md). Run it against a disposable PostgreSQL database with `cd backend && AUTHZ_TEST_DATABASE_URL=postgres://... npm test`.

### Deferred / not implemented

- A streaming, transactional Synthea CSV importer is implemented and has imported the supported files. Header checks, mappings, import results, and rerun instructions are documented in [`docs/synthea_mapping.md`](docs/synthea_mapping.md).
- Full clinical record authoring, prescription signature state, actual dispensing/sales workflow, live video provider, offline sync, triage, vaccination authoring, and clinician override endpoints.
- Staff invitation/account creation, SMS/phone verification provider, complete audit coverage for all data routes, analytics small-cell suppression implementation, backups, and evaluation results.
- No AI model or clinical rules are active. Triage must never diagnose, prescribe, or replace clinical judgement. Future triage intended use: “Triage guidance for patients and village health workers; does not diagnose, prescribe, or replace a clinician.”

## Synthea data policy and mapping status

The source files currently present under `csv/` are US-derived Synthea synthetic records, suitable for engineering tests only; they cannot establish clinical effectiveness. Actual headers were validated by the importer before reading data. Seven supported files were imported into the local development database; results and limitations are recorded in [`docs/synthea_mapping.md`](docs/synthea_mapping.md). This is synthetic engineering data, not clinically validated data.

| File | Intended destination | Mapping status |
| --- | --- | --- |
| `patients.csv` | `users`, `user_roles`, `patients` | Imported: 1163 patients |
| `providers.csv` | `users`, `user_roles`, `doctors` | Imported: 5056 providers |
| `organizations.csv` | `organizations` | Imported: 1127 organizations |
| `encounters.csv` | `appointments`, `encounters` | Imported: 61,459 completed encounters |
| `medications.csv` | `prescriptions` | Imported: 56,430; stable composite IDs |
| `immunizations.csv` | `vaccinations` | Imported: 17,009; stable composite IDs |
| `conditions.csv` | Village-level aggregated condition counts | Aggregated; groups below five suppressed |
| `observations.csv` | Optional vitals/lab extension | Headers inspected; not imported in Phase 1 |
| `procedures.csv`, `allergies.csv`, `careplans.csv` | Future clinical record extensions | Headers inspected; deferred |

The importer deterministically maps source locations to configured synthetic Uttarakhand villages, stores provenance and source IDs, and uses upserts. The local import reported zero failed rows; rerun behavior is designed to be idempotent.

## API endpoints available now

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | API and database readiness |
| `POST` | `/api/auth/register` | Create patient account (password, phone/email) |
| `POST` | `/api/auth/login` | Password login |
| `POST` | `/api/auth/otp/request` | Request a demo six-digit phone code for an allowlisted number |
| `POST` | `/api/auth/otp/verify` | Verify phone code and create/sign in to an account |
| `POST` | `/api/auth/refresh` | Rotate refresh session |
| `POST` | `/api/auth/logout` | Revoke refresh session and clear cookies |
| `GET` | `/api/auth/me` | Read current account and assigned roles |
| `GET` | `/api/doctors` | List active doctors for patient booking |
| `GET` | `/api/pharmacies` | Doctor-only pharmacy directory for prescription routing |
| `GET` | `/api/appointments/mine` | Patient's own appointments |
| `POST` | `/api/appointments` | Request an appointment |
| `POST` | `/api/appointments/:id/cancel` | Patient-owned or assigned-doctor cancellation |
| `GET` | `/api/appointments/doctor` | Assigned doctor's appointment queue |
| `POST` | `/api/appointments/:id/approve` | Approve an assigned request |
| `POST` | `/api/appointments/:id/reschedule` | Reschedule an assigned appointment |
| `GET` | `/api/consents/grantees` | Patient list of active doctors and ASHA grantees |
| `GET` | `/api/consents/mine` | Patient's own consent history |
| `POST` | `/api/consents` | Grant expiring purpose-bound consent |
| `POST` | `/api/consents/:id/revoke` | Revoke an owned consent |
| `GET` | `/api/admin/accounts` | Admin-only pseudonymous account list |
| `PATCH` | `/api/admin/accounts/:id` | Admin activation/deactivation |
| `POST` | `/api/admin/accounts/:id/roles` | Assign a non-admin role |
| `DELETE` | `/api/admin/accounts/:id/roles/:role` | Revoke a non-admin role |
| `GET` | `/api/pharmacy/prescriptions` | Seller's routed dispensing queue |
| `GET` | `/api/pharmacy/prescriptions/:id` | Read a prescription routed to the seller |
| `GET` | `/api/asha/patients` | ASHA roster with active assisted-access consent |
| `GET` | `/api/asha/patients/:id/records` | ASHA read of a consenting patient's records |
| `GET` / `POST` | `/api/asha/patients/:id/appointments` | List/request appointments with consent |
| `POST` | `/api/asha/patients/:id/appointments/:appointmentId/cancel` | Cancel a consented patient's appointment |
| `GET` | `/api/openapi.json` | OpenAPI document |
| `GET` | `/api/docs` | API docs landing page |

## Data model

```mermaid
erDiagram
  USERS ||--o{ USER_ROLES : assigned
  ROLES ||--o{ USER_ROLES : grants
  USERS ||--o| PATIENTS : profile
  USERS ||--o| DOCTORS : profile
  USERS ||--o| MEDICINE_SELLERS : profile
  ORGANIZATIONS ||--o{ DOCTORS : employs
  ORGANIZATIONS ||--o{ MEDICINE_SELLERS : hosts
  PATIENTS ||--o{ APPOINTMENTS : requests
  DOCTORS ||--o{ APPOINTMENTS : attends
  APPOINTMENTS ||--o| ENCOUNTERS : results_in
  PATIENTS ||--o{ ENCOUNTERS : has
  ENCOUNTERS ||--o{ PRESCRIPTIONS : supports
  PATIENTS ||--o{ PRESCRIPTIONS : receives
  PATIENTS ||--o{ VACCINATIONS : receives
  MEDICINE_SELLERS ||--o{ MEDICINES : stocks
  MEDICINES ||--o{ STOCK_ENTRIES : tracks
  PATIENTS ||--o{ CONSENT_RECORDS : grants
  USERS ||--o{ AUDIT_LOGS : acts
  USERS ||--o{ SYNC_QUEUE : owns
  PATIENTS ||--o{ TRIAGE_SESSIONS : submits
  TRIAGE_RULES ||--o{ TRIAGE_SESSIONS : evaluates
  MODEL_VERSIONS ||--o{ TRIAGE_SESSIONS : records
```

## Security and clinical boundaries

- Production must set a high-entropy `JWT_SECRET`, real database credentials, HTTPS, and a private DB network. Development OTP is not an email or phone verification mechanism.
- Refresh tokens are opaque, stored as SHA-256 digests, rotated on refresh, and revocable. Access and refresh values are set as HttpOnly cookies. Add a deployment-specific CSRF/Origin policy before exposing the API cross-site.
- Public password registration can create patient accounts only. Staff roles must be assigned by an admin; OTP role self-assignment is restricted to local development.
- Administrators have aggregate analytics and a pseudonymous account/role view, but small-cell suppression in the analytics API still needs implementation and verification.
- Doctors can access patient records with an assigned non-cancelled appointment or active, unexpired `patient_records` consent. ASHA access requires `assisted_access` consent on every request. Sellers can read only prescriptions routed to their pharmacy and manage their own inventory.
- Live teleconsultation requires connectivity and is not offline capable.
- Patient data retention/deletion, sync conflict policy, and operational backups need deployment and Phase 2 decisions before handling real health data. No real patient data should be used.

## Deployment diagram

```mermaid
flowchart LR
  Browser[React/Vite browser app] -->|HTTPS / same-origin API| API[Node.js API]
  API -->|private connection| DB[(PostgreSQL 15)]
  API --> Audit[Audit log]
```

## Limitations

This is a project implementation in progress, not a clinically validated or production-ready health system. There are no executed evaluation metrics, no clinical validation of the imported Synthea engineering dataset, no verified clinical triage rules, and no clinical-effectiveness evidence. Existing portal workflow data remains mock/local until the later API phases are built and integrated.
