import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Layout from '../../components/Layout';
import { getDjangoBase, getAuthHeaders, fmtDate, fmtTime } from '../../lib/api';

const PAYMENT_METHODS = ['Cash (Chamber Desk)', 'bKash', 'Nagad', 'Card', 'SSLCommerz'];

export default function AdminAppointments() {
  const router = useRouter();
  const [appointments, setAppointments] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, total_pages: 1 });
  const [banner, setBanner] = useState('');
  const [modalError, setModalError] = useState('');
  const [busy, setBusy] = useState(false);

  // Confirm Modal State
  const [confirmTarget, setConfirmTarget] = useState(null);
  const [confirmDate, setConfirmDate] = useState('');
  const [confirmFee, setConfirmFee] = useState('');
  const [confirmNote, setConfirmNote] = useState('');

  // Collect Payment Modal State
  const [payTarget, setPayTarget] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('Cash (Chamber Desk)');

  // Reschedule Modal State
  const [reschedTarget, setReschedTarget] = useState(null);
  const [reschedDateOnly, setReschedDateOnly] = useState('');
  const [reschedSlot, setReschedSlot] = useState('');
  const [reschedReason, setReschedReason] = useState('');
  const [reschedSlotInfo, setReschedSlotInfo] = useState(null);

  // Cancel Modal State
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');

  // Patient History Drawer/Modal State
  const [historyAppt, setHistoryAppt] = useState(null);
  const [historyData, setHistoryData] = useState(null);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const todayIso = () => new Date().toISOString().slice(0, 10);

  const fetchAppointments = (opts = {}) => {
    const targetStatus = opts.status ?? statusFilter;
    const targetSearch = opts.search ?? search;
    const targetPage = opts.page ?? page;

    setLoading(true);
    const params = new URLSearchParams({
      status: targetStatus,
      page: String(targetPage),
      page_size: '20',
    });
    if (targetSearch) params.set('search', targetSearch);

    fetch(`${getDjangoBase()}/admin/appointments?${params.toString()}`, {
      headers: getAuthHeaders(),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setAppointments(res.appointments || []);
          setSummary(res.summary || null);
          setPagination({
            total: res.total || 0,
            total_pages: res.total_pages || 1,
          });
        }
      })
      .catch(() => setAppointments([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!router.isReady) return;
    const qStatus = router.query.status ? String(router.query.status) : 'all';
    setStatusFilter(qStatus);
    setPage(1);
    fetchAppointments({ status: qStatus, page: 1, search });
  }, [router.isReady, router.query.status]);

  const openConfirmModal = (a) => {
    setConfirmTarget(a);
    setConfirmDate(a.appointment_date ? a.appointment_date.slice(0, 16) : '');
    setConfirmFee(a.fee_amount || a.consultation_fee || '800.00');
    setConfirmNote('');
    setModalError('');
  };

  const submitConfirm = async (e) => {
    e.preventDefault();
    if (!confirmTarget) return;
    setBusy(true);
    setModalError('');
    try {
      const res = await fetch(`${getDjangoBase()}/admin/appointments`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: confirmTarget.id,
          action: 'confirm',
          appointment_date: confirmDate || undefined,
          fee_amount: confirmFee || undefined,
          note: confirmNote,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner(data.message || `Appointment #${confirmTarget.id} confirmed.`);
        setConfirmTarget(null);
        fetchAppointments();
      } else {
        setModalError(data.message || 'Unable to confirm slot.');
      }
    } catch {
      setModalError('Network error while confirming appointment.');
    } finally {
      setBusy(false);
    }
  };

  const submitCollectPayment = async (e) => {
    e.preventDefault();
    if (!payTarget) return;
    setBusy(true);
    setModalError('');
    try {
      const res = await fetch(`${getDjangoBase()}/admin/appointments`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: payTarget.id,
          action: 'collect_payment',
          payment_method: paymentMethod,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner(`Payment collected (${data.transaction_ref}) for Appointment #${payTarget.id}.`);
        setPayTarget(null);
        fetchAppointments();
      } else {
        setModalError(data.message || 'Payment collection failed.');
      }
    } catch {
      setModalError('Network error while collecting payment.');
    } finally {
      setBusy(false);
    }
  };

  const fetchReschedSlots = async (docId, dateStr, apptId, autoAdvance = false) => {
    try {
      const res = await fetch(
        `${getDjangoBase()}/doctors/${docId}/slots?date=${encodeURIComponent(dateStr)}&exclude_appointment_id=${apptId}`,
        { headers: getAuthHeaders() }
      );
      const data = await res.json();
      if (res.ok && data.success) {
        if (
          autoAdvance &&
          data.has_structured_schedule &&
          data.open_slots_count === 0 &&
          data.next_available_dates?.length > 0
        ) {
          const nextD = data.next_available_dates[0].date;
          setReschedDateOnly(nextD);
          await fetchReschedSlots(docId, nextD, apptId, false);
          return;
        }
        setReschedSlotInfo(data);
      } else {
        setReschedSlotInfo({ has_structured_schedule: false, slots: [] });
      }
    } catch {
      setReschedSlotInfo({ has_structured_schedule: false, slots: [] });
    }
  };

  const openReschedModal = (a) => {
    const startD =
      a.appointment_date && a.appointment_date.slice(0, 10) >= todayIso()
        ? a.appointment_date.slice(0, 10)
        : todayIso();
    setReschedTarget(a);
    setReschedDateOnly(startD);
    setReschedSlot('');
    setReschedReason('');
    setModalError('');
    setReschedSlotInfo(null);
    fetchReschedSlots(a.doctor_id, startD, a.id, true);
  };

  const submitResched = async (e) => {
    e.preventDefault();
    if (!reschedTarget || !reschedSlot) {
      setModalError('Select a new date and slot first.');
      return;
    }
    setBusy(true);
    setModalError('');
    try {
      const res = await fetch(`${getDjangoBase()}/admin/appointments`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: reschedTarget.id,
          action: 'reschedule',
          appointment_date: reschedSlot,
          reason: reschedReason,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner(data.message || `Appointment #${reschedTarget.id} rescheduled.`);
        setReschedTarget(null);
        fetchAppointments();
      } else {
        setModalError(data.message || 'Unable to reschedule.');
      }
    } catch {
      setModalError('Network error while rescheduling.');
    } finally {
      setBusy(false);
    }
  };

  const submitCancel = async (e) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setBusy(true);
    setModalError('');
    try {
      const res = await fetch(`${getDjangoBase()}/admin/appointments`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: cancelTarget.id,
          action: 'cancel',
          reason: cancelReason,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner(data.message || `Appointment #${cancelTarget.id} cancelled with full refund policy applied.`);
        setCancelTarget(null);
        setCancelReason('');
        fetchAppointments();
      } else {
        setModalError(data.message || 'Unable to cancel.');
      }
    } catch {
      setModalError('Network error while cancelling.');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickAction = async (apptId, action) => {
    try {
      const res = await fetch(`${getDjangoBase()}/admin/appointments`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id: apptId, action }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner(data.message || `Appointment #${apptId} updated.`);
        fetchAppointments();
      }
    } catch {
      // ignore
    }
  };

  const openPatientHistory = (appt) => {
    setHistoryAppt(appt);
    setHistoryData(null);
    setLoadingHistory(true);
    fetch(`${getDjangoBase()}/admin/patients/${appt.patient_id}/history`, {
      headers: getAuthHeaders(),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) setHistoryData(res);
      })
      .catch(() => {})
      .finally(() => setLoadingHistory(false));
  };

  return (
    <Layout activePage="admin-appointments">
      <div className="page-header">
        <div>
          <h1 className="page-title">Clinic Appointment Desk &amp; Directory Dispatch</h1>
          <p className="page-subtitle">
            Confirm unclaimed directory slot requests, settle front-desk payments, reschedule visits, and inspect patient clinical history
          </p>
        </div>
        <div className="header-actions">
          <Link href="/admin/patients" className="btn btn-outline">
            👥 Patient EMR Registry
          </Link>
        </div>
      </div>

      {/* 5-Card Executive KPI Strip */}
      <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))' }}>
        <div className="stat-card">
          <div className="stat-label">TOTAL BOOKINGS</div>
          <div className="stat-value">{summary?.total ?? 0}</div>
          <div className="stat-desc">All hospital appointments</div>
        </div>
        <div className="stat-card" style={{ borderColor: (summary?.unclaimed_requests || 0) > 0 ? 'var(--amber)' : undefined }}>
          <div className="stat-label">DIRECTORY REQUESTS</div>
          <div className="stat-value text-amber">{summary?.unclaimed_requests ?? 0}</div>
          <div className="stat-desc">{summary?.pending ?? 0} total pending review</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">CONFIRMED / UPCOMING</div>
          <div className="stat-value text-teal">{(summary?.confirmed ?? 0) + (summary?.rescheduled ?? 0)}</div>
          <div className="stat-desc">{summary?.rescheduled ?? 0} rescheduled</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">COMPLETED VISITS</div>
          <div className="stat-value text-green">{summary?.completed ?? 0}</div>
          <div className="stat-desc">{summary?.cancelled ?? 0} cancelled / no-show</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">NET COLLECTED REVENUE</div>
          <div className="stat-value text-green">৳{Number(summary?.paid_revenue_bdt ?? 0).toLocaleString()}</div>
          <div className="stat-desc">Pending: ৳{Number(summary?.pending_revenue_bdt ?? 0).toLocaleString()}</div>
        </div>
      </div>

      {banner && (
        <div className="alert alert-success mb-24" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{banner}</span>
          <button style={{ background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setBanner('')}>✕</button>
        </div>
      )}

      {/* Filter Tabs & Search */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {[
            { key: 'all', label: `All (${summary?.total ?? 0})` },
            { key: 'requests', label: `📥 Directory Requests (${summary?.unclaimed_requests ?? 0})` },
            { key: 'pending', label: `Pending (${summary?.pending ?? 0})` },
            { key: 'confirmed', label: `Confirmed (${summary?.confirmed ?? 0})` },
            { key: 'rescheduled', label: `Rescheduled (${summary?.rescheduled ?? 0})` },
            { key: 'completed', label: `Completed (${summary?.completed ?? 0})` },
            { key: 'cancelled', label: `Cancelled (${summary?.cancelled ?? 0})` },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`btn-tab ${statusFilter === tab.key ? 'active' : ''}`}
              onClick={() => {
                setStatusFilter(tab.key);
                setPage(1);
                fetchAppointments({ status: tab.key, page: 1, search });
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            fetchAppointments({ status: statusFilter, page: 1, search });
          }}
          style={{ display: 'flex', gap: '8px' }}
        >
          <input
            type="text"
            className="form-control"
            placeholder="Search patient, doctor, hospital..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ minWidth: '240px' }}
          />
          <button type="submit" className="btn btn-primary">Search</button>
        </form>
      </div>

      {/* Appointments Table */}
      <div className="card">
        <div className="card-body" style={{ padding: 0 }}>
          {loading ? (
            <div className="empty-state">Loading appointment desk...</div>
          ) : appointments.length === 0 ? (
            <div className="empty-state">No appointments found matching this filter.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Patient &amp; Triage Context</th>
                  <th>Specialist &amp; Tier</th>
                  <th>Date &amp; Mode</th>
                  <th>Fee &amp; Payment</th>
                  <th>Status</th>
                  <th>Clinic Desk Actions</th>
                </tr>
              </thead>
              <tbody>
                {appointments.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>#{a.id} · {a.patient_name}</strong>
                      {a.family_member_name && (
                        <span className="badge badge-teal" style={{ marginLeft: '6px', fontSize: '10.5px' }}>
                          Dep: {a.family_member_name}
                        </span>
                      )}
                      <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                        {a.patient_email} {a.patient_phone ? `· ${a.patient_phone}` : ''}
                      </div>
                      {a.triage_report_condition && (
                        <div style={{ marginTop: '4px' }}>
                          <span className={`urgency-tag tag-${a.triage_report_urgency || 'medium'}`}>
                            Triage: {a.triage_report_condition}
                          </span>
                        </div>
                      )}
                      {a.notes && (
                        <div style={{ fontSize: '11.5px', color: 'var(--ink-muted)', marginTop: '3px' }}>
                          {a.notes}
                        </div>
                      )}
                    </td>
                    <td>
                      <Link href={`/doctors/${a.doctor_id}`} style={{ color: 'var(--teal)', textDecoration: 'none' }}>
                        <strong>{a.doctor_name}</strong>
                      </Link>
                      <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{a.specialization}</div>
                      <span
                        className={`badge ${a.doctor_verification_tier === 'directory_unclaimed' ? 'badge-medium' : 'badge-low'}`}
                        style={{ fontSize: '10.5px', marginTop: '3px', display: 'inline-block' }}
                      >
                        {a.doctor_verification_tier === 'verified_partner'
                          ? 'Verified Partner'
                          : a.doctor_verification_tier === 'claimed'
                            ? 'Claimed'
                            : 'Directory Unclaimed'}
                      </span>
                    </td>
                    <td>
                      <strong>{fmtDate(a.appointment_date)}</strong>
                      <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                        {fmtTime(a.appointment_date)} · {a.consultation_type === 'telemedicine' ? 'Telemed' : 'Chamber'}
                      </div>
                    </td>
                    <td style={{ fontSize: '12px' }}>
                      <span className={`badge ${a.payment_status === 'paid' ? 'badge-low' : a.payment_status === 'refunded' ? 'badge-medium' : ''}`}>
                        {a.payment_status.replace('_', ' ')} · ৳{a.fee_amount}
                      </span>
                      {a.invoice_id && (
                        <div style={{ marginTop: '3px', fontSize: '11px', color: 'var(--ink-muted)' }}>
                          <code>{a.invoice_id}</code>
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={`status-pill status-${a.status}`}>{a.status.replace('_', ' ')}</span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        {['pending', 'rescheduled'].includes(a.status) && (
                          <button className="btn btn-sm btn-primary" onClick={() => openConfirmModal(a)}>
                            Confirm Slot
                          </button>
                        )}
                        {['pending', 'confirmed', 'rescheduled'].includes(a.status) && a.payment_status !== 'paid' && (
                          <button
                            className="btn btn-sm btn-outline"
                            onClick={() => {
                              setPayTarget(a);
                              setPaymentMethod('Cash (Chamber Desk)');
                              setModalError('');
                            }}
                          >
                            Mark Paid
                          </button>
                        )}
                        {['pending', 'confirmed', 'rescheduled'].includes(a.status) && (
                          <button className="btn btn-sm btn-outline" onClick={() => openReschedModal(a)}>
                            Reschedule
                          </button>
                        )}
                        {['confirmed', 'rescheduled'].includes(a.status) && (
                          <button className="btn btn-sm btn-green" onClick={() => handleQuickAction(a.id, 'complete')}>
                            Complete
                          </button>
                        )}
                        {['pending', 'confirmed', 'rescheduled'].includes(a.status) && (
                          <button
                            className="btn btn-sm btn-outline"
                            style={{ color: 'var(--red-urgent)' }}
                            onClick={() => {
                              setCancelTarget(a);
                              setCancelReason('');
                              setModalError('');
                            }}
                          >
                            Cancel
                          </button>
                        )}
                        <button className="btn btn-sm btn-ghost" onClick={() => openPatientHistory(a)}>
                          Patient History
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {pagination.total_pages > 1 && (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '12px', marginTop: '20px' }}>
          <button
            type="button"
            className="btn btn-outline"
            disabled={page <= 1}
            onClick={() => {
              const p = page - 1;
              setPage(p);
              fetchAppointments({ status: statusFilter, page: p, search });
            }}
          >
            ← Prev
          </button>
          <span style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
            Page <strong>{page}</strong> of <strong>{pagination.total_pages}</strong> ({pagination.total} records)
          </span>
          <button
            type="button"
            className="btn btn-outline"
            disabled={page >= pagination.total_pages}
            onClick={() => {
              const p = page + 1;
              setPage(p);
              fetchAppointments({ status: statusFilter, page: p, search });
            }}
          >
            Next →
          </button>
        </div>
      )}

      {/* Confirm Slot & Unlock Patient Payment Modal */}
      {confirmTarget && (
        <div className="modal-backdrop show" onClick={() => setConfirmTarget(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Confirm Slot · Appointment #{confirmTarget.id}</h3>
              <button className="modal-close" onClick={() => setConfirmTarget(null)}>✕</button>
            </div>
            <form onSubmit={submitConfirm}>
              <div className="modal-body">
                <div style={{ background: 'var(--teal-light)', padding: '12px 14px', borderRadius: '8px', marginBottom: '14px', fontSize: '13px' }}>
                  <strong>{confirmTarget.doctor_name}</strong> for Patient <strong>{confirmTarget.patient_name}</strong><br />
                  Confirming this slot updates the consultation fee on the linked invoice and unlocks online payment for the patient.
                </div>
                {modalError && <div className="form-error show mb-16">{modalError}</div>}
                <div className="form-group">
                  <label>Confirmed Chamber Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    className="form-control"
                    value={confirmDate}
                    onChange={(e) => setConfirmDate(e.target.value)}
                    required
                  />
                </div>
                <div className="form-group">
                  <label>Confirmed Consultation Fee (BDT)</label>
                  <input
                    type="number"
                    step="50"
                    min="0"
                    className="form-control"
                    value={confirmFee}
                    onChange={(e) => setConfirmFee(e.target.value)}
                    required
                  />
                </div>
                <div className="form-group">
                  <label>Clinic Coordination Note (visible in timeline)</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Confirmed Room 302 with chamber assistant"
                    value={confirmNote}
                    onChange={(e) => setConfirmNote(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn-ghost" onClick={() => setConfirmTarget(null)}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={busy}>
                  {busy ? 'Confirming...' : 'Confirm Slot & Notify Patient'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Collect Payment Modal */}
      {payTarget && (
        <div className="modal-backdrop show" onClick={() => setPayTarget(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Record Front-Desk Payment · #{payTarget.id}</h3>
              <button className="modal-close" onClick={() => setPayTarget(null)}>✕</button>
            </div>
            <form onSubmit={submitCollectPayment}>
              <div className="modal-body">
                <div style={{ background: 'var(--cream-dark)', padding: '12px 14px', borderRadius: '8px', marginBottom: '14px', fontSize: '13px' }}>
                  Patient: <strong>{payTarget.patient_name}</strong><br />
                  Amount: <strong>৳{payTarget.fee_amount || payTarget.consultation_fee} BDT</strong>
                </div>
                {modalError && <div className="form-error show mb-16">{modalError}</div>}
                <div className="form-group">
                  <label>Payment Channel</label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    {PAYMENT_METHODS.map((pm) => (
                      <button
                        key={pm}
                        type="button"
                        onClick={() => setPaymentMethod(pm)}
                        className={paymentMethod === pm ? 'btn-primary' : 'btn-ghost'}
                        style={{ padding: '10px', fontSize: '12.5px', border: '1px solid var(--border)' }}
                      >
                        {pm}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn-ghost" onClick={() => setPayTarget(null)}>Close</button>
                <button type="submit" className="btn-primary" disabled={busy}>
                  {busy ? 'Saving...' : `Record Paid (${paymentMethod})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reschedule Modal */}
      {reschedTarget && (
        <div className="modal-backdrop show" onClick={() => setReschedTarget(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Admin Reschedule · Appointment #{reschedTarget.id}</h3>
              <button className="modal-close" onClick={() => setReschedTarget(null)}>✕</button>
            </div>
            <form onSubmit={submitResched}>
              <div className="modal-body">
                {modalError && <div className="form-error show mb-16">{modalError}</div>}
                {reschedSlotInfo?.has_structured_schedule ? (
                  <>
                    <div className="form-group">
                      <label>New Chamber Date</label>
                      <input
                        type="date"
                        min={todayIso()}
                        className="form-control"
                        value={reschedDateOnly}
                        onChange={(e) => {
                          setReschedDateOnly(e.target.value);
                          setReschedSlot('');
                          fetchReschedSlots(reschedTarget.doctor_id, e.target.value, reschedTarget.id, false);
                        }}
                      />
                    </div>
                    <div className="form-group">
                      <label>Open Slots</label>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                        {(reschedSlotInfo.slots || []).map((s) => (
                          <button
                            key={s.datetime}
                            type="button"
                            disabled={!s.available}
                            onClick={() => setReschedSlot(s.datetime)}
                            className={reschedSlot === s.datetime ? 'btn-primary' : 'btn-ghost'}
                            style={{ padding: '8px 6px', fontSize: '12px', border: '1px solid var(--border)', opacity: s.available ? 1 : 0.45 }}
                          >
                            {s.label} {s.reason ? `(${s.reason})` : ''}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="form-group">
                    <label>New Date &amp; Time</label>
                    <input
                      type="datetime-local"
                      className="form-control"
                      value={reschedSlot}
                      onChange={(e) => setReschedSlot(e.target.value)}
                      required
                    />
                  </div>
                )}
                <div className="form-group">
                  <label>Reschedule Reason</label>
                  <input
                    type="text"
                    className="form-control"
                    value={reschedReason}
                    onChange={(e) => setReschedReason(e.target.value)}
                    placeholder="e.g. Patient requested evening slot shift"
                  />
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn-ghost" onClick={() => setReschedTarget(null)}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={busy || !reschedSlot}>
                  {busy ? 'Updating...' : 'Confirm Reschedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cancel (100% Refund) Modal */}
      {cancelTarget && (
        <div className="modal-backdrop show" onClick={() => setCancelTarget(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Cancel Appointment #{cancelTarget.id}</h3>
              <button className="modal-close" onClick={() => setCancelTarget(null)}>✕</button>
            </div>
            <form onSubmit={submitCancel}>
              <div className="modal-body">
                <p style={{ marginTop: 0, fontSize: '13.5px' }}>
                  Clinic/Admin cancellation for <strong>{cancelTarget.patient_name}</strong> grants an automatic{' '}
                  <strong>100% refund</strong> if already paid (৳{cancelTarget.fee_amount} BDT).
                </p>
                {modalError && <div className="form-error show mb-16">{modalError}</div>}
                <div className="form-group">
                  <label>Cancellation Reason</label>
                  <textarea
                    rows={3}
                    className="form-control"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="State reason for cancellation..."
                  />
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn-ghost" onClick={() => setCancelTarget(null)}>Back</button>
                <button type="submit" className="btn-primary" style={{ background: 'var(--red-urgent)' }} disabled={busy}>
                  {busy ? 'Cancelling...' : 'Confirm Cancel & 100% Refund'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Patient History Modal */}
      {historyAppt && (
        <div className="modal-backdrop show" onClick={() => setHistoryAppt(null)}>
          <div className="modal-box" style={{ maxWidth: '720px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Longitudinal Patient Dossier · {historyAppt.patient_name}</h3>
              <button className="modal-close" onClick={() => setHistoryAppt(null)}>✕</button>
            </div>
            <div className="modal-body">
              {loadingHistory ? (
                <p className="text-muted">Loading longitudinal patient record...</p>
              ) : !historyData ? (
                <p className="text-muted">Unable to load patient history.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '13px' }}>
                  <div className="clinical-grid">
                    <div className="clinical-item">
                      <label>BLOOD GROUP &amp; CONTACT</label>
                      <p><strong>{historyData.patient?.blood_group}</strong> · {historyData.patient?.phone || historyData.patient?.email}</p>
                    </div>
                    <div className="clinical-item alert-danger-box">
                      <label>DRUG ALLERGIES</label>
                      <p>{historyData.patient?.allergies}</p>
                    </div>
                    <div className="clinical-item">
                      <label>CHRONIC CONDITIONS</label>
                      <p>{historyData.patient?.chronic_conditions}</p>
                    </div>
                    <div className="clinical-item">
                      <label>7-DAY PILL ADHERENCE</label>
                      <p>
                        <strong>{historyData.adherence_summary?.compliance_percentage ?? 0}%</strong> ({historyData.adherence_summary?.doses_taken ?? 0}/{historyData.adherence_summary?.total_doses ?? 0} doses · {historyData.adherence_summary?.streak_days ?? 0}d streak)
                      </p>
                    </div>
                  </div>

                  <div style={{ padding: '10px 12px', background: 'var(--cream)', borderRadius: '8px', border: '1px solid var(--border)' }}>
                    <strong>Billing Overview:</strong> Total Billed ৳{historyData.billing_summary?.total_billed} · Paid ৳{historyData.billing_summary?.total_paid} · Pending ৳{historyData.billing_summary?.total_pending} · Refunded ৳{historyData.billing_summary?.total_refunded}
                  </div>

                  <div>
                    <strong>Recent Triage Reports ({historyData.triage_reports?.length || 0})</strong>
                    {(historyData.triage_reports || []).slice(0, 3).map((rep) => (
                      <div key={rep.id} style={{ padding: '8px 10px', border: '1px solid var(--border)', borderRadius: '8px', marginTop: '6px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <strong>{rep.possible_condition}</strong>
                          <span className={`urgency-tag tag-${rep.urgency}`}>{rep.urgency?.toUpperCase()}</span>
                        </div>
                        <small className="text-muted">{fmtDate(rep.created_at)} · Specialist: {rep.recommended_specialist}</small>
                      </div>
                    ))}
                  </div>

                  <div>
                    <strong>Visit History &amp; SOAP Notes ({historyData.appointments?.length || 0})</strong>
                    {(historyData.appointments || []).slice(0, 4).map((v) => (
                      <div key={v.id} style={{ padding: '8px 10px', border: '1px solid var(--border)', borderRadius: '8px', marginTop: '6px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <strong>{fmtDate(v.appointment_date)} · {v.doctor_name}</strong>
                          <span className={`status-pill status-${v.status}`}>{v.status}</span>
                        </div>
                        {v.clinical_notes && (
                          <pre style={{ whiteSpace: 'pre-wrap', background: 'var(--teal-light)', padding: '6px 8px', borderRadius: '6px', marginTop: '6px', fontFamily: 'inherit', fontSize: '12px' }}>
                            {v.clinical_notes}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
              <Link href={`/admin/patients?id=${historyAppt.patient_id}`} className="btn-outline" style={{ padding: '8px 14px' }}>
                Open Full EMR File →
              </Link>
              <button type="button" className="btn-primary" onClick={() => setHistoryAppt(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
