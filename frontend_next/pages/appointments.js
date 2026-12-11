import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Layout from '../components/Layout';
import { getUser, fmtDate, fmtTime, getDjangoBase, getFamilyQueryParam, getAuthHeaders } from '../lib/api';

const PAYMENT_METHODS = ['bKash', 'Nagad', 'Card', 'SSLCommerz'];

export default function Appointments() {
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [banner, setBanner] = useState({ type: '', text: '' });

  // Pay Modal State
  const [payTarget, setPayTarget] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('bKash');
  const [actionBusy, setActionBusy] = useState(false);

  // Reschedule Modal State
  const [reschedTarget, setReschedTarget] = useState(null);
  const [reschedDateOnly, setReschedDateOnly] = useState('');
  const [reschedSlot, setReschedSlot] = useState('');
  const [reschedReason, setReschedReason] = useState('');
  const [slotInfo, setSlotInfo] = useState(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [modalError, setModalError] = useState('');

  // Cancel & Refund Modal State
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');

  // Timeline / SOAP History Modal State
  const [historyTarget, setHistoryTarget] = useState(null);

  const todayIso = () => new Date().toISOString().slice(0, 10);

  const loadAppointments = () => {
    const u = getUser();
    if (!u) {
      setLoading(false);
      return;
    }

    fetch(`${getDjangoBase()}/appointments?user_id=${u.id}${getFamilyQueryParam('&')}`, {
      headers: getAuthHeaders(),
    })
      .then((r) => r.json())
      .then((data) => {
        if (data.success && Array.isArray(data.appointments)) {
          setAppointments(data.appointments);
        }
      })
      .catch(() => setAppointments([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadAppointments();
    const onProfileChange = () => loadAppointments();
    window.addEventListener('medisa:profile-changed', onProfileChange);
    return () => window.removeEventListener('medisa:profile-changed', onProfileChange);
  }, []);

  const fetchSlots = async (doctorId, dateStr, apptId, autoAdvance = false) => {
    setSlotsLoading(true);
    try {
      const res = await fetch(
        `${getDjangoBase()}/doctors/${doctorId}/slots?date=${encodeURIComponent(dateStr)}&exclude_appointment_id=${apptId}`,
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
          const nextDate = data.next_available_dates[0].date;
          setReschedDateOnly(nextDate);
          await fetchSlots(doctorId, nextDate, apptId, false);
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

  const openRescheduleModal = (appt) => {
    const initialDate = appt.appointment_date ? appt.appointment_date.slice(0, 10) : todayIso();
    const minDate = initialDate >= todayIso() ? initialDate : todayIso();
    setReschedTarget(appt);
    setReschedDateOnly(minDate);
    setReschedSlot('');
    setReschedReason('');
    setModalError('');
    setSlotInfo(null);
    fetchSlots(appt.doctor_id, minDate, appt.id, true);
  };

  const handlePaySubmit = async (e) => {
    e.preventDefault();
    if (!payTarget) return;
    setActionBusy(true);
    setModalError('');
    try {
      const res = await fetch(`${getDjangoBase()}/appointments/${payTarget.id}/pay`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ payment_method: paymentMethod }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner({
          type: 'success',
          text: `Payment confirmed (${data.transaction_ref || paymentMethod}). Appointment #${payTarget.id} is confirmed.`,
        });
        setPayTarget(null);
        loadAppointments();
      } else {
        setModalError(data.message || 'Payment failed.');
      }
    } catch {
      setModalError('Network error while processing payment.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRescheduleSubmit = async (e) => {
    e.preventDefault();
    if (!reschedTarget || !reschedSlot) {
      setModalError('Please choose a new date and time slot.');
      return;
    }
    setActionBusy(true);
    setModalError('');
    try {
      const res = await fetch(`${getDjangoBase()}/appointments/${reschedTarget.id}/reschedule`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          appointment_date: reschedSlot,
          reason: reschedReason,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner({
          type: 'success',
          text: `Appointment #${reschedTarget.id} rescheduled successfully. Existing payment status preserved.`,
        });
        setReschedTarget(null);
        loadAppointments();
      } else {
        setModalError(data.message || 'Unable to reschedule appointment.');
      }
    } catch {
      setModalError('Network error while rescheduling.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancelSubmit = async (e) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setActionBusy(true);
    setModalError('');
    try {
      const res = await fetch(`${getDjangoBase()}/appointments/${cancelTarget.id}/cancel`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ reason: cancelReason }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner({
          type: 'success',
          text: data.message || `Appointment #${cancelTarget.id} cancelled.`,
        });
        setCancelTarget(null);
        setCancelReason('');
        loadAppointments();
      } else {
        setModalError(data.message || 'Unable to cancel appointment.');
      }
    } catch {
      setModalError('Network error while cancelling.');
    } finally {
      setActionBusy(false);
    }
  };

  const filteredAppointments = appointments.filter((a) => {
    if (filter === 'upcoming') return ['pending', 'confirmed', 'rescheduled'].includes(a.status);
    if (filter === 'completed') return a.status === 'completed';
    if (filter === 'cancelled') return ['cancelled', 'no_show'].includes(a.status);
    return true;
  });

  const upcomingCount = appointments.filter((a) => ['pending', 'confirmed', 'rescheduled'].includes(a.status)).length;
  const completedCount = appointments.filter((a) => a.status === 'completed').length;
  const pendingPayList = appointments.filter(
    (a) => ['pending', 'confirmed', 'rescheduled'].includes(a.status) && a.payment_status !== 'paid' && a.can_pay
  );
  const pendingPayTotal = pendingPayList.reduce((acc, a) => acc + parseFloat(a.fee_amount || 0), 0);
  const refundedTotal = appointments.reduce((acc, a) => acc + parseFloat(a.refund_amount || 0), 0);

  const renderPaymentBadge = (a) => {
    if (a.payment_status === 'paid') {
      return (
        <span className="badge badge-low">
          Paid · ৳{a.fee_amount} {a.payment_method ? `(${a.payment_method})` : ''}
        </span>
      );
    }
    if (a.payment_status === 'refunded') {
      return (
        <span className="badge" style={{ background: 'rgba(59,130,246,0.12)', color: '#2563eb' }}>
          100% Refunded (৳{a.refund_amount})
        </span>
      );
    }
    if (a.payment_status === 'partial_refund') {
      return <span className="badge badge-medium">50% Refunded (৳{a.refund_amount})</span>;
    }
    if (a.status === 'cancelled') {
      return <span className="badge">Unpaid · Cancelled</span>;
    }
    if (a.doctor_verification_tier === 'directory_unclaimed' && a.status === 'pending') {
      return (
        <span className="badge badge-teal">
          Awaiting Clinic Confirmation · ৳0 Due Yet
        </span>
      );
    }
    return <span className="badge badge-medium">Unpaid · ৳{a.fee_amount || a.consultation_fee}</span>;
  };

  return (
    <Layout activePage="appointments">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1>Doctor Consultations &amp; Appointments</h1>
          <p>Schedule visits, settle fees, reschedule open slots, or review refunds &amp; SOAP notes</p>
        </div>
        <Link href="/doctors" className="btn-primary">
          + Book New Appointment
        </Link>
      </div>

      {/* KPI Strip */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">UPCOMING VISITS</div>
          <div className="stat-value text-teal">{upcomingCount}</div>
          <div className="stat-desc">Pending, confirmed, or rescheduled</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">OPEN FEE PAYMENTS</div>
          <div className="stat-value text-amber">{pendingPayList.length}</div>
          <div className="stat-desc">৳{pendingPayTotal.toLocaleString()} BDT ready to settle</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">COMPLETED VISITS</div>
          <div className="stat-value text-green">{completedCount}</div>
          <div className="stat-desc">Concluded consultations</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">TOTAL REFUNDED</div>
          <div className="stat-value" style={{ color: '#2563eb' }}>৳{refundedTotal.toLocaleString()}</div>
          <div className="stat-desc">Returned via tiered refund policy</div>
        </div>
      </div>

      {banner.text && (
        <div className={`alert ${banner.type === 'success' ? 'alert-success' : 'alert-info'} mb-24`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{banner.text}</span>
          <button style={{ background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setBanner({ type: '', text: '' })}>✕</button>
        </div>
      )}

      {/* Filter tabs */}
      <div style={{ display: 'flex', gap: '10px', marginBottom: '20px', flexWrap: 'wrap' }}>
        {[
          { key: 'all', label: `All (${appointments.length})` },
          { key: 'upcoming', label: `Upcoming (${upcomingCount})` },
          { key: 'completed', label: `Completed (${completedCount})` },
          { key: 'cancelled', label: `Cancelled (${appointments.filter((a) => ['cancelled', 'no_show'].includes(a.status)).length})` },
        ].map((tab) => (
          <button
            key={tab.key}
            className={filter === tab.key ? 'btn-primary' : 'btn-ghost'}
            style={{ padding: '8px 14px', fontSize: '13px', border: '1px solid var(--border)' }}
            onClick={() => setFilter(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="card">
        {loading ? (
          <p className="text-muted" style={{ textAlign: 'center', padding: '24px' }}>Loading appointments...</p>
        ) : filteredAppointments.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px' }}>
            <p className="text-muted">No appointments in this category.</p>
            <Link href="/doctors" className="btn-primary" style={{ marginTop: '12px', display: 'inline-block' }}>
              Find a doctor and book an appointment
            </Link>
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Date &amp; Slot</th>
                <th>Doctor &amp; Chamber</th>
                <th>Fee &amp; Payment</th>
                <th>Status</th>
                <th>Notes / Outcome</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredAppointments.map((a) => (
                <tr key={a.id}>
                  <td>
                    <strong>{fmtDate(a.appointment_date)}</strong>
                    <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                      {fmtTime(a.appointment_date)} · {a.duration_mins || 30}m
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--teal)', marginTop: '2px' }}>
                      {a.consultation_type === 'telemedicine' ? '💻 Telemedicine' : '🏥 In-Person'}
                    </div>
                    {a.rescheduled_from && (
                      <div style={{ fontSize: '11px', color: 'var(--amber)', marginTop: '2px' }}>
                        ↺ From {fmtDate(a.rescheduled_from)} {fmtTime(a.rescheduled_from)}
                      </div>
                    )}
                  </td>
                  <td>
                    <Link href={`/doctors/${a.doctor_id}`} style={{ color: 'var(--teal)', textDecoration: 'none' }}>
                      <strong>{a.doctor_name}</strong>
                    </Link>
                    <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{a.specialization}</div>
                    <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>
                      {a.hospital} {a.location ? `(${a.location})` : ''}
                    </div>
                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '4px' }}>
                      {a.family_member_name && (
                        <span className="badge badge-teal" style={{ fontSize: '10.5px' }}>
                          For: {a.family_member_name}
                        </span>
                      )}
                      {a.triage_report_condition && (
                        <span className="badge badge-amber" style={{ fontSize: '10.5px' }}>
                          Triage: {a.triage_report_condition}
                        </span>
                      )}
                    </div>
                  </td>
                  <td>
                    {renderPaymentBadge(a)}
                    {a.invoice_id && (
                      <div style={{ fontSize: '11px', color: 'var(--ink-muted)', marginTop: '4px' }}>
                        <code>{a.invoice_id}</code>
                      </div>
                    )}
                  </td>
                  <td>
                    <span className={`status-pill status-${a.status}`}>{a.status.replace('_', ' ')}</span>
                    {a.status === 'cancelled' && a.cancelled_by && (
                      <div style={{ fontSize: '11px', color: 'var(--ink-muted)', marginTop: '4px' }}>
                        by {a.cancelled_by}
                      </div>
                    )}
                  </td>
                  <td style={{ maxWidth: '240px', fontSize: '12px', color: 'var(--ink-muted)' }}>
                    <div>{a.notes || '—'}</div>
                    {a.clinical_notes && (
                      <div style={{ marginTop: '6px', color: 'var(--teal)', fontWeight: 500 }}>
                        📋 SOAP notes recorded
                      </div>
                    )}
                    {a.cancellation_reason && (
                      <div style={{ marginTop: '4px', color: 'var(--red-urgent)' }}>
                        Reason: {a.cancellation_reason}
                      </div>
                    )}
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {a.can_pay && (
                        <button
                          onClick={() => {
                            setPayTarget(a);
                            setPaymentMethod('bKash');
                            setModalError('');
                          }}
                          className="btn-primary"
                          style={{ padding: '4px 10px', fontSize: '12px' }}
                        >
                          Pay Fee
                        </button>
                      )}
                      {a.can_reschedule && (
                        <button
                          onClick={() => openRescheduleModal(a)}
                          className="btn-ghost"
                          style={{ padding: '4px 10px', fontSize: '12px', border: '1px solid var(--border)' }}
                        >
                          Reschedule
                        </button>
                      )}
                      {a.can_cancel && (
                        <button
                          onClick={() => {
                            setCancelTarget(a);
                            setCancelReason('');
                            setModalError('');
                          }}
                          className="btn-ghost"
                          style={{ padding: '4px 10px', fontSize: '12px', color: 'var(--red-urgent)', border: '1px solid var(--border)' }}
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        onClick={() => setHistoryTarget(a)}
                        className="btn-ghost"
                        style={{ padding: '4px 10px', fontSize: '12px', border: '1px solid var(--border)' }}
                      >
                        History
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pay Consultation Fee Modal */}
      {payTarget && (
        <div className="modal-backdrop show" onClick={() => setPayTarget(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Pay Consultation Fee</h3>
              <button className="modal-close" onClick={() => setPayTarget(null)}>✕</button>
            </div>
            <form onSubmit={handlePaySubmit}>
              <div className="modal-body">
                <div style={{ background: 'var(--teal-light)', padding: '12px 14px', borderRadius: '8px', marginBottom: '14px', fontSize: '13px' }}>
                  <strong>{payTarget.doctor_name}</strong> ({payTarget.specialization})<br />
                  Date: {fmtDate(payTarget.appointment_date)} at {fmtTime(payTarget.appointment_date)}<br />
                  Amount Due: <strong>৳{payTarget.fee_amount || payTarget.consultation_fee} BDT</strong>
                </div>
                {modalError && <div className="form-error show mb-16">{modalError}</div>}
                <div className="form-group">
                  <label>Select Payment Gateway</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
                    {PAYMENT_METHODS.map((pm) => (
                      <button
                        key={pm}
                        type="button"
                        onClick={() => setPaymentMethod(pm)}
                        className={paymentMethod === pm ? 'btn-primary' : 'btn-ghost'}
                        style={{ padding: '10px', fontSize: '13px', border: '1px solid var(--border)' }}
                      >
                        {pm}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn-ghost" onClick={() => setPayTarget(null)}>Close</button>
                <button type="submit" className="btn-primary" disabled={actionBusy}>
                  {actionBusy ? 'Processing...' : `Pay ৳${payTarget.fee_amount || payTarget.consultation_fee} via ${paymentMethod}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reschedule Modal */}
      {reschedTarget && (
        <div className="modal-backdrop show" onClick={() => setReschedTarget(null)}>
          <div className="modal-box" style={{ maxWidth: '540px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Reschedule Appointment #{reschedTarget.id}</h3>
              <button className="modal-close" onClick={() => setReschedTarget(null)}>✕</button>
            </div>
            <form onSubmit={handleRescheduleSubmit}>
              <div className="modal-body">
                <div style={{ background: 'var(--cream-dark)', padding: '10px 14px', borderRadius: '8px', fontSize: '13px', marginBottom: '14px' }}>
                  <strong>{reschedTarget.doctor_name}</strong> · Currently {fmtDate(reschedTarget.appointment_date)} {fmtTime(reschedTarget.appointment_date)}<br />
                  <span style={{ color: 'var(--ink-muted)' }}>
                    Reschedules remaining: <strong>{reschedTarget.reschedules_remaining} of {reschedTarget.max_patient_reschedules || 2}</strong>
                    {reschedTarget.payment_status === 'paid' ? ' · Paid fee transfers automatically' : ''}
                  </span>
                </div>
                {modalError && <div className="form-error show mb-16">{modalError}</div>}

                {slotInfo?.has_structured_schedule ? (
                  <>
                    <div className="form-group">
                      <label>New Chamber Date</label>
                      <input
                        type="date"
                        min={todayIso()}
                        value={reschedDateOnly}
                        onChange={(e) => {
                          setReschedDateOnly(e.target.value);
                          setReschedSlot('');
                          fetchSlots(reschedTarget.doctor_id, e.target.value, reschedTarget.id, false);
                        }}
                        style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid var(--border)', marginBottom: '8px' }}
                      />
                      {Array.isArray(slotInfo.next_available_dates) && slotInfo.next_available_dates.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                          {slotInfo.next_available_dates.map((dItem) => (
                            <button
                              key={dItem.date}
                              type="button"
                              onClick={() => {
                                setReschedDateOnly(dItem.date);
                                setReschedSlot('');
                                fetchSlots(reschedTarget.doctor_id, dItem.date, reschedTarget.id, false);
                              }}
                              className={reschedDateOnly === dItem.date ? 'btn-primary' : 'btn-ghost'}
                              style={{ padding: '4px 10px', fontSize: '12px', border: '1px solid var(--border)' }}
                            >
                              {dItem.label} ({dItem.open_slots})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="form-group">
                      <label>Available Slots ({slotInfo.day_name || reschedDateOnly})</label>
                      {slotsLoading ? (
                        <p className="text-muted" style={{ fontSize: '13px' }}>Loading open slots...</p>
                      ) : slotInfo.slots && slotInfo.slots.length > 0 ? (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                          {slotInfo.slots.map((s) => (
                            <button
                              key={s.datetime}
                              type="button"
                              disabled={!s.available}
                              onClick={() => setReschedSlot(s.datetime)}
                              className={reschedSlot === s.datetime ? 'btn-primary' : 'btn-ghost'}
                              style={{
                                padding: '8px 6px',
                                fontSize: '12px',
                                border: '1px solid var(--border)',
                                opacity: s.available ? 1 : 0.45,
                                textDecoration: s.reason === 'booked' ? 'line-through' : 'none',
                              }}
                            >
                              {s.label}{s.reason === 'booked' ? ' (Booked)' : s.reason === 'past' ? ' (Past)' : ''}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="text-muted" style={{ fontSize: '13px' }}>No chamber hours on this weekday. Select an available date above.</p>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="form-group">
                    <label>New Date &amp; Time</label>
                    <input
                      type="datetime-local"
                      value={reschedSlot}
                      onChange={(e) => setReschedSlot(e.target.value)}
                      required
                      style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)' }}
                    />
                  </div>
                )}

                <div className="form-group">
                  <label>Reason for Rescheduling (optional)</label>
                  <input
                    type="text"
                    value={reschedReason}
                    onChange={(e) => setReschedReason(e.target.value)}
                    placeholder="e.g. Office conflict, travel..."
                    style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid var(--border)' }}
                  />
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn-ghost" onClick={() => setReschedTarget(null)}>Keep Current Slot</button>
                <button type="submit" className="btn-primary" disabled={actionBusy || !reschedSlot}>
                  {actionBusy ? 'Updating...' : 'Confirm Reschedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cancel & Refund Modal */}
      {cancelTarget && (
        <div className="modal-backdrop show" onClick={() => setCancelTarget(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Cancel Appointment &amp; Refund Preview</h3>
              <button className="modal-close" onClick={() => setCancelTarget(null)}>✕</button>
            </div>
            <form onSubmit={handleCancelSubmit}>
              <div className="modal-body">
                <p style={{ marginTop: 0, fontSize: '14px' }}>
                  Cancelling visit with <strong>{cancelTarget.doctor_name}</strong> on{' '}
                  <strong>{fmtDate(cancelTarget.appointment_date)} {fmtTime(cancelTarget.appointment_date)}</strong>.
                </p>

                <div style={{
                  padding: '12px 14px',
                  borderRadius: '8px',
                  background: cancelTarget.refund_preview?.eligible ? 'rgba(16, 185, 129, 0.12)' : 'var(--cream-dark)',
                  border: '1px solid var(--border)',
                  marginBottom: '14px',
                  fontSize: '13px',
                }}>
                  <strong>Refund Policy Outcome:</strong> {cancelTarget.refund_preview?.refund_percent || 0}% Refund
                  {Number(cancelTarget.refund_preview?.refund_amount || 0) > 0 && (
                    <span> (<strong>৳{cancelTarget.refund_preview.refund_amount} BDT</strong>)</span>
                  )}
                  <div style={{ color: 'var(--ink-muted)', marginTop: '4px' }}>
                    {cancelTarget.refund_preview?.policy_note}
                  </div>
                </div>

                {modalError && <div className="form-error show mb-16">{modalError}</div>}

                <div className="form-group">
                  <label>Cancellation Reason</label>
                  <textarea
                    rows={3}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Why are you cancelling this consultation?"
                    style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)', font: 'inherit' }}
                  />
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn-ghost" onClick={() => setCancelTarget(null)}>Back</button>
                <button type="submit" className="btn-primary" style={{ background: 'var(--red-urgent)', borderColor: 'var(--red-urgent)' }} disabled={actionBusy}>
                  {actionBusy ? 'Cancelling...' : 'Confirm Cancellation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Appointment Timeline & SOAP History Modal */}
      {historyTarget && (
        <div className="modal-backdrop show" onClick={() => setHistoryTarget(null)}>
          <div className="modal-box" style={{ maxWidth: '580px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Appointment #{historyTarget.id} History &amp; Clinical Notes</h3>
              <button className="modal-close" onClick={() => setHistoryTarget(null)}>✕</button>
            </div>
            <div className="modal-body">
              <div style={{ background: 'var(--cream-dark)', padding: '12px 14px', borderRadius: '8px', fontSize: '13px', marginBottom: '16px' }}>
                <div><strong>Doctor:</strong> {historyTarget.doctor_name} ({historyTarget.specialization})</div>
                <div><strong>Scheduled:</strong> {fmtDate(historyTarget.appointment_date)} at {fmtTime(historyTarget.appointment_date)}</div>
                <div><strong>Invoice:</strong> <code>{historyTarget.invoice_id || 'N/A'}</code> · Payment: {historyTarget.payment_status} {historyTarget.transaction_ref ? `(${historyTarget.transaction_ref})` : ''}</div>
              </div>

              {historyTarget.clinical_notes && (
                <div style={{ marginBottom: '16px' }}>
                  <strong style={{ fontSize: '13px', display: 'block', marginBottom: '6px' }}>Doctor SOAP Notes</strong>
                  <pre style={{ whiteSpace: 'pre-wrap', background: 'var(--teal-light)', padding: '12px', borderRadius: '8px', fontSize: '13px', margin: 0, fontFamily: 'inherit' }}>
                    {historyTarget.clinical_notes}
                  </pre>
                </div>
              )}

              <div>
                <strong style={{ fontSize: '13px', display: 'block', marginBottom: '8px' }}>Lifecycle Timeline</strong>
                {(!historyTarget.events || historyTarget.events.length === 0) ? (
                  <p className="text-muted" style={{ fontSize: '13px' }}>No lifecycle events logged yet.</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {historyTarget.events.map((ev) => (
                      <div key={ev.id} style={{ padding: '8px 12px', borderLeft: '3px solid var(--teal)', background: 'var(--cream-dark)', borderRadius: '4px', fontSize: '13px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                          <strong style={{ textTransform: 'capitalize' }}>{ev.event_type.replace('_', ' ')}</strong>
                          <span style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>
                            {fmtDate(ev.created_at)} {fmtTime(ev.created_at)} · {ev.actor_name || ev.actor_role}
                          </span>
                        </div>
                        {ev.details && <div style={{ color: 'var(--ink-muted)', marginTop: '2px' }}>{ev.details}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
              <button type="button" className="btn-ghost" onClick={() => window.print()}>
                🖨 Print Visit Summary
              </button>
              <button type="button" className="btn-primary" onClick={() => setHistoryTarget(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
