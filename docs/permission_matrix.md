# Authorization policy and test traceability

The API uses deny-by-default role checks. The authenticated role in the access token must still be assigned to the account in `user_roles`; protected data access is then scoped by ownership, assignment, active consent, or pharmacy routing. A consent is purpose-bound and must be unexpired and not revoked on every request.

The 16 policy operations below define the expected authorization boundary. Each test ID maps to one case in [`backend/test/authz/authz.test.js`](../backend/test/authz/authz.test.js). The suite has 29 positive, 25 cross-owner/scope, and 35 role-negative cases (89 total); all negative cases assert a non-success response.

| # | Operation | Allowed scope | Test IDs |
| --- | --- | --- | --- |
| 1 | Read current identity | Any authenticated account reads only its own identity | [AZ-001](../backend/test/authz/authz.test.js) |
| 2 | Browse doctors | Patient and ASHA | [AZ-002](../backend/test/authz/authz.test.js), [AZ-063](../backend/test/authz/authz.test.js), [AZ-073](../backend/test/authz/authz.test.js) |
| 3 | Patient appointment self-service | Patient may list, request and cancel only their own appointments | [AZ-003–AZ-005](../backend/test/authz/authz.test.js), [AZ-031–AZ-032](../backend/test/authz/authz.test.js) |
| 4 | Patient record access | Patient reads own records; never another patient's records | [AZ-006–AZ-007](../backend/test/authz/authz.test.js), [AZ-030](../backend/test/authz/authz.test.js), [AZ-033](../backend/test/authz/authz.test.js) |
| 5 | Patient consent management | Patient grants expiring `patient_records` consent to doctors or `assisted_access` to ASHA; patient can revoke own grants | [AZ-008–AZ-012](../backend/test/authz/authz.test.js), [AZ-035](../backend/test/authz/authz.test.js) |
| 6 | Doctor appointment queue | Doctor sees appointments assigned to their own doctor profile | [AZ-014](../backend/test/authz/authz.test.js) |
| 7 | Doctor appointment actions | Doctor may approve, reschedule or cancel only assigned appointments | [AZ-022–AZ-023](../backend/test/authz/authz.test.js), [AZ-034](../backend/test/authz/authz.test.js), [AZ-044–AZ-045](../backend/test/authz/authz.test.js) |
| 8 | Doctor patient discovery | Only patients with a non-cancelled appointment or active `patient_records` consent | [AZ-015–AZ-016](../backend/test/authz/authz.test.js), [AZ-036–AZ-037](../backend/test/authz/authz.test.js) |
| 9 | Doctor patient-record reads | Assigned appointment or active, unexpired `patient_records` consent; revocation blocks the next request | [AZ-017–AZ-018](../backend/test/authz/authz.test.js), [AZ-038](../backend/test/authz/authz.test.js), [AZ-040](../backend/test/authz/authz.test.js), [AZ-042–AZ-043](../backend/test/authz/authz.test.js) |
| 10 | Doctor prescription creation/routing | Same patient authorization as record reads; optional pharmacy route is stored in `prescriptions.seller_id` | [AZ-019–AZ-020](../backend/test/authz/authz.test.js), [AZ-039](../backend/test/authz/authz.test.js), [AZ-041](../backend/test/authz/authz.test.js) |
| 11 | Browse medicine catalog | Patient | [AZ-013](../backend/test/authz/authz.test.js), [AZ-068](../backend/test/authz/authz.test.js) |
| 12 | Pharmacy inventory | Seller manages only its own inventory | [AZ-024–AZ-025](../backend/test/authz/authz.test.js) |
| 13 | Pharmacy prescription dispensing read | Seller can read only prescriptions whose `seller_id` is its own pharmacy ID | [AZ-026–AZ-027](../backend/test/authz/authz.test.js), [AZ-046–AZ-048](../backend/test/authz/authz.test.js) |
| 14 | Admin analytics and account management | Admin gets aggregated analytics and pseudonymous account IDs/status/roles; cannot access patient records or grant/remove admin role | [AZ-028–AZ-029](../backend/test/authz/authz.test.js), [AZ-054](../backend/test/authz/authz.test.js) |
| 15 | ASHA patient roster and record reads | Active, unexpired `assisted_access` consent only; not doctor `patient_records` consent | [AZ-011](../backend/test/authz/authz.test.js), [AZ-049–AZ-050](../backend/test/authz/authz.test.js) |
| 16 | ASHA appointment support | ASHA may list, request and cancel appointments only while that patient's `assisted_access` consent is active | [AZ-011](../backend/test/authz/authz.test.js), [AZ-051–AZ-053](../backend/test/authz/authz.test.js) |

## Role-negative coverage

IDs [AZ-055–AZ-089](../backend/test/authz/authz.test.js) exercise patient, doctor, pharmacy seller, admin and ASHA denials across the protected operations. No role may bypass another role's middleware by selecting a different role in a stale or forged token: the token role must match both the endpoint and a current database assignment.

## Consent and assisted access

- `patient_records` consent is granted only to a currently active doctor; `assisted_access` consent is granted only to a currently active ASHA account.
- Expiry is required and must be in the future at grant time. No indefinite consent is issued through the API.
- Reads and mutations verify the current consent record on each request. Revocation is therefore effective on the next request, without waiting for token expiry.
- ASHA does not impersonate a patient or receive a patient session token. Its explicit routes are limited to consented record reads and appointment list/request/cancellation.

## Account and pharmacy controls

- Admin account results omit contact details and patient profile data. Admins may activate/deactivate accounts and add/remove patient, doctor, seller or ASHA roles. Deactivation blocks protected routes on the next request, including requests using an already-issued access token. The API does not permit granting or removing the admin role; an administrator cannot deactivate their own account.
- Doctors can route a prescription to one pharmacy during creation. Pharmacy queue and detail queries always constrain `prescriptions.seller_id` to the authenticated seller profile; out-of-scope prescription IDs return 404.

## Operation implementation

The authorization tests use a dedicated PostgreSQL database and exercise the Express app through Supertest. Run them with `AUTHZ_TEST_DATABASE_URL` set to a disposable database URL, for example:

```sh
cd backend
AUTHZ_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55433/medibuddy_authz_test npm run test:authz
```

The suite applies the migrations to the configured test database and removes its generated records after completion. Never point it at production or a database containing data that must be preserved.
