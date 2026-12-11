import React, { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import { getUser, getDjangoBase, getAuthHeaders } from '../lib/api';

export default function PatientOpdQueue() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [dept, setDept] = useState('Cardiology OPD Room 104');
  const [statusMsg, setStatusMsg] = useState('');

  const fetchQueue = () => {
    const u = getUser();
    const uid = u?.id || 1;
    fetch(`${getDjangoBase()}/erp/queue-tokens?patient_id=${uid}`, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) setData(res);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchQueue();
    const timer = setInterval(fetchQueue, 10000);
    return () => clearInterval(timer);
  }, []);

  const handleRequestToken = (e) => {
    e.preventDefault();
    const u = getUser();
    if (!u) return;
    fetch(`${getDjangoBase()}/erp/queue-tokens`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        patient_id: u.id,
        department: dept,
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`Token ${res.token_number} issued for ${dept} (${res.doctor_name || 'Duty Physician'}).`);
          fetchQueue();
        }
      });
  };

  const queue = data?.queue || [];

  return (
    <Layout activePage="opd-queue">
      <div className="page-header">
        <div>
          <h1 className="page-title">My OPD Waiting Room & Live Queue</h1>
          <p className="page-subtitle">Track your outpatient consultation token status and check in for an OPD department</p>
        </div>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px' }}>
          {statusMsg}
        </div>
      )}

      <div className="card" style={{ background: '#1a1714', color: '#fff', textAlign: 'center', padding: '28px', marginBottom: '24px' }}>
        <div style={{ fontSize: '12px', letterSpacing: '1px', color: 'var(--teal-mid)', textTransform: 'uppercase' }}>
          CURRENTLY CALLING FOR MY TOKENS
        </div>
        <div style={{ fontSize: '48px', fontWeight: 800, fontFamily: 'monospace', margin: '8px 0' }}>
          {data?.currently_calling || 'None'}
        </div>
        <p style={{ margin: 0, color: '#a09888', fontSize: '13px' }}>
          Auto-refreshes every 10 seconds
        </p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: '24px' }}>
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">🎟️ OPD Self Check-In</h3>
          </div>
          <form onSubmit={handleRequestToken}>
            <div className="form-group">
              <label>Select OPD Department</label>
              <select className="form-control" value={dept} onChange={(e) => setDept(e.target.value)}>
                <option value="Cardiology OPD Room 104">Cardiology OPD (Room 104)</option>
                <option value="Internal Medicine Chamber 201">Internal Medicine (Chamber 201)</option>
                <option value="Neurology Clinic Room 206">Neurology Clinic (Room 206)</option>
                <option value="Dermatology OPD Room 112">Dermatology OPD (Room 112)</option>
                <option value="Gastroenterology OPD Room 305">Gastroenterology OPD (Room 305)</option>
              </select>
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
              Get Live OPD Token
            </button>
          </form>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">My Active & Recent Tokens</h3>
          </div>
          {loading ? (
            <div className="empty-state">Loading queue...</div>
          ) : queue.length === 0 ? (
            <div className="empty-state">You have no OPD tokens yet.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Token #</th>
                  <th>Department</th>
                  <th>Doctor</th>
                  <th>Status</th>
                  <th>Est. Wait</th>
                </tr>
              </thead>
              <tbody>
                {queue.map((t) => (
                  <tr key={t.id}>
                    <td><code>{t.token_number}</code></td>
                    <td>{t.department}</td>
                    <td>{t.doctor_name}</td>
                    <td>
                      <span className={`status-pill ${t.status === 'calling' ? 'status-confirmed' : t.status === 'completed' ? 'status-completed' : 'status-pending'}`}>
                        {t.status}
                      </span>
                    </td>
                    <td>{t.status === 'calling' ? 'Proceed to room' : t.status === 'completed' ? 'Done' : `${t.estimated_wait_mins} mins`}</td>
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
