import React, { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import { getUser, getDjangoBase, getAuthHeaders } from '../lib/api';

const STATUS_BADGE = {
  requested: { label: 'Requested', cls: 'status-pending' },
  admitted: { label: 'Admitted', cls: 'status-confirmed' },
  discharge_requested: { label: 'Doctor Cleared for Discharge', cls: 'status-pending' },
  discharged: { label: 'Discharged', cls: 'status-completed' },
  cancelled: { label: 'Cancelled', cls: 'status-cancelled' },
};

export default function HospitalBedsPage() {
  const [user, setUser] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [summary, setSummary] = useState({ total_beds: 0, occupied_beds: 0, available_beds: 0, occupancy_rate: 0 });
  const [admissions, setAdmissions] = useState([]);
  const [loading, setLoading] = useState(true);

  const [selectedDeptId, setSelectedDeptId] = useState('');
  const [urgency, setUrgency] = useState('routine');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const loadData = (currentUser) => {
    const u = currentUser || user || getUser();
    if (!u) return;
    setLoading(true);
    Promise.all([
      fetch(`${getDjangoBase()}/erp/beds`, { headers: getAuthHeaders() }).then((r) => r.json()),
      fetch(`${getDjangoBase()}/erp/bed-admissions?patient_id=${u.id}`, { headers: getAuthHeaders() }).then((r) => r.json()),
    ])
      .then(([bedsRes, admRes]) => {
        if (bedsRes?.success) {
          const depts = bedsRes.departments || [];
          setDepartments(depts);
          setSummary(bedsRes.summary || { total_beds: 0, occupied_beds: 0, available_beds: 0, occupancy_rate: 0 });
          if (!selectedDeptId && depts.length > 0) {
            setSelectedDeptId(String(depts[0].id));
          }
        }
        if (admRes?.success) {
          setAdmissions(admRes.admissions || []);
        }
      })
      .catch(() => setErrorMsg('Unable to load hospital bed availability.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    const u = getUser();
    if (u) {
      setUser(u);
      loadData(u);
    }
  }, []);

  const hasActiveAdmission = admissions.some((a) =>
    ['requested', 'admitted', 'discharge_requested'].includes(a.status)
  );

  const handleRequestBed = (e) => {
    e.preventDefault();
    if (!user || !selectedDeptId) return;
    setErrorMsg('');
    setStatusMsg('');
    setSubmitting(true);
    fetch(`${getDjangoBase()}/erp/bed-admissions`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        department_id: Number(selectedDeptId),
        patient_id: user.id,
        urgency,
        reason: reason.trim(),
        requested_by_role: 'patient',
      }),
    })
      .then((r) => r.json().then((body) => ({ ok: r.ok, body })))
      .then(({ ok, body }) => {
        if (!ok || !body.success) {
          setErrorMsg(body.message || 'Could not submit bed request.');
          return;
        }
        setStatusMsg(`Bed request ${body.admission.admission_code} submitted for ${body.admission.department_name}.`);
        setReason('');
        setUrgency('routine');
        loadData(user);
      })
      .catch(() => setErrorMsg('Network error submitting bed request.'))
      .finally(() => setSubmitting(false));
  };

  const handleCancelRequest = (adm) => {
    setErrorMsg('');
    setStatusMsg('');
    fetch(`${getDjangoBase()}/erp/bed-admissions`, {
      method: 'PATCH',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: adm.id,
        action: 'cancel',
      }),
    })
      .then((r) => r.json().then((body) => ({ ok: r.ok, body })))
      .then(({ ok, body }) => {
        if (!ok || !body.success) {
          setErrorMsg(body.message || 'Could not cancel bed request.');
          return;
        }
        setStatusMsg(`Bed request ${adm.admission_code} cancelled.`);
        loadData(user);
      })
      .catch(() => setErrorMsg('Network error cancelling bed request.'));
  };

  return (
    <Layout activePage="hospital-beds">
      <div className="page-header">
        <div>
          <h1 className="page-title">Hospital Beds &amp; Admission</h1>
          <p className="page-subtitle">
            View real-time ward bed availability, request an inpatient bed, and track your admission status
          </p>
        </div>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px' }}>
          {statusMsg}
          <button style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMsg('')}>✕</button>
        </div>
      )}
      {errorMsg && (
        <div className="alert alert-danger" style={{ marginBottom: '20px' }}>
          {errorMsg}
          <button style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setErrorMsg('')}>✕</button>
        </div>
      )}

      {/* Summary Banner */}
      <div className="card" style={{ marginBottom: '24px', background: '#1a1714', color: '#fff' }}>
        <div className="card-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <div style={{ fontSize: '12px', letterSpacing: '1px', color: 'var(--teal-mid)', textTransform: 'uppercase' }}>
              LIVE HOSPITAL BED AVAILABILITY
            </div>
            <div style={{ fontSize: '36px', fontWeight: 800, marginTop: '4px' }}>
              {summary.available_beds} <span style={{ fontSize: '16px', fontWeight: 500, color: '#cbd5e1' }}>beds available</span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '24px', fontSize: '14px', color: '#e2e8f0' }}>
            <div><strong>{summary.total_beds}</strong><div style={{ fontSize: '12px', color: '#94a3b8' }}>Total Beds</div></div>
            <div><strong>{summary.occupied_beds}</strong><div style={{ fontSize: '12px', color: '#94a3b8' }}>Occupied</div></div>
            <div><strong>{summary.occupancy_rate}%</strong><div style={{ fontSize: '12px', color: '#94a3b8' }}>Occupancy</div></div>
          </div>
        </div>
      </div>

      {/* Ward Cards */}
      <h3 style={{ marginBottom: '14px', fontSize: '18px' }}>🏥 Ward Bed Availability</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px', marginBottom: '28px' }}>
        {loading && departments.length === 0 ? (
          <div className="card"><div className="card-body">Loading ward availability...</div></div>
        ) : (
          departments.map((dept) => {
            const isFull = dept.available_beds <= 0;
            const isLimited = dept.occupancy_percentage >= 80;
            return (
              <div key={dept.id} className="card bed-dept-card">
                <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <strong style={{ fontSize: '15px' }}>{dept.name}</strong>
                  <span className={`status-pill ${isFull ? 'status-cancelled' : (isLimited ? 'status-pending' : 'status-confirmed')}`}>
                    {dept.status_label}
                  </span>
                </div>
                <div className="card-body">
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '14px' }}>
                    <span>Available: <strong>{dept.available_beds}</strong></span>
                    <span style={{ color: 'var(--ink-muted)' }}>{dept.occupied_beds} / {dept.total_beds} occupied</span>
                  </div>
                  <div className="progress-bar-container" style={{ height: '8px', marginBottom: '12px' }}>
                    <div
                      className="progress-bar-fill"
                      style={{
                        width: `${dept.occupancy_percentage}%`,
                        background: isLimited ? 'var(--red-urgent)' : 'var(--teal)',
                      }}
                    />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13px', gap: '8px' }}>
                    <span style={{ color: 'var(--ink-muted)' }}>Head: {dept.head_doctor}</span>
                    <button
                      type="button"
                      className="btn-tiny btn-tiny-primary"
                      disabled={hasActiveAdmission}
                      onClick={() => {
                        setSelectedDeptId(String(dept.id));
                        document.getElementById('bed-request-form')?.scrollIntoView({ behavior: 'smooth' });
                      }}
                    >
                      Request Bed
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Request Bed Form & Active Admissions */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 1fr) minmax(360px, 1.7fr)', gap: '24px', alignItems: 'start' }}>
        <div className="card" id="bed-request-form">
          <div className="card-header">
            <h3 className="card-title">🛏️ Request a Ward Bed</h3>
          </div>
          <div className="card-body">
            {hasActiveAdmission ? (
              <div style={{ fontSize: '14px', color: 'var(--ink-muted)' }}>
                You already have an active bed request or inpatient admission. You can track its status or cancel a pending request on the right.
              </div>
            ) : (
              <form onSubmit={handleRequestBed}>
                <div className="form-group">
                  <label>Department / Ward</label>
                  <select
                    className="form-control"
                    value={selectedDeptId}
                    onChange={(e) => setSelectedDeptId(e.target.value)}
                    required
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.name} ({d.available_beds} available)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label>Urgency</label>
                  <select className="form-control" value={urgency} onChange={(e) => setUrgency(e.target.value)}>
                    <option value="routine">Routine</option>
                    <option value="urgent">Urgent</option>
                    <option value="emergency">Emergency</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Reason / Symptoms</label>
                  <textarea
                    className="form-control"
                    rows={3}
                    placeholder="Briefly describe why you need inpatient care..."
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    required
                  />
                </div>
                <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={submitting}>
                  {submitting ? 'Submitting Request...' : 'Submit Bed Request'}
                </button>
              </form>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">📋 My Bed Requests &amp; Admissions</h3>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            {loading ? (
              <div style={{ padding: '24px', textAlign: 'center' }}>Loading admissions...</div>
            ) : admissions.length === 0 ? (
              <div className="empty-state">No bed requests or admissions yet.</div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Ward</th>
                    <th>Status</th>
                    <th>Bed #</th>
                    <th>Attending Doctor</th>
                    <th>Notes &amp; Action</th>
                  </tr>
                </thead>
                <tbody>
                  {admissions.map((adm) => {
                    const badge = STATUS_BADGE[adm.status] || { label: adm.status, cls: 'status-pending' };
                    return (
                      <tr key={adm.id}>
                        <td>
                          <code>{adm.admission_code}</code>
                          <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>{adm.urgency.toUpperCase()}</div>
                        </td>
                        <td>
                          <strong>{adm.department_name}</strong>
                          {adm.reason && <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{adm.reason}</div>}
                        </td>
                        <td>
                          <span className={`status-pill ${badge.cls}`}>{badge.label}</span>
                        </td>
                        <td>{adm.bed_number ? <strong>{adm.bed_number}</strong> : <span style={{ color: 'var(--ink-muted)' }}>Pending</span>}</td>
                        <td>{adm.attending_doctor_name}</td>
                        <td>
                          {adm.clinical_notes && (
                            <div style={{ fontSize: '12px', marginBottom: '6px' }}>
                              <strong>Doctor:</strong> {adm.clinical_notes}
                            </div>
                          )}
                          {adm.admin_notes && (
                            <div style={{ fontSize: '12px', marginBottom: '6px', color: 'var(--ink-muted)' }}>
                              <strong>Desk:</strong> {adm.admin_notes}
                            </div>
                          )}
                          {adm.status === 'requested' && (
                            <button
                              type="button"
                              className="btn-tiny"
                              onClick={() => handleCancelRequest(adm)}
                            >
                              Cancel Request
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </Layout>
  );
}
