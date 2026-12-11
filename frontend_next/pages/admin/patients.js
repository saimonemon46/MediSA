import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Layout from '../../components/Layout';
import { getDjangoBase, getAuthHeaders, fmtDate, fmtTime } from '../../lib/api';

export default function AdminPatients() {
  const router = useRouter();
  const [patients, setPatients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, total_pages: 1 });

  const [selectedPatient, setSelectedPatient] = useState(null);
  const [historyData, setHistoryData] = useState(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'triage' | 'visits' | 'rx_labs' | 'docs' | 'billing'

  const loadPatientHistory = (patientId) => {
    if (!patientId) return;
    setLoadingHistory(true);
    setHistoryData(null);
    fetch(`${getDjangoBase()}/admin/patients/${patientId}/history`, {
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
      setActiveTab('overview');
    }
  }, [selectedPatient?.id]);

  const fetchPatients = (opts = {}) => {
    const q = opts.search ?? search;
    const p = opts.page ?? page;
    setLoading(true);

    const params = new URLSearchParams({
      page: String(p),
      page_size: '25',
    });
    if (q) params.set('search', q);

    fetch(`${getDjangoBase()}/admin/patients?${params.toString()}`, {
      headers: getAuthHeaders(),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          const list = res.patients || [];
          setPatients(list);
          setPagination({
            total: res.total || 0,
            total_pages: res.total_pages || 1,
          });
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
      .catch(() => setPatients([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchPatients({ page: 1, search });
  }, [router.isReady, router.query.id]);

  return (
    <Layout activePage="admin-patients">
      <div className="page-header">
        <div>
          <h1 className="page-title">Patient Registry &amp; Longitudinal EMR</h1>
          <p className="page-subtitle">
            Hospital-wide clinical dossiers: allergies, vitals, AI triage assessments, visits/SOAP, E-Rx, OCR docs, and billing history
          </p>
        </div>
        <div className="header-actions">
          <Link href="/admin/appointments" className="btn btn-outline">
            📅 Clinic Appointment Desk
          </Link>
        </div>
      </div>

      {/* Search Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          fetchPatients({ page: 1, search });
        }}
        style={{ display: 'flex', gap: '10px', marginBottom: '20px', maxWidth: '520px' }}
      >
        <input
          type="text"
          className="form-control"
          placeholder="Search patient by name, email, or phone..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="submit" className="btn btn-primary">Search</button>
      </form>

      <div style={{ display: 'grid', gridTemplateColumns: selectedPatient ? '1.05fr 1.25fr' : '1fr', gap: '24px' }}>
        {/* Patient Registry Table */}
        <div className="card">
          <div className="card-body" style={{ padding: 0 }}>
            {loading ? (
              <div className="empty-state">Loading patient registry...</div>
            ) : patients.length === 0 ? (
              <div className="empty-state">No matching patients found.</div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Blood</th>
                    <th>Clinical Activity</th>
                    <th>Billing</th>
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
                        <span className="badge badge-blood">{p.blood_group || '—'}</span>
                      </td>
                      <td style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                        {p.appointments_count} Visits · {p.triage_count} Triages · {p.documents_count} Docs
                      </td>
                      <td style={{ fontSize: '12px' }}>
                        <strong style={{ color: 'var(--green-safe)' }}>৳{Number(p.total_paid_bdt || 0).toLocaleString()}</strong>
                        {p.pending_bdt > 0 && (
                          <div style={{ color: 'var(--amber)' }}>Due ৳{Number(p.pending_bdt).toLocaleString()}</div>
                        )}
                      </td>
                      <td>
                        {p.last_triage_condition ? (
                          <span className={`urgency-tag tag-${p.last_triage_urgency || 'medium'}`}>
                            {p.last_triage_condition}
                          </span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Right Split-View Longitudinal Dossier */}
        {selectedPatient && (
          <div className="card">
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="card-title">Patient Clinical &amp; Billing Dossier</h3>
              <span className="blood-circle" style={{ width: '36px', height: '36px', fontSize: '13px' }}>
                {selectedPatient.blood_group || '—'}
              </span>
            </div>
            <div className="card-body">
              <div style={{ marginBottom: '12px' }}>
                <h2 style={{ margin: 0 }}>{selectedPatient.name}</h2>
                <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--ink-muted)' }}>
                  {selectedPatient.email} · {selectedPatient.phone || 'No phone'}
                  {selectedPatient.dob ? ` · DOB ${fmtDate(selectedPatient.dob)}` : ''}
                </p>
              </div>

              {/* 6 EMR & Billing Tabs */}
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '16px' }}>
                {[
                  { id: 'overview', label: 'Overview & Vitals' },
                  { id: 'triage', label: `Triage (${historyData?.triage_reports?.length ?? 0})` },
                  { id: 'visits', label: `Visits (${historyData?.appointments?.length ?? 0})` },
                  { id: 'rx_labs', label: `Rx & Labs (${(historyData?.prescriptions?.length ?? 0) + (historyData?.lab_orders?.length ?? 0)})` },
                  { id: 'docs', label: `Docs (${historyData?.documents?.length ?? 0})` },
                  { id: 'billing', label: `Billing (${historyData?.billing_summary?.invoices?.length ?? 0})` },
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

              {loadingHistory ? (
                <p className="text-muted">Loading longitudinal clinical dossier...</p>
              ) : (
                <>
                  {activeTab === 'overview' && (
                    <div style={{ fontSize: '13px' }}>
                      <div className="clinical-grid">
                        <div className="clinical-item alert-danger-box">
                          <label>⚠️ DRUG ALLERGIES</label>
                          <p>{historyData?.patient?.allergies || selectedPatient.allergies}</p>
                        </div>
                        <div className="clinical-item">
                          <label>CHRONIC CONDITIONS</label>
                          <p>{historyData?.patient?.chronic_conditions || selectedPatient.chronic_conditions}</p>
                        </div>
                        <div className="clinical-item">
                          <label>EMERGENCY CONTACT</label>
                          <p>{historyData?.patient?.emergency_contact || 'Not recorded'}</p>
                        </div>
                        <div className="clinical-item">
                          <label>7-DAY PILL ADHERENCE</label>
                          <p>
                            <strong>{historyData?.adherence_summary?.compliance_percentage ?? 0}%</strong> ({historyData?.adherence_summary?.doses_taken ?? 0}/{historyData?.adherence_summary?.total_doses ?? 0} doses · {historyData?.adherence_summary?.streak_days ?? 0}d streak)
                          </p>
                        </div>
                      </div>

                      {historyData?.family_members?.length > 0 && (
                        <div style={{ marginTop: '14px' }}>
                          <strong style={{ display: 'block', marginBottom: '6px' }}>Family Dependents ({historyData.family_members.length})</strong>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                            {historyData.family_members.map((fm) => (
                              <span key={fm.id} className="focus-chip">
                                {fm.full_name} ({fm.relationship} · {fm.blood_group || '—'})
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      <div style={{ marginTop: '14px' }}>
                        <strong style={{ display: 'block', marginBottom: '6px' }}>Recent Vitals</strong>
                        {(historyData?.vitals || []).length === 0 ? (
                          <p className="text-muted">No vitals recorded yet.</p>
                        ) : (
                          historyData.vitals.slice(0, 5).map((v) => (
                            <div key={v.id} style={{ padding: '7px 10px', background: 'var(--cream-dark)', borderRadius: '6px', marginBottom: '5px', fontSize: '12px' }}>
                              {fmtDate(v.recorded_at)}: BP {v.systolic || '—'}/{v.diastolic || '—'} mmHg · Glucose {v.blood_glucose ?? '—'} · HR {v.heart_rate ?? '—'} bpm {v.bmi ? `· BMI ${v.bmi}` : ''}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {activeTab === 'triage' && (
                    <div style={{ maxHeight: '460px', overflowY: 'auto', fontSize: '13px' }}>
                      {(historyData?.triage_reports || []).length === 0 ? (
                        <p className="text-muted">No AI triage reports recorded.</p>
                      ) : (
                        historyData.triage_reports.map((rep) => (
                          <div key={rep.id} style={{ padding: '12px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '10px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <strong>{rep.possible_condition}</strong>
                              <span className={`urgency-tag tag-${rep.urgency}`}>{rep.urgency?.toUpperCase()}</span>
                            </div>
                            <div style={{ fontSize: '11px', color: 'var(--ink-muted)', marginTop: '2px' }}>
                              {fmtDate(rep.created_at)} · Specialist: {rep.recommended_specialist || 'General'}
                            </div>
                            {rep.symptoms_listed?.length > 0 && (
                              <div style={{ marginTop: '6px' }}><strong>Symptoms:</strong> {rep.symptoms_listed.join(', ')}</div>
                            )}
                            {rep.reasoning && <div style={{ marginTop: '6px', color: 'var(--ink-muted)' }}>{rep.reasoning}</div>}
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {activeTab === 'visits' && (
                    <div style={{ maxHeight: '460px', overflowY: 'auto', fontSize: '13px' }}>
                      {(historyData?.appointments || []).length === 0 ? (
                        <p className="text-muted">No consultations recorded.</p>
                      ) : (
                        historyData.appointments.map((a) => (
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
                        ))
                      )}
                    </div>
                  )}

                  {activeTab === 'rx_labs' && (
                    <div style={{ maxHeight: '460px', overflowY: 'auto', fontSize: '13px' }}>
                      <strong style={{ display: 'block', marginBottom: '6px' }}>Prescriptions</strong>
                      {(historyData?.prescriptions || []).length === 0 ? (
                        <p className="text-muted">No prescriptions issued.</p>
                      ) : (
                        historyData.prescriptions.map((rx) => (
                          <div key={rx.id} style={{ padding: '10px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '8px' }}>
                            <strong>{rx.prescription_code}</strong> — {rx.diagnosis} ({rx.doctor_name})
                            <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginTop: '4px' }}>
                              {(rx.medications || []).map((m) => `${m.name} (${m.dosage})`).join(' · ')}
                            </div>
                          </div>
                        ))
                      )}

                      <strong style={{ display: 'block', margin: '12px 0 6px' }}>Lab Requisitions</strong>
                      {(historyData?.lab_orders || []).length === 0 ? (
                        <p className="text-muted">No lab orders recorded.</p>
                      ) : (
                        historyData.lab_orders.map((lo) => (
                          <div key={lo.id} style={{ padding: '10px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '8px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                              <strong>{lo.test_name}</strong>
                              <span className={`badge ${lo.abnormal_flag ? 'badge-high' : 'badge-low'}`}>
                                {lo.abnormal_flag ? 'ABNORMAL' : lo.status}
                              </span>
                            </div>
                            {lo.results_summary && <div style={{ marginTop: '4px', color: 'var(--ink-muted)' }}>{lo.results_summary}</div>}
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {activeTab === 'docs' && (
                    <div style={{ maxHeight: '460px', overflowY: 'auto', fontSize: '13px' }}>
                      {(historyData?.documents || []).length === 0 ? (
                        <p className="text-muted">No uploaded medical documents.</p>
                      ) : (
                        historyData.documents.map((doc) => (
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
                        ))
                      )}
                    </div>
                  )}

                  {activeTab === 'billing' && (
                    <div style={{ maxHeight: '460px', overflowY: 'auto', fontSize: '13px' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', marginBottom: '12px' }}>
                        <div className="clinical-item">
                          <label>BILLED</label>
                          <p><strong>৳{historyData?.billing_summary?.total_billed || '0.00'}</strong></p>
                        </div>
                        <div className="clinical-item">
                          <label>PAID</label>
                          <p><strong style={{ color: 'var(--green-safe)' }}>৳{historyData?.billing_summary?.total_paid || '0.00'}</strong></p>
                        </div>
                        <div className="clinical-item">
                          <label>PENDING</label>
                          <p><strong style={{ color: 'var(--amber)' }}>৳{historyData?.billing_summary?.total_pending || '0.00'}</strong></p>
                        </div>
                        <div className="clinical-item">
                          <label>REFUNDED</label>
                          <p><strong style={{ color: '#2563eb' }}>৳{historyData?.billing_summary?.total_refunded || '0.00'}</strong></p>
                        </div>
                      </div>

                      {(historyData?.billing_summary?.invoices || []).length === 0 ? (
                        <p className="text-muted">No invoices found for this patient.</p>
                      ) : (
                        historyData.billing_summary.invoices.map((inv) => (
                          <div key={inv.id} style={{ padding: '10px', border: '1px solid var(--border)', borderRadius: '8px', marginBottom: '8px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span><code>{inv.invoice_id}</code> · {inv.service_type}</span>
                              <span className={`status-pill ${inv.status === 'paid' ? 'status-confirmed' : inv.status === 'cancelled' ? 'status-cancelled' : 'status-pending'}`}>
                                {inv.status}
                              </span>
                            </div>
                            <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginTop: '4px' }}>
                              ৳{inv.amount} {inv.currency} · {inv.doctor_name} {inv.payment_method ? `(${inv.payment_method})` : ''}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
