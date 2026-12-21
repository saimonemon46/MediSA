import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Layout from '../../components/Layout';
import { getUser, getDjangoBase, getAiBase, fmtDate, fmtTime, getAuthHeaders, openSoftcopyPdf } from '../../lib/api';

export default function DoctorPatients() {
  const router = useRouter();
  const [patients, setPatients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [historyData, setHistoryData] = useState(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'reports' | 'visits' | 'rx_labs' | 'docs'
  const [copilot, setCopilot] = useState(null);
  const [runningCopilot, setRunningCopilot] = useState(false);

  const loadPatientHistory = (patientId) => {
    if (!patientId) return;
    setLoadingHistory(true);
    setHistoryData(null);
    const u = getUser();
    const docId = u?.doctor?.id;
    const qs = docId ? `?doctor_id=${docId}` : '';
    fetch(`${getDjangoBase()}/doctor/patients/${patientId}/history${qs}`, {
      headers: getAuthHeaders(),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) setHistoryData(res);
      })
      .catch(() => {})
      .finally(() => setLoadingHistory(false));
  };

  useEffect(() => {
    if (selectedPatient?.id) {
      loadPatientHistory(selectedPatient.id);
      setCopilot(null);
      setActiveTab('overview');
    }
  }, [selectedPatient?.id]);

  const runPatientCopilot = async (p) => {
    if (!p) return;
    setRunningCopilot(true);
    setCopilot(null);
    try {
      const latestVital = historyData?.vitals?.[0] || {};
      const res = await fetch(`${getAiBase()}/clinical-copilot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patient_name: p.name,
          symptoms: p.last_triage_condition || p.chronic_conditions || 'EMR review',
          triage_condition: p.last_triage_condition || '',
          allergies: p.allergies || '',
          chronic_conditions: p.chronic_conditions || '',
          vital_signs: {
            bp: p.last_bp || undefined,
            blood_glucose: p.last_glucose || latestVital.blood_glucose || undefined,
          },
        }),
      });
      const data = await res.json();
      if (data?.success) setCopilot(data);
    } finally {
      setRunningCopilot(false);
    }
  };

  const fetchPatients = (q = '') => {
    setLoading(true);
    const u = getUser();
    const params = new URLSearchParams();
    if (u?.doctor?.id) params.set('doctor_id', String(u.doctor.id));
    if (q) params.set('search', q);
    const qs = params.toString();
    const url = `${getDjangoBase()}/doctor/patients${qs ? `?${qs}` : ''}`;

    fetch(url, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          const list = res.patients || [];
          setPatients(list);
          if (list.length > 0) {
            const qId = router.isReady && router.query.id ? Number(router.query.id) : null;
            const deepMatch = qId ? list.find((item) => item.id === qId) : null;
            if (deepMatch) {
              setSelectedPatient(deepMatch);
            } else if (!selectedPatient) {
              setSelectedPatient(list[0]);
            }
          }
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchPatients(search);
  }, [router.isReady, router.query.id]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    fetchPatients(search);
  };

  return (
    <Layout activePage="doctor-patients">
      <div className="page-header">
        <div>
          <h1 className="page-title">Patient EMR Directory</h1>
          <p className="page-subtitle">Longitudinal electronic medical records, triage reports, visits, labs, and uploaded scans</p>
        </div>
      </div>

      {/* Search Bar */}
      <form onSubmit={handleSearchSubmit} style={{ display: 'flex', gap: '10px', marginBottom: '20px', maxWidth: '500px' }}>
        <input
          type="text"
          className="form-control"
          placeholder="Search patient by name, ID (e.g. 1 or PAT-1), or email..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="submit" className="btn btn-primary">Search</button>
      </form>

      <div style={{ display: 'grid', gridTemplateColumns: selectedPatient ? '1.1fr 1.2fr' : '1fr', gap: '24px' }}>
        {/* Patients Table */}
        <div className="card">
          <div className="card-body" style={{ padding: '0' }}>
            {loading ? (
              <div style={{ padding: '30px', textAlign: 'center' }}>Loading patient records...</div>
            ) : patients.length === 0 ? (
              <div className="empty-state">No matching patients found.</div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Blood</th>
                    <th>Known Conditions</th>
                    <th>Latest BP</th>
                    <th>Last Triage</th>
                  </tr>
                </thead>
                <tbody>
                  {patients.map((p) => (
                    <tr
                      key={p.id}
                      className={selectedPatient?.id === p.id ? 'selected-row' : ''}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelectedPatient(p)}
                    >
                      <td>
                        <strong>{p.name}</strong>
                        <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{p.email}</div>
                      </td>
                      <td>
                        <span className="badge badge-blood">{p.blood_group || 'N/A'}</span>
                      </td>
                      <td style={{ maxWidth: '180px' }}>
                        <small>{p.chronic_conditions}</small>
                      </td>
                      <td>{p.last_bp || 'Not recorded'}</td>
                      <td>
                        {p.last_triage_condition ? (
                          <span className={`urgency-tag tag-${p.last_triage_urgency || 'medium'}`}>
                            {p.last_triage_condition}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--ink-muted)' }}>—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Selected Patient Longitudinal Chart */}
        {selectedPatient && (
          <div className="card">
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h3 className="card-title">Patient Clinical File (ID #{selectedPatient.id})</h3>
              <div style={{ display: 'flex', gap: '8px' }}>
                <Link
                  href={`/doctor/reports?patient_id=${selectedPatient.id}`}
                  className="btn btn-sm btn-outline"
                >
                  + Generate Report
                </Link>
                <Link
                  href={`/doctor/prescriptions?patient_id=${selectedPatient.id}`}
                  className="btn btn-sm btn-primary"
                >
                  + Issue Rx
                </Link>
              </div>
            </div>
            <div className="card-body">
              <div className="patient-profile-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                  <div>
                    <h2 style={{ margin: 0 }}>{selectedPatient.name}</h2>
                    <p style={{ margin: '4px 0 0', color: 'var(--ink-muted)' }}>
                      {selectedPatient.email} · {selectedPatient.phone || 'No phone'}
                    </p>
                  </div>
                  <div className="blood-circle">{selectedPatient.blood_group || '—'}</div>
                </div>

                {/* Longitudinal EMR Tabs */}
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '14px' }}>
                  {[
                    { id: 'overview', label: 'Overview & Vitals' },
                    { id: 'reports', label: `My Reports (${historyData?.clinical_reports?.length ?? 0}) & Triage (${historyData?.triage_reports?.length ?? 0})` },
                    { id: 'visits', label: `Visits (${historyData?.appointments?.length ?? 0})` },
                    { id: 'rx_labs', label: `Rx & Labs (${(historyData?.prescriptions?.length ?? 0) + (historyData?.lab_orders?.length ?? 0)})` },
                    { id: 'docs', label: `Docs (${historyData?.documents?.length ?? 0})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      className={`btn-tab ${activeTab === tab.id ? 'active' : ''}`}
                      onClick={() => setActiveTab(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {activeTab === 'overview' && (
                  <>
                    <div className="clinical-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                      <div className="clinical-item alert-danger-box">
                        <label>⚠️ DRUG ALLERGIES</label>
                        <p>{historyData?.patient?.allergies || selectedPatient.allergies}</p>
                      </div>
                      <div className="clinical-item">
                        <label>CHRONIC CONDITIONS</label>
                        <p>{historyData?.patient?.chronic_conditions || selectedPatient.chronic_conditions}</p>
                      </div>
                      <div className="clinical-item">
                        <label>LATEST BLOOD PRESSURE</label>
                        <p><strong>{selectedPatient.last_bp ? `${selectedPatient.last_bp} mmHg` : 'Not recorded'}</strong></p>
                      </div>
                      <div className="clinical-item">
                        <label>ACTIVE MEDICATIONS</label>
                        <p><strong>{selectedPatient.active_medications_count} Active Prescriptions</strong></p>
                      </div>
                      {historyData?.adherence_summary && (
                        <div className="clinical-item">
                          <label>7-DAY PILL ADHERENCE</label>
                          <p>
                            <strong>{historyData.adherence_summary.compliance_percentage}%</strong> ({historyData.adherence_summary.doses_taken}/{historyData.adherence_summary.total_doses} doses · {historyData.adherence_summary.streak_days}d streak)
                          </p>
                        </div>
                      )}
                      {historyData?.billing_summary && (
                        <div className="clinical-item">
                          <label>BILLING SUMMARY</label>
                          <p>
                            Paid <strong>৳{historyData.billing_summary.total_paid}</strong> · Pending ৳{historyData.billing_summary.total_pending}
                          </p>
                        </div>
                      )}
                    </div>

                    {historyData?.family_members?.length > 0 && (
                      <div style={{ marginTop: '14px' }}>
                        <strong style={{ fontSize: '13px', display: 'block', marginBottom: '6px' }}>Linked Family Dependents ({historyData.family_members.length})</strong>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          {historyData.family_members.map((fm) => (
                            <span key={fm.id} className="focus-chip">
                              {fm.full_name} ({fm.relationship} · {fm.blood_group || '—'})
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {selectedPatient.last_triage_condition && (
                      <div className="triage-history-callout" style={{ marginTop: '14px', padding: '12px', background: 'var(--amber-light)', borderRadius: '8px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <strong>Latest AI Triage Assessment:</strong>
                          <span className={`urgency-tag tag-${selectedPatient.last_triage_urgency}`}>
                            {selectedPatient.last_triage_urgency?.toUpperCase()}
                          </span>
                        </div>
                        <p style={{ margin: '6px 0 0' }}>{selectedPatient.last_triage_condition}</p>
                      </div>
                    )}

                    {historyData?.vitals?.length > 0 && (
                      <div style={{ marginTop: '14px' }}>
                        <strong style={{ fontSize: '13px', display: 'block', marginBottom: '6px' }}>Recent Vitals</strong>
                        {historyData.vitals.slice(0, 4).map((v) => (
                          <div key={v.id} style={{ padding: '6px 10px', background: 'var(--cream-dark)', borderRadius: '6px', marginBottom: '4px', fontSize: '12px' }}>
                            {fmtDate(v.recorded_at)}: BP {v.systolic || '—'}/{v.diastolic || '—'} mmHg · Glucose {v.blood_glucose ?? '—'} · HR {v.heart_rate ?? '—'} bpm
                          </div>
                        ))}
                      </div>
                    )}

                    <div style={{ marginTop: '18px', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                      <Link href={`/doctor/reports?patient_id=${selectedPatient.id}`} className="btn btn-primary" style={{ flex: 1 }}>
                        📋 Generate Visit Report
                      </Link>
                      <Link href={`/doctor/prescriptions?patient_id=${selectedPatient.id}`} className="btn btn-outline" style={{ flex: 1 }}>
                        📝 Write E-Prescription
                      </Link>
                      <Link href={`/doctor/lab-orders?patient_id=${selectedPatient.id}`} className="btn btn-outline" style={{ flex: 1 }}>
                        🧪 Order Lab Test
                      </Link>
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={() => runPatientCopilot(selectedPatient)}
                        disabled={runningCopilot}
                      >
                        {runningCopilot ? 'Running...' : '🤖 AI Co-Pilot'}
                      </button>
                    </div>

                    {copilot && (
                      <div className="copilot-box" style={{ marginTop: '14px' }}>
                        <strong style={{ color: 'var(--teal)' }}>🤖 AI Co-Pilot Summary</strong>
                        <div style={{ marginTop: '6px' }}><strong>Assessment:</strong> {copilot.soap?.assessment}</div>
                        {copilot.red_flags?.length > 0 && (
                          <div style={{ marginTop: '6px', color: 'var(--red-urgent)', fontWeight: 600 }}>
                            🚨 {copilot.red_flags.join(' • ')}
                          </div>
                        )}
                        {copilot.drug_interaction_warnings?.length > 0 && (
                          <div style={{ marginTop: '6px', color: 'var(--amber)', fontWeight: 600 }}>
                            ⚠️ {copilot.drug_interaction_warnings.join(' • ')}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}

                {activeTab === 'reports' && (
                  loadingHistory ? <p className="text-muted">Loading triage reports...</p> : (
                    <div style={{ maxHeight: '480px', overflowY: 'auto', fontSize: '13px' }}>
                      {(historyData?.triage_reports || []).length === 0 ? (
                        <p className="text-muted">No triage reports recorded.</p>
                      ) : historyData.triage_reports.map((rep) => (
                        <div key={rep.id} style={{ padding: '12px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '10px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <strong>{rep.possible_condition}</strong>
                            <span className={`urgency-tag tag-${rep.urgency}`}>{rep.urgency?.toUpperCase()}</span>
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--ink-muted)', marginTop: '2px' }}>
                            {fmtDate(rep.created_at)} · Recommended: {rep.recommended_specialist || 'General'}
                          </div>
                          {rep.symptoms_listed?.length > 0 && (
                            <div style={{ marginTop: '6px' }}><strong>Symptoms:</strong> {rep.symptoms_listed.join(', ')}</div>
                          )}
                          {rep.reasoning && <div style={{ marginTop: '6px', color: 'var(--ink-muted)' }}>{rep.reasoning}</div>}
                          {rep.differential_diagnoses?.length > 0 && (
                            <div style={{ marginTop: '6px', background: 'var(--cream-dark)', padding: '6px 8px', borderRadius: '6px', fontSize: '12px' }}>
                              <strong>Differential:</strong> {rep.differential_diagnoses.map((dx) => `${dx.condition} (${Math.round((dx.confidence || 0) * 100)}%)`).join(' · ')}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )
                )}

                {activeTab === 'visits' && (
                  loadingHistory ? <p className="text-muted">Loading appointments...</p> : (
                    <div style={{ maxHeight: '480px', overflowY: 'auto', fontSize: '13px' }}>
                      {(historyData?.appointments || []).length === 0 ? (
                        <p className="text-muted">No appointments recorded.</p>
                      ) : historyData.appointments.map((a) => (
                        <div key={a.id} style={{ padding: '10px 12px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '8px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                            <strong>{fmtDate(a.appointment_date)} {fmtTime(a.appointment_date)} · {a.doctor_name}</strong>
                            <span className={`status-pill status-${a.status}`}>{a.status}</span>
                          </div>
                          <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginTop: '2px' }}>
                            Payment: {a.payment_status} · ৳{a.fee_amount}
                          </div>
                          {a.notes && <div style={{ marginTop: '4px' }}>Complaint: {a.notes}</div>}
                          {a.clinical_notes && (
                            <pre style={{ whiteSpace: 'pre-wrap', background: 'var(--teal-light)', padding: '8px', borderRadius: '6px', marginTop: '6px', fontFamily: 'inherit', fontSize: '12px' }}>
                              {a.clinical_notes}
                            </pre>
                          )}
                        </div>
                      ))}
                    </div>
                  )
                )}

                {activeTab === 'rx_labs' && (
                  loadingHistory ? <p className="text-muted">Loading prescriptions and labs...</p> : (
                    <div style={{ maxHeight: '480px', overflowY: 'auto', fontSize: '13px' }}>
                      <strong style={{ display: 'block', marginBottom: '6px' }}>My Generated Visit Reports ({historyData?.clinical_reports?.length ?? 0})</strong>
                      {(historyData?.clinical_reports || []).length === 0 ? (
                        <p className="text-muted">No visit reports generated by you for this patient yet.</p>
                      ) : historyData.clinical_reports.map((cr) => (
                        <div key={cr.id} style={{ padding: '10px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '8px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                            <strong>Visit #{cr.visit_number} · {cr.diagnosis}</strong>
                            <span className="badge badge-low">{cr.report_code}</span>
                          </div>
                          <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginTop: '4px' }}>
                            {fmtDate(cr.visit_date)} · {cr.title}
                          </div>
                          <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => openSoftcopyPdf(cr.softcopy_url, { download: false, filename: cr.softcopy_filename })}
                            >
                              View PDF Softcopy
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline"
                              onClick={() => openSoftcopyPdf(cr.softcopy_url, { download: true, filename: cr.softcopy_filename })}
                            >
                              Download PDF
                            </button>
                          </div>
                        </div>
                      ))}

                      <strong style={{ display: 'block', margin: '12px 0 6px' }}>My Issued Prescriptions</strong>
                      {(historyData?.prescriptions || []).length === 0 ? (
                        <p className="text-muted">No prescriptions issued by you for this patient.</p>
                      ) : historyData.prescriptions.map((rx) => (
                        <div key={rx.id} style={{ padding: '10px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '8px' }}>
                          <strong>{rx.prescription_code}</strong> — {rx.diagnosis}
                          <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginTop: '4px' }}>
                            {(rx.medications || []).map((m) => `${m.name} (${m.dosage})`).join(' · ')}
                          </div>
                          <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline"
                              onClick={() => openSoftcopyPdf(rx.softcopy_url, { download: false, filename: rx.softcopy_filename })}
                            >
                              View Rx PDF
                            </button>
                          </div>
                        </div>
                      ))}

                      <strong style={{ display: 'block', margin: '12px 0 6px' }}>Lab Requisitions</strong>
                      {(historyData?.lab_orders || []).length === 0 ? (
                        <p className="text-muted">No lab orders recorded.</p>
                      ) : historyData.lab_orders.map((lo) => (
                        <div key={lo.id} style={{ padding: '10px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '8px' }}>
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
                  )
                )}

                {activeTab === 'docs' && (
                  loadingHistory ? <p className="text-muted">Loading documents...</p> : (
                    <div style={{ maxHeight: '480px', overflowY: 'auto', fontSize: '13px' }}>
                      {(historyData?.documents || []).length === 0 ? (
                        <p className="text-muted">No uploaded medical documents.</p>
                      ) : historyData.documents.map((doc) => (
                        <div key={doc.id} style={{ padding: '10px 12px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '8px' }}>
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
                              View File
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
