import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Layout from '../../components/Layout';
import {
  getUser,
  getDjangoBase,
  getAuthHeaders,
  getActiveProfile,
  fmtDate,
  initiateSslcommerzPayment,
  initiateStripePayment,
} from '../../lib/api';

const TIME_WINDOWS = [
  { id: 'Morning (9 AM - 1 PM)', time: '10:00', label: '🌅 Morning (9 AM – 1 PM)' },
  { id: 'Afternoon (2 PM - 5 PM)', time: '15:00', label: '☀️ Afternoon (2 PM – 5 PM)' },
  { id: 'Evening (5 PM - 8 PM)', time: '18:00', label: '🌆 Evening (5 PM – 8 PM)' },
];

function getInitials(name = '') {
  const cleaned = String(name)
    .replace(/\b(Prof\.?|Asst\.?|Assoc\.?|Dr\.?|Lt\.?|Col\.?|Brig\.?|Gen\.?|Maj\.?|Md\.?)\b/gi, ' ')
    .replace(/[^a-zA-Z\s]/g, ' ')
    .trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return 'DR';
}

export default function DoctorProfilePage() {
  const router = useRouter();
  const { id } = router.query;

  const [doctor, setDoctor] = useState(null);
  const [slotInfo, setSlotInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [user, setCurrentUser] = useState(null);
  const [familyMembers, setFamilyMembers] = useState([]);
  const [reports, setReports] = useState([]);
  const [selectedProfile, setSelectedProfile] = useState('self');
  const [triageReportId, setTriageReportId] = useState('');

  const [selectedDateOnly, setSelectedDateOnly] = useState('');
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [bookingDate, setBookingDate] = useState('');
  const [preferredWindow, setPreferredWindow] = useState(TIME_WINDOWS[2]);
  const [consultationType, setConsultationType] = useState('in_person');
  const [payNow, setPayNow] = useState(false);
  const [gateway, setGateway] = useState('stripe');
  const [notes, setNotes] = useState('');
  const [bookingState, setBookingState] = useState({
    loading: false,
    success: false,
    error: '',
    receipt: null,
  });

  const todayIso = () => new Date().toISOString().slice(0, 10);

  const loadDoctorSlots = async (docId, dateStr, autoAdvance = false) => {
    setSlotsLoading(true);
    try {
      const res = await fetch(
        `${getDjangoBase()}/doctors/${docId}/slots?date=${encodeURIComponent(dateStr)}`,
        { headers: getAuthHeaders() }
      );
      const data = await res.json();
      if (res.ok && data.success) {
        if (
          autoAdvance &&
          data.has_structured_schedule &&
          data.open_slots_count === 0 &&
          Array.isArray(data.next_available_dates) &&
          data.next_available_dates.length > 0
        ) {
          const nextD = data.next_available_dates[0].date;
          setSelectedDateOnly(nextD);
          await loadDoctorSlots(docId, nextD, false);
          return;
        }
        setSlotInfo(data);
      }
    } catch {
      // Keep current slotInfo fallback
    } finally {
      setSlotsLoading(false);
    }
  };

  useEffect(() => {
    const u = getUser();
    setCurrentUser(u);
    setSelectedProfile(getActiveProfile());
    if (u) {
      Promise.all([
        fetch(`${getDjangoBase()}/family?user_id=${u.id}`, { headers: getAuthHeaders() })
          .then((r) => r.json())
          .catch(() => null),
        fetch(`${getDjangoBase()}/reports?user_id=${u.id}`, { headers: getAuthHeaders() })
          .then((r) => r.json())
          .catch(() => null),
      ]).then(([famRes, repRes]) => {
        if (famRes?.success) setFamilyMembers(famRes.family_members || []);
        if (repRes?.success && Array.isArray(repRes.reports)) {
          setReports(repRes.reports.slice(0, 10));
        }
      });
    }
  }, []);

  useEffect(() => {
    if (!router.isReady || !id) return;
    const initDate = todayIso();
    setLoading(true);
    setNotFound(false);
    setSelectedDateOnly(initDate);

    fetch(`${getDjangoBase()}/doctors/${id}?date=${encodeURIComponent(initDate)}`, {
      headers: getAuthHeaders(),
    })
      .then(async (r) => {
        if (r.status === 404) {
          setNotFound(true);
          return null;
        }
        return r.json();
      })
      .then((data) => {
        if (!data || !data.success || !data.doctor) {
          setNotFound(true);
          return;
        }
        setDoctor(data.doctor);
        setSlotInfo({
          has_structured_schedule: data.has_structured_schedule,
          schedules: data.schedules || [],
          slots: data.slots || [],
          open_slots_count: data.open_slots_count || 0,
          next_available_dates: data.next_available_dates || [],
          day_name: data.day_name || '',
        });

        const isUnclaimed =
          data.doctor.verification_tier === 'directory_unclaimed' && !data.has_structured_schedule;
        if (isUnclaimed) {
          setBookingDate(`${initDate}T${TIME_WINDOWS[2].time}`);
        } else if (
          data.has_structured_schedule &&
          data.open_slots_count === 0 &&
          Array.isArray(data.next_available_dates) &&
          data.next_available_dates.length > 0
        ) {
          const nextD = data.next_available_dates[0].date;
          setSelectedDateOnly(nextD);
          loadDoctorSlots(data.doctor.id, nextD, false);
        }
      })
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false));
  }, [router.isReady, id]);

  const handleDateChange = (nextDate) => {
    setSelectedDateOnly(nextDate);
    if (!doctor) return;
    const isUnclaimed =
      doctor.verification_tier === 'directory_unclaimed' && !slotInfo?.has_structured_schedule;
    if (isUnclaimed) {
      setBookingDate(`${nextDate}T${preferredWindow.time}`);
      return;
    }
    setBookingDate('');
    if (nextDate) {
      loadDoctorSlots(doctor.id, nextDate, false);
    }
  };

  const handleBookSubmit = async (e) => {
    e.preventDefault();
    if (!user) {
      router.push('/login');
      return;
    }
    if (!doctor || !bookingDate) {
      setBookingState({
        loading: false,
        success: false,
        error: 'Please select a consultation date and time slot first.',
        receipt: null,
      });
      return;
    }

    const isUnclaimed =
      doctor.verification_tier === 'directory_unclaimed' && !slotInfo?.has_structured_schedule;
    setBookingState({ loading: true, success: false, error: '', receipt: null });

    try {
      const res = await fetch(`${getDjangoBase()}/appointments`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          user_id: user.id,
          family_member_id: selectedProfile !== 'self' ? parseInt(selectedProfile, 10) : null,
          triage_report_id: triageReportId ? parseInt(triageReportId, 10) : null,
          doctor_id: doctor.id,
          doctor_source: 'db',
          appointment_date: bookingDate,
          consultation_type: consultationType,
          preferred_window: isUnclaimed ? preferredWindow.id : '',
          pay_now: false,
          notes,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (!isUnclaimed && payNow && (data.invoice_id || data.appointment_id)) {
          const initiator = gateway === 'sslcommerz' ? initiateSslcommerzPayment : initiateStripePayment;
          const payRes = await initiator({
            appointmentId: data.appointment_id,
            invoiceId: data.invoice_id,
            returnTo: 'appointments',
          });
          if (payRes.ok && payRes.data?.gateway_url) {
            window.location.href = payRes.data.gateway_url;
            return;
          }
          setBookingState({
            loading: false,
            success: true,
            error: '',
            receipt: {
              ...data,
              gatewayWarning: payRes.data?.message || 'Appointment booked with a pending invoice, but payment checkout could not start.',
            },
          });
          return;
        }
        setBookingState({ loading: false, success: true, error: '', receipt: data });
      } else {
        setBookingState({
          loading: false,
          success: false,
          error: data.message || 'Unable to schedule appointment.',
          receipt: null,
        });
      }
    } catch {
      setBookingState({
        loading: false,
        success: false,
        error: 'Network error while booking appointment.',
        receipt: null,
      });
    }
  };

  const tierLabel = (tier) => {
    if (tier === 'verified_partner') return '✓ Verified Partner · Instant Booking';
    if (tier === 'claimed') return '✓ Claimed Physician Profile';
    return 'National Directory · Clinic Coordinated';
  };

  const isUnclaimedMode =
    doctor?.verification_tier === 'directory_unclaimed' && !slotInfo?.has_structured_schedule;

  return (
    <Layout activePage="doctors">
      <div style={{ marginBottom: '16px' }}>
        <Link href="/doctors" style={{ color: 'var(--teal)', textDecoration: 'none', fontWeight: 600, fontSize: '14px' }}>
          ← Back to Specialist Directory
        </Link>
      </div>

      {loading ? (
        <div className="card" style={{ textAlign: 'center', padding: '48px' }}>
          <p className="text-muted">Loading specialist profile &amp; live chamber availability...</p>
        </div>
      ) : notFound || !doctor ? (
        <div className="card" style={{ textAlign: 'center', padding: '48px' }}>
          <h2 style={{ marginBottom: '8px' }}>Specialist Profile Not Found</h2>
          <p className="text-muted" style={{ marginBottom: '18px' }}>
            We could not find an active specialist matching ID #{id}.
          </p>
          <Link href="/doctors" className="btn btn-primary">
            Return to Doctor Directory
          </Link>
        </div>
      ) : (
        <div className="doctor-profile-layout">
          {/* Left Column: Physician Credentials, Chamber, Focus & Schedule */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div className="card">
              <div style={{ display: 'flex', gap: '18px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div
                  style={{
                    width: '68px',
                    height: '68px',
                    borderRadius: '18px',
                    background: 'linear-gradient(135deg, var(--teal), var(--teal-mid))',
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontFamily: 'var(--font-display)',
                    fontSize: '24px',
                    fontWeight: 600,
                    flexShrink: 0,
                  }}
                >
                  {getInitials(doctor.doctor_name)}
                </div>

                <div style={{ flex: 1, minWidth: '220px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
                    <span
                      className={`badge ${
                        doctor.verification_tier === 'directory_unclaimed' ? 'badge-medium' : 'badge-low'
                      }`}
                    >
                      {tierLabel(doctor.verification_tier)}
                    </span>
                    <span className="badge badge-teal">{doctor.specialization}</span>
                    {doctor.completed_consultations > 0 && (
                      <span className="badge" style={{ background: 'var(--cream-dark)', color: 'var(--ink)' }}>
                        {doctor.completed_consultations} Completed Visits
                      </span>
                    )}
                  </div>

                  <h1 className="page-title" style={{ marginBottom: '4px' }}>
                    {doctor.doctor_name}
                  </h1>
                  {doctor.education && (
                    <p style={{ margin: '0 0 8px', fontSize: '14px', color: 'var(--ink-muted)' }}>
                      🎓 {doctor.education}
                    </p>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', fontSize: '13px', color: 'var(--ink-muted)' }}>
                    {doctor.license_number && (
                      <span>
                        BMDC License: <code>{doctor.license_number}</code>
                      </span>
                    )}
                    {(doctor.experience || doctor.experience_years > 0) && (
                      <span>💼 {doctor.experience || `${doctor.experience_years} years experience`}</span>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    textAlign: 'right',
                    background: 'var(--teal-light)',
                    padding: '12px 16px',
                    borderRadius: '12px',
                    minWidth: '150px',
                  }}
                >
                  <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--teal)', textTransform: 'uppercase' }}>
                    {doctor.verification_tier === 'directory_unclaimed' ? 'Est. Chamber Fee' : 'Consultation Fee'}
                  </div>
                  <div style={{ fontSize: '22px', fontWeight: 700, color: 'var(--teal)' }}>
                    ৳{Number(doctor.consultation_fee || 800).toLocaleString()} <small style={{ fontSize: '12px' }}>BDT</small>
                  </div>
                </div>
              </div>

              <div className="clinical-grid" style={{ marginTop: '20px' }}>
                <div className="clinical-item">
                  <label>HOSPITAL / PRIMARY CHAMBER</label>
                  <p>
                    📍 {doctor.hospital || 'Private Chamber'}
                    {doctor.area ? ` · ${doctor.area}` : ''}
                    {doctor.city || doctor.location ? ` · ${doctor.city || doctor.location}` : ''}
                  </p>
                </div>
                <div className="clinical-item">
                  <label>DESK &amp; APPOINTMENT CONTACT</label>
                  <p>📞 {doctor.contact || 'Coordinated via MediSA Clinic Desk'}</p>
                </div>
              </div>

              {doctor.bio && (
                <div style={{ marginTop: '18px', fontSize: '14px', color: 'var(--ink-muted)', lineHeight: 1.65 }}>
                  <strong style={{ color: 'var(--ink)', display: 'block', marginBottom: '4px' }}>Clinical Overview</strong>
                  {doctor.bio}
                </div>
              )}

              {Array.isArray(doctor.focus_areas_list) && doctor.focus_areas_list.length > 0 && (
                <div style={{ marginTop: '16px' }}>
                  <strong style={{ fontSize: '13px', display: 'block', marginBottom: '8px' }}>
                    Clinical Focus &amp; Procedures
                  </strong>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    {doctor.focus_areas_list.map((area, i) => (
                      <span key={i} className="focus-chip">
                        {area}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Weekly Chamber Schedule */}
            <div className="card">
              <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <h3 className="card-title">🕒 Chamber Timings &amp; Weekly Schedule</h3>
                <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                  {doctor.availability_summary || doctor.availability || 'Schedule on request'}
                </span>
              </div>
              {Array.isArray(slotInfo?.schedules) && slotInfo.schedules.length > 0 ? (
                <div className="weekly-schedule-grid">
                  {slotInfo.schedules.map((s) => (
                    <div
                      key={s.id || `${s.day_of_week}-${s.start_time}`}
                      style={{
                        padding: '12px',
                        borderRadius: '10px',
                        background: 'var(--cream)',
                        border: '1px solid var(--border)',
                        fontSize: '13px',
                      }}
                    >
                      <strong style={{ color: 'var(--teal)', display: 'block' }}>{s.day_name}</strong>
                      <div style={{ marginTop: '2px', fontWeight: 600 }}>
                        {s.start_time} – {s.end_time}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--ink-muted)', marginTop: '2px' }}>
                        {s.slot_duration_mins}m slots · {s.chamber_name || doctor.hospital || 'Main Chamber'}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ padding: '14px', borderRadius: '10px', background: 'var(--cream)', fontSize: '13px', color: 'var(--ink-muted)' }}>
                  <strong style={{ color: 'var(--ink)' }}>Clinic-Coordinated Chamber Timing:</strong>{' '}
                  {doctor.availability || 'Morning, Afternoon & Evening chamber windows available upon clinic confirmation.'}{' '}
                  Our hospital coordination desk confirms the exact chamber slot before any fee is collected.
                </div>
              )}
            </div>

            {/* Transparent Cancellation & Refund Policy */}
            <div className="card" style={{ background: 'var(--cream)' }}>
              <h3 className="card-title" style={{ marginBottom: '10px' }}>🛡️ MediSA Cancellation, Reschedule &amp; Refund Policy</h3>
              <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', color: 'var(--ink-muted)', display: 'grid', gap: '6px' }}>
                <li><strong>Free Rescheduling:</strong> Up to 2 complimentary slot transfers per booking (paid fee moves automatically).</li>
                <li><strong>100% Refund:</strong> Cancel 24+ hours before the visit, or anytime if cancelled by the doctor or clinic desk.</li>
                <li><strong>50% Partial Refund:</strong> Patient cancellations made between 2 and 24 hours prior to the scheduled time.</li>
                <li><strong>Directory Requests:</strong> ৳0 due at request time; online fee payment opens only after clinic slot confirmation.</li>
              </ul>
            </div>
          </div>

          {/* Right Column: Sticky Booking Panel */}
          <div className="card" style={{ position: 'sticky', top: '24px' }}>
            <div className="card-header">
              <h3 className="card-title">
                {isUnclaimedMode ? 'Request Chamber Appointment' : 'Book Consultation Slot'}
              </h3>
            </div>

            {bookingState.success ? (
              <div style={{ textAlign: 'center', padding: '16px 8px' }}>
                <div style={{ fontSize: '42px', color: 'var(--green-safe)', marginBottom: '10px' }}>✓</div>
                <h3 style={{ marginBottom: '8px' }}>
                  {bookingState.receipt?.appointment?.payment_status === 'paid'
                    ? 'Confirmed & Paid!'
                    : isUnclaimedMode
                      ? 'Slot Request Logged!'
                      : 'Appointment Scheduled!'}
                </h3>
                <p className="text-muted" style={{ marginBottom: '16px' }}>
                  {isUnclaimedMode
                    ? `Your request for ${doctor.doctor_name} (${preferredWindow.id}) is queued for clinic confirmation with ৳0 charged now.`
                    : `Booked with ${doctor.doctor_name} for ${bookingDate.replace('T', ' ')}.`}
                </p>
                <div style={{ background: 'var(--cream-dark)', padding: '12px', borderRadius: '8px', textAlign: 'left', fontSize: '13px', marginBottom: '18px' }}>
                  <div><strong>Invoice ID:</strong> <code>{bookingState.receipt?.invoice_id}</code></div>
                  <div><strong>Appointment Status:</strong> {bookingState.receipt?.appointment?.status}</div>
                  <div><strong>Payment Status:</strong> {bookingState.receipt?.appointment?.payment_status}</div>
                  {bookingState.receipt?.gatewayWarning && (
                    <div style={{ marginTop: '8px', color: '#b45309', fontSize: '12px' }}>
                      {bookingState.receipt.gatewayWarning}
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '10px', flexDirection: 'column' }}>
                  <Link href="/appointments" className="btn btn-primary" style={{ width: '100%' }}>
                    Manage Appointments
                  </Link>
                  <Link href="/invoices" className="btn btn-outline" style={{ width: '100%' }}>
                    View Invoices
                  </Link>
                </div>
              </div>
            ) : (
              <form onSubmit={handleBookSubmit}>
                {bookingState.error && (
                  <div className="form-error show mb-16">{bookingState.error}</div>
                )}

                {user && (
                  <div className="form-group">
                    <label>Patient Profile</label>
                    <select
                      className="form-control"
                      value={selectedProfile}
                      onChange={(e) => setSelectedProfile(e.target.value)}
                    >
                      <option value="self">
                        Self ({user.first_name} {user.last_name})
                      </option>
                      {familyMembers.map((m) => (
                        <option key={m.id} value={String(m.id)}>
                          {m.full_name} ({m.relationship})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="form-group">
                  <label>Consultation Mode</label>
                  <div className="segment-group">
                    {[
                      { val: 'in_person', label: '🏥 In-Person Chamber' },
                      { val: 'telemedicine', label: '💻 Telemedicine' },
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        type="button"
                        onClick={() => setConsultationType(opt.val)}
                        className={`segment-btn segment-btn--sm${consultationType === opt.val ? ' active' : ''}`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {isUnclaimedMode ? (
                  <>
                    <div className="alert alert-info mb-16" style={{ fontSize: '12px' }}>
                      <strong>৳0 Due Today — Pay Only After Clinic Confirmation:</strong> Submit your preferred day &amp; window and our desk will confirm your exact chamber time.
                    </div>
                    <div className="form-group">
                      <label>Preferred Chamber Date</label>
                      <input
                        type="date"
                        min={todayIso()}
                        className="form-control"
                        value={selectedDateOnly}
                        onChange={(e) => handleDateChange(e.target.value)}
                        required
                      />
                    </div>
                    <div className="form-group">
                      <label>Preferred Chamber Window</label>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {TIME_WINDOWS.map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => {
                              setPreferredWindow(w);
                              setBookingDate(`${selectedDateOnly}T${w.time}`);
                            }}
                            className={`segment-btn${preferredWindow.id === w.id ? ' active' : ''}`}
                            style={{ textAlign: 'left' }}
                          >
                            {w.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                ) : slotInfo?.has_structured_schedule ? (
                  <>
                    <div className="form-group">
                      <label>Choose Chamber Date</label>
                      <input
                        type="date"
                        min={todayIso()}
                        className="form-control"
                        value={selectedDateOnly}
                        onChange={(e) => handleDateChange(e.target.value)}
                        style={{ marginBottom: '8px' }}
                      />
                      {Array.isArray(slotInfo.next_available_dates) && slotInfo.next_available_dates.length > 0 && (
                        <div className="segment-group--wrap">
                          {slotInfo.next_available_dates.map((dItem) => (
                            <button
                              key={dItem.date}
                              type="button"
                              onClick={() => handleDateChange(dItem.date)}
                              className={`segment-btn segment-btn--sm${selectedDateOnly === dItem.date ? ' active' : ''}`}
                            >
                              {dItem.label} ({dItem.open_slots})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="form-group">
                      <label>Live Open Slots ({slotInfo.day_name || selectedDateOnly})</label>
                      {slotsLoading ? (
                        <p className="text-muted">Refreshing live slots...</p>
                      ) : Array.isArray(slotInfo.slots) && slotInfo.slots.length > 0 ? (
                        <div className="segment-group--slots">
                          {slotInfo.slots.map((s) => {
                            const isSelected = bookingDate === s.datetime;
                            return (
                              <button
                                key={s.datetime}
                                type="button"
                                disabled={!s.available}
                                onClick={() => setBookingDate(s.datetime)}
                                className={`segment-btn segment-btn--sm${isSelected ? ' active' : ''}`}
                                style={{
                                  textDecoration: s.reason === 'booked' ? 'line-through' : 'none',
                                }}
                              >
                                {s.label}
                                {s.reason === 'booked' ? ' (Booked)' : s.reason === 'past' ? ' (Past)' : ''}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div style={{ padding: '10px', borderRadius: '8px', background: 'var(--cream-dark)', fontSize: '12.5px', color: 'var(--ink-muted)' }}>
                          No chamber hours on {slotInfo.day_name || 'this date'}. Pick one of the open dates above.
                        </div>
                      )}
                    </div>

                    <div className="form-group">
                      <label>Consultation Fee Payment</label>
                      <div className="segment-group" style={{ marginBottom: payNow ? '10px' : '0' }}>
                        <button
                          type="button"
                          onClick={() => setPayNow(false)}
                          className={`segment-btn segment-btn--sm${!payNow ? ' active' : ''}`}
                        >
                          Pay Later
                        </button>
                        <button
                          type="button"
                          onClick={() => setPayNow(true)}
                          className={`segment-btn segment-btn--sm${payNow ? ' active' : ''}`}
                        >
                          Pay Now · ৳{Number(doctor.consultation_fee || 800).toLocaleString()}
                        </button>
                      </div>
                      {payNow && (
                        <div>
                          <div className="segment-group">
                            <button
                              type="button"
                              onClick={() => setGateway('stripe')}
                              className={`segment-btn segment-btn--sm${gateway === 'stripe' ? ' active' : ''}`}
                            >
                              Stripe (Test Mode)
                            </button>
                            <button
                              type="button"
                              onClick={() => setGateway('sslcommerz')}
                              className={`segment-btn segment-btn--sm${gateway === 'sslcommerz' ? ' active' : ''}`}
                            >
                              SSLCommerz (Sandbox)
                            </button>
                          </div>
                          <div className="gateway-hint">
                            {gateway === 'stripe'
                              ? 'Redirects to Stripe Test Checkout (use test card 4242 4242 4242 4242).'
                              : 'Redirects to SSLCommerz Sandbox (supports test bKash, Nagad, Rocket & Card).'}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="form-group">
                    <label>Preferred Date &amp; Time</label>
                    <input
                      type="datetime-local"
                      className="form-control"
                      value={bookingDate}
                      onChange={(e) => setBookingDate(e.target.value)}
                      required
                    />
                  </div>
                )}

                {reports.length > 0 && (
                  <div className="form-group">
                    <label>Attach Recent AI Triage Report (Optional)</label>
                    <select
                      className="form-control"
                      value={triageReportId}
                      onChange={(e) => setTriageReportId(e.target.value)}
                    >
                      <option value="">-- Do not attach --</option>
                      {reports.map((r) => (
                        <option key={r.id} value={String(r.id)}>
                          {fmtDate(r.created_at)} · {r.possible_condition} ({String(r.urgency || '').toUpperCase()})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="form-group">
                  <label>Chief Complaint / Notes for Doctor</label>
                  <textarea
                    rows={3}
                    className="form-control"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Briefly describe symptoms, duration, or questions for the specialist..."
                  />
                </div>

                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ width: '100%' }}
                  disabled={bookingState.loading || !bookingDate}
                >
                  {bookingState.loading
                    ? 'Submitting...'
                    : isUnclaimedMode
                      ? 'Submit Slot Request (৳0 Today)'
                      : payNow
                        ? `Pay ৳${Number(doctor.consultation_fee || 800).toLocaleString()} & Confirm`
                        : 'Confirm Consultation Booking'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </Layout>
  );
}
