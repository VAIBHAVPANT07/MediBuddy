import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CalendarDays, FileText, Users } from 'lucide-react';
import { Chip, EmptyState, Panel } from '@/components/ui-kit';
import { PageHead, Workspace, type WorkspaceNavItem } from '@/components/workspace';
import {
  cancelAshaAppointment,
  createAshaAppointment,
  describeApiError,
  getAshaAppointments,
  getAshaPatientRecords,
  getAshaPatients,
  getCareProviders,
  type AshaPatient,
  type AppointmentRecord,
  type CareProvider,
} from '@/lib/api';

type PatientRecords = Awaited<ReturnType<typeof getAshaPatientRecords>>;

interface AshaData {
  patients: AshaPatient[];
  doctors: CareProvider[];
  selectedPatientId: string;
  selectPatient: (patientId: string) => void;
  appointments: AppointmentRecord[];
  records: PatientRecords | null;
  loadingPatients: boolean;
  loadingPatient: boolean;
  requestAppointment: (doctorId: string, scheduledAt: string) => Promise<void>;
  cancelAppointment: (appointmentId: string) => Promise<void>;
}

const AshaContext = createContext<AshaData | null>(null);

function AshaDataProvider({ children }: { children: ReactNode }) {
  const [patients, setPatients] = useState<AshaPatient[]>([]);
  const [doctors, setDoctors] = useState<CareProvider[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [appointments, setAppointments] = useState<AppointmentRecord[]>([]);
  const [records, setRecords] = useState<PatientRecords | null>(null);
  const [loadingPatients, setLoadingPatients] = useState(true);
  const [loadingPatient, setLoadingPatient] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([getAshaPatients(), getCareProviders()])
      .then(([consentedPatients, providers]) => {
        if (!active) return;
        setPatients(consentedPatients);
        setDoctors(providers);
      })
      .catch((error) => toast.error('Assisted-access roster did not load', { description: describeApiError(error) }))
      .finally(() => { if (active) setLoadingPatients(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selectedPatientId) {
      setAppointments([]);
      setRecords(null);
      return;
    }

    let active = true;
    setLoadingPatient(true);
    Promise.all([getAshaAppointments(selectedPatientId), getAshaPatientRecords(selectedPatientId)])
      .then(([patientAppointments, patientRecords]) => {
        if (!active) return;
        setAppointments(patientAppointments);
        setRecords(patientRecords);
      })
      .catch((error) => {
        if (!active) return;
        setAppointments([]);
        setRecords(null);
        toast.error('Assisted access is unavailable', {
          description: error instanceof Error ? `${describeApiError(error)} Consent may have expired or been revoked.` : 'Consent may have expired or been revoked.',
        });
      })
      .finally(() => { if (active) setLoadingPatient(false); });
    return () => { active = false; };
  }, [selectedPatientId]);

  const requestAppointment = useCallback(async (doctorId: string, scheduledAt: string) => {
    if (!selectedPatientId) return;
    try {
      const appointment = await createAshaAppointment(selectedPatientId, { doctorId, scheduledAt });
      setAppointments((current) => [appointment, ...current]);
      toast.success('Appointment requested for the consenting patient');
    } catch (error) {
      toast.error('Appointment could not be requested', { description: describeApiError(error) });
      throw error;
    }
  }, [selectedPatientId]);

  const cancelAppointment = useCallback(async (appointmentId: string) => {
    if (!selectedPatientId) return;
    try {
      const appointment = await cancelAshaAppointment(selectedPatientId, appointmentId);
      setAppointments((current) => current.map((item) => item.id === appointmentId ? { ...item, ...appointment } : item));
      toast.success('Appointment cancelled');
    } catch (error) {
      toast.error('Appointment could not be cancelled', { description: describeApiError(error) });
      throw error;
    }
  }, [selectedPatientId]);

  const value = useMemo(() => ({
    patients,
    doctors,
    selectedPatientId,
    selectPatient: setSelectedPatientId,
    appointments,
    records,
    loadingPatients,
    loadingPatient,
    requestAppointment,
    cancelAppointment,
  }), [
    patients, doctors, selectedPatientId, appointments, records, loadingPatients, loadingPatient,
    requestAppointment, cancelAppointment,
  ]);

  return <AshaContext.Provider value={value}>{children}</AshaContext.Provider>;
}

function useAshaData() {
  const context = useContext(AshaContext);
  if (!context) throw new Error('ASHA pages need AshaDataProvider');
  return context;
}

const nav: WorkspaceNavItem[] = [
  { to: '/asha', label: 'Consented patients', icon: Users, end: true },
  { to: '/asha/appointments', label: 'Appointments', icon: CalendarDays },
  { to: '/asha/records', label: 'Records', icon: FileText },
];

export function AshaWorkspace() {
  return (
    <AshaDataProvider>
      <Workspace role="asha" workspaceName="ASHA workspace" brief="Care with consent" nav={nav} />
    </AshaDataProvider>
  );
}

export function AshaHome() {
  const { patients, selectedPatientId, selectPatient, loadingPatients } = useAshaData();
  const navigate = useNavigate();

  return (
    <>
      <PageHead
        title="Care, with consent."
        lede="Choose a patient who has granted active assisted-access consent. This is not account impersonation."
      />
      <Panel eyebrow="Active assisted-access consent" title="Consented patients">
        {loadingPatients ? (
          <p className="py-6 text-[14px] text-muted-foreground">Loading consent list…</p>
        ) : patients.length === 0 ? (
          <EmptyState title="No active consents" body="Patients appear here only while their assisted-access consent is active." />
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {patients.map((patient) => (
              <li key={patient.patientId}>
                <button
                  type="button"
                  onClick={() => {
                    selectPatient(patient.patientId);
                    navigate('/asha/appointments');
                  }}
                  className={`w-full rounded-lg border p-4 text-left transition hover:border-role/50 hover:bg-role/[0.03] ${selectedPatientId === patient.patientId ? 'border-role bg-role/[0.04]' : ''}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-medium">{patient.name || 'Patient'}</span>
                    <Chip tone="good">Active</Chip>
                  </div>
                  <p className="mt-1 text-[13px] text-muted-foreground">
                    {[patient.village, patient.district].filter(Boolean).join(', ') || 'Location not provided'}
                  </p>
                  <p className="mt-2 text-[12px] text-muted-foreground">
                    Consent expires {new Date(patient.consentExpiresAt).toLocaleString('en-IN')}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <p className="mt-5 rounded-lg border border-role/20 bg-role/[0.04] p-4 text-[13px] leading-relaxed text-muted-foreground">
        The API checks purpose-bound consent on every request. Revoked or expired consent blocks the next read or appointment action.
      </p>
    </>
  );
}

function PatientSelector() {
  const { patients, selectedPatientId, selectPatient } = useAshaData();
  return (
    <label className="block max-w-xl">
      <span className="label mb-2 block">Consented patient</span>
      <Select value={selectedPatientId} onValueChange={selectPatient}>
        <SelectTrigger className="h-11 rounded-lg">
          <SelectValue placeholder="Choose a patient with active consent" />
        </SelectTrigger>
        <SelectContent>
          {patients.map((patient) => (
            <SelectItem key={patient.patientId} value={patient.patientId}>
              {patient.name || 'Patient'} · {patient.village || patient.district || 'Location unavailable'}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

export function AshaAppointments() {
  const { doctors, selectedPatientId, appointments, loadingPatient, requestAppointment, cancelAppointment } = useAshaData();
  const [doctorId, setDoctorId] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!doctorId || !scheduledAt) return;
    setBusy(true);
    try {
      await requestAppointment(doctorId, new Date(scheduledAt).toISOString());
      setDoctorId('');
      setScheduledAt('');
    } catch {
      // The provider surfaces the API error.
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id: string) => {
    setBusy(true);
    try {
      await cancelAppointment(id);
    } catch {
      // The provider surfaces the API error.
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead title="Appointment support" lede="Request or cancel an appointment only for a patient with active assisted-access consent." />
      <Panel eyebrow="Assisted booking" title={selectedPatientId ? 'Request an appointment' : 'Select a consenting patient'}>
        <PatientSelector />
        {selectedPatientId && (
          <div className="mt-5 grid gap-4 md:grid-cols-3 md:items-end">
            <label className="block">
              <span className="label mb-2 block">Doctor</span>
              <Select value={doctorId} onValueChange={setDoctorId}>
                <SelectTrigger className="h-11 rounded-lg"><SelectValue placeholder="Choose a doctor" /></SelectTrigger>
                <SelectContent>
                  {doctors.map((doctor) => (
                    <SelectItem key={doctor.id} value={doctor.id}>{doctor.name} · {doctor.specialty}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="block">
              <span className="label mb-2 block">Date and time</span>
              <Input
                type="datetime-local"
                value={scheduledAt}
                min={new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16)}
                onChange={(event) => setScheduledAt(event.target.value)}
                className="h-11 rounded-lg"
              />
            </label>
            <Button onClick={submit} disabled={!doctorId || !scheduledAt || busy} className="bg-role text-primary-foreground hover:bg-role/90">
              Request appointment
            </Button>
          </div>
        )}
      </Panel>

      <Panel eyebrow="Patient-authorized schedule" title="Appointments" className="mt-6">
        {!selectedPatientId ? (
          <p className="py-5 text-[14px] text-muted-foreground">Select a consenting patient to view appointments.</p>
        ) : loadingPatient ? (
          <p className="py-5 text-[14px] text-muted-foreground">Loading appointments…</p>
        ) : appointments.length === 0 ? (
          <EmptyState title="No appointments" body="No appointment requests are recorded for this patient." />
        ) : (
          <div className="divide-y">
            {appointments.map((appointment) => (
              <div key={appointment.id} className="flex flex-wrap items-center gap-3 py-4">
                <div className="min-w-[180px] flex-1">
                  <p className="font-medium">{appointment.doctorName || 'Doctor'}</p>
                  <p className="text-[13px] text-muted-foreground">
                    {appointment.scheduledAt ? new Date(appointment.scheduledAt).toLocaleString('en-IN') : 'Time unavailable'}
                  </p>
                </div>
                <Chip tone={appointment.status === 'cancelled' ? 'neutral' : appointment.status === 'approved' ? 'good' : 'warn'}>
                  {appointment.status}
                </Chip>
                {['requested', 'approved', 'rescheduled'].includes(appointment.status) && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void cancel(appointment.id)}>
                    Cancel
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}

export function AshaRecords() {
  const { selectedPatientId, records, loadingPatient } = useAshaData();
  return (
    <>
      <PageHead title="Read-only records" lede="A summary of records for a patient who has granted active assisted-access consent." />
      <Panel eyebrow="Consent-bound record access" title="Patient record summary">
        <PatientSelector />
        {!selectedPatientId ? (
          <p className="py-5 text-[14px] text-muted-foreground">Select a consenting patient to view a summary.</p>
        ) : loadingPatient ? (
          <p className="py-5 text-[14px] text-muted-foreground">Loading patient record…</p>
        ) : !records ? (
          <EmptyState title="Record unavailable" body="Consent may have expired or been revoked. The API checks consent on every request." />
        ) : (
          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            {[
              { label: 'Encounters', count: records.encounters.length },
              { label: 'Prescriptions', count: records.prescriptions.length },
              { label: 'Vaccinations', count: records.vaccinations.length },
            ].map((item) => (
              <div key={item.label} className="rounded-lg border bg-muted/40 p-5">
                <p className="label">{item.label}</p>
                <p className="mt-2 font-mono text-3xl">{item.count}</p>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}
