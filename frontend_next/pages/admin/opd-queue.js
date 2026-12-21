import React, { useState, useEffect } from 'react';
import Layout from '../../components/Layout';
import { getDjangoBase, getAuthHeaders } from '../../lib/api';

export default function AdminOpdQueue() {
  const [data, setData] = useState(null);
  const [patients, setPatients] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showIssueModal, setShowIssueModal] = useState(false);
  const [dept, setDept] = useState('Cardiology OPD Room 104');
  const [patientId, setPatientId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const fetchAllQueue = () => {
    setLoading(true);
    fetch(`${getDjangoBase()}/erp/queue-tokens`, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setData(res);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchAllQueue();
    Promise.all([
      fetch(`${getDjangoBase()}/admin/patients?page_size=50`, { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => ({})),
      fetch(`${getDjangoBase()}/admin/doctors?page_size=50`, { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => ({})),
    ]).then(([patRes, docRes]) => {
      if (patRes?.success && patRes.patients?.length) {
        setPatients(patRes.patients);
        setPatientId(String(patRes.patients[0].id));
      }
      if (docRes?.success && docRes.doctors?.length) {
        setDoctors(docRes.doctors);
        setDoctorId(String(docRes.doctors[0].id));
      }
    });
  }, []);

  const handleIssueToken = (e) => {
    e.preventDefault();
    if (!patientId) return;
    fetch(`${getDjangoBase()}/erp/queue-tokens`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        patient_id: parseInt(patientId, 10),
        doctor_id: doctorId ? parseInt(doctorId, 10) : null,
        department: dept
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`Token ${res.token_number} issued successfully!`);
          setShowIssueModal(false);
          fetchAllQueue();
        }
      });
  };

  const handleUpdateTokenStatus = (tokenId, nextStatus) => {
    fetch(`${getDjangoBase()}/erp/queue-tokens`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        action: 'update_status',
        id: tokenId,
        status: nextStatus
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`Token ${res.token_number} updated to ${res.status}.`);
          fetchAllQueue();
        }
      });
  };

  const queue = data?.queue || [];

  return (
    <Layout activePage="admin-opd-queue">
      <div className="page-header">
        <div>
          <h1 className="page-title">Hospital-Wide OPD Live Queue Board</h1>
          <p className="page-subtitle">Central reception token dispatch, waiting room display, and clinical station tracking</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowIssueModal(true)}>
          + Issue Walk-in OPD Token
        </button>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px' }}>
          {statusMsg}
          <button style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMsg('')}>✕</button>
        </div>
      )}

      {/* Live Reception Status Chips */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', marginBottom: '24px' }}>
        <div className="card">
          <div className="stat-label">TOTAL QUEUED TODAY</div>
          <div className="stat-value">{queue.length}</div>
          <div className="stat-desc">Tokens generated across all departments</div>
        </div>
        <div className="card">
          <div className="stat-label">CURRENTLY CALLING</div>
          <div className="stat-value text-teal">{data?.currently_calling || 'None'}</div>
          <div className="stat-desc">Active in consultation chambers</div>
        </div>
        <div className="card">
          <div className="stat-label">PATIENTS WAITING</div>
          <div className="stat-value text-amber">{queue.filter((q) => q.status === 'waiting').length}</div>
          <div className="stat-desc">Average wait: ~15 mins</div>
        </div>
      </div>

      {/* Queue Table */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">Live Tokens Dispatch Register</h3>
        </div>
        <div className="card-body" style={{ padding: 0 }}>
          {loading ? (
            <div style={{ padding: '30px', textAlign: 'center' }}>Loading register...</div>
          ) : queue.length === 0 ? (
            <div className="empty-state">No tokens currently active.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Token #</th>
                  <th>Patient</th>
                  <th>Department / Chamber</th>
                  <th>Assigned Physician</th>
                  <th>Status</th>
                  <th>Wait Time</th>
                  <th>Controls</th>
                </tr>
              </thead>
              <tbody>
                {queue.map((item) => (
                  <tr key={item.id} className={item.status === 'calling' ? 'selected-row' : ''}>
                    <td>
                      <code style={{ fontSize: '15px', fontWeight: 'bold' }}>{item.token_number}</code>
                    </td>
                    <td><strong>{item.patient_name}</strong></td>
                    <td>{item.department}</td>
                    <td>{item.doctor_name}</td>
                    <td>
                      <span className={`status-pill ${item.status === 'calling' ? 'status-confirmed' : (item.status === 'completed' ? 'status-completed' : 'status-pending')}`}>
                        {item.status.toUpperCase()}
                      </span>
                    </td>
                    <td>{item.status === 'calling' ? 'In Chamber' : `${item.estimated_wait_mins} mins`}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        {item.status === 'waiting' && (
                          <button className="btn btn-sm btn-primary" onClick={() => handleUpdateTokenStatus(item.id, 'calling')}>
                            Call
                          </button>
                        )}
                        {item.status !== 'completed' && (
                          <button className="btn btn-sm btn-outline" onClick={() => handleUpdateTokenStatus(item.id, 'completed')}>
                            Complete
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

      {/* Issue Token Modal */}
      {showIssueModal && (
        <div className="emergency-modal-overlay" onClick={() => setShowIssueModal(false)}>
          <div className="emergency-modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '500px' }}>
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px' }}>
              <h3 className="card-title">Issue Walk-in OPD Queue Token</h3>
              <button className="btn-close" onClick={() => setShowIssueModal(false)}>✕</button>
            </div>
            <div className="card-body" style={{ padding: '20px' }}>
              <form onSubmit={handleIssueToken}>
                <div className="form-group" style={{ marginBottom: '16px' }}>
                  <label>Department / Clinic Chamber</label>
                  <select className="form-control" value={dept} onChange={(e) => setDept(e.target.value)}>
                    <option value="Cardiology OPD Room 104">Cardiology OPD (Room 104)</option>
                    <option value="Internal Medicine Chamber 201">Internal Medicine (Chamber 201)</option>
                    <option value="Emergency & Trauma Ward">Emergency & Trauma Ward</option>
                    <option value="Pediatrics Clinic Room 108">Pediatrics Clinic (Room 108)</option>
                    <option value="General Surgery Chamber 302">General Surgery (Chamber 302)</option>
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: '16px' }}>
                  <label>Assigned Physician</label>
                  <select className="form-control" value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
                    <option value="">Auto-match by department</option>
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.doctor_name} ({d.specialization})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: '20px' }}>
                  <label>Patient *</label>
                  <select className="form-control" value={patientId} onChange={(e) => setPatientId(e.target.value)} required>
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.email})
                      </option>
                    ))}
                  </select>
                </div>

                <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                  Generate Token & Dispatch
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
