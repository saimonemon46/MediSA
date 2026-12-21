import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Layout from '../components/Layout';
import { getUser, fmtDate, getDjangoBase, getActiveProfile, getFamilyQueryParam, getAuthHeaders, openSoftcopyPdf } from '../lib/api';

const TABS = [
  { key: 'schedule', label: '💊 Medication Schedule' },
  { key: 'tracker', label: '✅ Daily Pill Tracker' },
  { key: 'prescriptions', label: '☤ Digital E-Prescriptions' },
  { key: 'labs', label: '🧪 Diagnostic Lab Results' },
];

export default function MedicationsHub() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState('schedule');
  const [medications, setMedications] = useState([]);
  const [adherenceData, setAdherenceData] = useState(null);
  const [prescriptions, setPrescriptions] = useState([]);
  const [labOrders, setLabOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState('');
  const [selectedRx, setSelectedRx] = useState(null);

  const [showAddModal, setShowAddModal] = useState(false);
  const [newMed, setNewMed] = useState({
    medicine_name: '',
    dosage: '',
    frequency: 'once_daily',
    start_date: new Date().toISOString().split('T')[0],
    end_date: '',
    instructions: '',
  });

  useEffect(() => {
    if (!router.isReady) return;
    const t = String(router.query.tab || '').toLowerCase();
    if (['schedule', 'tracker', 'prescriptions', 'labs'].includes(t)) {
      setActiveTab(t);
    }
  }, [router.isReady, router.query.tab]);

  const loadAll = () => {
    const u = getUser();
    if (!u) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const famQ = getFamilyQueryParam('&');
    const headers = getAuthHeaders();

    Promise.all([
      fetch(`${getDjangoBase()}/medications?user_id=${u.id}${famQ}`, { headers }).then((r) => r.json()).catch(() => null),
      fetch(`${getDjangoBase()}/medications/adherence?user_id=${u.id}${famQ}`, { headers }).then((r) => r.json()).catch(() => null),
      fetch(`${getDjangoBase()}/prescriptions?user_id=${u.id}`, { headers }).then((r) => r.json()).catch(() => null),
      fetch(`${getDjangoBase()}/lab-orders?user_id=${u.id}${famQ}`, { headers }).then((r) => r.json()).catch(() => null),
    ])
      .then(([medRes, adhRes, rxRes, labRes]) => {
        if (medRes?.success && Array.isArray(medRes.medications)) {
          setMedications(medRes.medications);
        }
        if (adhRes?.success) {
          setAdherenceData(adhRes);
        }
        if (rxRes?.success && Array.isArray(rxRes.prescriptions)) {
          setPrescriptions(rxRes.prescriptions);
        }
        if (labRes?.success && Array.isArray(labRes.lab_orders)) {
          setLabOrders(labRes.lab_orders);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadAll();
    const onProfileChange = () => loadAll();
    window.addEventListener('medisa:profile-changed', onProfileChange);
    return () => window.removeEventListener('medisa:profile-changed', onProfileChange);
  }, []);

  const switchTab = (key) => {
    setActiveTab(key);
    router.replace(`/medications?tab=${key}`, undefined, { shallow: true });
  };

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    const u = getUser();
    if (!u || !newMed.medicine_name) return;
    const activePid = getActiveProfile();

    try {
      const res = await fetch(`${getDjangoBase()}/medications`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          user_id: u.id,
          family_member_id: activePid !== 'self' ? parseInt(activePid, 10) : null,
          ...newMed,
        }),
      });
      if (res.ok) {
        setShowAddModal(false);
        setNewMed({
          medicine_name: '',
          dosage: '',
          frequency: 'once_daily',
          start_date: new Date().toISOString().split('T')[0],
          end_date: '',
          instructions: '',
        });
        setStatusMsg('Medication added to active schedule.');
        loadAll();
      }
    } catch {
      setStatusMsg('Failed to add medication.');
    }
  };

  const handleDeactivate = async (id) => {
    const u = getUser();
    if (!u) return;

    try {
      await fetch(`${getDjangoBase()}/medications`, {
        method: 'DELETE',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id, user_id: u.id }),
      });
      setStatusMsg('Medication removed from active schedule.');
      loadAll();
    } catch {
      setMedications((prev) => prev.filter((m) => m.id !== id));
    }
  };

  const handleToggleTaken = (medId, slot, currentTaken) => {
    const u = getUser();
    if (!u) return;
    fetch(`${getDjangoBase()}/medications/adherence`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        user_id: u.id,
        medication_id: medId,
        slot,
        taken: !currentTaken,
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`Dose updated: ${res.taken ? 'Marked as Taken ✅' : 'Marked as Pending'}`);
          loadAll();
        }
      });
  };

  const formatFreq = (freq) => {
    const map = {
      once_daily: 'Once Daily',
      twice_daily: 'Twice Daily',
      three_times: 'Three Times Daily',
      four_times: 'Four Times Daily',
      every_8h: 'Every 8 Hours',
      every_6h: 'Every 6 Hours',
      as_needed: 'As Needed',
      weekly: 'Weekly',
    };
    return map[freq] || freq || 'Once Daily';
  };

  const compliance = adherenceData?.compliance_percentage ?? 0;
  const streak = adherenceData?.streak_days ?? 0;

  return (
    <Layout activePage="medications">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1>Medications, Digital E-Rx &amp; Lab Results</h1>
          <p>Active dosage schedule, daily adherence tracker, doctor-issued E-prescriptions, and diagnostic lab findings</p>
        </div>
        <div className="header-actions">
          <Link href="/documents" className="btn btn-outline">
            ⬡ Scan Prescription / Lab OCR
          </Link>
          <button onClick={() => setShowAddModal(true)} className="btn btn-primary">
            + Add Medication
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="alert alert-success mb-24" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{statusMsg}</span>
          <button style={{ background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMsg('')}>✕</button>
        </div>
      )}

      {/* Unified Hub Tabs */}
      <div className="hub-tabs" style={{ display: 'flex', gap: '8px', marginBottom: '20px', flexWrap: 'wrap' }}>
        {TABS.map((tItem) => (
          <button
            key={tItem.key}
            type="button"
            className={`btn-tab ${activeTab === tItem.key ? 'active' : ''}`}
            onClick={() => switchTab(tItem.key)}
          >
            {tItem.label}{' '}
            {tItem.key === 'schedule' && `(${medications.length})`}
            {tItem.key === 'prescriptions' && `(${prescriptions.length})`}
            {tItem.key === 'labs' && `(${labOrders.length})`}
          </button>
        ))}
      </div>

      {/* TAB 1: MEDICATION SCHEDULE */}
      {activeTab === 'schedule' && (
        <div className="card">
          {loading ? (
            <p className="text-muted" style={{ textAlign: 'center', padding: '24px' }}>Loading medications...</p>
          ) : medications.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px' }}>
              <p className="text-muted">No active medications scheduled.</p>
              <button onClick={() => setShowAddModal(true)} className="btn-primary" style={{ marginTop: '12px' }}>
                Add a medication
              </button>
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Medicine Name</th>
                  <th>Dosage</th>
                  <th>Frequency</th>
                  <th>Schedule Period</th>
                  <th>Instructions &amp; Route</th>
                  <th>Prescription Source</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {medications.map((m) => (
                  <tr key={m.id}>
                    <td><strong>💊 {m.medicine_name}</strong></td>
                    <td>{m.dosage || '—'}</td>
                    <td>
                      <span className="badge badge-low" style={{ background: 'var(--teal-light)', color: 'var(--teal)' }}>
                        {formatFreq(m.frequency)}
                      </span>
                    </td>
                    <td style={{ fontSize: '13px' }}>
                      {fmtDate(m.start_date)} {m.end_date ? `to ${fmtDate(m.end_date)}` : '(Ongoing)'}
                    </td>
                    <td style={{ fontSize: '13px', color: 'var(--ink-muted)', maxWidth: '240px' }}>
                      {m.instructions || '—'}
                    </td>
                    <td style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                      {m.document_name ? `📄 ${m.document_name}` : 'Self / E-Rx Synced'}
                    </td>
                    <td>
                      <button
                        onClick={() => handleDeactivate(m.id)}
                        className="btn-ghost"
                        style={{ padding: '4px 10px', fontSize: '12px', color: 'var(--red-urgent)' }}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* TAB 2: DAILY PILL TRACKER */}
      {activeTab === 'tracker' && (
        <>
          <div className="card compliance-card" style={{ marginBottom: '24px', background: 'linear-gradient(135deg, #0d6b5e 0%, #1a9080 100%)', color: '#fff' }}>
            <div className="card-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
              <div>
                <span style={{ fontSize: '12px', letterSpacing: '0.5px', textTransform: 'uppercase', opacity: 0.9 }}>
                  7-DAY MEDICATION ADHERENCE SCORE
                </span>
                <h2 style={{ fontSize: '34px', margin: '4px 0 2px', fontWeight: 900, color: '#fff' }}>
                  {compliance}% Compliance
                </h2>
                <p style={{ margin: 0, opacity: 0.9, fontSize: '14px' }}>
                  {compliance >= 80
                    ? 'Consistent intake supports optimal clinical outcomes and is visible to your care team.'
                    : 'Log each dose below to keep your care team updated on adherence.'}
                </p>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.18)', padding: '14px 22px', borderRadius: '14px', textAlign: 'center' }}>
                <span style={{ fontSize: '26px' }}>💊</span>
                <div style={{ fontSize: '13px', fontWeight: 'bold' }}>Streak: {streak} {streak === 1 ? 'Day' : 'Days'}</div>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="card-title">📅 Today&apos;s Prescribed Dose Checklist</h3>
              <span className="badge badge-teal">{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })}</span>
            </div>
            <div className="card-body">
              {loading ? (
                <div style={{ padding: '24px', textAlign: 'center' }}>Loading daily schedule...</div>
              ) : !adherenceData?.today_schedule || adherenceData.today_schedule.length === 0 ? (
                <div className="empty-state">No scheduled doses for today. Add active medications first.</div>
              ) : (
                <div style={{ display: 'grid', gap: '12px' }}>
                  {adherenceData.today_schedule.map((item, idx) => (
                    <div
                      key={idx}
                      className={`pill-check-card ${item.taken ? 'dose-taken' : 'dose-pending'}`}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '16px 20px',
                        borderRadius: '10px',
                        border: '1px solid var(--border)',
                        background: item.taken ? 'var(--green-light)' : '#fff',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                        <div style={{ fontSize: '24px' }}>
                          {item.slot === 'morning' ? '🌅' : item.slot === 'afternoon' ? '☀️' : item.slot === 'evening' ? '🌆' : '🌙'}
                        </div>
                        <div>
                          <div style={{ fontSize: '11px', textTransform: 'uppercase', fontWeight: 800, color: 'var(--ink-muted)' }}>
                            {item.slot} DOSE
                          </div>
                          <h4 style={{ margin: '2px 0', fontSize: '16px' }}>
                            {item.medicine_name} <span style={{ fontWeight: 'normal', color: 'var(--ink-muted)' }}>({item.dosage})</span>
                          </h4>
                          <small style={{ color: 'var(--ink-muted)' }}>
                            {item.instructions || 'Take as advised with water'}
                          </small>
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`btn ${item.taken ? 'btn-green' : 'btn-outline'}`}
                        style={{ padding: '8px 18px', fontSize: '13px', fontWeight: 700 }}
                        onClick={() => handleToggleTaken(item.medication_id, item.slot, item.taken)}
                      >
                        {item.taken ? '✅ Taken' : '⚪ Mark as Taken'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* TAB 3: DIGITAL E-PRESCRIPTIONS */}
      {activeTab === 'prescriptions' && (
        <div className="card">
          <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 className="card-title">☤ Doctor-Issued Electronic Prescriptions</h3>
            <span className="text-muted" style={{ fontSize: '13px' }}>Issued during clinical consultations</span>
          </div>
          {loading ? (
            <div className="empty-state">Loading prescriptions...</div>
          ) : prescriptions.length === 0 ? (
            <div className="empty-state">
              No electronic prescriptions issued yet. Book a specialist consultation or scan a paper Rx via Documents &amp; OCR.
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Rx Code</th>
                  <th>Date</th>
                  <th>Prescribing Physician</th>
                  <th>Diagnosis</th>
                  <th>Medications</th>
                  <th>Follow-up</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {prescriptions.map((rx) => (
                  <tr key={rx.id}>
                    <td><code>{rx.prescription_code}</code></td>
                    <td>{fmtDate(rx.created_at)}</td>
                    <td>
                      <strong>{rx.doctor_name}</strong>
                      <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                        {rx.doctor_specialization} {rx.doctor_hospital ? `· ${rx.doctor_hospital}` : ''}
                      </div>
                    </td>
                    <td><strong>{rx.diagnosis}</strong></td>
                    <td style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                      {(rx.medications || []).map((m) => `${m.name || m.medicine_name} ${m.dosage || ''}`).join(' · ') || '—'}
                    </td>
                    <td>{rx.follow_up_date ? fmtDate(rx.follow_up_date) : '—'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={() => setSelectedRx(rx)}
                        >
                          View / Print Rx
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => openSoftcopyPdf(rx.softcopy_url || `/api/prescriptions/${rx.id}/softcopy`, { download: false, filename: `${rx.prescription_code}.pdf` })}
                        >
                          View PDF
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={() => openSoftcopyPdf(rx.softcopy_url || `/api/prescriptions/${rx.id}/softcopy`, { download: true, filename: `${rx.prescription_code}.pdf` })}
                        >
                          Download
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* TAB 4: DIAGNOSTIC LAB RESULTS (READ-ONLY CLINICAL ORDERS) */}
      {activeTab === 'labs' && (
        <div className="card">
          <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h3 className="card-title">🧪 Diagnostic Lab Requisitions &amp; Results</h3>
              <small style={{ color: 'var(--ink-muted)' }}>Ordered by your treating physicians · Upload external lab PDFs via OCR</small>
            </div>
            <Link href="/documents" className="btn btn-sm btn-primary">
              Upload External Lab Report (OCR) →
            </Link>
          </div>
          {loading ? (
            <div className="empty-state">Loading diagnostic requisitions...</div>
          ) : labOrders.length === 0 ? (
            <div className="empty-state">No diagnostic lab requisitions recorded yet.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Test Name</th>
                  <th>Category</th>
                  <th>Prescribing Clinician</th>
                  <th>Date</th>
                  <th>Status</th>
                  <th>Findings &amp; Flags</th>
                </tr>
              </thead>
              <tbody>
                {labOrders.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <strong>{o.test_name}</strong>
                      <div>
                        <span className={`urgency-tag tag-${o.urgency === 'urgent' || o.urgency === 'stat' ? 'urgent' : 'medium'}`}>
                          {o.urgency.toUpperCase()}
                        </span>
                      </div>
                    </td>
                    <td>{o.category}</td>
                    <td>{o.doctor_name}</td>
                    <td>{fmtDate(o.created_at)}</td>
                    <td>
                      <span className={`status-pill ${o.status === 'completed' ? 'status-confirmed' : 'status-pending'}`}>
                        {o.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td style={{ maxWidth: '300px' }}>
                      {o.abnormal_flag && (
                        <div style={{ marginBottom: '4px' }}>
                          <span className="badge badge-urgent">⚠️ ABNORMAL FINDING</span>
                        </div>
                      )}
                      <small style={{ color: o.abnormal_flag ? 'var(--red-urgent)' : 'var(--ink)' }}>
                        {o.results_summary || 'Specimen awaited / in process'}
                      </small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Printable E-Rx Modal */}
      {selectedRx && (
        <div className="modal-backdrop show" onClick={() => setSelectedRx(null)}>
          <div className="modal-box" style={{ maxWidth: '720px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Digital Prescription — {selectedRx.prescription_code}</h3>
              <button className="modal-close" onClick={() => setSelectedRx(null)}>✕</button>
            </div>
            <div className="modal-body">
              <div className="prescription-paper" style={{ padding: '24px', boxShadow: 'none' }}>
                <div className="prescription-header">
                  <div className="rx-hospital-banner">
                    <h2>{selectedRx.doctor_hospital || 'MediSA Partner Clinic'}</h2>
                    <p>Verified Electronic Prescription</p>
                  </div>
                  <div className="rx-doctor-banner">
                    <h3>{selectedRx.doctor_name}</h3>
                    <p>{selectedRx.doctor_specialization}</p>
                    {selectedRx.doctor_license && <p>License: <code>{selectedRx.doctor_license}</code></p>}
                  </div>
                </div>
                <hr className="rx-divider" />
                <div className="rx-patient-bar">
                  <span><strong>Rx ID:</strong> <code>{selectedRx.prescription_code}</code></span>
                  <span><strong>Issued:</strong> {fmtDate(selectedRx.created_at)}</span>
                  {selectedRx.follow_up_date && <span><strong>Follow-up:</strong> {fmtDate(selectedRx.follow_up_date)}</span>}
                </div>
                <div className="rx-clinical-section">
                  <div><strong>Diagnosis:</strong> {selectedRx.diagnosis}</div>
                  {selectedRx.clinical_notes && (
                    <div style={{ marginTop: '6px', color: 'var(--ink-muted)' }}>
                      <strong>Clinical Notes:</strong> {selectedRx.clinical_notes}
                    </div>
                  )}
                </div>
                <div className="rx-body">
                  <div className="rx-symbol">℞</div>
                  <table className="rx-table">
                    <thead>
                      <tr>
                        <th>Medicine</th>
                        <th>Dosage</th>
                        <th>Frequency</th>
                        <th>Duration / Instructions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(selectedRx.medications || []).map((m, idx) => (
                        <tr key={idx}>
                          <td><strong>{m.name || m.medicine_name}</strong></td>
                          <td>{m.dosage || '—'}</td>
                          <td>{formatFreq(m.frequency)}</td>
                          <td>{[m.duration, m.timing, m.instructions].filter(Boolean).join(' · ') || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {selectedRx.advice && (
                  <div className="rx-advice-box">
                    <strong>Doctor&apos;s Advice:</strong> {selectedRx.advice}
                  </div>
                )}
              </div>
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button type="button" className="btn-ghost" onClick={() => window.print()}>
                🖨️ Print Prescription
              </button>
              <button type="button" className="btn-primary" onClick={() => setSelectedRx(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Medication Modal */}
      {showAddModal && (
        <div className="modal-backdrop show" onClick={() => setShowAddModal(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Add Active Medication</h3>
              <button className="modal-close" onClick={() => setShowAddModal(false)}>✕</button>
            </div>

            <form onSubmit={handleAddSubmit}>
              <div className="modal-body">
                <div className="form-group">
                  <label htmlFor="medicine_name">Medicine Name</label>
                  <input
                    type="text"
                    id="medicine_name"
                    placeholder="e.g. Paracetamol, Amoxicillin"
                    value={newMed.medicine_name}
                    onChange={(e) => setNewMed({ ...newMed, medicine_name: e.target.value })}
                    required
                    style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)' }}
                  />
                </div>

                <div className="grid-2">
                  <div className="form-group">
                    <label htmlFor="dosage">Dosage</label>
                    <input
                      type="text"
                      id="dosage"
                      placeholder="e.g. 500mg, 1 tablet"
                      value={newMed.dosage}
                      onChange={(e) => setNewMed({ ...newMed, dosage: e.target.value })}
                      style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)' }}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="frequency">Frequency</label>
                    <select
                      id="frequency"
                      value={newMed.frequency}
                      onChange={(e) => setNewMed({ ...newMed, frequency: e.target.value })}
                      style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)' }}
                    >
                      <option value="once_daily">Once Daily</option>
                      <option value="twice_daily">Twice Daily</option>
                      <option value="three_times">Three Times Daily</option>
                      <option value="four_times">Four Times Daily</option>
                      <option value="every_8h">Every 8 Hours</option>
                      <option value="every_6h">Every 6 Hours</option>
                      <option value="as_needed">As Needed (PRN)</option>
                      <option value="weekly">Weekly</option>
                    </select>
                  </div>
                </div>

                <div className="grid-2">
                  <div className="form-group">
                    <label htmlFor="start_date">Start Date</label>
                    <input
                      type="date"
                      id="start_date"
                      value={newMed.start_date}
                      onChange={(e) => setNewMed({ ...newMed, start_date: e.target.value })}
                      required
                      style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)' }}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="end_date">End Date (Optional)</label>
                    <input
                      type="date"
                      id="end_date"
                      value={newMed.end_date}
                      onChange={(e) => setNewMed({ ...newMed, end_date: e.target.value })}
                      style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)' }}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="instructions">Instructions &amp; Advisory</label>
                  <textarea
                    id="instructions"
                    rows={2}
                    placeholder="e.g. Take after breakfast with a full glass of water..."
                    value={newMed.instructions}
                    onChange={(e) => setNewMed({ ...newMed, instructions: e.target.value })}
                    style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)', font: 'inherit' }}
                  />
                </div>
              </div>

              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
                <button type="button" className="btn-ghost" onClick={() => setShowAddModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Save Medication
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </Layout>
  );
}
