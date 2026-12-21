import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import Layout from '../../components/Layout';
import { getUser, getDjangoBase, getAuthHeaders, fmtDate, openSoftcopyPdf } from '../../lib/api';

const REPORT_TYPES = [
  { value: 'consultation', label: 'Consultation Report' },
  { value: 'follow_up', label: 'Follow-Up Visit Report' },
  { value: 'diagnostic', label: 'Diagnostic Assessment' },
  { value: 'discharge', label: 'Discharge / Summary Report' },
];

export default function DoctorReports() {
  const router = useRouter();
  const [user, setUserState] = useState(null);
  const [patients, setPatients] = useState([]);
  const [reports, setReports] = useState([]);
  const [patientSummaries, setPatientSummaries] = useState([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [reportTypeFilter, setReportTypeFilter] = useState('all');
  const [selectedReport, setSelectedReport] = useState(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Form state
  const [patientId, setPatientId] = useState('');
  const [appointmentId, setAppointmentId] = useState('');
  const [reportType, setReportType] = useState('consultation');
  const [title, setTitle] = useState('');
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [bp, setBp] = useState('');
  const [heartRate, setHeartRate] = useState('');
  const [temperature, setTemperature] = useState('');
  const [weight, setWeight] = useState('');
  const [examinationFindings, setExaminationFindings] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [treatmentPlan, setTreatmentPlan] = useState('');
  const [recommendations, setRecommendations] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [createdBanner, setCreatedBanner] = useState(null);
  const [pdfBusyId, setPdfBusyId] = useState(null);

  const getDoctorQuery = (u) => {
    const docId = u?.doctor?.id;
    return docId ? `doctor_id=${docId}` : '';
  };

  const loadPatients = (u) => {
    const dq = getDoctorQuery(u);
    fetch(`${getDjangoBase()}/doctor/patients${dq ? `?${dq}` : ''}`, {
      headers: getAuthHeaders(),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          const list = res.patients || [];
          setPatients(list);
          if (router.query.patient_id) {
            setPatientId(String(router.query.patient_id));
            setShowCreateForm(true);
          } else if (list.length > 0 && !patientId) {
            setPatientId(String(list[0].id));
          }
        }
      })
      .catch(() => {});
  };

  const loadReports = (u, q = search, rType = reportTypeFilter) => {
    setLoading(true);
    const params = new URLSearchParams();
    if (u?.doctor?.id) params.set('doctor_id', String(u.doctor.id));
    if (q.trim()) params.set('search', q.trim());
    if (rType && rType !== 'all') params.set('report_type', rType);

    fetch(`${getDjangoBase()}/doctor/reports?${params.toString()}`, {
      headers: getAuthHeaders(),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setReports(res.reports || []);
          setPatientSummaries(res.patient_summaries || []);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    const u = getUser();
    setUserState(u);
    if (!u) return;
    loadPatients(u);
    loadReports(u, '', 'all');
  }, []);

  useEffect(() => {
    if (!router.isReady) return;
    if (router.query.patient_id) {
      setPatientId(String(router.query.patient_id));
      setShowCreateForm(true);
    }
    if (router.query.appointment_id) {
      setAppointmentId(String(router.query.appointment_id));
      setShowCreateForm(true);
    }
  }, [router.isReady, router.query.patient_id, router.query.appointment_id]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    loadReports(user, search, reportTypeFilter);
  };

  const handleClearSearch = () => {
    setSearch('');
    setReportTypeFilter('all');
    loadReports(user, '', 'all');
  };

  const handleCreateReport = async (e) => {
    e.preventDefault();
    if (!patientId || !diagnosis.trim()) {
      alert('Please select a patient and enter a primary diagnosis.');
      return;
    }
    setSaving(true);
    setCreatedBanner(null);

    const vitalsSnapshot = {};
    if (bp.trim()) vitalsSnapshot.bp = bp.trim();
    if (heartRate.trim()) vitalsSnapshot.heart_rate = Number(heartRate) || heartRate.trim();
    if (temperature.trim()) vitalsSnapshot.temperature = Number(temperature) || temperature.trim();
    if (weight.trim()) vitalsSnapshot.weight = Number(weight) || weight.trim();

    const payload = {
      doctor_id: user?.doctor?.id,
      patient_id: parseInt(patientId, 10),
      appointment_id: appointmentId ? parseInt(appointmentId, 10) : null,
      report_type: reportType,
      title: title.trim(),
      chief_complaint: chiefComplaint.trim(),
      examination_findings: examinationFindings.trim(),
      diagnosis: diagnosis.trim(),
      vitals_snapshot: vitalsSnapshot,
      treatment_plan: treatmentPlan.trim(),
      recommendations: recommendations.trim(),
      follow_up_date: followUpDate || null,
    };

    try {
      const res = await fetch(`${getDjangoBase()}/doctor/reports`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success && data.report) {
        setCreatedBanner(data.report);
        setTitle('');
        setChiefComplaint('');
        setExaminationFindings('');
        setDiagnosis('');
        setTreatmentPlan('');
        setRecommendations('');
        setBp('');
        setHeartRate('');
        setTemperature('');
        setWeight('');
        setFollowUpDate('');
        setShowCreateForm(false);
        loadReports(user, search, reportTypeFilter);
      } else {
        alert(data.message || 'Failed to generate report');
      }
    } catch (err) {
      alert(`Request failed: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handlePdfAction = async (report, download = false) => {
    setPdfBusyId(report.id);
    try {
      await openSoftcopyPdf(report.softcopy_url || `/api/clinical-reports/${report.id}/softcopy`, {
        download,
        filename: report.softcopy_filename || `${report.report_code}.pdf`,
        extraParams: user?.doctor?.id ? { doctor_id: user.doctor.id } : {},
      });
    } catch (err) {
      alert(err.message || 'Unable to open PDF softcopy');
    } finally {
      setPdfBusyId(null);
    }
  };

  const doctorName = user?.doctor?.doctor_name || (user ? `Dr. ${user.first_name} ${user.last_name}` : 'Clinician');

  return (
    <Layout activePage="doctor-reports">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 className="page-title">Patient Visit Reports &amp; Softcopies</h1>
          <p className="page-subtitle">
            Generate clinical visit reports, persist PDF softcopies, and search returning patient visit history
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setShowCreateForm((prev) => !prev)}
        >
          {showCreateForm ? 'Close Report Form' : '+ Generate Patient Report'}
        </button>
      </div>

      {/* Role-scoped privacy banner */}
      <div className="card" style={{ marginBottom: '20px', borderLeft: '4px solid var(--teal)' }}>
        <div className="card-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', padding: '14px 18px' }}>
          <div>
            <strong>Role-Scoped Clinical Archive: {doctorName}</strong>
            <div style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
              Privacy isolation active — you only see reports generated by you, even when a patient has also visited other doctors.
            </div>
          </div>
          <span className="badge badge-low">{reports.length} Report(s) Found</span>
        </div>
      </div>

      {/* Newly created report confirmation */}
      {createdBanner && (
        <div className="card" style={{ marginBottom: '20px', borderLeft: '4px solid #16a34a', background: '#f0fdf4' }}>
          <div className="card-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <strong style={{ color: '#166534' }}>
                Report {createdBanner.report_code} Saved (Visit #{createdBanner.visit_number} for {createdBanner.patient_name})
              </strong>
              <div style={{ fontSize: '13px', color: '#15803d' }}>
                PDF softcopy generated ({createdBanner.softcopy_filename}) and shared with the patient portal.
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => handlePdfAction(createdBanner, false)}
              >
                View PDF Softcopy
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => handlePdfAction(createdBanner, true)}
              >
                Download PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Generate New Patient Report Form */}
      {showCreateForm && (
        <div className="card" style={{ marginBottom: '24px' }}>
          <div className="card-header">
            <h3>Generate New Clinical Visit Report (Auto-Saves PDF Softcopy)</h3>
          </div>
          <div className="card-body">
            <form onSubmit={handleCreateReport}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginBottom: '16px' }}>
                <div className="form-group">
                  <label>Select Patient *</label>
                  <select
                    className="form-control"
                    value={patientId}
                    onChange={(e) => setPatientId(e.target.value)}
                    required
                  >
                    <option value="">-- Choose Patient --</option>
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        PAT-{p.id} (#{p.id}) — {p.name} ({p.email})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label>Report Type</label>
                  <select
                    className="form-control"
                    value={reportType}
                    onChange={(e) => setReportType(e.target.value)}
                  >
                    {REPORT_TYPES.map((rt) => (
                      <option key={rt.value} value={rt.value}>{rt.label}</option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label>Follow-Up Date (Optional)</label>
                  <input
                    type="date"
                    className="form-control"
                    value={followUpDate}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '16px' }}>
                <div className="form-group">
                  <label>Primary Diagnosis *</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g., Controlled Essential Hypertension"
                    value={diagnosis}
                    onChange={(e) => setDiagnosis(e.target.value)}
                    required
                  />
                </div>
                <div className="form-group">
                  <label>Report Title (Optional — auto-filled from diagnosis if blank)</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g., Follow-Up Visit #2 — BP & Medication Review"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px', marginBottom: '16px' }}>
                <div className="form-group">
                  <label>Blood Pressure</label>
                  <input type="text" className="form-control" placeholder="120/80 mmHg" value={bp} onChange={(e) => setBp(e.target.value)} />
                </div>
                <div className="form-group">
                  <label>Heart Rate (bpm)</label>
                  <input type="text" className="form-control" placeholder="74" value={heartRate} onChange={(e) => setHeartRate(e.target.value)} />
                </div>
                <div className="form-group">
                  <label>Temp (°F)</label>
                  <input type="text" className="form-control" placeholder="98.4" value={temperature} onChange={(e) => setTemperature(e.target.value)} />
                </div>
                <div className="form-group">
                  <label>Weight (kg)</label>
                  <input type="text" className="form-control" placeholder="74.5" value={weight} onChange={(e) => setWeight(e.target.value)} />
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '14px' }}>
                <label>Chief Complaint</label>
                <textarea
                  rows="2"
                  className="form-control"
                  placeholder="Patient symptoms, duration, and reason for visit..."
                  value={chiefComplaint}
                  onChange={(e) => setChiefComplaint(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: '14px' }}>
                <label>Clinical Examination Findings</label>
                <textarea
                  rows="2"
                  className="form-control"
                  placeholder="Physical exam, auscultation, or diagnostic review findings..."
                  value={examinationFindings}
                  onChange={(e) => setExaminationFindings(e.target.value)}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '18px' }}>
                <div className="form-group">
                  <label>Treatment Plan</label>
                  <textarea
                    rows="2"
                    className="form-control"
                    placeholder="Medications, therapy adjustments, or diagnostic orders..."
                    value={treatmentPlan}
                    onChange={(e) => setTreatmentPlan(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label>Recommendations &amp; Advice</label>
                  <textarea
                    rows="2"
                    className="form-control"
                    placeholder="Diet, lifestyle, warning signs, and follow-up instructions..."
                    value={recommendations}
                    onChange={(e) => setRecommendations(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '12px' }}>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Generating Report & PDF Softcopy...' : 'Generate & Save Report Softcopy'}
                </button>
                <button type="button" className="btn btn-outline" onClick={() => setShowCreateForm(false)}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Search by Patient Name or ID */}
      <form onSubmit={handleSearchSubmit} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '20px' }}>
        <input
          type="text"
          className="form-control"
          style={{ maxWidth: '380px' }}
          placeholder="Search by Patient Name, ID (e.g. 1 or PAT-1), or Report Code..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="form-control"
          style={{ maxWidth: '210px' }}
          value={reportTypeFilter}
          onChange={(e) => {
            const val = e.target.value;
            setReportTypeFilter(val);
            loadReports(user, search, val);
          }}
        >
          <option value="all">All Report Types</option>
          {REPORT_TYPES.map((rt) => (
            <option key={rt.value} value={rt.value}>{rt.label}</option>
          ))}
        </select>
        <button type="submit" className="btn btn-primary">Search Visits</button>
        {(search || reportTypeFilter !== 'all') && (
          <button type="button" className="btn btn-outline" onClick={handleClearSearch}>Reset</button>
        )}
      </form>

      {/* Multi-Visit Patient Summary Cards */}
      {!loading && patientSummaries.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '16px', marginBottom: '24px' }}>
          {patientSummaries.map((grp) => (
            <div key={grp.patient_id} className="card">
              <div className="card-body">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px' }}>
                  <div>
                    <span className="badge badge-blood" style={{ marginRight: '6px' }}>PAT-{grp.patient_id}</span>
                    <strong>{grp.patient_name}</strong>
                    <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{grp.patient_email}</div>
                  </div>
                  <span className="badge badge-low">{grp.total_visits_with_doctor} Visit(s)</span>
                </div>
                <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginBottom: '10px' }}>
                  Latest visit: {fmtDate(grp.latest_visit_date)}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {grp.reports.slice(0, 3).map((rep) => (
                    <div key={rep.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13px', padding: '6px 8px', background: 'var(--surface-alt, #f8fafc)', borderRadius: '6px' }}>
                      <span>
                        <strong>Visit #{rep.visit_number}</strong> · {rep.diagnosis}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() => setSelectedReport(rep)}
                      >
                        Open
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Full Reports Table */}
      <div className="card">
        <div className="card-header">
          <h3>Generated Clinical Visit Reports ({reports.length})</h3>
        </div>
        <div className="card-body" style={{ padding: 0 }}>
          {loading ? (
            <div style={{ padding: '32px', textAlign: 'center' }}>Loading reports...</div>
          ) : reports.length === 0 ? (
            <div className="empty-state">
              No clinical reports matched your search. Generate a new report above or try another patient name / ID.
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Visit &amp; Date</th>
                  <th>Patient</th>
                  <th>Report &amp; Diagnosis</th>
                  <th>Type</th>
                  <th>Softcopy Actions</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <span className="badge badge-low">Visit #{r.visit_number}</span>
                      <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginTop: '4px' }}>
                        {fmtDate(r.visit_date)}
                      </div>
                    </td>
                    <td>
                      <strong>{r.patient_name}</strong>
                      <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                        ID: #{r.patient_id} · {r.patient_email}
                      </div>
                    </td>
                    <td>
                      <strong>{r.diagnosis}</strong>
                      <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                        {r.report_code} · {r.title}
                      </div>
                    </td>
                    <td>
                      <span className="badge">{r.report_type_label}</span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={() => setSelectedReport(r)}
                        >
                          Details
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={pdfBusyId === r.id}
                          onClick={() => handlePdfAction(r, false)}
                        >
                          View PDF
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          disabled={pdfBusyId === r.id}
                          onClick={() => handlePdfAction(r, true)}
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
      </div>

      {/* Report Detail Modal */}
      {selectedReport && (
        <div className="modal-backdrop show" onClick={() => setSelectedReport(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '680px' }}>
            <div className="modal-header">
              <div>
                <div style={{ fontSize: '12px', color: 'var(--teal)', fontWeight: 600 }}>
                  {selectedReport.report_code} · Visit #{selectedReport.visit_number} ({fmtDate(selectedReport.visit_date)})
                </div>
                <h3>{selectedReport.title}</h3>
              </div>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setSelectedReport(null)}>✕</button>
            </div>
            <div style={{ padding: '16px 0', display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '14px' }}>
              <div>
                <strong>Patient:</strong> {selectedReport.patient_name} (ID: #{selectedReport.patient_id}) · {selectedReport.patient_email}
              </div>
              <div>
                <strong>Primary Diagnosis:</strong> {selectedReport.diagnosis}
              </div>
              {selectedReport.chief_complaint && (
                <div><strong>Chief Complaint:</strong> {selectedReport.chief_complaint}</div>
              )}
              {selectedReport.examination_findings && (
                <div><strong>Examination Findings:</strong> {selectedReport.examination_findings}</div>
              )}
              {selectedReport.vitals_snapshot && Object.keys(selectedReport.vitals_snapshot).length > 0 && (
                <div>
                  <strong>Vitals Snapshot:</strong>{' '}
                  {Object.entries(selectedReport.vitals_snapshot).map(([k, v]) => `${k}: ${v}`).join(' · ')}
                </div>
              )}
              {selectedReport.treatment_plan && (
                <div><strong>Treatment Plan:</strong> {selectedReport.treatment_plan}</div>
              )}
              {selectedReport.recommendations && (
                <div><strong>Recommendations:</strong> {selectedReport.recommendations}</div>
              )}
              {selectedReport.follow_up_date && (
                <div><strong>Follow-Up Date:</strong> {fmtDate(selectedReport.follow_up_date)}</div>
              )}
            </div>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', borderTop: '1px solid var(--border-light, #e2e8f0)', paddingTop: '14px' }}>
              <button type="button" className="btn btn-primary" onClick={() => handlePdfAction(selectedReport, false)}>
                View PDF Softcopy
              </button>
              <button type="button" className="btn btn-outline" onClick={() => handlePdfAction(selectedReport, true)}>
                Download PDF
              </button>
              <button type="button" className="btn btn-outline" onClick={() => setSelectedReport(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
