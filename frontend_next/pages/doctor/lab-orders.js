import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import Layout from '../../components/Layout';
import { getUser, getDjangoBase, fmtDate } from '../../lib/api';

export default function DoctorLabOrders() {
  const router = useRouter();
  const [orders, setOrders] = useState([]);
  const [patients, setPatients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState('');

  // Create requisition form
  const [patientId, setPatientId] = useState('');
  const [testName, setTestName] = useState('');
  const [category, setCategory] = useState('Pathology / Hematology');
  const [urgency, setUrgency] = useState('routine');

  // Result update modal
  const [editingOrder, setEditingOrder] = useState(null);
  const [resultsSummary, setResultsSummary] = useState('');
  const [orderStatus, setOrderStatus] = useState('completed');
  const [abnormalFlag, setAbnormalFlag] = useState(false);

  const loadData = () => {
    setLoading(true);
    Promise.all([
      fetch(`${getDjangoBase()}/lab-orders`).then((r) => r.json()),
      fetch(`${getDjangoBase()}/doctor/patients`).then((r) => r.json()),
    ])
      .then(([labRes, patRes]) => {
        if (labRes?.success) setOrders(labRes.lab_orders || []);
        if (patRes?.success && patRes.patients?.length) {
          setPatients(patRes.patients);
          if (router.query.patient_id) {
            setPatientId(String(router.query.patient_id));
          } else if (!patientId) {
            setPatientId(String(patRes.patients[0].id));
          }
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadData();
  }, [router.query]);

  const handleOrderLab = (e) => {
    e.preventDefault();
    if (!patientId || !testName.trim()) return;
    const u = getUser();

    fetch(`${getDjangoBase()}/lab-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        patient_id: parseInt(patientId, 10),
        doctor_id: u?.doctor?.id || 1,
        test_name: testName.trim(),
        category,
        urgency,
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`Ordered ${testName} for patient #${patientId}.`);
          setTestName('');
          loadData();
        }
      });
  };

  const handleSaveResults = (e) => {
    e.preventDefault();
    if (!editingOrder) return;
    fetch(`${getDjangoBase()}/lab-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: editingOrder.id,
        status: orderStatus,
        results_summary: resultsSummary,
        abnormal_flag: abnormalFlag,
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`Updated results for ${editingOrder.test_name}${abnormalFlag ? ' (Abnormal alert sent to patient)' : ''}.`);
          setEditingOrder(null);
          loadData();
        }
      });
  };

  return (
    <Layout activePage="doctor-lab-orders">
      <div className="page-header">
        <div>
          <h1 className="page-title">Clinician Lab Requisitions & Results</h1>
          <p className="page-subtitle">Order diagnostic investigations and publish findings with automatic abnormal-result patient alerts</p>
        </div>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px' }}>
          {statusMsg}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: '24px' }}>
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">+ Prescribe Lab Investigation</h3>
          </div>
          <form onSubmit={handleOrderLab}>
            <div className="form-group">
              <label>Patient *</label>
              <select className="form-control" value={patientId} onChange={(e) => setPatientId(e.target.value)} required>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.email})
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>Test Name *</label>
              <input
                type="text"
                className="form-control"
                value={testName}
                onChange={(e) => setTestName(e.target.value)}
                placeholder="e.g. Troponin-I, Dengue NS1, HbA1c"
                required
              />
            </div>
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
                <option value="stat">STAT</option>
              </select>
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
              Order Diagnostic Test
            </button>
          </form>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Patient Diagnostic Orders</h3>
          </div>
          {loading ? (
            <div className="empty-state">Loading lab orders...</div>
          ) : orders.length === 0 ? (
            <div className="empty-state">No lab orders yet.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Test</th>
                  <th>Status</th>
                  <th>Findings</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <strong>{o.patient_name}</strong>
                      <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>{fmtDate(o.created_at)}</div>
                    </td>
                    <td>
                      <strong>{o.test_name}</strong>
                      <div><span className={`urgency-tag tag-${o.urgency === 'routine' ? 'medium' : 'urgent'}`}>{o.urgency.toUpperCase()}</span></div>
                    </td>
                    <td><span className="status-pill status-pending">{o.status}</span></td>
                    <td style={{ maxWidth: '220px' }}>
                      {o.abnormal_flag && <span className="badge badge-urgent" style={{ marginRight: '6px' }}>ABNORMAL</span>}
                      <small>{o.results_summary || 'Pending'}</small>
                    </td>
                    <td>
                      <button
                        className="btn btn-sm btn-outline"
                        onClick={() => {
                          setEditingOrder(o);
                          setResultsSummary(o.results_summary || '');
                          setOrderStatus(o.status === 'ordered' ? 'completed' : o.status);
                          setAbnormalFlag(Boolean(o.abnormal_flag));
                        }}
                      >
                        Enter Result
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {editingOrder && (
        <div className="emergency-modal-overlay" onClick={() => setEditingOrder(null)}>
          <div className="emergency-modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '520px' }}>
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px' }}>
              <h3 className="card-title">Update Lab Result: {editingOrder.test_name}</h3>
              <button className="btn-close" onClick={() => setEditingOrder(null)}>✕</button>
            </div>
            <div className="card-body" style={{ padding: '20px' }}>
              <form onSubmit={handleSaveResults}>
                <div className="form-group">
                  <label>Status</label>
                  <select className="form-control" value={orderStatus} onChange={(e) => setOrderStatus(e.target.value)}>
                    <option value="ordered">Ordered</option>
                    <option value="sample_collected">Sample Collected</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Clinical Results Summary</label>
                  <textarea
                    rows={3}
                    className="form-control"
                    value={resultsSummary}
                    onChange={(e) => setResultsSummary(e.target.value)}
                    placeholder="Enter quantitative values, reference range, and interpretation..."
                  />
                </div>
                <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <input
                    id="abnormalFlag"
                    type="checkbox"
                    checked={abnormalFlag}
                    onChange={(e) => setAbnormalFlag(e.target.checked)}
                    style={{ width: 'auto' }}
                  />
                  <label htmlFor="abnormalFlag" style={{ margin: 0, color: 'var(--red-urgent)', fontWeight: 700 }}>
                    Flag as Abnormal Finding (Sends urgent patient alert)
                  </label>
                </div>
                <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                  Save Lab Result
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
