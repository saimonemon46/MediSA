import React, { useEffect, useState } from 'react';
import Layout from '../../components/Layout';
import { getUser, getDjangoBase, getAuthHeaders } from '../../lib/api';

const STATUS_BADGE = {
  requested: { label: 'Awaiting Admin Bed Desk', cls: 'status-pending' },
  admitted: { label: 'Admitted', cls: 'status-confirmed' },
  discharge_requested: { label: 'Discharge Requested', cls: 'status-pending' },
  discharged: { label: 'Discharged', cls: 'status-completed' },
  cancelled: { label: 'Cancelled', cls: 'status-cancelled' },
};

export default function DoctorBedsPage() {
  const [user, setUser] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [patients, setPatients] = useState([]);
  const [admissions, setAdmissions] = useState([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [noteDrafts, setNoteDrafts] = useState({});

  const [patientId, setPatientId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [urgency, setUrgency] = useState('urgent');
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
      fetch(`${getDjangoBase()}/erp/bed-admissions`, { headers: getAuthHeaders() }).then((r) => r.json()),
      fetch(`${getDjangoBase()}/doctor/patients?doctor_id=${u.id}`, { headers: getAuthHeaders() }).then((r) => r.json()),
    ])
      .then(([bedsRes, admRes, patRes]) => {
        if (bedsRes?.success) {
          const depts = bedsRes.departments || [];
          setDepartments(depts);
          if (!departmentId && depts.length > 0) setDepartmentId(String(depts[0].id));
        }
        if (admRes?.success) {
          const list = admRes.admissions || [];
          setAdmissions(list);
          const drafts = {};
          list.forEach((a) => {
            drafts[a.id] = a.clinical_notes || '';
          });
          setNoteDrafts(drafts);
        }
        if (patRes?.success) {
          const pList = patRes.patients || [];
          setPatients(pList);
          if (!patientId && pList.length > 0) setPatientId(String(pList[0].id));
        }
      })
      .catch(() => setErrorMsg('Unable to load ward bed data.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    const u = getUser();
    if (u) {
      setUser(u);
      loadData(u);
    }
  }, []);

  const handleRecommendAdmission = (e) => {
    e.preventDefault();
    if (!user || !patientId || !departmentId) return;
    setErrorMsg('');
    setStatusMsg('');
    setSubmitting(true);
    fetch(`${getDjangoBase()}/erp/bed-admissions`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        patient_id: Number(patientId),
        department_id: Number(departmentId),
        doctor_id: user.id,
        urgency,
        reason: reason.trim(),
        requested_by_role: 'doctor',
      }),
    })
      .then((r) => r.json().then((body) => ({ ok: r.ok, body })))
      .then(({ ok, body }) => {
        if (!ok || !body.success) {
          setErrorMsg(body.message || 'Could not submit admission recommendation.');
          return;
        }
        setStatusMsg(`Admission request ${body.admission.admission_code} submitted for ${body.admission.patient_name}.`);
        setReason('');
        loadData(user);
      })
      .catch(() => setErrorMsg('Network error submitting admission request.'))
      .finally(() => setSubmitting(false));
  };

  const handleAction = (admId, action, clinicalNotes = undefined) => {
    setErrorMsg('');
    setStatusMsg('');
    const payload = { id: admId, action };
    if (clinicalNotes !== undefined) payload.clinical_notes = clinicalNotes;
    fetch(`${getDjangoBase()}/erp/bed-admissions`, {
      method: 'PATCH',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    })
      .then((r) => r.json().then((body) => ({ ok: r.ok, body })))
      .then(({ ok, body }) => {
        if (!ok || !body.success) {
          setErrorMsg(body.message || 'Action failed.');
          return;
        }
        const labels = {
          update_notes: 'Clinical note saved.',
          request_discharge: `Cleared ${body.admission.patient_name} for discharge. Admin desk notified.`,
          cancel: `Bed request ${body.admission.admission_code} cancelled.`,
        };
        setStatusMsg(labels[action] || 'Admission updated.');
        loadData(user);
      })
      .catch(() => setErrorMsg('Network error updating admission.'));
  };

  const filtered = admissions.filter((a) => filter === 'all' || a.status === filter);

  return (
    <Layout activePage="doctor-beds">
      <div className="page-header">
        <div>
          <h1 className="page-title">Ward Beds &amp; Inpatient Admissions</h1>
          <p className="page-subtitle">
            Monitor live ward capacity, recommend patient admissions, update inpatient notes, and clear patients for discharge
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

      {/* Live Ward Bed Capacity */}
      <h3 style={{ marginBottom: '14px', fontSize: '18px' }}>🏥 Live Ward Capacity</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '14px', marginBottom: '28px' }}>
        {departments.map((dept) => {
          const isLimited = dept.occupancy_percentage >= 80;
          return (
            <div key={dept.id} className="card bed-dept-card">
              <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '14px' }}>{dept.name}</strong>
                <span className={`status-pill ${isLimited ? 'status-cancelled' : 'status-confirmed'}`}>
                  {dept.available_beds} Free
                </span>
              </div>
              <div className="card-body">
                <div style={{ fontSize: '13px', marginBottom: '6px' }}>
                  Occupied: <strong>{dept.occupied_beds}</strong> / {dept.total_beds} ({dept.occupancy_percentage}%)
                </div>
                <div className="progress-bar-container" style={{ height: '7px' }}>
                  <div
                    className="progress-bar-fill"
                    style={{
                      width: `${dept.occupancy_percentage}%`,
                      background: isLimited ? 'var(--red-urgent)' : 'var(--teal)',
                    }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Recommend Admission Form */}
      <div className="card" style={{ marginBottom: '28px' }}>
        <div className="card-header">
          <h3 className="card-title">➕ Recommend Patient Admission</h3>
        </div>
        <div className="card-body">
          <form onSubmit={handleRecommendAdmission} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '14px', alignItems: 'end' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Patient</label>
              <select className="form-control" value={patientId} onChange={(e) => setPatientId(e.target.value)} required>
                {patients.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name} ({p.email})
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Ward / Department</label>
              <select className="form-control" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required>
                {departments.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.name} ({d.available_beds} avail)
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Urgency</label>
              <select className="form-control" value={urgency} onChange={(e) => setUrgency(e.target.value)}>
                <option value="routine">Routine</option>
                <option value="urgent">Urgent</option>
                <option value="emergency">Emergency</option>
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Clinical Reason</label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g., Telemetry observation"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Submitting...' : 'Recommend Bed'}
            </button>
          </form>
        </div>
      </div>

      {/* Ward Admissions Table */}
      <div className="card">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <h3 className="card-title">🛏️ Ward Admissions &amp; Bed Requests</h3>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {['all', 'requested', 'admitted', 'discharge_requested', 'discharged'].map((f) => (
              <button
                key={f}
                className={`btn-tab ${filter === f ? 'active' : ''}`}
                onClick={() => setFilter(f)}
              >
                {f.replace('_', ' ').toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className="card-body" style={{ padding: 0 }}>
          {loading ? (
            <div style={{ padding: '24px', textAlign: 'center' }}>Loading admissions...</div>
          ) : filtered.length === 0 ? (
            <div className="empty-state">No bed admissions matching this filter.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Patient</th>
                  <th>Ward / Bed</th>
                  <th>Status</th>
                  <th>Clinical Notes</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((adm) => {
                  const badge = STATUS_BADGE[adm.status] || { label: adm.status, cls: 'status-pending' };
                  return (
                    <tr key={adm.id}>
                      <td>
                        <code>{adm.admission_code}</code>
                        <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>{adm.urgency.toUpperCase()}</div>
                      </td>
                      <td>
                        <strong>{adm.patient_name}</strong>
                        {adm.reason && <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{adm.reason}</div>}
                      </td>
                      <td>
                        <strong>{adm.department_name}</strong>
                        <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                          Bed: {adm.bed_number || 'Unassigned'}
                        </div>
                      </td>
                      <td>
                        <span className={`status-pill ${badge.cls}`}>{badge.label}</span>
                      </td>
                      <td style={{ minWidth: '220px' }}>
                        {adm.status === 'admitted' ? (
                          <input
                            type="text"
                            className="form-control"
                            style={{ fontSize: '12px', padding: '6px 8px' }}
                            value={noteDrafts[adm.id] ?? ''}
                            onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [adm.id]: e.target.value }))}
                            placeholder="Add inpatient round note..."
                          />
                        ) : (
                          <small>{adm.clinical_notes || '—'}</small>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {adm.status === 'admitted' && (
                            <>
                              <button
                                type="button"
                                className="btn-tiny"
                                onClick={() => handleAction(adm.id, 'update_notes', noteDrafts[adm.id] ?? '')}
                              >
                                Save Note
                              </button>
                              <button
                                type="button"
                                className="btn-tiny btn-tiny-primary"
                                onClick={() => handleAction(adm.id, 'request_discharge', noteDrafts[adm.id] ?? '')}
                              >
                                Clear for Discharge
                              </button>
                            </>
                          )}
                          {adm.status === 'requested' && (
                            <button
                              type="button"
                              className="btn-tiny"
                              onClick={() => handleAction(adm.id, 'cancel')}
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </Layout>
  );
}
