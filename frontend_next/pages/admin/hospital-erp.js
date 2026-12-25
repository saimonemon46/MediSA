import React, { useState, useEffect } from 'react';
import Layout from '../../components/Layout';
import { getDjangoBase, getAuthHeaders } from '../../lib/api';

export default function AdminHospitalErp() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [admFilter, setAdmFilter] = useState('all');
  const [bedInputs, setBedInputs] = useState({});
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const fetchErpData = () => {
    setLoading(true);
    fetch(`${getDjangoBase()}/admin/hospital-erp`, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setData(res);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchErpData();
  }, []);

  const handleUpdateBeds = (deptId, newOccupied) => {
    fetch(`${getDjangoBase()}/admin/hospital-erp`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        department_id: deptId,
        occupied_beds: Math.max(0, newOccupied)
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg('Hospital bed occupancy updated.');
          fetchErpData();
        }
      });
  };

  const handleAssignWard = (item) => {
    setErrorMsg('');
    fetch(`${getDjangoBase()}/admin/hospital-erp`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        action: 'assign_ward',
        ticket: item.ticket,
        patient_id: item.patient_id,
        condition: item.condition,
        recommended_specialist: item.recommended_specialist
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(res.message || `Assigned ${item.ticket} to ward.`);
          fetchErpData();
        } else {
          setErrorMsg(res.message || 'Unable to assign ward.');
        }
      });
  };

  const handleBedAdmissionAction = (adm, action) => {
    setErrorMsg('');
    setStatusMsg('');
    const payload = { id: adm.id, action };
    if (action === 'admit' && bedInputs[adm.id]) {
      payload.bed_number = bedInputs[adm.id].trim();
    }
    fetch(`${getDjangoBase()}/erp/bed-admissions`, {
      method: 'PATCH',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    })
      .then((r) => r.json().then((body) => ({ ok: r.ok, body })))
      .then(({ ok, body }) => {
        if (!ok || !body.success) {
          setErrorMsg(body.message || 'Bed admission update failed.');
          return;
        }
        const labels = {
          admit: `Approved ${adm.admission_code} — assigned Bed ${body.admission.bed_number} to ${adm.patient_name}.`,
          discharge: `Discharged ${adm.patient_name} and released Bed ${adm.bed_number || ''} in ${adm.department_name}.`,
          cancel: `Declined bed request ${adm.admission_code}.`,
        };
        setStatusMsg(labels[action] || 'Bed admission updated.');
        fetchErpData();
      })
      .catch(() => setErrorMsg('Network error updating bed admission.'));
  };

  const filteredQueue = data?.live_queue?.filter((item) => {
    if (filter === 'all') return true;
    return item.urgency === filter;
  }) || [];

  const filteredAdmissions = data?.bed_admissions?.filter((adm) => {
    if (admFilter === 'all') return true;
    return adm.status === admFilter;
  }) || [];

  return (
    <Layout activePage="admin-hospital-erp">
      <div className="page-header">
        <div>
          <h1 className="page-title">Hospital ERP & Real-Time Intake Board</h1>
          <p className="page-subtitle">Multi-ward bed allocation, emergency triage queue intake, and clinical department capacity</p>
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

      {/* Hospital Ward Bed Occupancy Cards */}
      <h3 style={{ marginBottom: '16px', fontSize: '18px' }}>🏥 Ward & Department Bed Capacity</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '18px', marginBottom: '32px' }}>
        {data?.departments?.map((dept) => {
          const isHigh = dept.occupancy_percentage >= 80;
          return (
            <div key={dept.id} className="card bed-dept-card">
              <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '15px' }}>{dept.name}</strong>
                <span className={`status-pill ${isHigh ? 'status-cancelled' : 'status-confirmed'}`}>
                  {dept.occupancy_percentage}% Occupied
                </span>
              </div>
              <div className="card-body">
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <span>Occupied: <strong>{dept.occupied_beds}</strong> / {dept.total_beds}</span>
                  <span style={{ color: 'var(--ink-muted)' }}>Avail: {dept.available_beds} beds</span>
                </div>
                <div className="progress-bar-container" style={{ height: '8px', marginBottom: '14px' }}>
                  <div
                    className="progress-bar-fill"
                    style={{
                      width: `${dept.occupancy_percentage}%`,
                      background: isHigh ? 'var(--red-urgent)' : 'var(--teal)'
                    }}
                  ></div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13px' }}>
                  <span style={{ color: 'var(--ink-muted)' }}>Head: {dept.head_doctor}</span>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      className="btn-tiny"
                      title="Discharge patient"
                      onClick={() => handleUpdateBeds(dept.id, dept.occupied_beds - 1)}
                    >
                      -1 Bed
                    </button>
                    <button
                      className="btn-tiny btn-tiny-primary"
                      title="Admit patient"
                      disabled={dept.occupied_beds >= dept.total_beds}
                      onClick={() => handleUpdateBeds(dept.id, dept.occupied_beds + 1)}
                    >
                      +1 Admit
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bed Requests & Inpatient Admissions */}
      <div className="card" style={{ marginBottom: '32px' }}>
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h3 className="card-title">🛏️ Bed Requests &amp; Inpatient Admissions</h3>
            <small style={{ color: 'var(--ink-muted)' }}>Approve patient &amp; doctor bed requests, assign bed numbers, and finalize discharges</small>
          </div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {['all', 'requested', 'admitted', 'discharge_requested', 'discharged'].map((f) => (
              <button
                key={f}
                className={`btn-tab ${admFilter === f ? 'active' : ''}`}
                onClick={() => setAdmFilter(f)}
              >
                {f.replace('_', ' ').toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className="card-body" style={{ padding: 0 }}>
          {loading ? (
            <div style={{ padding: '24px', textAlign: 'center' }}>Loading bed admissions...</div>
          ) : filteredAdmissions.length === 0 ? (
            <div className="empty-state">No bed requests or admissions match this filter.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Patient</th>
                  <th>Ward / Doctor</th>
                  <th>Status</th>
                  <th>Bed # / Notes</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredAdmissions.map((adm) => (
                  <tr key={adm.id}>
                    <td>
                      <code>{adm.admission_code}</code>
                      <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>
                        {adm.urgency.toUpperCase()} · by {adm.requested_by_role}
                      </div>
                    </td>
                    <td>
                      <strong>{adm.patient_name}</strong>
                      {adm.reason && <div style={{ fontSize: '12px', color: 'var(--ink-muted)', maxWidth: '210px' }}>{adm.reason}</div>}
                    </td>
                    <td>
                      <strong>{adm.department_name}</strong>
                      <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{adm.attending_doctor_name}</div>
                    </td>
                    <td>
                      <span
                        className={`status-pill ${
                          adm.status === 'admitted'
                            ? 'status-confirmed'
                            : adm.status === 'discharge_requested'
                            ? 'status-pending'
                            : adm.status === 'discharged'
                            ? 'status-completed'
                            : adm.status === 'cancelled'
                            ? 'status-cancelled'
                            : 'status-pending'
                        }`}
                      >
                        {adm.status === 'discharge_requested' ? 'Doctor Cleared' : adm.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td>
                      {adm.status === 'requested' ? (
                        <input
                          type="text"
                          className="form-control"
                          style={{ fontSize: '12px', padding: '5px 8px', width: '120px' }}
                          placeholder="Auto Bed #"
                          value={bedInputs[adm.id] || ''}
                          onChange={(e) => setBedInputs((prev) => ({ ...prev, [adm.id]: e.target.value }))}
                        />
                      ) : (
                        <div>
                          <strong>{adm.bed_number || '—'}</strong>
                          {adm.clinical_notes && (
                            <div style={{ fontSize: '11px', color: 'var(--ink-muted)', maxWidth: '200px' }}>
                              {adm.clinical_notes}
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        {adm.status === 'requested' && (
                          <>
                            <button
                              type="button"
                              className="btn-tiny btn-tiny-primary"
                              onClick={() => handleBedAdmissionAction(adm, 'admit')}
                            >
                              Approve &amp; Assign Bed
                            </button>
                            <button
                              type="button"
                              className="btn-tiny"
                              onClick={() => handleBedAdmissionAction(adm, 'cancel')}
                            >
                              Decline
                            </button>
                          </>
                        )}
                        {(adm.status === 'admitted' || adm.status === 'discharge_requested') && (
                          <button
                            type="button"
                            className="btn-tiny btn-tiny-primary"
                            onClick={() => handleBedAdmissionAction(adm, 'discharge')}
                          >
                            Discharge &amp; Release Bed
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Live Emergency Triage Intake Queue */}
      <div className="card">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h3 className="card-title">🚨 Real-Time Emergency Triage Intake Stream</h3>
            <small style={{ color: 'var(--ink-muted)' }}>Live intake feed connected to patient AI triage reports</small>
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            {['all', 'urgent', 'high', 'medium', 'low'].map((f) => (
              <button
                key={f}
                className={`btn-tab ${filter === f ? 'active' : ''}`}
                onClick={() => setFilter(f)}
              >
                {f.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="card-body" style={{ padding: 0 }}>
          {loading ? (
            <div style={{ padding: '30px', textAlign: 'center' }}>Streaming triage cases...</div>
          ) : filteredQueue.length === 0 ? (
            <div className="empty-state">No triage intake cases found matching this urgency filter.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Patient Name</th>
                  <th>Urgency</th>
                  <th>Condition Inferred</th>
                  <th>Key Symptoms</th>
                  <th>Recommended Specialist</th>
                  <th>Intake Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredQueue.map((item) => (
                  <tr key={item.id}>
                    <td><code>{item.ticket}</code></td>
                    <td><strong>{item.patient_name}</strong></td>
                    <td>
                      <span className={`urgency-tag tag-${item.urgency}`}>
                        {item.urgency.toUpperCase()}
                      </span>
                    </td>
                    <td><strong>{item.condition}</strong></td>
                    <td style={{ maxWidth: '220px' }}>
                      <small>{item.symptoms}</small>
                    </td>
                    <td>{item.recommended_specialist}</td>
                    <td>
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => handleAssignWard(item)}
                      >
                        Assign Ward
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </Layout>
  );
}
