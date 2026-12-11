import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Layout from '../components/Layout';
import { getUser, getDjangoBase, fmtDate, getActiveProfile, getFamilyQueryParam, getAuthHeaders } from '../lib/api';

export default function LabOrders() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [testName, setTestName] = useState('');
  const [category, setCategory] = useState('Pathology / Hematology');
  const [urgency, setUrgency] = useState('routine');
  const [statusMsg, setStatusMsg] = useState('');

  const fetchOrders = () => {
    setLoading(true);
    const user = getUser();
    const uid = user ? user.id : 1;
    fetch(`${getDjangoBase()}/lab-orders?user_id=${uid}${getFamilyQueryParam('&')}`, {
      headers: getAuthHeaders(),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setOrders(res.lab_orders || []);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchOrders();
    const onProfileChange = () => fetchOrders();
    window.addEventListener('medisa:profile-changed', onProfileChange);
    return () => window.removeEventListener('medisa:profile-changed', onProfileChange);
  }, []);

  const handleCreateOrder = (e) => {
    e.preventDefault();
    if (!testName.trim()) return;

    const user = getUser();
    const uid = user ? user.id : 1;
    const activePid = getActiveProfile();

    fetch(`${getDjangoBase()}/lab-orders`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        patient_id: uid,
        family_member_id: activePid !== 'self' ? parseInt(activePid, 10) : null,
        test_name: testName.trim(),
        category,
        urgency
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`Requisition for ${testName} created successfully.`);
          setShowOrderModal(false);
          setTestName('');
          fetchOrders();
        }
      });
  };

  return (
    <Layout activePage="lab-orders">
      <div className="page-header">
        <div>
          <h1 className="page-title">Diagnostic Laboratory Requisitions</h1>
          <p className="page-subtitle">
            OpenEMR & Bahmni-inspired diagnostic test requisition and abnormal result flag tracking
          </p>
        </div>
        <div className="header-actions">
          <button className="btn btn-primary" onClick={() => setShowOrderModal(true)}>
            + Request Diagnostic Test
          </button>
          <Link href="/documents" className="btn btn-outline">
            Upload Report Document →
          </Link>
        </div>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px' }}>
          {statusMsg}
          <button style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMsg('')}>✕</button>
        </div>
      )}

      {/* Lab Orders List */}
      <div className="card">
        <div className="card-body" style={{ padding: 0 }}>
          {loading ? (
            <div style={{ padding: '30px', textAlign: 'center' }}>Loading diagnostic requisitions...</div>
          ) : orders.length === 0 ? (
            <div className="empty-state">No lab investigations ordered yet.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Test Name</th>
                  <th>Category</th>
                  <th>Prescribing Clinician</th>
                  <th>Date</th>
                  <th>Status</th>
                  <th>Findings & Abnormal Flags</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <strong>{o.test_name}</strong>
                      <div>
                        <span className={`urgency-tag tag-${o.urgency === 'urgent' ? 'urgent' : 'medium'}`}>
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
      </div>

      {/* Request Lab Order Modal */}
      {showOrderModal && (
        <div className="emergency-modal-overlay" onClick={() => setShowOrderModal(false)}>
          <div className="emergency-modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '540px' }}>
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="card-title">Order Diagnostic Investigation</h3>
              <button className="emergency-close-btn" onClick={() => setShowOrderModal(false)}>✕</button>
            </div>
            <div className="card-body">
              <form onSubmit={handleCreateOrder}>
                <div className="form-group" style={{ marginBottom: '14px' }}>
                  <label>Diagnostic Test Name *</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Complete Blood Count (CBC), Dengue NS1, 12-Lead ECG"
                    value={testName}
                    onChange={(e) => setTestName(e.target.value)}
                    required
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                  <div className="form-group">
                    <label>Category</label>
                    <select className="form-control" value={category} onChange={(e) => setCategory(e.target.value)}>
                      <option value="Pathology / Hematology">Pathology / Hematology</option>
                      <option value="Cardiology & Electrophysiology">Cardiology & ECG</option>
                      <option value="Clinical Biochemistry">Clinical Biochemistry</option>
                      <option value="Microbiology / Serology">Microbiology / Serology</option>
                      <option value="Radiology & Imaging">Radiology & X-Ray</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Priority</label>
                    <select className="form-control" value={urgency} onChange={(e) => setUrgency(e.target.value)}>
                      <option value="routine">Routine</option>
                      <option value="urgent">Urgent</option>
                      <option value="stat">STAT (Emergency)</option>
                    </select>
                  </div>
                </div>

                <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                  Issue Diagnostic Requisition
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
