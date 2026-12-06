import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import Layout from '../components/Layout';
import { getUser, getDjangoBase, getAiBase, getActiveProfile, getAuthHeaders } from '../lib/api';

const PAYMENT_METHODS = ['bKash', 'Nagad', 'Card', 'SSLCommerz'];
const TIME_WINDOWS = [
  { id: 'Morning (9 AM - 1 PM)', time: '10:00', label: '🌅 Morning (9 AM – 1 PM)' },
  { id: 'Afternoon (2 PM - 5 PM)', time: '15:00', label: '☀️ Afternoon (2 PM – 5 PM)' },
  { id: 'Evening (5 PM - 8 PM)', time: '18:00', label: '🌆 Evening (5 PM – 8 PM)' },
];

export default function Doctors() {
  const router = useRouter();
  const [doctors, setDoctors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchSpec, setSearchSpec] = useState('');
  const [searchLoc, setSearchLoc] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [tierFilter, setTierFilter] = useState('all'); // 'all' | 'verified_partner' | 'directory_unclaimed'
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, total_pages: 1, verified_count: 0, directory_count: 0 });
  const [contextBanner, setContextBanner] = useState('');

  // Booking Modal State
  const [selectedDoctor, setSelectedDoctor] = useState(null);
  const [effectiveDoctorId, setEffectiveDoctorId] = useState(null);
  const [selectedDateOnly, setSelectedDateOnly] = useState('');
  const [preferredWindow, setPreferredWindow] = useState(TIME_WINDOWS[2]);
  const [slotInfo, setSlotInfo] = useState(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [bookingDate, setBookingDate] = useState('');
  const [consultationType, setConsultationType] = useState('in_person');
  const [payNow, setPayNow] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('bKash');
  const [bookingNotes, setBookingNotes] = useState('');
  const [bookingStatus, setBookingStatus] = useState({ loading: false, success: false, error: '', receipt: null });

  const todayIso = () => new Date().toISOString().slice(0, 10);

  const loadDbDoctors = async (opts = {}) => {
    const targetPage = opts.page ?? page;
    const targetTier = opts.tier ?? tierFilter;
    const targetSpec = opts.spec ?? searchSpec;
    const targetLoc = opts.loc ?? searchLoc;
    const targetQuery = opts.q ?? searchQuery;

    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(targetPage),
        page_size: '24',
        tier: targetTier,
      });
      if (targetSpec) params.set('specialization', targetSpec);
      if (targetLoc) params.set('city', targetLoc);
      if (targetQuery) params.set('search', targetQuery);

      const res = await fetch(`${getDjangoBase()}/doctors?${params.toString()}`, { headers: getAuthHeaders() });
      const data = await res.json();
      if (data.success && Array.isArray(data.doctors)) {
        setDoctors(data.doctors);
        setPagination({
          total: data.total || data.doctors.length,
          total_pages: data.total_pages || 1,
          verified_count: data.verified_count || 0,
          directory_count: data.directory_count || 0,
        });
      } else {
        setDoctors([]);
      }
    } catch {
      setDoctors([]);
    } finally {
      setLoading(false);
    }
  };

  const loadRecommendedDoctors = async (spec = '', loc = '', cond = '', symp = '') => {
    setLoading(true);
    try {
      let aiUrl = `${getAiBase()}/doctor-recommendation?limit=24`;
      if (spec) aiUrl += `&specialization=${encodeURIComponent(spec)}`;
      if (loc) aiUrl += `&location=${encodeURIComponent(loc)}`;
      if (cond) aiUrl += `&possible_condition=${encodeURIComponent(cond)}`;
      if (symp) aiUrl += `&symptom=${encodeURIComponent(symp)}`;

      const [aiRes, dbRes] = await Promise.all([
        fetch(aiUrl).then((r) => r.json()).catch(() => null),
        fetch(`${getDjangoBase()}/doctors?tier=verified_partner&page_size=50`, { headers: getAuthHeaders() })
          .then((r) => r.json())
          .catch(() => null),
      ]);

      const verifiedMap = {};
      if (dbRes?.success && Array.isArray(dbRes.doctors)) {
        dbRes.doctors.forEach((doc) => {
          verifiedMap[doc.doctor_name.toLowerCase()] = doc;
        });
        setPagination((prev) => ({
          ...prev,
          verified_count: dbRes.verified_count || prev.verified_count,
          directory_count: dbRes.directory_count || prev.directory_count,
        }));
      }

      if (aiRes && Array.isArray(aiRes.doctors) && aiRes.doctors.length > 0) {
        const hydrated = aiRes.doctors.map((d) => {
          const matched = verifiedMap[(d.doctor_name || '').toLowerCase()];
          if (matched) {
            return {
              ...d,
              ...matched,
              match_score: d.match_score,
              match_reason: d.match_reason,
              focus_areas: d.focus_areas || matched.focus_areas,
            };
          }
          return {
            ...d,
            verification_tier: d.verification_tier || 'directory_unclaimed',
          };
        });
        hydrated.sort((a, b) => {
          const aTier = a.verification_tier === 'verified_partner' ? 0 : 1;
          const bTier = b.verification_tier === 'verified_partner' ? 0 : 1;
          if (aTier !== bTier) return aTier - bTier;
          return (b.match_score || 0) - (a.match_score || 0);
        });
        setDoctors(hydrated);
        setPagination((prev) => ({ ...prev, total: hydrated.length, total_pages: 1 }));
        setLoading(false);
        return;
      }
    } catch {
      // fallback to DB directory
    }
    await loadDbDoctors({ page: 1, spec, loc });
  };

  useEffect(() => {
    if (!router.isReady) return;
    const { specialization, location, condition, symptom } = router.query;
    if (specialization) setSearchSpec(specialization);
    if (location) setSearchLoc(location);

    if (condition || symptom) {
      setContextBanner(
        `Inferred Assessment: ${condition ? `Condition: ${condition}` : ''} ${specialization ? `| Recommended Specialist: ${specialization}` : ''}`
      );
      loadRecommendedDoctors(specialization || '', location || '', condition || '', symptom || '');
    } else {
      loadDbDoctors({ page: 1, tier: 'all', spec: specialization || '', loc: location || '', q: '' });
    }
  }, [router.isReady, router.query]);

  const fetchSlotsForDoctor = async (docId, dateStr, autoAdvance = false) => {
    if (!docId) {
      setSlotInfo({ has_structured_schedule: false, slots: [], next_available_dates: [] });
      return;
    }
    setSlotsLoading(true);
    try {
      const res = await fetch(`${getDjangoBase()}/doctors/${docId}/slots?date=${encodeURIComponent(dateStr)}`, {
        headers: getAuthHeaders(),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (
          autoAdvance &&
          data.has_structured_schedule &&
          data.open_slots_count === 0 &&
          Array.isArray(data.next_available_dates) &&
          data.next_available_dates.length > 0
        ) {
          const nextDate = data.next_available_dates[0].date;
          setSelectedDateOnly(nextDate);
          await fetchSlotsForDoctor(docId, nextDate, false);
          return;
        }
        setSlotInfo(data);
      } else {
        setSlotInfo({ has_structured_schedule: false, slots: [], next_available_dates: [] });
      }
    } catch {
      setSlotInfo({ has_structured_schedule: false, slots: [], next_available_dates: [] });
    } finally {
      setSlotsLoading(false);
    }
  };

  const openBookingModal = (doc) => {
    const numericId = doc.id && /^\d+$/.test(String(doc.id)) ? Number(doc.id) : null;
    const isUnclaimed = doc.verification_tier === 'directory_unclaimed';
    const initialDate = todayIso();

    setSelectedDoctor(doc);
    setEffectiveDoctorId(numericId);
    setSelectedDateOnly(initialDate);
    setPreferredWindow(TIME_WINDOWS[2]);
    setBookingDate(isUnclaimed ? `${initialDate}T${TIME_WINDOWS[2].time}` : '');
    setConsultationType('in_person');
    setPayNow(false);
    setPaymentMethod('bKash');
    setBookingNotes('');
    setSlotInfo(null);
    setBookingStatus({ loading: false, success: false, error: '', receipt: null });

    if (numericId && !isUnclaimed) {
      fetchSlotsForDoctor(numericId, initialDate, true);
    } else {
      setSlotInfo({ has_structured_schedule: false, slots: [], next_available_dates: [] });
    }
  };

  const handleDateChange = (newDateStr) => {
    setSelectedDateOnly(newDateStr);
    if (selectedDoctor?.verification_tier === 'directory_unclaimed') {
      setBookingDate(`${newDateStr}T${preferredWindow.time}`);
      return;
    }
    setBookingDate('');
    if (effectiveDoctorId && newDateStr) {
      fetchSlotsForDoctor(effectiveDoctorId, newDateStr, false);
    }
  };

  const handleSearch = (e) => {
    e.preventDefault();
    setPage(1);
    setContextBanner('');
    loadDbDoctors({ page: 1, tier: tierFilter, spec: searchSpec, loc: searchLoc, q: searchQuery });
  };

  const handleTierSwitch = (nextTier) => {
    setTierFilter(nextTier);
    setPage(1);
    setContextBanner('');
    loadDbDoctors({ page: 1, tier: nextTier, spec: searchSpec, loc: searchLoc, q: searchQuery });
  };

  const handlePageChange = (nextPage) => {
    setPage(nextPage);
    loadDbDoctors({ page: nextPage, tier: tierFilter, spec: searchSpec, loc: searchLoc, q: searchQuery });
  };

  const handleBookSubmit = async (e) => {
    e.preventDefault();
    const u = getUser();
    if (!u || !selectedDoctor) return;
    if (!bookingDate) {
      setBookingStatus({ loading: false, success: false, error: 'Please select an available time slot first.', receipt: null });
      return;
    }

    const isUnclaimed = selectedDoctor.verification_tier === 'directory_unclaimed';
    setBookingStatus({ loading: true, success: false, error: '', receipt: null });
    const activePid = getActiveProfile();
    const useDbDoctor = Boolean(effectiveDoctorId);

    try {
      const res = await fetch(`${getDjangoBase()}/appointments`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          user_id: u.id,
          family_member_id: activePid !== 'self' ? parseInt(activePid, 10) : null,
          doctor_id: useDbDoctor ? effectiveDoctorId : (selectedDoctor.id || selectedDoctor.doctor_id),
          doctor_source: useDbDoctor ? 'db' : (selectedDoctor.source || 'csv'),
          doctor_name: selectedDoctor.doctor_name,
          specialization: selectedDoctor.specialization,
          hospital: selectedDoctor.chamber || selectedDoctor.hospital || selectedDoctor.hospital_name || '',
          location: selectedDoctor.city || selectedDoctor.location || '',
          availability: selectedDoctor.availability || '',
          education: selectedDoctor.education || '',
          experience: selectedDoctor.experience || (selectedDoctor.experience_years ? `${selectedDoctor.experience_years} years` : ''),
          contact: selectedDoctor.contact || '',
          appointment_date: bookingDate,
          consultation_type: consultationType,
          preferred_window: isUnclaimed ? preferredWindow.id : '',
          pay_now: isUnclaimed ? false : payNow,
          payment_method: paymentMethod,
          notes: bookingNotes,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBookingStatus({ loading: false, success: true, error: '', receipt: data });
      } else {
        setBookingStatus({ loading: false, success: false, error: data.message || 'Booking failed.', receipt: null });
      }
    } catch (err) {
      setBookingStatus({
        loading: false,
        success: false,
        error: err?.message || 'Unable to schedule appointment. Please verify backend connectivity.',
        receipt: null,
      });
    }
  };

  return (
    <Layout activePage="doctors">
      <div className="page-header">
        <h1>Doctor & Specialist Directory</h1>
        <p>Verified MediSA partners offer instant chamber slots; directory listings support pending slot requests with zero upfront payment</p>
      </div>

      {contextBanner && (
        <div className="alert alert-info mb-24" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <strong>◈ Clinical Context:</strong> {contextBanner}
        </div>
      )}

      {/* Tier Switch Tabs */}
      <div style={{ display: 'flex', gap: '10px', marginBottom: '16px', flexWrap: 'wrap' }}>
        {[
          { key: 'all', label: `All Specialists (${pagination.verified_count + pagination.directory_count || pagination.total})` },
          { key: 'verified_partner', label: `✓ Verified Instant Booking (${pagination.verified_count})` },
          { key: 'directory_unclaimed', label: `Directory Unclaimed (${pagination.directory_count})` },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={tierFilter === tab.key ? 'btn-primary' : 'btn-ghost'}
            style={{ padding: '8px 14px', fontSize: '13px', border: '1px solid var(--border)' }}
            onClick={() => handleTierSwitch(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Filter bar */}
      <form onSubmit={handleSearch} className="card mb-24" style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          type="text"
          placeholder="Doctor name, hospital, or focus area..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          style={{ flex: 1, minWidth: '180px', padding: '10px 14px', borderRadius: '8px', border: '1px solid var(--border)' }}
        />
        <input
          type="text"
          placeholder="Specialization (e.g. Cardiologist)..."
          value={searchSpec}
          onChange={(e) => setSearchSpec(e.target.value)}
          style={{ flex: 1, minWidth: '170px', padding: '10px 14px', borderRadius: '8px', border: '1px solid var(--border)' }}
        />
        <input
          type="text"
          placeholder="City / Area (e.g. Dhaka, Mirpur)..."
          value={searchLoc}
          onChange={(e) => setSearchLoc(e.target.value)}
          style={{ flex: 1, minWidth: '150px', padding: '10px 14px', borderRadius: '8px', border: '1px solid var(--border)' }}
        />
        <button type="submit" className="btn-primary" style={{ padding: '10px 20px' }}>
          Search Directory
        </button>
        {(searchSpec || searchLoc || searchQuery) && (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              setSearchSpec('');
              setSearchLoc('');
              setSearchQuery('');
              setPage(1);
              loadDbDoctors({ page: 1, tier: tierFilter, spec: '', loc: '', q: '' });
            }}
          >
            Clear
          </button>
        )}
      </form>

      {/* Doctors Grid */}
      {loading ? (
        <p className="text-muted" style={{ textAlign: 'center', padding: '30px' }}>Loading specialist directory...</p>
      ) : doctors.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '40px' }}>
          <p className="text-muted">No doctors found matching your search criteria.</p>
        </div>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: '20px' }}>
            {doctors.map((d, idx) => {
              const isVerified = d.verification_tier === 'verified_partner';
              const displayFee = d.consultation_fee || '500.00';

              return (
                <div key={d.id || d.doctor_id || `doc-${idx}`} className="card" style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px', gap: '8px' }}>
                    <h3 style={{ fontSize: '17px', margin: 0, fontWeight: 600 }}>{d.doctor_name}</h3>
                    <span className="badge badge-low" style={{ background: 'var(--teal-light)', color: 'var(--teal)', whiteSpace: 'nowrap' }}>
                      {d.specialization}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' }}>
                    {isVerified ? (
                      <span className="badge badge-low" style={{ fontSize: '11px' }}>
                        ✓ Verified · Instant Slot
                      </span>
                    ) : (
                      <span className="badge badge-medium" style={{ fontSize: '11px' }}>
                        Directory · Request Slot
                      </span>
                    )}
                    {d.match_score > 0 && (
                      <span className="badge" style={{ background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', fontWeight: 600, fontSize: '11px' }}>
                        ⚡ {d.match_score}% Match
                      </span>
                    )}
                  </div>

                  <div style={{ fontSize: '13px', color: 'var(--ink-muted)', marginBottom: '6px' }}>
                    📍 {d.chamber || d.hospital || 'Private Chamber'} {d.area ? `· ${d.area}` : ''} {d.city || d.location ? `· ${d.city || d.location}` : ''}
                  </div>

                  {d.education && (
                    <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginBottom: '6px' }}>
                      🎓 {d.education}
                    </div>
                  )}

                  <div style={{ fontSize: '13px', color: 'var(--ink-muted)', marginBottom: '6px' }}>
                    🕒 {d.availability || 'Schedule by request'}
                  </div>

                  {isVerified && (
                    <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--teal)', marginBottom: '6px' }}>
                      💳 Consultation Fee: ৳{Number(displayFee).toLocaleString()} BDT
                    </div>
                  )}

                  {(d.experience || d.experience_years > 0) && (
                    <div style={{ fontSize: '13px', color: 'var(--ink-muted)', marginBottom: '8px' }}>
                      💼 {d.experience || `${d.experience_years} years`} experience
                    </div>
                  )}

                  {d.match_reason && (
                    <div style={{ fontSize: '12px', color: 'var(--teal)', background: 'var(--teal-light)', padding: '6px 10px', borderRadius: '6px', marginBottom: '10px' }}>
                      💡 {d.match_reason}
                    </div>
                  )}

                  {d.focus_areas && (
                    <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginBottom: '12px', lineClamp: 2, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      🔬 <em>Focus: {d.focus_areas}</em>
                    </div>
                  )}

                  <div style={{ marginTop: 'auto', paddingTop: '12px', borderTop: '1px solid var(--border)' }}>
                    <button
                      onClick={() => openBookingModal(d)}
                      className={isVerified ? 'btn-primary' : 'btn-ghost'}
                      style={{ width: '100%', padding: '10px', fontSize: '14px', border: '1px solid var(--border)' }}
                    >
                      {isVerified ? `Book Instant Slot · ৳${Number(displayFee).toLocaleString()}` : 'Request Appointment Slot'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {pagination.total_pages > 1 && (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '12px', marginTop: '24px' }}>
              <button
                type="button"
                className="btn-ghost"
                disabled={page <= 1}
                onClick={() => handlePageChange(page - 1)}
              >
                ← Prev
              </button>
              <span style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
                Page <strong>{page}</strong> of <strong>{pagination.total_pages}</strong> ({pagination.total} doctors)
              </span>
              <button
                type="button"
                className="btn-ghost"
                disabled={page >= pagination.total_pages}
                onClick={() => handlePageChange(page + 1)}
              >
                Next →
              </button>
            </div>
          )}
        </>
      )}

      {/* Booking Modal */}
      {selectedDoctor && (
        <div className="modal-backdrop show" onClick={() => setSelectedDoctor(null)}>
          <div className="modal-box" style={{ maxWidth: '580px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>
                {selectedDoctor.verification_tier === 'directory_unclaimed'
                  ? 'Request Appointment Slot'
                  : 'Schedule Instant Appointment'}
              </h3>
              <button className="modal-close" onClick={() => setSelectedDoctor(null)}>✕</button>
            </div>

            {bookingStatus.success ? (
              <div className="modal-body" style={{ textAlign: 'center', padding: '24px' }}>
                <div style={{ fontSize: '48px', color: 'var(--green-safe)', marginBottom: '12px' }}>✓</div>
                <h3>
                  {bookingStatus.receipt?.appointment?.payment_status === 'paid'
                    ? 'Appointment Confirmed & Paid!'
                    : selectedDoctor.verification_tier === 'directory_unclaimed'
                      ? 'Slot Request Submitted!'
                      : 'Appointment Scheduled!'}
                </h3>
                <p className="text-muted" style={{ marginBottom: '16px' }}>
                  {selectedDoctor.verification_tier === 'directory_unclaimed'
                    ? `Your request for ${selectedDoctor.doctor_name} (${preferredWindow.id}) has been logged. No payment is charged until the clinic confirms your slot.`
                    : `Your consultation with ${selectedDoctor.doctor_name} is booked for ${bookingDate.replace('T', ' ')}.`}
                </p>
                <div style={{ background: 'var(--cream-dark)', padding: '12px 16px', borderRadius: '8px', textAlign: 'left', fontSize: '13px', marginBottom: '20px' }}>
                  <div><strong>Invoice ID:</strong> <code>{bookingStatus.receipt?.invoice_id}</code></div>
                  <div><strong>Payment Status:</strong> {bookingStatus.receipt?.appointment?.payment_status === 'paid' ? `Paid (${bookingStatus.receipt?.appointment?.payment_method})` : 'Unpaid (Pending confirmation)'}</div>
                </div>
                <div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
                  <button onClick={() => router.push('/appointments')} className="btn-primary">
                    Manage Appointments
                  </button>
                  <button onClick={() => setSelectedDoctor(null)} className="btn-ghost">
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleBookSubmit}>
                <div className="modal-body">
                  <div style={{ background: 'var(--teal-light)', padding: '12px 16px', borderRadius: '8px', marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <strong>{selectedDoctor.doctor_name} ({selectedDoctor.specialization})</strong>
                      {selectedDoctor.verification_tier === 'verified_partner' ? (
                        <span className="badge badge-low">৳{Number(selectedDoctor.consultation_fee || 500).toLocaleString()} BDT</span>
                      ) : (
                        <span className="badge badge-medium">Unclaimed Directory</span>
                      )}
                    </div>
                    <span style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
                      📍 {selectedDoctor.chamber || selectedDoctor.hospital || 'Private Chamber'} {selectedDoctor.city || selectedDoctor.location ? `· ${selectedDoctor.city || selectedDoctor.location}` : ''}
                    </span>
                  </div>

                  {bookingStatus.error && (
                    <div className="form-error show mb-16">{bookingStatus.error}</div>
                  )}

                  {selectedDoctor.verification_tier === 'directory_unclaimed' ? (
                    <>
                      <div className="alert alert-info mb-16" style={{ fontSize: '12px' }}>
                        <strong>No Upfront Charge:</strong> This specialist is from the national directory and has not enabled instant slot sync yet. Your request will stay <em>Pending</em> until clinic confirmation.
                      </div>
                      <div className="form-group">
                        <label>Preferred Date</label>
                        <input
                          type="date"
                          min={todayIso()}
                          value={selectedDateOnly}
                          onChange={(e) => handleDateChange(e.target.value)}
                          required
                          style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid var(--border)' }}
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
                              className={preferredWindow.id === w.id ? 'btn-primary' : 'btn-ghost'}
                              style={{ padding: '8px 12px', fontSize: '13px', textAlign: 'left', border: '1px solid var(--border)' }}
                            >
                              {w.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="form-group">
                        <label>Consultation Mode</label>
                        <div style={{ display: 'flex', gap: '10px' }}>
                          {[
                            { val: 'in_person', label: '🏥 In-Person Chamber' },
                            { val: 'telemedicine', label: '💻 Telemedicine' },
                          ].map((opt) => (
                            <button
                              key={opt.val}
                              type="button"
                              onClick={() => setConsultationType(opt.val)}
                              className={consultationType === opt.val ? 'btn-primary' : 'btn-ghost'}
                              style={{ flex: 1, padding: '8px 12px', fontSize: '13px', border: '1px solid var(--border)' }}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {slotInfo?.has_structured_schedule ? (
                        <>
                          <div className="form-group">
                            <label htmlFor="slot_date_picker">Choose Chamber Date</label>
                            <input
                              id="slot_date_picker"
                              type="date"
                              min={todayIso()}
                              value={selectedDateOnly}
                              onChange={(e) => handleDateChange(e.target.value)}
                              style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid var(--border)', marginBottom: '8px' }}
                            />
                            {Array.isArray(slotInfo.next_available_dates) && slotInfo.next_available_dates.length > 0 && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                {slotInfo.next_available_dates.map((dItem) => (
                                  <button
                                    key={dItem.date}
                                    type="button"
                                    onClick={() => handleDateChange(dItem.date)}
                                    className={selectedDateOnly === dItem.date ? 'btn-primary' : 'btn-ghost'}
                                    style={{ padding: '4px 10px', fontSize: '12px', border: '1px solid var(--border)' }}
                                  >
                                    {dItem.label} ({dItem.open_slots})
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="form-group">
                            <label>Available Time Slots ({slotInfo.day_name || selectedDateOnly})</label>
                            {slotsLoading ? (
                              <p className="text-muted" style={{ fontSize: '13px' }}>Checking live chamber availability...</p>
                            ) : slotInfo.slots && slotInfo.slots.length > 0 ? (
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                                {slotInfo.slots.map((s) => {
                                  const isSelected = bookingDate === s.datetime;
                                  return (
                                    <button
                                      key={s.datetime}
                                      type="button"
                                      disabled={!s.available}
                                      onClick={() => setBookingDate(s.datetime)}
                                      className={isSelected ? 'btn-primary' : 'btn-ghost'}
                                      style={{
                                        padding: '8px 6px',
                                        fontSize: '12px',
                                        border: isSelected ? '1px solid var(--teal)' : '1px solid var(--border)',
                                        opacity: s.available ? 1 : 0.45,
                                        textDecoration: s.reason === 'booked' ? 'line-through' : 'none',
                                        cursor: s.available ? 'pointer' : 'not-allowed',
                                      }}
                                    >
                                      {s.label}
                                      {s.reason === 'booked' ? ' (Booked)' : s.reason === 'past' ? ' (Past)' : ''}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : (
                              <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--cream-dark)', fontSize: '13px', color: 'var(--ink-muted)' }}>
                                Doctor is not scheduled on {slotInfo.day_name || 'this day'}. Pick one of the open dates above.
                              </div>
                            )}
                          </div>
                        </>
                      ) : (
                        <div className="form-group">
                          <label htmlFor="appt_date">Preferred Date & Time</label>
                          <input
                            type="datetime-local"
                            id="appt_date"
                            value={bookingDate}
                            onChange={(e) => setBookingDate(e.target.value)}
                            required
                            style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)' }}
                          />
                        </div>
                      )}

                      <div className="form-group">
                        <label>Consultation Fee Payment</label>
                        <div style={{ display: 'flex', gap: '10px', marginBottom: payNow ? '10px' : '0' }}>
                          <button
                            type="button"
                            onClick={() => setPayNow(false)}
                            className={!payNow ? 'btn-primary' : 'btn-ghost'}
                            style={{ flex: 1, padding: '8px', fontSize: '12px', border: '1px solid var(--border)' }}
                          >
                            Pay Later (Invoice)
                          </button>
                          <button
                            type="button"
                            onClick={() => setPayNow(true)}
                            className={payNow ? 'btn-primary' : 'btn-ghost'}
                            style={{ flex: 1, padding: '8px', fontSize: '12px', border: '1px solid var(--border)' }}
                          >
                            Pay Now · ৳{Number(selectedDoctor.consultation_fee || 500).toLocaleString()}
                          </button>
                        </div>
                        {payNow && (
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            {PAYMENT_METHODS.map((pm) => (
                              <button
                                key={pm}
                                type="button"
                                onClick={() => setPaymentMethod(pm)}
                                className={paymentMethod === pm ? 'btn-primary' : 'btn-ghost'}
                                style={{ padding: '6px 12px', fontSize: '12px', border: '1px solid var(--border)' }}
                              >
                                {pm}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  <div className="form-group">
                    <label htmlFor="notes">Notes / Symptoms for Doctor</label>
                    <textarea
                      id="notes"
                      rows={3}
                      value={bookingNotes}
                      onChange={(e) => setBookingNotes(e.target.value)}
                      placeholder="Briefly describe your symptoms or reason for visit..."
                      style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)', font: 'inherit' }}
                    />
                  </div>
                </div>

                <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
                  <button type="button" className="btn-ghost" onClick={() => setSelectedDoctor(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary" disabled={bookingStatus.loading || !bookingDate}>
                    {bookingStatus.loading
                      ? 'Submitting...'
                      : selectedDoctor.verification_tier === 'directory_unclaimed'
                        ? 'Submit Slot Request'
                        : payNow
                          ? `Pay ৳${Number(selectedDoctor.consultation_fee || 500).toLocaleString()} & Confirm`
                          : 'Confirm Booking'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </Layout>
  );
}
