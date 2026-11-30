import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Layout from '../../components/Layout';
import { getUser, getDjangoBase, getAiBase, fmtDate } from '../../lib/api';

export default function DoctorAppointments() {
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [selectedAppt, setSelectedAppt] = useState(null);
  const [clinicalNotes, setClinicalNotes] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [copilotData, setCopilotData] = useState(null);
  const [loadingCopilot, setLoadingCopilot] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const fetchAppointments = () => {
    setLoading(true);
    const user = getUser();
    const uid = user ? user.id : 3;
    let url = `${getDjangoBase()}/doctor/appointments?user_id=${uid}`;
    if (filter !== 'all') url += `&status=${filter}`;

    fetch(url)
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setAppointments(res.appointments || []);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchAppointments();
  }, [filter]);

  const handleUpdateStatus = (id, newStatus) => {
    fetch(`${getDjangoBase()}/doctor/appointments`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status: newStatus })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMessage(`Appointment #${id} marked as ${newStatus}.`);
          fetchAppointments();
          if (selectedAppt && selectedAppt.id === id) {
            setSelectedAppt({ ...selectedAppt, status: newStatus });
          }
        }
      });
  };

  const handleSaveNotes = () => {
    if (!selectedAppt) return;
    setSavingNotes(true);
    fetch(`${getDjangoBase()}/doctor/appointments`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: selectedAppt.id,
        clinical_notes: clinicalNotes
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMessage('Clinical consultation notes saved.');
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
      const [profileRes, vitalsRes, reportsRes] = await Promise.all([
        fetch(`${getDjangoBase()}/profile?user_id=${selectedAppt.patient_id}`).then((r) => r.json()).catch(() => ({})),
        fetch(`${getDjangoBase()}/vitals?user_id=${selectedAppt.patient_id}`).then((r) => r.json()).catch(() => ({})),
        fetch(`${getDjangoBase()}/reports?user_id=${selectedAppt.patient_id}`).then((r) => r.json()).catch(() => ({})),
      ]);
      const prof = profileRes?.profile || {};
      const latestVital = vitalsRes?.vitals?.[0] || {};
      const latestReport = reportsRes?.reports?.[0] || {};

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

  return (
    <Layout activePage="doctor-appointments">
      <div className="page-header">
        <div>
          <h1 className="page-title">Patient Consultations & Schedule</h1>
          <p className="page-subtitle">Manage upcoming appointments, update status, and record clinical SOAP notes</p>
        </div>
      </div>

      {statusMessage && (
        <div className="alert alert-success" style={{ marginBottom: '20px' }}>
          {statusMessage}
          <button style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMessage('')}>✕</button>
        </div>
      )}

      {/* Filter tabs */}
      <div className="filter-bar" style={{ display: 'flex', gap: '10px', marginBottom: '20px' }}>
        {['all', 'pending', 'confirmed', 'completed', 'cancelled'].map((tab) => (
          <button
            key={tab}
            className={`btn-tab ${filter === tab ? 'active' : ''}`}
            onClick={() => setFilter(tab)}
          >
            {tab.charAt(0).toUpperCase() + tab.slice(1)}
          </button>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: selectedAppt ? '1.4fr 1fr' : '1fr', gap: '24px' }}>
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
                    <th>Patient</th>
                    <th>Date & Time</th>
                    <th>Notes / Symptoms</th>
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
                      onClick={() => {
                        setSelectedAppt(a);
                        setClinicalNotes(a.clinical_notes || '');
                      }}
                    >
                      <td>
                        <strong>{a.patient_name}</strong>
                        <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{a.patient_email}</div>
                      </td>
                      <td>
                        {fmtDate(a.appointment_date)}
                        <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                          {new Date(a.appointment_date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </td>
                      <td style={{ maxWidth: '240px' }}>
                        <span title={a.notes}>{a.notes ? (a.notes.length > 50 ? a.notes.substring(0, 50) + '...' : a.notes) : '—'}</span>
                      </td>
                      <td>
                        <span className={`status-pill status-${a.status}`}>{a.status}</span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '6px' }}>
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
                          {a.status === 'confirmed' && (
                            <button
                              className="btn btn-sm btn-green"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleUpdateStatus(a.id, 'completed');
                              }}
                            >
                              Complete
                            </button>
                          )}
                          <button
                            className="btn btn-sm btn-outline"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedAppt(a);
                              setClinicalNotes(a.clinical_notes || '');
                            }}
                          >
                            SOAP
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

        {/* Selected Consultation Detail & SOAP Notes Pane */}
        {selectedAppt && (
          <div className="card soap-card">
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="card-title">Clinical Consultation Details</h3>
              <button className="btn-close" onClick={() => setSelectedAppt(null)}>✕</button>
            </div>
            <div className="card-body">
              <div className="patient-quick-banner" style={{ background: 'var(--cream-dark)', padding: '12px 16px', borderRadius: '8px', marginBottom: '16px' }}>
                <h4 style={{ margin: 0 }}>{selectedAppt.patient_name}</h4>
                <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--ink-muted)' }}>
                  Email: {selectedAppt.patient_email} | Phone: {selectedAppt.patient_phone || 'N/A'}
                </p>
                <div style={{ marginTop: '6px' }}>
                  <span className={`status-pill status-${selectedAppt.status}`}>{selectedAppt.status}</span>
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '16px' }}>
                <label>Patient Chief Complaint / Notes:</label>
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

              <div style={{ display: 'flex', gap: '10px', marginTop: '16px', flexWrap: 'wrap' }}>
                <button
                  className="btn btn-primary"
                  onClick={handleSaveNotes}
                  disabled={savingNotes}
                >
                  {savingNotes ? 'Saving...' : '💾 Save Clinical Notes'}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={handleRunCopilot}
                  disabled={loadingCopilot}
                >
                  {loadingCopilot ? 'Synthesizing...' : '🤖 AI Clinical Co-Pilot'}
                </button>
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
                <div className="copilot-box">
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
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
