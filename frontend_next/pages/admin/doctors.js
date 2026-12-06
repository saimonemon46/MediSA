import React, { useState, useEffect } from 'react';
import Layout from '../../components/Layout';
import { getDjangoBase, getAuthHeaders } from '../../lib/api';

export default function AdminDoctors() {
  const [doctors, setDoctors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [search, setSearch] = useState('');
  const [tier, setTier] = useState('all');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, total_pages: 1, verified_count: 0, directory_count: 0 });

  // Form state
  const [name, setName] = useState('');
  const [specialization, setSpecialization] = useState('Cardiologist');
  const [hospital, setHospital] = useState('Dhaka Medical College Hospital');
  const [license, setLicense] = useState('');
  const [fee, setFee] = useState('800.00');
  const [contact, setContact] = useState('');
  const [experience, setExperience] = useState('10 years');

  const fetchDoctors = (opts = {}) => {
    const targetPage = opts.page ?? page;
    const targetTier = opts.tier ?? tier;
    const targetSearch = opts.search ?? search;

    setLoading(true);
    const params = new URLSearchParams({
      page: String(targetPage),
      page_size: '25',
      tier: targetTier,
    });
    if (targetSearch) params.set('search', targetSearch);

    fetch(`${getDjangoBase()}/admin/doctors?${params.toString()}`, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setDoctors(res.doctors || []);
          setPagination({
            total: res.total || 0,
            total_pages: res.total_pages || 1,
            verified_count: res.verified_count || 0,
            directory_count: res.directory_count || 0,
          });
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchDoctors({ page: 1, tier: 'all', search: '' });
  }, []);

  const handleToggleActive = (doc) => {
    fetch(`${getDjangoBase()}/admin/doctors`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: doc.id,
        is_active: !doc.is_active,
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`Updated active status for ${doc.doctor_name}.`);
          fetchDoctors();
        }
      });
  };

  const handleVerifyDoctor = (doc) => {
    fetch(`${getDjangoBase()}/admin/doctors`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: doc.id,
        action: 'verify',
        consultation_fee: doc.consultation_fee || '1000.00',
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`${doc.doctor_name} promoted to Verified Partner with 5 PM – 8 PM slots!`);
          fetchDoctors();
        }
      });
  };

  const handleCreateDoctor = (e) => {
    e.preventDefault();
    if (!name.trim()) return;

    fetch(`${getDjangoBase()}/admin/doctors`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        doctor_name: name.trim(),
        specialization,
        hospital,
        license_number: license || `BMDC-DOC-${Math.floor(1000 + Math.random() * 9000)}`,
        consultation_fee: parseFloat(fee) || 500.0,
        contact: contact || '+8801700000000',
        experience,
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`Physician ${name} onboarded successfully!`);
          setShowAddModal(false);
          setName('');
          setLicense('');
          fetchDoctors({ page: 1 });
        }
      });
  };

  return (
    <Layout activePage="admin-doctors">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 className="page-title">Doctor Management & Credentialing</h1>
          <p className="page-subtitle">Promote unclaimed directory specialists to Verified Partners, manage BMDC licenses, and set fees</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowAddModal(true)}>
          + Onboard New Doctor
        </button>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{statusMsg}</span>
          <button style={{ background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMsg('')}>✕</button>
        </div>
      )}

      {/* Tier Filter & Search */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {[
            { key: 'all', label: `All (${pagination.verified_count + pagination.directory_count})` },
            { key: 'verified_partner', label: `✓ Verified (${pagination.verified_count})` },
            { key: 'directory_unclaimed', label: `Unclaimed Directory (${pagination.directory_count})` },
          ].map((tItem) => (
            <button
              key={tItem.key}
              type="button"
              className={`btn-tab ${tier === tItem.key ? 'active' : ''}`}
              onClick={() => {
                setTier(tItem.key);
                setPage(1);
                fetchDoctors({ page: 1, tier: tItem.key, search });
              }}
            >
              {tItem.label}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            fetchDoctors({ page: 1, tier, search });
          }}
          style={{ display: 'flex', gap: '8px' }}
        >
          <input
            type="text"
            className="form-control"
            placeholder="Search name, specialty, hospital..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">Search</button>
        </form>
      </div>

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
                  <th>Specialization & Tier</th>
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
                      <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{d.contact || d.city || '—'}</div>
                    </td>
                    <td>
                      <span className="badge badge-dept">{d.specialization}</span>
                      <div style={{ marginTop: '4px' }}>
                        <span className={`badge ${d.verification_tier === 'verified_partner' ? 'badge-low' : 'badge-medium'}`} style={{ fontSize: '11px' }}>
                          {d.verification_tier === 'verified_partner' ? '✓ Verified Partner' : 'Directory Unclaimed'}
                        </span>
                      </div>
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
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        {d.verification_tier !== 'verified_partner' && (
                          <button
                            className="btn btn-sm btn-primary"
                            onClick={() => handleVerifyDoctor(d)}
                          >
                            Verify & Onboard
                          </button>
                        )}
                        <button
                          className={`btn btn-sm ${d.is_active ? 'btn-outline' : 'btn-primary'}`}
                          onClick={() => handleToggleActive(d)}
                        >
                          {d.is_active ? 'Deactivate' : 'Activate'}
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

      {pagination.total_pages > 1 && (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '12px', marginTop: '20px' }}>
          <button
            type="button"
            className="btn btn-outline"
            disabled={page <= 1}
            onClick={() => {
              const prevP = page - 1;
              setPage(prevP);
              fetchDoctors({ page: prevP, tier, search });
            }}
          >
            ← Prev
          </button>
          <span style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
            Page <strong>{page}</strong> of <strong>{pagination.total_pages}</strong> ({pagination.total} doctors)
          </span>
          <button
            type="button"
            className="btn btn-outline"
            disabled={page >= pagination.total_pages}
            onClick={() => {
              const nextP = page + 1;
              setPage(nextP);
              fetchDoctors({ page: nextP, tier, search });
            }}
          >
            Next →
          </button>
        </div>
      )}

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
