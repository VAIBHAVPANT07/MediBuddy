import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PortalShell, Panel, Pill } from '@/components/portal';
import { TabsContent } from '@/components/ui/tabs';
import { getAshaAppointments, getAshaPatientRecords, getAshaPatients, getCareProviders, createAshaAppointment, cancelAshaAppointment, type AshaPatient, type AppointmentRecord, type CareProvider } from '@/lib/api';
import { Calendar, FileText, Users } from 'lucide-react';

type PatientRecords = Awaited<ReturnType<typeof getAshaPatientRecords>>;

export default function AshaPortal({ onLogout }: { onLogout: () => void }) {
  const [patients,setPatients]=useState<AshaPatient[]>([]);
  const [doctors,setDoctors]=useState<CareProvider[]>([]);
  const [patientId,setPatientId]=useState('');
  const [appointments,setAppointments]=useState<AppointmentRecord[]>([]);
  const [records,setRecords]=useState<PatientRecords|null>(null);
  const [doctorId,setDoctorId]=useState('');
  const [scheduledAt,setScheduledAt]=useState('');
  const [loading,setLoading]=useState(true);

  useEffect(()=>{
    Promise.all([getAshaPatients(),getCareProviders()])
      .then(([consentedPatients,providers])=>{setPatients(consentedPatients);setDoctors(providers);})
      .catch(()=>toast.error('Could not load assisted-access patients'))
      .finally(()=>setLoading(false));
  },[]);

  useEffect(()=>{
    if(!patientId){setAppointments([]);setRecords(null);return;}
    Promise.all([getAshaAppointments(patientId),getAshaPatientRecords(patientId)])
      .then(([patientAppointments,patientRecords])=>{setAppointments(patientAppointments);setRecords(patientRecords);})
      .catch(()=>{setAppointments([]);setRecords(null);toast.error('Assisted access is unavailable', {description:'Consent may have expired or been revoked.'});});
  },[patientId]);

  const requestAppointment=async()=>{
    if(!patientId||!doctorId||!scheduledAt)return;
    try{
      const appointment=await createAshaAppointment(patientId,{doctorId,scheduledAt:new Date(scheduledAt).toISOString()});
      setAppointments((current)=>[appointment,...current]);
      setDoctorId('');setScheduledAt('');
      toast.success('Appointment requested for the consenting patient');
    }catch{toast.error('Appointment could not be requested', {description:'Confirm consent is active and select a future time.'});}
  };

  const cancelAppointment=async(appointmentId:string)=>{
    if(!patientId)return;
    try{
      await cancelAshaAppointment(patientId,appointmentId);
      setAppointments((current)=>current.map((item)=>item.id===appointmentId?{...item,status:'cancelled'}:item));
      toast.success('Appointment cancelled');
    }catch{toast.error('Appointment could not be cancelled', {description:'Consent or appointment status may have changed.'});}
  };

  return <PortalShell role="asha" portalName="ASHA assisted access" title={<>Care, <em>with consent.</em></>} subtitle="Support appointments and record access only for patients who have granted active assisted-access consent." user="ASHA worker" defaultValue="patients" onLogout={onLogout} nav={[
    {value:'patients',label:'Consented patients',icon:Users},
    {value:'appointments',label:'Appointments',icon:Calendar},
    {value:'records',label:'Records',icon:FileText},
  ]}>
    <div className="mb-6 rounded-2xl border border-role/20 bg-role/5 p-4 text-sm">
      Assisted mode is not account impersonation. The API rechecks purpose-bound consent on every request; revoked or expired consent blocks the next request.
    </div>
    <TabsContent value="patients" className="mt-0">
      <Panel eyebrow="Active assisted-access consent" title="Choose a patient">
        {loading?<p className="py-6 text-sm text-muted-foreground">Loading consent list…</p>:patients.length===0?<p className="py-6 text-sm text-muted-foreground">No patients have granted active assisted-access consent.</p>:<div className="grid gap-3 md:grid-cols-2">{patients.map((patient)=><button key={patient.patientId} onClick={()=>setPatientId(patient.patientId)} className={`rounded-2xl border p-5 text-left ${patientId===patient.patientId?'border-role bg-role/5':'hover:bg-muted/50'}`}><p className="font-medium">{patient.name||'Patient'}</p><p className="mt-1 text-sm text-muted-foreground">{[patient.village,patient.district].filter(Boolean).join(', ')||'Location not provided'}</p><p className="mt-2 text-xs text-muted-foreground">Consent expires {new Date(patient.consentExpiresAt).toLocaleString('en-IN')}</p></button>)}</div>}
      </Panel>
    </TabsContent>

    <TabsContent value="appointments" className="mt-0 space-y-6">
      <Panel eyebrow="Assisted booking" title={patientId?'Request an appointment':'Select a consenting patient'}>
        {patientId&&<div className="grid gap-4 md:grid-cols-3 md:items-end">
          <label className="space-y-2 text-sm font-medium">Doctor<Select value={doctorId} onValueChange={setDoctorId}><SelectTrigger className="h-12 rounded-xl"><SelectValue placeholder="Choose a doctor"/></SelectTrigger><SelectContent>{doctors.map((doctor)=><SelectItem key={doctor.id} value={doctor.id}>{doctor.name} · {doctor.specialty}</SelectItem>)}</SelectContent></Select></label>
          <label className="space-y-2 text-sm font-medium">Date and time<Input type="datetime-local" value={scheduledAt} onChange={(event)=>setScheduledAt(event.target.value)} min={new Date(Date.now()-new Date().getTimezoneOffset()*60_000).toISOString().slice(0,16)} className="h-12 rounded-xl"/></label>
          <Button onClick={requestAppointment} disabled={!doctorId||!scheduledAt} className="bg-role hover:bg-role/90">Request appointment</Button>
        </div>}
      </Panel>
      <Panel eyebrow="Patient-authorized schedule" title="Appointments">
        {appointments.length===0?<p className="py-6 text-sm text-muted-foreground">No appointments for the selected patient.</p>:<div className="divide-y">{appointments.map((appointment)=><div key={appointment.id} className="flex flex-wrap items-center gap-4 py-4"><div className="min-w-[180px] flex-1"><p className="font-medium">{appointment.doctorName||'Doctor'}</p><p className="text-sm text-muted-foreground">{appointment.scheduledAt?new Date(appointment.scheduledAt).toLocaleString('en-IN'):'Time unavailable'}</p></div><Pill tone={appointment.status==='cancelled'?'bad':appointment.status==='approved'?'good':'warn'}>{appointment.status}</Pill>{['requested','approved','rescheduled'].includes(appointment.status)&&<Button size="sm" variant="outline" onClick={()=>cancelAppointment(appointment.id)}>Cancel</Button>}</div>)}</div>}
      </Panel>
    </TabsContent>

    <TabsContent value="records" className="mt-0">
      <Panel eyebrow="Read-only" title="Patient record summary">
        {!patientId?<p className="py-6 text-sm text-muted-foreground">Select a consenting patient first.</p>:!records?<p className="py-6 text-sm text-muted-foreground">No record is available. Consent may have expired or been revoked.</p>:<div className="grid gap-4 md:grid-cols-3"><div className="rounded-2xl bg-muted/50 p-5"><p className="eyebrow">Encounters</p><p className="mt-2 font-display text-4xl">{records.encounters.length}</p></div><div className="rounded-2xl bg-muted/50 p-5"><p className="eyebrow">Prescriptions</p><p className="mt-2 font-display text-4xl">{records.prescriptions.length}</p></div><div className="rounded-2xl bg-muted/50 p-5"><p className="eyebrow">Vaccinations</p><p className="mt-2 font-display text-4xl">{records.vaccinations.length}</p></div></div>}
      </Panel>
    </TabsContent>
  </PortalShell>;
}
