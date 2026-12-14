import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Layout from '../../components/Layout';
import { getUser, getDjangoBase, getAiBase, fmtDate, fmtTime, getAuthHeaders } from '../../lib/api';

const WEEKDAYS = [
  { day: 6, label: 'Sunday' },
  { day: 0, label: 'Monday' },
  { day: 1, label: 'Tuesday' },
  { day: 2, label: 'Wednesday' },
  { day: 3, label: 'Thursday' },
  { day: 4, label: 'Friday' },
  { day: 5, label: 'Saturday' },
];

function buildInitialScheduleRows(schedules = [], defaultChamber = '') {
  const byDay = {};
  schedules.forEach((s) => {
    if (!byDay[s.day_of_week]) byDay[s.day_of_week] = s;
  });
  return WEEKDAYS.map(({ day, label }) => {
    const existing = byDay[day];
    return {
      day_of_week: day,
      day_name: label,
      is_active: Boolean(existing),
      start_time: existing ? existing.start_time : '17:00',
      end_time: existing ? existing.end_time : '20:00',
      slot_duration_mins: existing ? existing.slot_duration_mins : 30,
      chamber_name: existing?.chamber_name || defaultChamber || '',
    };
  });
}

export default function DoctorAppointments() {
  const router = useRouter();
  const [pageMode, setPageMode] = useState('agenda'); // 'agenda' | 'schedule'
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [selectedAppt, setSelectedAppt] = useState(null);
  const [detailTab, setDetailTab] = useState('soap'); // 'soap' | 'reports' | 'history'
  const [patientHistory, setPatientHistory] = useState(null);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [clinicalNotes, setClinicalNotes] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [copilotData, setCopilotData] = useState(null);
  const [loadingCopilot, setLoadingCopilot] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  // Doctor Reschedule & Cancel Modal State
  const [reschedAppt, setReschedAppt] = useState(null);
  const [reschedDateOnly, setReschedDateOnly] = useState('');
  const [reschedSlot, setReschedSlot] = useState('');
  const [reschedReason, setReschedReason] = useState('');
  const [reschedSlotInfo, setReschedSlotInfo] = useState(null);
  const [cancelAppt, setCancelAppt] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [modalError, setModalError] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // Doctor Availability Schedule Editor State
  const [doctorMeta, setDoctorMeta] = useState(null);
  const [scheduleRows, setScheduleRows] = useState(() => buildInitialScheduleRows());
  const [consultationFee, setConsultationFee] = useState('1200.00');
  const [loadingSchedule, setLoadingSchedule] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);

  const todayIso = () => new Date().toISOString().slice(0, 10);

  const fetchAppointments = () => {
    setLoading(true);
    const user = getUser();
    const uid = user ? user.id : 4;
    let url = `${getDjangoBase()}/doctor/appointments?user_id=${uid}`;
    if (filter !== 'all') url += `&status=${filter}`;

    fetch(url, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          const list = res.appointments || [];
          setAppointments(list);
          if (selectedAppt) {
            const refreshed = list.find((item) => item.id === selectedAppt.id);
            if (refreshed) setSelectedAppt(refreshed);
          } else if (router.isReady) {
            const qId = router.query.id ? Number(router.query.id) : null;
            const qPatId = router.query.patient_id ? Number(router.query.patient_id) : null;
            const deepMatch = qId
              ? list.find((item) => item.id === qId)
              : qPatId
                ? list.find((item) => item.patient_id === qPatId)
                : null;
            if (deepMatch) {
              setSelectedAppt(deepMatch);
              setClinicalNotes(deepMatch.clinical_notes || '');
            }
          }
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  const fetchDoctorSchedule = () => {
    setLoadingSchedule(true);
    const user = getUser();
    const uid = user ? user.id : 4;
    fetch(`${getDjangoBase()}/doctor/schedule?user_id=${uid}`, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setDoctorMeta(res.doctor || null);
          setConsultationFee(res.doctor?.consultation_fee || res.consultation_fee || '1200.00');
          setScheduleRows(buildInitialScheduleRows(res.schedules || [], res.doctor?.hospital || ''));
        }
      })
      .finally(() => setLoadingSchedule(false));
  };

  const fetchPatientHistory = (patientId) => {
    if (!patientId) return;
    setLoadingHistory(true);
    setPatientHistory(null);
    fetch(`${getDjangoBase()}/doctor/patients/${patientId}/history`, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) setPatientHistory(res);
      })
      .catch(() => {})
      .finally(() => setLoadingHistory(false));
  };

  useEffect(() => {
    fetchAppointments();
  }, [filter, router.isReady]);

  useEffect(() => {
    if (pageMode === 'schedule') {
      fetchDoctorSchedule();
    }
  }, [pageMode]);

  useEffect(() => {
    if (selectedAppt?.patient_id) {
      fetchPatientHistory(selectedAppt.patient_id);
      setCopilotData(null);
    }
  }, [selectedAppt?.id]);

  const handleSelectAppt = (a) => {
    setSelectedAppt(a);
    setClinicalNotes(a.clinical_notes || '');
    setDetailTab('soap');
  };

  const handleUpdateStatus = (id, newStatus) => {
    const user = getUser();
    fetch(`${getDjangoBase()}/doctor/appointments`, {
      method: 'PUT',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id, user_id: user?.id, status: newStatus }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMessage(`Appointment #${id} marked as ${newStatus.replace('_', ' ')}.`);
          fetchAppointments();
          if (selectedAppt && selectedAppt.id === id) {
            setSelectedAppt(res.appointment || { ...selectedAppt, status: newStatus });
          }
        }
      });
  };

  const handleCollectPayment = (appt) => {
    const user = getUser();
    fetch(`${getDjangoBase()}/doctor/appointments`, {
      method: 'PUT',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: appt.id,
        user_id: user?.id,
        action: 'collect_payment',
        payment_method: 'Cash (Chamber Desk)',
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMessage(res.message || `Marked Appointment #${appt.id} as Paid (Chamber Desk).`);
          fetchAppointments();
          if (selectedAppt && selectedAppt.id === appt.id && res.appointment) {
            setSelectedAppt(res.appointment);
          }
        } else {
          setStatusMessage(res.message || 'Unable to collect payment.');
        }
      });
  };

  const handleSaveNotes = () => {
    if (!selectedAppt) return;
    const user = getUser();
    setSavingNotes(true);
    fetch(`${getDjangoBase()}/doctor/appointments`, {
      method: 'PUT',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: selectedAppt.id,
        user_id: user?.id,
        clinical_notes: clinicalNotes,
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMessage('Clinical consultation SOAP notes saved.');
          fetchAppointments();
        }
      })
      .finally(() => setSavingNotes(false));
  };

  const handleRunCopilot = async () => {
    if (!selectedAppt) return;
    setLoadingCopilot(true);
    setCopilotData(null);
    try {
      const prof = patientHistory?.patient || {};
      const latestVital = patientHistory?.vitals?.[0] || {};
      const latestReport = patientHistory?.triage_reports?.[0] || {};

      const aiRes = await fetch(`${getAiBase()}/clinical-copilot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patient_name: selectedAppt.patient_name,
          symptoms: selectedAppt.notes || (latestReport.symptoms_listed || []).join(', ') || 'Consultation follow-up',
          triage_condition: latestReport.possible_condition || '',
          allergies: prof.allergies || '',
          chronic_conditions: prof.chronic_conditions || '',
          vital_signs: latestVital,
        }),
      });
      const data = await aiRes.json();
      if (data?.success) {
        setCopilotData(data);
        if (!clinicalNotes.trim() && data.soap) {
          setClinicalNotes(
            `S: ${data.soap.subjective}\nO: ${data.soap.objective}\nA: ${data.soap.assessment}\nP: ${data.soap.plan}`
          );
        }
      }
    } catch {
      setStatusMessage('AI Clinical Co-Pilot unavailable right now.');
    } finally {
      setLoadingCopilot(false);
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
      }
    } catch {
      setReschedSlotInfo({ has_structured_schedule: false, slots: [] });
    }
  };

  const openDoctorReschedule = (a) => {
    const startD = a.appointment_date && a.appointment_date.slice(0, 10) >= todayIso()
      ? a.appointment_date.slice(0, 10)
      : todayIso();
    setReschedAppt(a);
    setReschedDateOnly(startD);
    setReschedSlot('');
    setReschedReason('');
    setModalError('');
    setReschedSlotInfo(null);
    fetchReschedSlots(a.doctor_id, startD, a.id, true);
  };

  const submitDoctorReschedule = async (e) => {
    e.preventDefault();
    if (!reschedAppt || !reschedSlot) {
      setModalError('Select an open slot first.');
      return;
    }
    const user = getUser();
    setActionBusy(true);
    setModalError('');
    try {
      const res = await fetch(`${getDjangoBase()}/doctor/appointments`, {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: reschedAppt.id,
          user_id: user?.id,
          action: 'reschedule',
          appointment_date: reschedSlot,
          reason: reschedReason,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setStatusMessage(data.message || `Appointment #${reschedAppt.id} rescheduled.`);
        setReschedAppt(null);
        fetchAppointments();
      } else {
        setModalError(data.message || 'Unable to reschedule.');
      }
    } catch {
      setModalError('Network error while rescheduling.');
    } finally {
      setActionBusy(false);
    }
  };

  const submitDoctorCancel = async (e) => {
    e.preventDefault();
    if (!cancelAppt) return;
    const user = getUser();
    setActionBusy(true);
    setModalError('');
    try {
      const res = await fetch(`${getDjangoBase()}/doctor/appointments`, {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: cancelAppt.id,
          user_id: user?.id,
          action: 'cancel',
          reason: cancelReason,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setStatusMessage(data.message || `Appointment #${cancelAppt.id} cancelled with full refund.`);
        setCancelAppt(null);
        setCancelReason('');
        fetchAppointments();
      } else {
        setModalError(data.message || 'Unable to cancel.');
      }
    } catch {
      setModalError('Network error while cancelling.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveSchedule = async (e) => {
    e.preventDefault();
    const user = getUser();
    setSavingSchedule(true);
    const activeRows = scheduleRows
      .filter((r) => r.is_active)
      .map((r) => ({
        day_of_week: r.day_of_week,
        start_time: r.start_time,
        end_time: r.end_time,
        slot_duration_mins: Number(r.slot_duration_mins || 30),
        chamber_name: r.chamber_name,
        is_active: true,
      }));
    try {
      const res = await fetch(`${getDjangoBase()}/doctor/schedule`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          user_id: user?.id,
          consultation_fee: consultationFee,
          schedules: activeRows,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setStatusMessage(`Saved availability schedule: ${data.availability} (Fee: ৳${data.consultation_fee} BDT).`);
        fetchDoctorSchedule();
      } else {
        setStatusMessage(data.message || 'Failed to update schedule.');
      }
    } catch {
      setStatusMessage('Error saving schedule.');
    } finally {
      setSavingSchedule(false);
    }
  };

  const applyEveningPreset = () => {
    setScheduleRows((prev) =>
      prev.map((row) => ({
        ...row,
        is_active: [6, 0, 1, 2, 3].includes(row.day_of_week),
        start_time: '17:00',
        end_time: '20:00',
        slot_duration_mins: 30,
      }))
    );
  };

  const weeklyStats = scheduleRows.reduce(
    (acc, row) => {
      if (!row.is_active) return acc;
      const [sh, sm] = String(row.start_time || '00:00').split(':').map(Number);
      const [eh, em] = String(row.end_time || '00:00').split(':').map(Number);
      const mins = eh * 60 + em - (sh * 60 + sm);
      const dur = Math.max(10, Number(row.slot_duration_mins || 30));
      const count = mins > 0 ? Math.floor(mins / dur) : 0;
      return { days: acc.days + 1, slots: acc.slots + count };
    },
    { days: 0, slots: 0 }
  );

  return (
    <Layout activePage="doctor-appointments">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 className="page-title">Patient Consultations & Chamber Schedule</h1>
          <p className="page-subtitle">Manage appointments, review patient triage & lab reports, record SOAP notes, and set chamber hours</p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            className={pageMode === 'agenda' ? 'btn-primary' : 'btn-ghost'}
            style={{ padding: '8px 16px', fontSize: '13px', border: '1px solid var(--border)' }}
            onClick={() => setPageMode('agenda')}
          >
            📋 Consultations Agenda
          </button>
          <button
            className={pageMode === 'schedule' ? 'btn-primary' : 'btn-ghost'}
            style={{ padding: '8px 16px', fontSize: '13px', border: '1px solid var(--border)' }}
            onClick={() => setPageMode('schedule')}
          >
            🕒 Chamber Availability &amp; Fee
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="alert alert-success" style={{ marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{statusMessage}</span>
          <button style={{ background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMessage('')}>✕</button>
        </div>
      )}

      {pageMode === 'schedule' ? (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
            <div>
              <h3 style={{ margin: 0 }}>{doctorMeta?.name || 'Doctor'} — Weekly Chamber Hours</h3>
              <p className="text-muted" style={{ margin: '4px 0 0', fontSize: '13px' }}>
                Current Summary: <strong>{doctorMeta?.availability || 'Not configured'}</strong>
              </p>
            </div>
            <button type="button" className="btn btn-outline" onClick={applyEveningPreset}>
              ⚡ Preset: Sun–Thu 5:00 PM – 8:00 PM
            </button>
          </div>

          {loadingSchedule ? (
            <p className="text-muted" style={{ padding: '20px' }}>Loading chamber schedule...</p>
          ) : (
            <form onSubmit={handleSaveSchedule}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '16px', marginBottom: '18px' }}>
                <div className="form-group" style={{ maxWidth: '280px', marginBottom: 0 }}>
                  <label>Consultation Fee (BDT)</label>
                  <input
                    type="number"
                    step="50"
                    min="0"
                    className="form-control"
                    value={consultationFee}
                    onChange={(e) => setConsultationFee(e.target.value)}
                  />
                </div>
                <div className="alert alert-info" style={{ marginBottom: 0, fontSize: '13px' }}>
                  <strong>Weekly Capacity Preview:</strong> {weeklyStats.days} active days · <strong>{weeklyStats.slots} chamber slots / week</strong>
                </div>
              </div>

              <table className="data-table">
                <thead>
                  <tr>
                    <th>Active</th>
                    <th>Day</th>
                    <th>Start Time</th>
                    <th>End Time</th>
                    <th>Slot Length</th>
                    <th>Chamber / Hospital</th>
                  </tr>
                </thead>
                <tbody>
                  {scheduleRows.map((row, idx) => (
                    <tr key={row.day_of_week} style={{ opacity: row.is_active ? 1 : 0.6 }}>
                      <td>
                        <input
                          type="checkbox"
                          checked={row.is_active}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setScheduleRows((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, is_active: checked } : item))
                            );
                          }}
                        />
                      </td>
                      <td><strong>{row.day_name}</strong></td>
                      <td>
                        <input
                          type="time"
                          disabled={!row.is_active}
                          value={row.start_time}
                          onChange={(e) => {
                            const val = e.target.value;
                            setScheduleRows((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, start_time: val } : item))
                            );
                          }}
                          className="form-control"
                        />
                      </td>
                      <td>
                        <input
                          type="time"
                          disabled={!row.is_active}
                          value={row.end_time}
                          onChange={(e) => {
                            const val = e.target.value;
                            setScheduleRows((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, end_time: val } : item))
                            );
                          }}
                          className="form-control"
                        />
                      </td>
                      <td>
                        <select
                          disabled={!row.is_active}
                          value={row.slot_duration_mins}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setScheduleRows((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, slot_duration_mins: val } : item))
                            );
                          }}
                          className="form-control"
                        >
                          {[15, 20, 30, 45, 60].map((m) => (
                            <option key={m} value={m}>{m} mins</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input
                          type="text"
                          disabled={!row.is_active}
                          value={row.chamber_name}
                          onChange={(e) => {
                            const val = e.target.value;
                            setScheduleRows((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, chamber_name: val } : item))
                            );
                          }}
                          className="form-control"
                          placeholder="Hospital / Chamber"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div style={{ marginTop: '18px', display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-primary" disabled={savingSchedule}>
                  {savingSchedule ? 'Saving Schedule...' : '💾 Save Availability & Fee'}
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <>
          {/* Filter tabs */}
          <div className="filter-bar" style={{ display: 'flex', gap: '8px', marginBottom: '20px', flexWrap: 'wrap' }}>
            {['all', 'pending', 'confirmed', 'rescheduled', 'completed', 'cancelled', 'no_show'].map((tab) => (
              <button
                key={tab}
                className={`btn-tab ${filter === tab ? 'active' : ''}`}
                onClick={() => setFilter(tab)}
              >
                {tab.replace('_', ' ').replace(/^\w/, (c) => c.toUpperCase())}
              </button>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: selectedAppt ? '1.3fr 1.1fr' : '1fr', gap: '24px' }}>
            {/* Table of appointments */}
            <div className="card">
              <div className="card-body" style={{ padding: '0' }}>
                {loading ? (
                  <div style={{ padding: '30px', textAlign: 'center' }}>Loading consultations...</div>
                ) : appointments.length === 0 ? (
                  <div className="empty-state">No appointments found matching this filter.</div>
                ) : (
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Patient & Reports</th>
                        <th>Date & Slot</th>
                        <th>Payment</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {appointments.map((a) => (
                        <tr
                          key={a.id}
                          className={selectedAppt?.id === a.id ? 'selected-row' : ''}
                          style={{ cursor: 'pointer' }}
                          onClick={() => handleSelectAppt(a)}
                        >
                          <td>
                            <strong>{a.patient_name}</strong>
                            <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{a.patient_email}</div>
                            <div style={{ fontSize: '11px', color: 'var(--teal)', marginTop: '2px' }}>
                              {a.patient_triage_count || 0} Triage · {a.patient_documents_count || 0} Docs
                              {a.latest_triage_condition ? ` · ${a.latest_triage_condition}` : ''}
                            </div>
                          </td>
                          <td>
                            {fmtDate(a.appointment_date)}
                            <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                              {fmtTime(a.appointment_date)} · {a.consultation_type === 'telemedicine' ? 'Telemed' : 'Chamber'}
                            </div>
                            {a.rescheduled_from && (
                              <div style={{ fontSize: '11px', color: 'var(--amber)' }}>↺ Rescheduled</div>
                            )}
                          </td>
                          <td style={{ fontSize: '12px' }}>
                            <span className={`badge ${a.payment_status === 'paid' ? 'badge-low' : a.payment_status === 'refunded' ? 'badge-medium' : ''}`}>
                              {a.payment_status.replace('_', ' ')} · ৳{a.fee_amount}
                            </span>
                          </td>
                          <td>
                            <span className={`status-pill status-${a.status}`}>{a.status.replace('_', ' ')}</span>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                              {a.status === 'pending' && (
                                <button
                                  className="btn btn-sm btn-primary"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleUpdateStatus(a.id, 'confirmed');
                                  }}
                                >
                                  Confirm
                                </button>
                              )}
                              {(a.status === 'confirmed' || a.status === 'rescheduled') && (
                                <>
                                  {a.payment_status !== 'paid' && (
                                    <button
                                      className="btn btn-sm btn-primary"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleCollectPayment(a);
                                      }}
                                    >
                                      Collect Fee
                                    </button>
                                  )}
                                  <button
                                    className="btn btn-sm btn-green"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleUpdateStatus(a.id, 'completed');
                                    }}
                                  >
                                    Complete
                                  </button>
                                  <button
                                    className="btn btn-sm btn-outline"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleUpdateStatus(a.id, 'no_show');
                                    }}
                                  >
                                    No Show
                                  </button>
                                </>
                              )}
                              {['pending', 'confirmed', 'rescheduled'].includes(a.status) && (
                                <>
                                  <button
                                    className="btn btn-sm btn-outline"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openDoctorReschedule(a);
                                    }}
                                  >
                                    Reschedule
                                  </button>
                                  <button
                                    className="btn btn-sm btn-outline"
                                    style={{ color: 'var(--red-urgent)' }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setCancelAppt(a);
                                      setCancelReason('');
                                      setModalError('');
                                    }}
                                  >
                                    Cancel
                                  </button>
                                </>
                              )}
                              <button
                                className="btn btn-sm btn-outline"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectAppt(a);
                                }}
                              >
                                Chart & Reports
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

            {/* Selected Consultation Detail, Patient Reports & Longitudinal History Pane */}
            {selectedAppt && (
              <div className="card soap-card">
                <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3 className="card-title">Patient Dossier & Consultation</h3>
                  <button className="btn-close" onClick={() => setSelectedAppt(null)}>✕</button>
                </div>
                <div className="card-body">
                  <div className="patient-quick-banner" style={{ background: 'var(--cream-dark)', padding: '12px 16px', borderRadius: '8px', marginBottom: '14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <h4 style={{ margin: 0 }}>{selectedAppt.patient_name}</h4>
                      <span className={`status-pill status-${selectedAppt.status}`}>{selectedAppt.status}</span>
                    </div>
                    <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--ink-muted)' }}>
                      {selectedAppt.patient_email} · {selectedAppt.patient_phone || 'N/A'}
                      {selectedAppt.family_member_name ? ` · Dependent: ${selectedAppt.family_member_name}` : ''}
                    </p>
                    {selectedAppt.triage_report_condition && (
                      <div style={{ marginTop: '6px' }}>
                        <span className={`urgency-tag tag-${selectedAppt.triage_report_urgency || 'medium'}`}>
                          Linked Triage: {selectedAppt.triage_report_condition} ({String(selectedAppt.triage_report_urgency || 'medium').toUpperCase()})
                        </span>
                      </div>
                    )}
                    {patientHistory?.patient && (
                      <div style={{ marginTop: '6px', fontSize: '12px' }}>
                        <strong>Blood:</strong> {patientHistory.patient.blood_group} ·{' '}
                        <strong style={{ color: 'var(--red-urgent)' }}>Allergies:</strong> {patientHistory.patient.allergies} ·{' '}
                        <strong>Chronic:</strong> {patientHistory.patient.chronic_conditions}
                      </div>
                    )}
                    {patientHistory?.adherence_summary && (
                      <div style={{ marginTop: '6px', fontSize: '12px', color: 'var(--teal)', fontWeight: 600 }}>
                        💊 7-Day Adherence: {patientHistory.adherence_summary.compliance_percentage}% ({patientHistory.adherence_summary.doses_taken}/{patientHistory.adherence_summary.total_doses} doses · {patientHistory.adherence_summary.streak_days}d streak)
                        {patientHistory.billing_summary && (
                          <span style={{ color: 'var(--ink-muted)', fontWeight: 500 }}>
                            {' '}· Paid ৳{patientHistory.billing_summary.total_paid} / Pending ৳{patientHistory.billing_summary.total_pending}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Detail Tabs */}
                  <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={`btn-tab ${detailTab === 'soap' ? 'active' : ''}`}
                      onClick={() => setDetailTab('soap')}
                    >
                      SOAP & Timeline
                    </button>
                    <button
                      type="button"
                      className={`btn-tab ${detailTab === 'reports' ? 'active' : ''}`}
                      onClick={() => setDetailTab('reports')}
                    >
                      Patient Reports ({(patientHistory?.triage_reports?.length || 0) + (patientHistory?.documents?.length || 0)})
                    </button>
                    <button
                      type="button"
                      className={`btn-tab ${detailTab === 'history' ? 'active' : ''}`}
                      onClick={() => setDetailTab('history')}
                    >
                      Medical History ({patientHistory?.appointments?.length || 0})
                    </button>
                  </div>

                  {detailTab === 'soap' && (
                    <>
                      <div className="form-group" style={{ marginBottom: '14px' }}>
                        <label>Patient Chief Complaint / Visit Notes:</label>
                        <div style={{ background: '#fff', border: '1px solid var(--border)', padding: '10px', borderRadius: '6px', fontSize: '14px' }}>
                          {selectedAppt.notes || 'No preliminary notes provided.'}
                        </div>
                      </div>

                      <div className="form-group">
                        <label>Doctor SOAP Consultation Notes:</label>
                        <small style={{ display: 'block', color: 'var(--ink-muted)', marginBottom: '6px' }}>
                          S (Subjective) • O (Objective) • A (Assessment) • P (Plan)
                        </small>
                        <textarea
                          rows="6"
                          className="form-control"
                          placeholder="Record your clinical impression, vital findings, diagnostic reasoning, and counseling advice..."
                          value={clinicalNotes}
                          onChange={(e) => setClinicalNotes(e.target.value)}
                        />
                      </div>

                      <div style={{ display: 'flex', gap: '10px', marginTop: '14px', flexWrap: 'wrap' }}>
                        <button className="btn btn-primary" onClick={handleSaveNotes} disabled={savingNotes}>
                          {savingNotes ? 'Saving...' : '💾 Save Clinical Notes'}
                        </button>
                        <button type="button" className="btn btn-outline" onClick={handleRunCopilot} disabled={loadingCopilot}>
                          {loadingCopilot ? 'Synthesizing...' : '🤖 AI Clinical Co-Pilot'}
                        </button>
                        <Link
                          href={`/doctor/reports?patient_id=${selectedAppt.patient_id}&appointment_id=${selectedAppt.id}`}
                          className="btn btn-outline"
                        >
                          📋 Generate Report
                        </Link>
                        <Link
                          href={`/doctor/prescriptions?patient_id=${selectedAppt.patient_id}&appointment_id=${selectedAppt.id}`}
                          className="btn btn-outline"
                        >
                          📝 Issue E-Prescription
                        </Link>
                        <Link
                          href={`/doctor/lab-orders?patient_id=${selectedAppt.patient_id}`}
                          className="btn btn-outline"
                        >
                          🧪 Order Lab Test
                        </Link>
                      </div>

                      {copilotData && (
                        <div className="copilot-box" style={{ marginTop: '14px' }}>
                          <strong style={{ color: 'var(--teal)' }}>🤖 Clinical Co-Pilot Briefing</strong>
                          {copilotData.red_flags?.length > 0 && (
                            <div style={{ marginTop: '8px', color: 'var(--red-urgent)', fontWeight: 600 }}>
                              🚨 Red Flags: {copilotData.red_flags.join(' • ')}
                            </div>
                          )}
                          {copilotData.drug_interaction_warnings?.length > 0 && (
                            <div style={{ marginTop: '6px', color: 'var(--amber)', fontWeight: 600 }}>
                              ⚠️ Drug Warnings: {copilotData.drug_interaction_warnings.join(' • ')}
                            </div>
                          )}
                          {copilotData.recommended_investigations?.length > 0 && (
                            <div style={{ marginTop: '6px', color: 'var(--ink)' }}>
                              <strong>Suggested Labs:</strong> {copilotData.recommended_investigations.join(', ')}
                            </div>
                          )}
                        </div>
                      )}

                      {selectedAppt.events?.length > 0 && (
                        <div style={{ marginTop: '18px' }}>
                          <strong style={{ fontSize: '13px', display: 'block', marginBottom: '8px' }}>Appointment Activity Timeline</strong>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            {selectedAppt.events.map((ev) => (
                              <div key={ev.id} style={{ padding: '6px 10px', borderLeft: '3px solid var(--teal)', background: 'var(--cream-dark)', fontSize: '12px' }}>
                                <strong>{ev.event_type.replace('_', ' ')}</strong> · {fmtDate(ev.created_at)} {fmtTime(ev.created_at)} ({ev.actor_name || ev.actor_role})
                                {ev.details && <div style={{ color: 'var(--ink-muted)' }}>{ev.details}</div>}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {detailTab === 'reports' && (
                    loadingHistory ? (
                      <p className="text-muted">Loading patient triage reports & uploaded documents...</p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxHeight: '540px', overflowY: 'auto' }}>
                        <div>
                          <strong style={{ fontSize: '13px', display: 'block', marginBottom: '8px' }}>
                            AI Triage Reports ({patientHistory?.triage_reports?.length || 0})
                          </strong>
                          {(!patientHistory?.triage_reports || patientHistory.triage_reports.length === 0) ? (
                            <p className="text-muted" style={{ fontSize: '13px' }}>No AI triage reports recorded for this patient.</p>
                          ) : (
                            patientHistory.triage_reports.map((rep) => (
                              <div key={rep.id} style={{ padding: '12px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '10px', fontSize: '13px' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                                  <strong>{rep.possible_condition}</strong>
                                  <span className={`urgency-tag tag-${rep.urgency}`}>{rep.urgency?.toUpperCase()}</span>
                                </div>
                                <div style={{ fontSize: '11px', color: 'var(--ink-muted)', marginTop: '2px' }}>
                                  {fmtDate(rep.created_at)} · Specialist: {rep.recommended_specialist || 'General'}
                                </div>
                                {rep.symptoms_listed?.length > 0 && (
                                  <div style={{ marginTop: '6px' }}>
                                    <strong>Symptoms:</strong> {rep.symptoms_listed.join(', ')}
                                  </div>
                                )}
                                {rep.reasoning && (
                                  <div style={{ marginTop: '6px', color: 'var(--ink-muted)' }}>{rep.reasoning}</div>
                                )}
                                {rep.differential_diagnoses?.length > 0 && (
                                  <div style={{ marginTop: '6px', background: 'var(--cream-dark)', padding: '6px 8px', borderRadius: '6px', fontSize: '12px' }}>
                                    <strong>Differential:</strong>{' '}
                                    {rep.differential_diagnoses.map((dx) => `${dx.condition} (${Math.round((dx.confidence || 0) * 100)}%)`).join(' · ')}
                                  </div>
                                )}
                              </div>
                            ))
                          )}
                        </div>

                        <div>
                          <strong style={{ fontSize: '13px', display: 'block', marginBottom: '8px' }}>
                            Uploaded Medical Documents & Scans ({patientHistory?.documents?.length || 0})
                          </strong>
                          {(!patientHistory?.documents || patientHistory.documents.length === 0) ? (
                            <p className="text-muted" style={{ fontSize: '13px' }}>No uploaded documents yet.</p>
                          ) : (
                            patientHistory.documents.map((doc) => (
                              <div key={doc.id} style={{ padding: '10px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '8px', fontSize: '13px' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <strong>📄 {doc.original_name}</strong>
                                  <span className="badge">{doc.document_type}</span>
                                </div>
                                <div style={{ fontSize: '11px', color: 'var(--ink-muted)', marginTop: '2px' }}>
                                  Uploaded {fmtDate(doc.uploaded_at)}
                                </div>
                                {doc.ai_analysis?.summary && (
                                  <div style={{ marginTop: '6px', color: 'var(--teal)' }}>
                                    <strong>AI Summary:</strong> {doc.ai_analysis.summary}
                                  </div>
                                )}
                                <div style={{ marginTop: '6px' }}>
                                  <a href={doc.url} target="_blank" rel="noreferrer" className="btn btn-sm btn-outline">
                                    Open File
                                  </a>
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    )
                  )}

                  {detailTab === 'history' && (
                    loadingHistory ? (
                      <p className="text-muted">Loading longitudinal patient history...</p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxHeight: '540px', overflowY: 'auto', fontSize: '13px' }}>
                        <div>
                          <strong style={{ display: 'block', marginBottom: '6px' }}>Past & Upcoming Visits</strong>
                          {(patientHistory?.appointments || []).map((visit) => (
                            <div key={visit.id} style={{ padding: '10px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '8px' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <strong>{fmtDate(visit.appointment_date)} · {visit.doctor_name}</strong>
                                <span className={`status-pill status-${visit.status}`}>{visit.status}</span>
                              </div>
                              {visit.notes && <div style={{ color: 'var(--ink-muted)', marginTop: '4px' }}>Complaint: {visit.notes}</div>}
                              {visit.clinical_notes && (
                                <pre style={{ whiteSpace: 'pre-wrap', background: 'var(--teal-light)', padding: '8px', borderRadius: '6px', marginTop: '6px', fontFamily: 'inherit', fontSize: '12px' }}>
                                  {visit.clinical_notes}
                                </pre>
                              )}
                            </div>
                          ))}
                        </div>

                        <div>
                          <strong style={{ display: 'block', marginBottom: '6px' }}>Lab Orders & Results ({patientHistory?.lab_orders?.length || 0})</strong>
                          {(patientHistory?.lab_orders || []).map((lo) => (
                            <div key={lo.id} style={{ padding: '8px 10px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '6px' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <strong>{lo.test_name}</strong>
                                <span className={`badge ${lo.abnormal_flag ? 'badge-high' : 'badge-low'}`}>
                                  {lo.abnormal_flag ? 'ABNORMAL' : lo.status}
                                </span>
                              </div>
                              {lo.results_summary && <div style={{ marginTop: '4px', color: 'var(--ink-muted)' }}>{lo.results_summary}</div>}
                            </div>
                          ))}
                        </div>

                        <div>
                          <strong style={{ display: 'block', marginBottom: '6px' }}>Prescriptions ({patientHistory?.prescriptions?.length || 0})</strong>
                          {(patientHistory?.prescriptions || []).map((rx) => (
                            <div key={rx.id} style={{ padding: '8px 10px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '6px' }}>
                              <strong>{rx.prescription_code}</strong> — {rx.diagnosis} ({rx.doctor_name})
                              <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginTop: '4px' }}>
                                {(rx.medications || []).map((m) => `${m.name} ${m.dosage}`).join(' · ')}
                              </div>
                            </div>
                          ))}
                        </div>

                        <div>
                          <strong style={{ display: 'block', marginBottom: '6px' }}>Recent Vitals</strong>
                          {(patientHistory?.vitals || []).length === 0 ? (
                            <p className="text-muted" style={{ fontSize: '12px' }}>No vitals recorded.</p>
                          ) : (patientHistory?.vitals || []).slice(0, 5).map((v) => (
                            <div key={v.id} style={{ padding: '6px 10px', background: 'var(--cream-dark)', borderRadius: '6px', marginBottom: '4px', fontSize: '12px' }}>
                              {fmtDate(v.recorded_at)}: BP {v.systolic || '—'}/{v.diastolic || '—'} mmHg · Glucose {v.blood_glucose ?? '—'} · HR {v.heart_rate ?? '—'} bpm
                            </div>
                          ))}
                        </div>

                        {patientHistory?.billing_summary && (
                          <div>
                            <strong style={{ display: 'block', marginBottom: '6px' }}>Consultation Billing Summary</strong>
                            <div style={{ padding: '8px 10px', background: 'var(--cream)', borderRadius: '6px', border: '1px solid var(--border)', fontSize: '12px' }}>
                              Paid: <strong>৳{patientHistory.billing_summary.total_paid}</strong> · Pending: <strong>৳{patientHistory.billing_summary.total_pending}</strong> · Refunded: <strong>৳{patientHistory.billing_summary.total_refunded}</strong>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Doctor Reschedule Modal */}
      {reschedAppt && (
        <div className="modal-backdrop show" onClick={() => setReschedAppt(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Reschedule Patient Appointment #{reschedAppt.id}</h3>
              <button className="modal-close" onClick={() => setReschedAppt(null)}>✕</button>
            </div>
            <form onSubmit={submitDoctorReschedule}>
              <div className="modal-body">
                <p style={{ marginTop: 0, fontSize: '13px' }}>
                  Patient: <strong>{reschedAppt.patient_name}</strong> · Current: {fmtDate(reschedAppt.appointment_date)} {fmtTime(reschedAppt.appointment_date)}
                </p>
                {modalError && <div className="form-error show mb-16">{modalError}</div>}
                {reschedSlotInfo?.has_structured_schedule ? (
                  <>
                    <div className="form-group">
                      <label>New Date</label>
                      <input
                        type="date"
                        min={todayIso()}
                        value={reschedDateOnly}
                        onChange={(e) => {
                          setReschedDateOnly(e.target.value);
                          setReschedSlot('');
                          fetchReschedSlots(reschedAppt.doctor_id, e.target.value, reschedAppt.id, false);
                        }}
                        className="form-control"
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
                    <label>New Date & Time</label>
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
                  <label>Clinic Note / Reason</label>
                  <input
                    type="text"
                    className="form-control"
                    value={reschedReason}
                    onChange={(e) => setReschedReason(e.target.value)}
                    placeholder="e.g. Emergency surgery overlap"
                  />
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn-ghost" onClick={() => setReschedAppt(null)}>Close</button>
                <button type="submit" className="btn-primary" disabled={actionBusy || !reschedSlot}>
                  {actionBusy ? 'Saving...' : 'Confirm Reschedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Doctor Cancel (100% Refund) Modal */}
      {cancelAppt && (
        <div className="modal-backdrop show" onClick={() => setCancelAppt(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Cancel Consultation #{cancelAppt.id}</h3>
              <button className="modal-close" onClick={() => setCancelAppt(null)}>✕</button>
            </div>
            <form onSubmit={submitDoctorCancel}>
              <div className="modal-body">
                <p style={{ marginTop: 0, fontSize: '13px' }}>
                  Cancelling consultation for <strong>{cancelAppt.patient_name}</strong>.
                  {cancelAppt.payment_status === 'paid' && (
                    <span> Because cancellation is initiated by the doctor/clinic, <strong>100% (৳{cancelAppt.fee_amount} BDT)</strong> will automatically be refunded.</span>
                  )}
                </p>
                {modalError && <div className="form-error show mb-16">{modalError}</div>}
                <div className="form-group">
                  <label>Cancellation Reason</label>
                  <textarea
                    rows={3}
                    className="form-control"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Notify patient why this visit is being cancelled..."
                  />
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn-ghost" onClick={() => setCancelAppt(null)}>Back</button>
                <button type="submit" className="btn-primary" style={{ background: 'var(--red-urgent)', borderColor: 'var(--red-urgent)' }} disabled={actionBusy}>
                  {actionBusy ? 'Cancelling...' : 'Cancel & Trigger Refund'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </Layout>
  );
}
