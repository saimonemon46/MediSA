import React, { useState, useEffect } from 'react';
import Layout from '../../components/Layout';
import { getDjangoBase } from '../../lib/api';

export default function AdminDoctors() {
  const [doctors, setDoctors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  // Form state
  const [name, setName] = useState('');
  const [specialization, setSpecialization] = useState('Cardiology');
  const [hospital, setHospital] = useState('Dhaka Medical College Hospital');
  const [license, setLicense] = useState('');
  const [fee, setFee] = useState('800.00');
  const [contact, setContact] = useState('');
  const [experience, setExperience] = useState('10 years');

  const fetchDoctors = () => {
    setLoading(true);
    fetch(`${getDjangoBase()}/admin/doctors`)
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setDoctors(res.doctors || []);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchDoctors();
  }, []);

  const handleToggleActive = (doc) => {
    fetch(`${getDjangoBase()}/admin/doctors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: doc.id,
        is_active: !doc.is_active
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`Updated active status for ${doc.doctor_name}.`);
          fetchDoctors();
        }
      });
  };

  const handleCreateDoctor = (e) => {
    e.preventDefault();
    if (!name.trim()) return;

    fetch(`${getDjangoBase()}/admin/doctors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        doctor_name: name.trim(),
        specialization,
        hospital,
        license_number: license || `BMDC-DOC-${Math.floor(1000 + Math.random() * 9000)}`,
        consultation_fee: parseFloat(fee) || 500.0,
        contact: contact || '+8801700000000',
        experience
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`Physician ${name} onboarded successfully!`);
          setShowAddModal(false);
          setName('');
          setLicense('');
          fetchDoctors();
        }
      });
  };

  return (
    <Layout activePage="admin-doctors">
      <div className="page-header">
        <div>
          <h1 className="page-title">Doctor Management & Credentialing</h1>
          <p className="page-subtitle">BMDC license verification, consultation pricing, and hospital department assignments</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowAddModal(true)}>
          + Onboard New Doctor
        </button>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px' }}>
          {statusMsg}
          <button style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMsg('')}>✕</button>
        </div>
      )}

      <div className="card">
        <div className="card-body" style={{ padding: 0 }}>
          {loading ? (
            <div style={{ padding: '30px', textAlign: 'center' }}>Loading medical directory...</div>
          ) : doctors.length === 0 ? (
            <div className="empty-state">No doctors in directory.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Doctor Name</th>
                  <th>Specialization & Dept</th>
                  <th>Hospital Affiliation</th>
                  <th>BMDC License</th>
                  <th>Fee (BDT)</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {doctors.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <strong>{d.doctor_name}</strong>
                      <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{d.contact || 'No phone'}</div>
                    </td>
                    <td>
                      <span className="badge badge-dept">{d.specialization}</span>
                    </td>
                    <td>{d.hospital}</td>
                    <td>
                      <code>{d.license_number}</code>
                    </td>
                    <td>৳{d.consultation_fee}</td>
                    <td>
                      <span className={`status-pill ${d.is_active ? 'status-confirmed' : 'status-cancelled'}`}>
                        {d.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>
                      <button
                        className={`btn btn-sm ${d.is_active ? 'btn-outline' : 'btn-primary'}`}
                        onClick={() => handleToggleActive(d)}
                      >
                        {d.is_active ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Onboard Doctor Modal */}
      {showAddModal && (
        <div className="emergency-modal-overlay" onClick={() => setShowAddModal(false)}>
          <div className="emergency-modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '600px' }}>
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="card-title">Onboard New Medical Specialist</h3>
              <button className="emergency-close-btn" onClick={() => setShowAddModal(false)}>✕</button>
            </div>
            <div className="card-body">
              <form onSubmit={handleCreateDoctor}>
                <div className="form-group" style={{ marginBottom: '14px' }}>
                  <label>Doctor Full Name (with title) *</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Dr. Sabrina Farhana"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                  <div className="form-group">
                    <label>Specialization *</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="e.g. Cardiologist, Neurologist"
                      value={specialization}
                      onChange={(e) => setSpecialization(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Hospital Affiliation *</label>
                    <input
                      type="text"
                      className="form-control"
                      value={hospital}
                      onChange={(e) => setHospital(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                  <div className="form-group">
                    <label>BMDC License Number</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="e.g. BMDC-DOC-8921"
                      value={license}
                      onChange={(e) => setLicense(e.target.value)}
                    />
                  </div>
                  <div className="form-group">
                    <label>Consultation Fee (BDT)</label>
                    <input
                      type="number"
                      className="form-control"
                      value={fee}
                      onChange={(e) => setFee(e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: '20px' }}>
                  <label>Contact Phone</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="+8801700000000"
                    value={contact}
                    onChange={(e) => setContact(e.target.value)}
                  />
                </div>

                <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                  Verify & Register Doctor
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
