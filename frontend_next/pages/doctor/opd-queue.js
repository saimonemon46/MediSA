import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Layout from '../../components/Layout';
import { getUser, getDjangoBase } from '../../lib/api';

export default function DoctorOpdQueue() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState('');
  const [calling, setCalling] = useState(false);

  const fetchQueue = () => {
    setLoading(true);
    const user = getUser();
    const docId = user?.doctor?.id || 1;
    fetch(`${getDjangoBase()}/erp/queue-tokens?doctor_id=${docId}`)
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setData(res);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchQueue();
    const timer = setInterval(fetchQueue, 10000); // Poll every 10s
    return () => clearInterval(timer);
  }, []);

  const handleCallNext = () => {
    setCalling(true);
    const user = getUser();
    const docId = user?.doctor?.id || 1;

    fetch(`${getDjangoBase()}/erp/queue-tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'call_next',
        doctor_id: docId
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(res.called_token ? `Now calling Token: ${res.called_token} 📢` : res.message);
          fetchQueue();
        }
      })
      .finally(() => setCalling(false));
  };

  const currentlyCalling = data?.currently_calling || 'None';
  const queue = data?.queue || [];

  return (
    <Layout activePage="doctor-opd-queue">
      <div className="page-header">
        <div>
          <h1 className="page-title">OPD Clinic Queue Calling Desk</h1>
          <p className="page-subtitle">
            Bahmni & Hospital ERP-inspired token queue management and digital clinic calling station
          </p>
        </div>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px' }}>
          {statusMsg}
          <button style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMsg('')}>✕</button>
        </div>
      )}

      {/* Big Display Calling Box */}
      <div className="card queue-calling-banner" style={{ background: '#1a1714', color: '#fff', textAlign: 'center', padding: '32px 20px', borderRadius: '16px', marginBottom: '28px' }}>
        <span style={{ fontSize: '13px', letterSpacing: '1px', textTransform: 'uppercase', color: 'var(--teal)' }}>
          DIGITAL CALLING SYSTEM • ROOM 104
        </span>
        <h1 style={{ fontSize: '64px', margin: '8px 0', fontFamily: 'monospace', color: '#fff' }}>
          {currentlyCalling}
        </h1>
        <p style={{ margin: '0 0 20px', color: '#aaa', fontSize: '15px' }}>
          {currentlyCalling !== 'None' ? 'Patient notified via in-app alert to enter consultation chamber' : 'No patient currently called'}
        </p>

        <div style={{ display: 'flex', justifyContent: 'center', gap: '14px' }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: '12px 28px', fontSize: '16px', fontWeight: 700 }}
            onClick={handleCallNext}
            disabled={calling}
          >
            {calling ? 'Calling...' : '📢 Call Next Patient in Queue'}
          </button>
        </div>
      </div>

      {/* Waiting Queue Table */}
      <div className="card">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 className="card-title">👥 Waiting Patients Queue</h3>
          <span className="badge badge-teal">{queue.filter((q) => q.status === 'waiting').length} Waiting</span>
        </div>
        <div className="card-body" style={{ padding: 0 }}>
          {loading ? (
            <div style={{ padding: '30px', textAlign: 'center' }}>Loading queue...</div>
          ) : queue.length === 0 ? (
            <div className="empty-state">No patients in the OPD queue.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Token #</th>
                  <th>Patient Name</th>
                  <th>Department</th>
                  <th>Status</th>
                  <th>Estimated Wait</th>
                  <th>Actions</th>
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
                    <td>
                      <span className={`status-pill ${item.status === 'calling' ? 'status-confirmed' : (item.status === 'completed' ? 'status-completed' : 'status-pending')}`}>
                        {item.status.toUpperCase()}
                      </span>
                    </td>
                    <td>{item.status === 'calling' ? 'Now Calling' : `${item.estimated_wait_mins} mins`}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <Link href={`/doctor/prescriptions?patient_id=${item.patient_id}`} className="btn btn-sm btn-outline">
                          + Prescribe
                        </Link>
                        <Link href={`/doctor/appointments?patient_id=${item.patient_id}`} className="btn btn-sm btn-primary">
                          Consult
                        </Link>
                      </div>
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
