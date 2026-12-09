import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../dist/server.js';
import { pool } from '../../dist/db.js';

const fixtures = {};
let revokedConsentId;
let createdDoctorConsentId;
let appointmentA;
let appointmentB;
let appointmentToCancel;
let appointmentToApprove;
let appointmentToReschedule;
let routedPrescriptionA;
let routedPrescriptionB;

async function createUser(label, role, { phone } = {}) {
  const id = randomUUID();
  await pool.query('INSERT INTO users(id,email,phone) VALUES($1,$2,$3)', [id, `${label}.${id}@authz.test.invalid`, phone ?? null]);
  if (role) {
    await pool.query(`INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE name=$2`, [id, role]);
  }
  const user = { id, role };
  if (role === 'patient') {
    const { rows } = await pool.query(`INSERT INTO patients(user_id,given_name,family_name,village,district)
      VALUES($1,$2,'Test','Village One','Test District') RETURNING id`, [id, label]);
    user.patientId = rows[0].id;
  }
  if (role === 'doctor') {
    const { rows } = await pool.query(`INSERT INTO doctors(user_id,given_name,family_name,specialty)
      VALUES($1,$2,'Clinician','General medicine') RETURNING id`, [id, label]);
    user.doctorId = rows[0].id;
  }
  if (role === 'seller') {
    const { rows } = await pool.query(`INSERT INTO medicine_sellers(user_id,display_name)
      VALUES($1,$2) RETURNING id`, [id, `${label} Pharmacy`]);
    user.sellerId = rows[0].id;
  }
  return user;
}

async function createAppointment(patientId, doctorId, status = 'requested') {
  const { rows } = await pool.query(`INSERT INTO appointments(patient_id,doctor_id,scheduled_at,status,reason)
    VALUES($1,$2,now()+interval '2 days',$3,'Authorization test') RETURNING id`, [patientId, doctorId, status]);
  return rows[0].id;
}

async function createConsent(patientId, granteeUserId, purpose, { expired = false, revoked = false } = {}) {
  const grantedAt = expired ? new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) : new Date();
  const expiresAt = expired ? new Date(Date.now() - 24 * 60 * 60 * 1000) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const { rows } = await pool.query(`INSERT INTO consent_records(patient_id,grantee_user_id,purpose,granted_at,expires_at,revoked_at)
    VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
  [patientId, granteeUserId, purpose, grantedAt.toISOString(), expiresAt.toISOString(), revoked ? new Date().toISOString() : null]);
  return rows[0].id;
}

async function createPrescription(patientId, doctorId, sellerId, name) {
  const { rows } = await pool.query(`INSERT INTO prescriptions(patient_id,doctor_id,seller_id,medication_name,instructions,issued_at,data_source)
    VALUES($1,$2,$3,$4,'Test instructions',now(),'authz-test') RETURNING id`, [patientId, doctorId, sellerId, name]);
  return rows[0].id;
}

function authRequest(user, method, path, body) {
  const token = jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, {
    expiresIn: '15m',
    issuer: 'medibuddy-api',
    audience: 'medibuddy-web',
  });
  let call = request(app)[method](path).set('Authorization', `Bearer ${token}`);
  if (body !== undefined) call = call.send(body);
  return call;
}

const futureTime = () => new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
const patientAppointment = (doctorId) => ({ doctorId, scheduledAt: futureTime(), reason: 'Assisted authorization test' });

beforeAll(async () => {
  fixtures.patientA = await createUser('patient-a', 'patient');
  fixtures.patientB = await createUser('patient-b', 'patient');
  fixtures.patientC = await createUser('patient-c', 'patient');
  fixtures.doctorA = await createUser('doctor-a', 'doctor');
  fixtures.doctorB = await createUser('doctor-b', 'doctor');
  fixtures.sellerA = await createUser('seller-a', 'seller');
  fixtures.sellerB = await createUser('seller-b', 'seller');
  fixtures.admin = await createUser('admin-a', 'admin');
  fixtures.ashaA = await createUser('asha-a', 'asha');
  fixtures.ashaB = await createUser('asha-b', 'asha');
  fixtures.roleTarget = await createUser('role-target', null);

  appointmentA = await createAppointment(fixtures.patientA.patientId, fixtures.doctorA.doctorId);
  appointmentB = await createAppointment(fixtures.patientB.patientId, fixtures.doctorB.doctorId);
  appointmentToCancel = await createAppointment(fixtures.patientA.patientId, fixtures.doctorA.doctorId);
  appointmentToApprove = await createAppointment(fixtures.patientA.patientId, fixtures.doctorA.doctorId);
  appointmentToReschedule = await createAppointment(fixtures.patientA.patientId, fixtures.doctorA.doctorId, 'approved');

  await pool.query(`INSERT INTO encounters(patient_id,doctor_id,occurred_at,summary)
    VALUES($1,$2,now(),'Patient A test encounter'),($3,$4,now(),'Patient B test encounter'),($5,$2,now(),'Patient C test encounter')`,
  [fixtures.patientA.patientId, fixtures.doctorA.doctorId, fixtures.patientB.patientId, fixtures.doctorB.doctorId, fixtures.patientC.patientId]);
  await pool.query(`INSERT INTO vaccinations(patient_id,vaccine_name,administered_at)
    VALUES($1,'Test vaccine',now())`, [fixtures.patientA.patientId]);

  await createConsent(fixtures.patientA.patientId, fixtures.doctorA.id, 'patient_records');
  await createConsent(fixtures.patientC.patientId, fixtures.doctorA.id, 'patient_records');
  await createConsent(fixtures.patientA.patientId, fixtures.ashaA.id, 'assisted_access');
  await createConsent(fixtures.patientC.patientId, fixtures.doctorB.id, 'patient_records', { expired: true });
  revokedConsentId = await createConsent(fixtures.patientA.patientId, fixtures.doctorB.id, 'patient_records', { revoked: true });
  await createConsent(fixtures.patientB.patientId, fixtures.ashaB.id, 'patient_records');

  const medicineA = await pool.query(`INSERT INTO medicines(seller_id,name,category,unit_price)
    VALUES($1,'Test medicine A','Test',10) RETURNING id`, [fixtures.sellerA.sellerId]);
  await pool.query(`INSERT INTO stock_entries(medicine_id,quantity_delta,data_source) VALUES($1,20,'authz-test')`, [medicineA.rows[0].id]);
  routedPrescriptionA = await createPrescription(fixtures.patientA.patientId, fixtures.doctorA.doctorId, fixtures.sellerA.sellerId, 'Routed medicine A');
  routedPrescriptionB = await createPrescription(fixtures.patientB.patientId, fixtures.doctorB.doctorId, fixtures.sellerB.sellerId, 'Routed medicine B');
});

afterAll(async () => {
  const userIds = Object.values(fixtures).map((user) => user.id);
  const patientIds = Object.values(fixtures).map((user) => user.patientId).filter(Boolean);
  const doctorIds = Object.values(fixtures).map((user) => user.doctorId).filter(Boolean);
  const sellerIds = Object.values(fixtures).map((user) => user.sellerId).filter(Boolean);
  try {
    if (userIds.length) {
      await pool.query(`DELETE FROM audit_logs WHERE actor_user_id=ANY($1::uuid[]) OR patient_id=ANY($2::uuid[])`, [userIds, patientIds]);
      await pool.query(`DELETE FROM consent_records WHERE grantee_user_id=ANY($1::uuid[]) OR patient_id=ANY($2::uuid[])`, [userIds, patientIds]);
      await pool.query(`DELETE FROM prescriptions WHERE patient_id=ANY($1::uuid[]) OR doctor_id=ANY($2::uuid[]) OR seller_id=ANY($3::uuid[])`, [patientIds, doctorIds, sellerIds]);
      await pool.query(`DELETE FROM vaccinations WHERE patient_id=ANY($1::uuid[])`, [patientIds]);
      await pool.query(`DELETE FROM encounters WHERE patient_id=ANY($1::uuid[]) OR doctor_id=ANY($2::uuid[])`, [patientIds, doctorIds]);
      await pool.query(`DELETE FROM appointments WHERE patient_id=ANY($1::uuid[]) OR doctor_id=ANY($2::uuid[])`, [patientIds, doctorIds]);
      await pool.query(`DELETE FROM stock_entries WHERE medicine_id IN (SELECT id FROM medicines WHERE seller_id=ANY($1::uuid[]))`, [sellerIds]);
      await pool.query(`DELETE FROM medicines WHERE seller_id=ANY($1::uuid[])`, [sellerIds]);
      await pool.query('DELETE FROM patients WHERE user_id=ANY($1::uuid[])', [userIds]);
      await pool.query('DELETE FROM doctors WHERE user_id=ANY($1::uuid[])', [userIds]);
      await pool.query('DELETE FROM medicine_sellers WHERE user_id=ANY($1::uuid[])', [userIds]);
      await pool.query('DELETE FROM user_roles WHERE user_id=ANY($1::uuid[])', [userIds]);
      await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [userIds]);
    }
  } finally {
    await pool.end();
  }
});

describe.sequential('AZ authorization policy: positive cases', () => {
  const cases = [
    ['AZ-001', 'patient reads own identity', async () => {
      const response = await authRequest(fixtures.patientA, 'get', '/api/auth/me');
      expect(response.status).toBe(200);
      expect(response.body.user.id).toBe(fixtures.patientA.id);
    }],
    ['AZ-002', 'patient lists doctors', async () => {
      expect((await authRequest(fixtures.patientA, 'get', '/api/doctors')).status).toBe(200);
    }],
    ['AZ-003', 'patient lists own appointments', async () => {
      const response = await authRequest(fixtures.patientA, 'get', '/api/appointments/mine');
      expect(response.status).toBe(200);
      expect(response.body.appointments.some((row) => row.id === appointmentA)).toBe(true);
    }],
    ['AZ-004', 'patient requests an appointment', async () => {
      expect((await authRequest(fixtures.patientA, 'post', '/api/appointments', patientAppointment(fixtures.doctorA.doctorId))).status).toBe(201);
    }],
    ['AZ-005', 'patient cancels own appointment', async () => {
      expect((await authRequest(fixtures.patientA, 'post', `/api/appointments/${appointmentToCancel}/cancel`)).status).toBe(200);
    }],
    ['AZ-006', 'patient reads own records', async () => {
      const response = await authRequest(fixtures.patientA, 'get', '/api/patients/records/mine');
      expect(response.status).toBe(200);
      expect(response.body.patientId).toBe(fixtures.patientA.patientId);
    }],
    ['AZ-007', 'patient reads own record by id', async () => {
      expect((await authRequest(fixtures.patientA, 'get', `/api/patients/${fixtures.patientA.patientId}/records`)).status).toBe(200);
    }],
    ['AZ-008', 'patient lists eligible consent grantees', async () => {
      const response = await authRequest(fixtures.patientA, 'get', '/api/consents/grantees');
      expect(response.status).toBe(200);
      expect(response.body.grantees.some((item) => item.userId === fixtures.ashaA.id)).toBe(true);
    }],
    ['AZ-009', 'patient lists own consent grants', async () => {
      const response = await authRequest(fixtures.patientA, 'get', '/api/consents/mine');
      expect(response.status).toBe(200);
      expect(response.body.consents.some((item) => item.granteeUserId === fixtures.ashaB.id)).toBe(false);
    }],
    ['AZ-010', 'patient grants doctor records consent', async () => {
      const response = await authRequest(fixtures.patientA, 'post', '/api/consents', {
        granteeUserId: fixtures.doctorB.id,
        purpose: 'patient_records',
        expiresAt: futureTime(),
      });
      expect(response.status).toBe(201);
      createdDoctorConsentId = response.body.consent.id;
    }],
    ['AZ-011', 'patient grants ASHA consent and ASHA performs permitted assisted operations', async () => {
      const grant = await authRequest(fixtures.patientA, 'post', '/api/consents', {
        granteeUserId: fixtures.ashaA.id,
        purpose: 'assisted_access',
        expiresAt: futureTime(),
      });
      expect(grant.status).toBe(201);
      expect((await authRequest(fixtures.ashaA, 'get', '/api/asha/patients')).status).toBe(200);
      expect((await authRequest(fixtures.ashaA, 'get', `/api/asha/patients/${fixtures.patientA.patientId}/records`)).status).toBe(200);
      expect((await authRequest(fixtures.ashaA, 'get', `/api/asha/patients/${fixtures.patientA.patientId}/appointments`)).status).toBe(200);
      const appointment = await authRequest(fixtures.ashaA, 'post', `/api/asha/patients/${fixtures.patientA.patientId}/appointments`, patientAppointment(fixtures.doctorA.doctorId));
      expect(appointment.status).toBe(201);
      expect((await authRequest(fixtures.ashaA, 'post', `/api/asha/patients/${fixtures.patientA.patientId}/appointments/${appointment.body.appointment.id}/cancel`)).status).toBe(200);
    }],
    ['AZ-012', 'patient revokes own grant', async () => {
      expect((await authRequest(fixtures.patientA, 'post', `/api/consents/${createdDoctorConsentId}/revoke`)).status).toBe(200);
    }],
    ['AZ-013', 'patient reads pharmacy catalog', async () => {
      expect((await authRequest(fixtures.patientA, 'get', '/api/pharmacy/catalog')).status).toBe(200);
    }],
    ['AZ-014', 'doctor lists assigned appointments', async () => {
      const response = await authRequest(fixtures.doctorA, 'get', '/api/appointments/doctor');
      expect(response.status).toBe(200);
      expect(response.body.appointments.some((row) => row.id === appointmentA)).toBe(true);
    }],
    ['AZ-015', 'doctor lists assigned and consented patients', async () => {
      const response = await authRequest(fixtures.doctorA, 'get', '/api/patients/mine');
      expect(response.status).toBe(200);
      expect(response.body.patients.map((row) => row.patientId)).toEqual(expect.arrayContaining([fixtures.patientA.patientId, fixtures.patientC.patientId]));
    }],
    ['AZ-016', 'doctor searches authorized patients', async () => {
      const response = await authRequest(fixtures.doctorA, 'get', '/api/patients/search');
      expect(response.status).toBe(200);
      expect(response.body.patients.some((row) => row.patientId === fixtures.patientA.patientId)).toBe(true);
    }],
    ['AZ-017', 'assigned doctor reads patient record', async () => {
      expect((await authRequest(fixtures.doctorA, 'get', `/api/patients/${fixtures.patientA.patientId}/records`)).status).toBe(200);
    }],
    ['AZ-018', 'consented doctor reads patient record', async () => {
      expect((await authRequest(fixtures.doctorA, 'get', `/api/patients/${fixtures.patientC.patientId}/records`)).status).toBe(200);
    }],
    ['AZ-019', 'doctor creates and routes prescription for assigned patient', async () => {
      const response = await authRequest(fixtures.doctorA, 'post', '/api/prescriptions', {
        patientId: fixtures.patientA.patientId, medicationName: 'Test prescription', instructions: 'Test only', sellerId: fixtures.sellerA.sellerId,
      });
      expect(response.status).toBe(201);
      expect(response.body.prescription.sellerId).toBe(fixtures.sellerA.sellerId);
    }],
    ['AZ-020', 'doctor creates prescription for consented patient', async () => {
      expect((await authRequest(fixtures.doctorA, 'post', '/api/prescriptions', {
        patientId: fixtures.patientC.patientId, medicationName: 'Test prescription', instructions: 'Test only',
      })).status).toBe(201);
    }],
    ['AZ-021', 'doctor lists pharmacies for routing', async () => {
      expect((await authRequest(fixtures.doctorA, 'get', '/api/pharmacies')).status).toBe(200);
    }],
    ['AZ-022', 'assigned doctor approves appointment', async () => {
      expect((await authRequest(fixtures.doctorA, 'post', `/api/appointments/${appointmentToApprove}/approve`, { scheduledAt: futureTime() })).status).toBe(200);
    }],
    ['AZ-023', 'assigned doctor reschedules appointment', async () => {
      expect((await authRequest(fixtures.doctorA, 'post', `/api/appointments/${appointmentToReschedule}/reschedule`, { scheduledAt: futureTime() })).status).toBe(200);
    }],
    ['AZ-024', 'pharmacy lists own inventory', async () => {
      expect((await authRequest(fixtures.sellerA, 'get', '/api/pharmacy/inventory')).status).toBe(200);
    }],
    ['AZ-025', 'pharmacy adds own inventory', async () => {
      expect((await authRequest(fixtures.sellerA, 'post', '/api/pharmacy/inventory', { name: 'Authz test stock', category: 'Test', price: 4, stock: 5 })).status).toBe(201);
    }],
    ['AZ-026', 'pharmacy lists prescriptions routed to it', async () => {
      const response = await authRequest(fixtures.sellerA, 'get', '/api/pharmacy/prescriptions');
      expect(response.status).toBe(200);
      expect(response.body.prescriptions.some((item) => item.id === routedPrescriptionA)).toBe(true);
    }],
    ['AZ-027', 'pharmacy reads its routed prescription', async () => {
      const response = await authRequest(fixtures.sellerA, 'get', `/api/pharmacy/prescriptions/${routedPrescriptionA}`);
      expect(response.status).toBe(200);
      expect(response.body.prescription.medicationName).toBe('Routed medicine A');
    }],
    ['AZ-028', 'administrator reads aggregated analytics', async () => {
      expect((await authRequest(fixtures.admin, 'get', '/api/admin/analytics')).status).toBe(200);
    }],
    ['AZ-029', 'administrator manages non-admin account roles and status', async () => {
      const list = await authRequest(fixtures.admin, 'get', '/api/admin/accounts');
      expect(list.status).toBe(200);
      expect((await authRequest(fixtures.admin, 'post', `/api/admin/accounts/${fixtures.roleTarget.id}/roles`, { role: 'doctor' })).status).toBe(201);
      expect((await authRequest(fixtures.admin, 'post', `/api/admin/accounts/${fixtures.roleTarget.id}/roles`, { role: 'admin' })).status).toBe(400);
      expect((await authRequest(fixtures.admin, 'delete', `/api/admin/accounts/${fixtures.roleTarget.id}/roles/admin`)).status).toBe(400);
      expect((await authRequest(fixtures.admin, 'patch', `/api/admin/accounts/${fixtures.admin.id}`, { isActive: false })).status).toBe(409);
      const status = await authRequest(fixtures.admin, 'patch', `/api/admin/accounts/${fixtures.roleTarget.id}`, { isActive: false });
      expect(status.status).toBe(200);
      expect(status.body.account.isActive).toBe(false);
      expect((await authRequest({ ...fixtures.roleTarget, role: 'doctor' }, 'get', '/api/patients/mine')).status).toBe(403);
    }],
  ];

  for (const [id, description, run] of cases) it(`${id} ${description}`, run);
});

describe.sequential('AZ authorization policy: cross-owner and scope cases', () => {
  const cases = [
    ['AZ-030', 'patient B cannot read patient A records', async () => {
      expect((await authRequest(fixtures.patientB, 'get', `/api/patients/${fixtures.patientA.patientId}/records`)).status).toBe(403);
    }],
    ['AZ-031', 'patient B cannot cancel patient A appointment', async () => {
      expect((await authRequest(fixtures.patientB, 'post', `/api/appointments/${appointmentA}/cancel`)).status).toBe(404);
    }],
    ['AZ-032', 'patient B appointment list omits patient A appointments', async () => {
      const response = await authRequest(fixtures.patientB, 'get', '/api/appointments/mine');
      expect(response.status).toBe(200);
      expect(response.body.appointments.some((row) => row.id === appointmentA)).toBe(false);
    }],
    ['AZ-033', 'patient B record response is limited to patient B', async () => {
      const response = await authRequest(fixtures.patientB, 'get', '/api/patients/records/mine');
      expect(response.status).toBe(200);
      expect(response.body.patientId).toBe(fixtures.patientB.patientId);
    }],
    ['AZ-034', 'doctor B cannot approve patient A appointment', async () => {
      expect((await authRequest(fixtures.doctorB, 'post', `/api/appointments/${appointmentA}/approve`, { scheduledAt: futureTime() })).status).toBe(404);
    }],
    ['AZ-035', 'patient B cannot revoke patient A consent', async () => {
      expect((await authRequest(fixtures.patientB, 'post', `/api/consents/${createdDoctorConsentId}/revoke`)).status).toBe(404);
    }],
    ['AZ-036', 'doctor B patient list omits unassigned and unconsented patients', async () => {
      const response = await authRequest(fixtures.doctorB, 'get', '/api/patients/mine');
      expect(response.status).toBe(200);
      expect(response.body.patients.some((row) => row.patientId === fixtures.patientA.patientId || row.patientId === fixtures.patientC.patientId)).toBe(false);
    }],
    ['AZ-037', 'doctor B search omits unassigned and unconsented patients', async () => {
      const response = await authRequest(fixtures.doctorB, 'get', '/api/patients/search');
      expect(response.status).toBe(200);
      expect(response.body.patients.some((row) => row.patientId === fixtures.patientA.patientId || row.patientId === fixtures.patientC.patientId)).toBe(false);
    }],
    ['AZ-038', 'doctor B cannot read patient A records', async () => {
      expect((await authRequest(fixtures.doctorB, 'get', `/api/patients/${fixtures.patientA.patientId}/records`)).status).toBe(403);
    }],
    ['AZ-039', 'doctor B cannot prescribe for patient A without assignment or consent', async () => {
      expect((await authRequest(fixtures.doctorB, 'post', '/api/prescriptions', {
        patientId: fixtures.patientA.patientId, medicationName: 'Unauthorized', instructions: 'Must fail',
      })).status).toBe(403);
    }],
    ['AZ-040', 'expired doctor consent does not permit patient C record access', async () => {
      expect((await authRequest(fixtures.doctorB, 'get', `/api/patients/${fixtures.patientC.patientId}/records`)).status).toBe(403);
    }],
    ['AZ-041', 'expired doctor consent does not permit prescription creation', async () => {
      expect((await authRequest(fixtures.doctorB, 'post', '/api/prescriptions', {
        patientId: fixtures.patientC.patientId, medicationName: 'Unauthorized', instructions: 'Must fail',
      })).status).toBe(403);
    }],
    ['AZ-042', 'doctor A cannot read patient B with another doctor assignment', async () => {
      expect((await authRequest(fixtures.doctorA, 'get', `/api/patients/${fixtures.patientB.patientId}/records`)).status).toBe(403);
    }],
    ['AZ-043', 'revoked doctor consent blocks the next record request', async () => {
      expect((await authRequest(fixtures.doctorB, 'get', `/api/patients/${fixtures.patientA.patientId}/records`)).status).toBe(403);
    }],
    ['AZ-044', 'doctor B cannot reschedule patient A appointment', async () => {
      expect((await authRequest(fixtures.doctorB, 'post', `/api/appointments/${appointmentA}/reschedule`, { scheduledAt: futureTime() })).status).toBe(404);
    }],
    ['AZ-045', 'doctor B cannot cancel patient A appointment', async () => {
      expect((await authRequest(fixtures.doctorB, 'post', `/api/appointments/${appointmentA}/cancel`)).status).toBe(404);
    }],
    ['AZ-046', 'pharmacy B cannot read prescription routed to pharmacy A', async () => {
      expect((await authRequest(fixtures.sellerB, 'get', `/api/pharmacy/prescriptions/${routedPrescriptionA}`)).status).toBe(404);
    }],
    ['AZ-047', 'pharmacy A cannot read prescription routed to pharmacy B', async () => {
      expect((await authRequest(fixtures.sellerA, 'get', `/api/pharmacy/prescriptions/${routedPrescriptionB}`)).status).toBe(404);
    }],
    ['AZ-048', 'pharmacy B queue omits pharmacy A prescription', async () => {
      const response = await authRequest(fixtures.sellerB, 'get', '/api/pharmacy/prescriptions');
      expect(response.status).toBe(200);
      expect(response.body.prescriptions.some((item) => item.id === routedPrescriptionA)).toBe(false);
    }],
    ['AZ-049', 'ASHA B roster omits patients without assisted-access consent', async () => {
      const response = await authRequest(fixtures.ashaB, 'get', '/api/asha/patients');
      expect(response.status).toBe(200);
      expect(response.body.patients.some((item) => item.patientId === fixtures.patientB.patientId || item.patientId === fixtures.patientA.patientId)).toBe(false);
    }],
    ['AZ-050', 'ASHA B cannot read patient A records without assisted-access purpose', async () => {
      expect((await authRequest(fixtures.ashaB, 'get', `/api/asha/patients/${fixtures.patientA.patientId}/records`)).status).toBe(403);
    }],
    ['AZ-051', 'ASHA B cannot list patient A appointments without consent', async () => {
      expect((await authRequest(fixtures.ashaB, 'get', `/api/asha/patients/${fixtures.patientA.patientId}/appointments`)).status).toBe(403);
    }],
    ['AZ-052', 'ASHA B cannot request an appointment for patient A without consent', async () => {
      expect((await authRequest(fixtures.ashaB, 'post', `/api/asha/patients/${fixtures.patientA.patientId}/appointments`, patientAppointment(fixtures.doctorA.doctorId))).status).toBe(403);
    }],
    ['AZ-053', 'ASHA B cannot cancel patient A appointment without consent', async () => {
      expect((await authRequest(fixtures.ashaB, 'post', `/api/asha/patients/${fixtures.patientA.patientId}/appointments/${appointmentA}/cancel`)).status).toBe(404);
    }],
    ['AZ-054', 'admin account response excludes patient profile and contact fields', async () => {
      const response = await authRequest(fixtures.admin, 'get', '/api/admin/accounts');
      expect(response.status).toBe(200);
      expect(JSON.stringify(response.body.accounts)).not.toMatch(/email|phone|given_name|family_name|birth_date|village|prescription/i);
    }],
  ];

  for (const [id, description, run] of cases) it(`${id} ${description}`, run);
});

describe.sequential('AZ authorization policy: role-negative cases', () => {
  const pA = fixtures.patientA?.patientId ?? '00000000-0000-4000-8000-000000000001';
  const cases = [
    ['AZ-055', 'patientA', 'get', '/api/appointments/doctor'],
    ['AZ-056', 'patientA', 'get', '/api/patients/mine'],
    ['AZ-057', 'patientA', 'post', '/api/prescriptions', { patientId: pA, medicationName: 'x', instructions: 'x' }],
    ['AZ-058', 'patientA', 'get', '/api/pharmacy/inventory'],
    ['AZ-059', 'patientA', 'get', '/api/pharmacy/prescriptions'],
    ['AZ-060', 'patientA', 'get', '/api/admin/analytics'],
    ['AZ-061', 'patientA', 'get', '/api/admin/accounts'],
    ['AZ-062', 'patientA', 'get', '/api/asha/patients'],
    ['AZ-063', 'patientA', 'get', '/api/pharmacies'],
    ['AZ-064', 'doctorA', 'get', '/api/appointments/mine'],
    ['AZ-065', 'doctorA', 'post', '/api/appointments', patientAppointment('00000000-0000-4000-8000-000000000002')],
    ['AZ-066', 'doctorA', 'get', '/api/consents/mine'],
    ['AZ-067', 'doctorA', 'post', '/api/consents', { granteeUserId: '00000000-0000-4000-8000-000000000003', purpose: 'patient_records', expiresAt: futureTime() }],
    ['AZ-068', 'doctorA', 'get', '/api/pharmacy/catalog'],
    ['AZ-069', 'doctorA', 'get', '/api/pharmacy/inventory'],
    ['AZ-070', 'doctorA', 'get', '/api/admin/analytics'],
    ['AZ-071', 'doctorA', 'get', '/api/asha/patients'],
    ['AZ-072', 'doctorA', 'get', '/api/patients/records/mine'],
    ['AZ-073', 'sellerA', 'get', '/api/doctors'],
    ['AZ-074', 'sellerA', 'get', '/api/appointments/mine'],
    ['AZ-075', 'sellerA', 'get', '/api/patients/mine'],
    ['AZ-076', 'sellerA', 'get', '/api/patients/records/mine'],
    ['AZ-077', 'sellerA', 'post', '/api/prescriptions', { patientId: pA, medicationName: 'x', instructions: 'x' }],
    ['AZ-078', 'sellerA', 'get', '/api/consents/mine'],
    ['AZ-079', 'sellerA', 'get', '/api/admin/accounts'],
    ['AZ-080', 'sellerA', 'get', '/api/asha/patients'],
    ['AZ-081', 'admin', 'get', '/api/appointments/mine'],
    ['AZ-082', 'admin', 'get', '/api/patients/mine'],
    ['AZ-083', 'admin', 'get', `/api/patients/${pA}/records`],
    ['AZ-084', 'admin', 'post', '/api/prescriptions', { patientId: pA, medicationName: 'x', instructions: 'x' }],
    ['AZ-085', 'admin', 'get', '/api/pharmacy/inventory'],
    ['AZ-086', 'admin', 'get', '/api/consents/mine'],
    ['AZ-087', 'ashaA', 'get', '/api/appointments/mine'],
    ['AZ-088', 'ashaA', 'get', '/api/patients/mine'],
    ['AZ-089', 'ashaA', 'get', '/api/patients/records/mine'],
  ];

  for (const [id, userKey, method, path, body] of cases) {
    it(`${id} ${userKey} is denied ${method.toUpperCase()} ${path}`, async () => {
      const response = await authRequest(fixtures[userKey], method, path, body);
      expect(response.status).toBe(403);
      expect(response.status < 200 || response.status >= 300).toBe(true);
    });
  }
});

