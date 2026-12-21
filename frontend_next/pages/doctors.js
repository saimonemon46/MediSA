import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Layout from '../components/Layout';
import { getUser, getDjangoBase, getAiBase, getActiveProfile, getAuthHeaders, fmtDate, initiateSslcommerzPayment, initiateStripePayment } from '../lib/api';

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
  const [sortBy, setSortBy] = useState('recommended');
  const [tierFilter, setTierFilter] = useState('all'); // 'all' | 'verified_partner' | 'directory_unclaimed'
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({
    total: 0,
    total_pages: 1,
    verified_count: 0,
    claimed_count: 0,
    directory_count: 0,
  });
  const [topCities, setTopCities] = useState([]);
  const [topSpecialties, setTopSpecialties] = useState([]);
  const [contextBanner, setContextBanner] = useState('');
  const [recentReports, setRecentReports] = useState([]);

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
  const [gateway, setGateway] = useState('stripe');
  const [triageReportId, setTriageReportId] = useState('');
  const [bookingNotes, setBookingNotes] = useState('');
  const [bookingStatus, setBookingStatus] = useState({ loading: false, success: false, error: '', receipt: null });

  const todayIso = () => new Date().toISOString().slice(0, 10);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setSelectedDoctor(null);
    };
    if (selectedDoctor) window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedDoctor]);

  useEffect(() => {
    const u = getUser();
    if (u) {
      fetch(`${getDjangoBase()}/reports?user_id=${u.id}`, { headers: getAuthHeaders() })
        .then((r) => r.json())
        .then((res) => {
          if (res?.success && Array.isArray(res.reports)) {
            setRecentReports(res.reports.slice(0, 10));
          }
        })
        .catch(() => {});
    }
  }, []);

  const loadDbDoctors = async (opts = {}) => {
    const targetPage = opts.page ?? page;
    const targetTier = opts.tier ?? tierFilter;
    const targetSpec = opts.spec ?? searchSpec;
    const targetLoc = opts.loc ?? searchLoc;
    const targetQuery = opts.q ?? searchQuery;
    const targetSort = opts.sort ?? sortBy;

    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(targetPage),
        page_size: '24',
        tier: targetTier,
        sort: targetSort,
      });
      if (targetSpec) params.set('specialization', targetSpec);
      if (targetLoc) params.set('city', targetLoc);
      if (targetQuery) params.set('search', targetQuery);

      const res = await fetch(`${getDjangoBase()}/doctors?${params.toString()}`, { headers: getAuthHeaders() });
      const data = await res.json();
      if (data.success && Array.isArray(data.doctors)) {
        setDoctors(data.doctors.map((d) => ({ ...d, source: 'db' })));
        setPagination({
          total: data.total || data.doctors.length,
          total_pages: data.total_pages || 1,
          verified_count: data.verified_count || 0,
          claimed_count: data.claimed_count || 0,
          directory_count: data.directory_count || 0,
        });
        if (Array.isArray(data.top_cities)) setTopCities(data.top_cities);
        if (Array.isArray(data.top_specialties)) setTopSpecialties(data.top_specialties);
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

      const [aiRes, metaRes] = await Promise.all([
        fetch(aiUrl).then((r) => r.json()).catch(() => null),
        fetch(`${getDjangoBase()}/doctors?page_size=1`, { headers: getAuthHeaders() })
          .then((r) => r.json())
          .catch(() => null),
      ]);

      if (metaRes?.success) {
        setPagination((prev) => ({
          ...prev,
          verified_count: metaRes.verified_count || prev.verified_count,
          claimed_count: metaRes.claimed_count || prev.claimed_count,
          directory_count: metaRes.directory_count || prev.directory_count,
        }));
        if (Array.isArray(metaRes.top_cities)) setTopCities(metaRes.top_cities);
        if (Array.isArray(metaRes.top_specialties)) setTopSpecialties(metaRes.top_specialties);
      }

      if (aiRes && Array.isArray(aiRes.doctors) && aiRes.doctors.length > 0) {
        // Resolve FastAPI FRAG/CSV doctors to real Django Doctor records (real DB PK + fee + profile link)
        const resolveRes = await fetch(`${getDjangoBase()}/doctors/resolve`, {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ doctors: aiRes.doctors }),
        })
          .then((r) => r.json())
          .catch(() => null);

        const resolvedList =
          resolveRes?.success && Array.isArray(resolveRes.doctors) && resolveRes.doctors.length > 0
            ? resolveRes.doctors
            : aiRes.doctors.map((d) => ({
                ...d,
                verification_tier: d.verification_tier || 'directory_unclaimed',
                source: d.source || 'csv',
              }));

        resolvedList.sort((a, b) => {
          const tierOrder = { verified_partner: 0, claimed: 1, directory_unclaimed: 2 };
          const aTier = tierOrder[a.verification_tier] ?? 2;
          const bTier = tierOrder[b.verification_tier] ?? 2;
          if (aTier !== bTier) return aTier - bTier;
          return (b.match_score || 0) - (a.match_score || 0);
        });

        setDoctors(resolvedList);
        setPagination((prev) => ({ ...prev, total: resolvedList.length, total_pages: 1 }));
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
    // CRITICAL: Never treat raw FRAG/CSV row IDs (source === 'csv') as Django DB PKs!
    const isDbDoc = doc.source !== 'csv' && doc.id && /^\d+$/.test(String(doc.id));
    const numericId = isDbDoc ? Number(doc.id) : null;
    const isUnclaimed = doc.verification_tier === 'directory_unclaimed';
    const initialDate = todayIso();

    setSelectedDoctor(doc);
    setEffectiveDoctorId(numericId);
    setSelectedDateOnly(initialDate);
    setPreferredWindow(TIME_WINDOWS[2]);
    setBookingDate(isUnclaimed ? `${initialDate}T${TIME_WINDOWS[2].time}` : '');
    setConsultationType('in_person');
    setPayNow(false);
    setTriageReportId('');
    setBookingNotes('');
    setSlotInfo(null);
    setBookingStatus({ loading: false, success: false, error: '', receipt: null });

    if (numericId && (!isUnclaimed || doc.has_structured_schedule)) {
      fetchSlotsForDoctor(numericId, initialDate, true);
    } else {
      setSlotInfo({ has_structured_schedule: false, slots: [], next_available_dates: [] });
    }
  };

  const handleDateChange = (newDateStr) => {
    setSelectedDateOnly(newDateStr);
    if (selectedDoctor?.verification_tier === 'directory_unclaimed' && !slotInfo?.has_structured_schedule) {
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
    loadDbDoctors({ page: 1, tier: tierFilter, spec: searchSpec, loc: searchLoc, q: searchQuery, sort: sortBy });
  };

  const handleTierSwitch = (nextTier) => {
    setTierFilter(nextTier);
    setPage(1);
    setContextBanner('');
    loadDbDoctors({ page: 1, tier: nextTier, spec: searchSpec, loc: searchLoc, q: searchQuery, sort: sortBy });
  };

  const handleSortChange = (nextSort) => {
    setSortBy(nextSort);
    setPage(1);
    setContextBanner('');
    loadDbDoctors({ page: 1, tier: tierFilter, spec: searchSpec, loc: searchLoc, q: searchQuery, sort: nextSort });
  };

  const handlePageChange = (nextPage) => {
    setPage(nextPage);
    loadDbDoctors({ page: nextPage, tier: tierFilter, spec: searchSpec, loc: searchLoc, q: searchQuery, sort: sortBy });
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
          triage_report_id: triageReportId ? parseInt(triageReportId, 10) : null,
          doctor_id: resolvePayloadDoctorId(useDbDoctor, effectiveDoctorId, selectedDoctor),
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
          pay_now: false,
          notes: bookingNotes,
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
          setBookingStatus({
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

  const totalSpecialistsCount =
    (pagination.verified_count || 0) + (pagination.claimed_count || 0) + (pagination.directory_count || 0) ||
    pagination.total;

  return (
    <Layout activePage="doctors">
      <div className="page-header">
        <div>
          <h1>Doctor &amp; Specialist Directory</h1>
          <p>Browse 6,200+ Bangladeshi specialist profiles — view full chambers, fees, focus areas, and book slots online</p>
        </div>
      </div>

      {contextBanner && (
        <div className="alert alert-info mb-24" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <strong>◈ Clinical Context:</strong> {contextBanner}
        </div>
      )}

      {/* Tier Switch Tabs & Sort */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '16px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          {[
            { key: 'all', label: `All Specialists (${totalSpecialistsCount})` },
            { key: 'verified_partner', label: `✓ Verified Instant Booking (${pagination.verified_count})` },
            { key: 'directory_unclaimed', label: `National Directory (${pagination.directory_count})` },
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

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <label htmlFor="sort_select" style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ink-muted)' }}>
            Sort by:
          </label>
          <select
            id="sort_select"
            value={sortBy}
            onChange={(e) => handleSortChange(e.target.value)}
            style={{ padding: '7px 12px', borderRadius: '8px', border: '1px solid var(--border)', background: '#fff', fontSize: '13px' }}
          >
            <option value="recommended">Recommended</option>
            <option value="experience">Most Experienced</option>
            <option value="fee_asc">Fee: Low to High</option>
            <option value="fee_desc">Fee: High to Low</option>
          </select>
        </div>
      </div>

      {/* Filter bar */}
      <form onSubmit={handleSearch} className="card mb-16" style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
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
              setContextBanner('');
              loadDbDoctors({ page: 1, tier: tierFilter, spec: '', loc: '', q: '', sort: sortBy });
            }}
          >
            Clear
          </button>
        )}
      </form>

      {/* Quick City & Specialty Chips */}
      {(topCities.length > 0 || topSpecialties.length > 0) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '20px' }}>
          {topCities.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--ink-muted)' }}>CITIES:</span>
              {topCities.slice(0, 6).map((c) => {
                const active = searchLoc.toLowerCase() === c.name.toLowerCase();
                return (
                  <button
                    key={c.name}
                    type="button"
                    className={`focus-chip ${active ? 'focus-chip-active' : ''}`}
                    onClick={() => {
                      const nextLoc = active ? '' : c.name;
                      setSearchLoc(nextLoc);
                      setPage(1);
                      loadDbDoctors({ page: 1, tier: tierFilter, spec: searchSpec, loc: nextLoc, q: searchQuery, sort: sortBy });
                    }}
                  >
                    {c.name} ({c.count})
                  </button>
                );
              })}
            </div>
          )}
          {topSpecialties.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--ink-muted)' }}>SPECIALTIES:</span>
              {topSpecialties.slice(0, 8).map((s) => {
                const active = searchSpec.toLowerCase() === s.name.toLowerCase();
                return (
                  <button
                    key={s.name}
                    type="button"
                    className={`focus-chip ${active ? 'focus-chip-active' : ''}`}
                    onClick={() => {
                      const nextSpec = active ? '' : s.name;
                      setSearchSpec(nextSpec);
                      setPage(1);
                      loadDbDoctors({ page: 1, tier: tierFilter, spec: nextSpec, loc: searchLoc, q: searchQuery, sort: sortBy });
                    }}
                  >
                    {s.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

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
              const isClaimed = d.verification_tier === 'claimed';
              const isInstant = isVerified || isClaimed;
              const hasProfileId = d.id && d.source !== 'csv';
              const displayFee = d.consultation_fee || '800.00';
              const focusList = Array.isArray(d.focus_areas_list)
                ? d.focus_areas_list.slice(0, 3)
                : (d.focus_areas || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 3);

              return (
                <div key={d.id || d.doctor_id || `doc-${idx}`} className="card" style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px', gap: '8px' }}>
                    <h3 style={{ fontSize: '17px', margin: 0, fontWeight: 600 }}>
                      {hasProfileId ? (
                        <Link href={`/doctors/${d.id}`} style={{ color: 'var(--ink)', textDecoration: 'none' }}>
                          {d.doctor_name}
                        </Link>
                      ) : (
                        d.doctor_name
                      )}
                    </h3>
                    <span className="badge badge-low" style={{ background: 'var(--teal-light)', color: 'var(--teal)', whiteSpace: 'nowrap' }}>
                      {d.specialization}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' }}>
                    {isInstant ? (
                      <span className="badge badge-low" style={{ fontSize: '11px' }}>
                        {isVerified ? '✓ Verified · Instant Slot' : '✓ Claimed · Instant Slot'}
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

                  <div style={{ fontSize: '13px', fontWeight: 600, color: isInstant ? 'var(--teal)' : 'var(--ink)', marginBottom: '6px' }}>
                    💳 {isInstant ? 'Consultation Fee' : 'Est. Chamber Fee'}: ৳{Number(displayFee).toLocaleString()} BDT
                  </div>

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

                  {focusList.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginBottom: '12px' }}>
                      {focusList.map((fItem, fi) => (
                        <span key={fi} className="focus-chip">
                          {fItem}
                        </span>
                      ))}
                    </div>
                  )}

                  <div style={{ marginTop: 'auto', paddingTop: '12px', borderTop: '1px solid var(--border)', display: 'flex', gap: '8px' }}>
                    {hasProfileId && (
                      <Link
                        href={`/doctors/${d.id}`}
                        className="btn-ghost"
                        style={{ flex: 1, padding: '9px 10px', fontSize: '13px', textAlign: 'center', border: '1px solid var(--border)', textDecoration: 'none' }}
                      >
                        View Profile
                      </Link>
                    )}
                    <button
                      onClick={() => openBookingModal(d)}
                      className={isInstant ? 'btn-primary' : 'btn-ghost'}
                      style={{ flex: 1.25, padding: '9px 10px', fontSize: '13px', border: '1px solid var(--border)' }}
                    >
                      {isInstant ? `Book Instant Slot` : 'Request Slot'}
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
                  {bookingStatus.receipt?.gatewayWarning && (
                    <div style={{ marginTop: '8px', color: '#b45309', fontSize: '12px' }}>
                      {bookingStatus.receipt.gatewayWarning}
                    </div>
                  )}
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
                  <div className="modal-summary-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <strong>{selectedDoctor.doctor_name} ({selectedDoctor.specialization})</strong>
                      <span className="badge badge-low">৳{Number(selectedDoctor.consultation_fee || 800).toLocaleString()} BDT</span>
                    </div>
                    <span style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
                      📍 {selectedDoctor.chamber || selectedDoctor.hospital || 'Private Chamber'} {selectedDoctor.city || selectedDoctor.location ? `· ${selectedDoctor.city || selectedDoctor.location}` : ''}
                    </span>
                  </div>

                  {bookingStatus.error && (
                    <div className="form-error show mb-16">{bookingStatus.error}</div>
                  )}

                  {selectedDoctor.verification_tier === 'directory_unclaimed' && !slotInfo?.has_structured_schedule ? (
                    <>
                      <div className="alert alert-info mb-16" style={{ fontSize: '12px' }}>
                        <strong>৳0 Due Today:</strong> This specialist is from the national directory. Your request remains <em>Pending</em> until clinic desk confirmation opens payment.
                      </div>
                      <div className="form-group">
                        <label>Preferred Date</label>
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
                  ) : (
                    <>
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
                              className={`segment-btn${consultationType === opt.val ? ' active' : ''}`}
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
                            <label>Available Time Slots ({slotInfo.day_name || selectedDateOnly})</label>
                            {slotsLoading ? (
                              <p className="text-muted" style={{ fontSize: '13px' }}>Checking live chamber availability...</p>
                            ) : slotInfo.slots && slotInfo.slots.length > 0 ? (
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
                              <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--cream-dark)', fontSize: '13px', color: 'var(--ink-muted)' }}>
                                Doctor is not scheduled on {slotInfo.day_name || 'this day'}. Pick one of the open dates above.
                              </div>
                            )}
                          </div>
                        </>
                      ) : (
                        <div className="form-group">
                          <label htmlFor="appt_date">Preferred Date &amp; Time</label>
                          <input
                            type="datetime-local"
                            id="appt_date"
                            className="form-control"
                            value={bookingDate}
                            onChange={(e) => setBookingDate(e.target.value)}
                            required
                          />
                        </div>
                      )}

                      <div className="form-group">
                        <label>Consultation Fee Payment</label>
                        <div className="segment-group" style={{ marginBottom: payNow ? '10px' : '0' }}>
                          <button
                            type="button"
                            onClick={() => setPayNow(false)}
                            className={`segment-btn segment-btn--sm${!payNow ? ' active' : ''}`}
                          >
                            Pay Later (Invoice)
                          </button>
                          <button
                            type="button"
                            onClick={() => setPayNow(true)}
                            className={`segment-btn segment-btn--sm${payNow ? ' active' : ''}`}
                          >
                            Pay Now · ৳{Number(selectedDoctor.consultation_fee || 800).toLocaleString()}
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
                  )}

                  {recentReports.length > 0 && (
                    <div className="form-group">
                      <label htmlFor="triage_attach">Attach AI Triage Report (Optional)</label>
                      <select
                        id="triage_attach"
                        className="form-control"
                        value={triageReportId}
                        onChange={(e) => setTriageReportId(e.target.value)}
                      >
                        <option value="">-- No triage report attached --</option>
                        {recentReports.map((r) => (
                          <option key={r.id} value={String(r.id)}>
                            {fmtDate(r.created_at)} · {r.possible_condition} ({String(r.urgency || '').toUpperCase()})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="form-group">
                    <label htmlFor="notes">Notes / Symptoms for Doctor</label>
                    <textarea
                      id="notes"
                      rows={3}
                      className="form-control"
                      value={bookingNotes}
                      onChange={(e) => setBookingNotes(e.target.value)}
                      placeholder="Briefly describe your symptoms or reason for visit..."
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
                          ? `Pay ৳${Number(selectedDoctor.consultation_fee || 800).toLocaleString()} & Confirm`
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

function resolvePayloadDoctorId(useDbDoctor, effectiveDoctorId, selectedDoctor) {
  return useDbDoctor ? effectiveDoctorId : (selectedDoctor.id || selectedDoctor.doctor_id);
}
