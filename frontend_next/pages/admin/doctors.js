import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Layout from '../../components/Layout';
import { getDjangoBase, getAuthHeaders } from '../../lib/api';

const WEEKDAYS = [
  { day: 6, label: 'Sunday' },
  { day: 0, label: 'Monday' },
  { day: 1, label: 'Tuesday' },
  { day: 2, label: 'Wednesday' },
  { day: 3, label: 'Thursday' },
  { day: 4, label: 'Friday' },
  { day: 5, label: 'Saturday' },
];

function buildScheduleRows(schedules = [], defaultHospital = '') {
  const byDay = {};
  (schedules || []).forEach((s) => {
    if (!byDay[s.day_of_week]) byDay[s.day_of_week] = s;
  });
  return WEEKDAYS.map(({ day, label }) => {
    const existing = byDay[day];
    return {
      day_of_week: day,
      day_name: label,
      is_active: Boolean(existing),
      start_time: existing ? existing.start_time : '17:00',
      end_time: existing ? existing.end_time : '20:00',
      slot_duration_mins: existing ? existing.slot_duration_mins : 30,
      chamber_name: existing?.chamber_name || defaultHospital || '',
    };
  });
}

export default function AdminDoctors() {
  const [doctors, setDoctors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [search, setSearch] = useState('');
  const [tier, setTier] = useState('all');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({
    total: 0,
    total_pages: 1,
    verified_count: 0,
    claimed_count: 0,
    directory_count: 0,
  });

  // Onboard Form state
  const [name, setName] = useState('');
  const [specialization, setSpecialization] = useState('Cardiologist');
  const [hospital, setHospital] = useState('Dhaka Medical College Hospital');
  const [license, setLicense] = useState('');
  const [fee, setFee] = useState('800.00');
  const [contact, setContact] = useState('');
  const [experience, setExperience] = useState('10 years');
  const [createPortalLogin, setCreatePortalLogin] = useState(true);
  const [portalEmail, setPortalEmail] = useState('');
  const [portalPassword, setPortalPassword] = useState('');

  // Verify Directory Doctor Modal State (supports optional portal account provisioning)
  const [verifyTarget, setVerifyTarget] = useState(null);
  const [verifyFee, setVerifyFee] = useState('1000.00');
  const [verifyCreatePortal, setVerifyCreatePortal] = useState(true);
  const [verifyEmail, setVerifyEmail] = useState('');

  // Edit Schedule & Fee Modal State
  const [schedTarget, setSchedTarget] = useState(null);
  const [schedFee, setSchedFee] = useState('1000.00');
  const [schedRows, setSchedRows] = useState(() => buildScheduleRows());
  const [savingSched, setSavingSched] = useState(false);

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
            claimed_count: res.claimed_count || 0,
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

  const openVerifyModal = (doc) => {
    setVerifyTarget(doc);
    setVerifyFee(doc.consultation_fee || '1000.00');
    setVerifyCreatePortal(!doc.has_portal_account);
    setVerifyEmail('');
  };

  const handleConfirmVerify = (e) => {
    e.preventDefault();
    if (!verifyTarget) return;
    fetch(`${getDjangoBase()}/admin/doctors`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: verifyTarget.id,
        action: 'verify',
        consultation_fee: verifyFee || '1000.00',
        create_portal_account: verifyCreatePortal,
        portal_email: verifyEmail.trim(),
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          const loginNote = res.portal_email ? ` Portal Login: ${res.portal_email}` : '';
          setStatusMsg(`${verifyTarget.doctor_name} promoted to Verified Partner with structured slots!${loginNote}`);
          setVerifyTarget(null);
          fetchDoctors();
        } else {
          setStatusMsg(res.message || 'Verification failed.');
        }
      });
  };

  const openScheduleModal = (doc) => {
    setSchedTarget(doc);
    setSchedFee(doc.consultation_fee || '1000.00');
    setSchedRows(buildScheduleRows(doc.schedules || [], doc.hospital || ''));
  };

  const handleSaveSchedule = (e) => {
    e.preventDefault();
    if (!schedTarget) return;
    setSavingSched(true);
    const activeRows = schedRows
      .filter((r) => r.is_active)
      .map((r) => ({
        day_of_week: r.day_of_week,
        start_time: r.start_time,
        end_time: r.end_time,
        slot_duration_mins: Number(r.slot_duration_mins || 30),
        chamber_name: r.chamber_name,
        is_active: true,
      }));

    fetch(`${getDjangoBase()}/admin/doctors`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: schedTarget.id,
        action: 'update_schedule',
        consultation_fee: schedFee,
        schedules: activeRows,
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(res.message || `Updated fee & weekly chamber schedule for ${schedTarget.doctor_name}.`);
          setSchedTarget(null);
          fetchDoctors();
        } else {
          setStatusMsg(res.message || 'Failed to update schedule.');
        }
      })
      .finally(() => setSavingSched(false));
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
        consultation_fee: parseFloat(fee) || 800.0,
        contact: contact || '+8801700000000',
        experience,
        create_portal_account: createPortalLogin,
        portal_email: portalEmail.trim(),
        portal_password: portalPassword.trim(),
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          const loginNote = res.portal_email ? ` · Portal Login: ${res.portal_email} (pw: ${portalPassword || 'password123'})` : '';
          setStatusMsg(`Physician ${name} onboarded successfully!${loginNote}`);
          setShowAddModal(false);
          setName('');
          setLicense('');
          setPortalEmail('');
          setPortalPassword('');
          fetchDoctors({ page: 1 });
        } else {
          setStatusMsg(res.message || 'Onboarding failed.');
        }
      });
  };

  const totalCount = pagination.verified_count + pagination.claimed_count + pagination.directory_count;

  return (
    <Layout activePage="admin-doctors">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 className="page-title">Doctor Management &amp; Credentialing</h1>
          <p className="page-subtitle">Promote directory specialists, manage weekly chamber slots &amp; fees, and provision portal logins</p>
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
            { key: 'all', label: `All (${totalCount})` },
            { key: 'verified_partner', label: `✓ Verified (${pagination.verified_count})` },
            { key: 'claimed', label: `Claimed (${pagination.claimed_count})` },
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
                  <th>Doctor Name &amp; Portal</th>
                  <th>Specialization &amp; Tier</th>
                  <th>Hospital &amp; Schedule</th>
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
                      <Link href={`/doctors/${d.id}`} style={{ color: 'var(--teal)', textDecoration: 'none' }}>
                        <strong>{d.doctor_name}</strong>
                      </Link>
                      <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{d.contact || d.city || '—'}</div>
                      <div style={{ marginTop: '3px' }}>
                        {d.has_portal_account ? (
                          <span className="badge badge-teal" style={{ fontSize: '10.5px' }}>
                            Portal: {d.portal_email}
                          </span>
                        ) : (
                          <span className="badge" style={{ fontSize: '10.5px', background: 'var(--cream-dark)', color: 'var(--ink-muted)' }}>
                            No Portal Login
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      <span className="badge badge-dept">{d.specialization}</span>
                      <div style={{ marginTop: '4px' }}>
                        <span
                          className={`badge ${
                            d.verification_tier === 'directory_unclaimed' ? 'badge-medium' : 'badge-low'
                          }`}
                          style={{ fontSize: '11px' }}
                        >
                          {d.verification_tier === 'verified_partner'
                            ? '✓ Verified Partner'
                            : d.verification_tier === 'claimed'
                              ? '✓ Claimed'
                              : 'Directory Unclaimed'}
                        </span>
                      </div>
                    </td>
                    <td>
                      <div>{d.hospital}</div>
                      <div style={{ fontSize: '11.5px', color: 'var(--ink-muted)' }}>
                        {d.availability || 'No fixed chamber hours'}
                      </div>
                    </td>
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
                        <Link href={`/doctors/${d.id}`} className="btn btn-sm btn-outline">
                          Profile
                        </Link>
                        {d.verification_tier !== 'verified_partner' && (
                          <button className="btn btn-sm btn-primary" onClick={() => openVerifyModal(d)}>
                            Verify
                          </button>
                        )}
                        <button className="btn btn-sm btn-outline" onClick={() => openScheduleModal(d)}>
                          Schedule &amp; Fee
                        </button>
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

      {/* Verify Directory Doctor Modal */}
      {verifyTarget && (
        <div className="modal-backdrop show" onClick={() => setVerifyTarget(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Verify &amp; Promote Specialist</h3>
              <button className="modal-close" onClick={() => setVerifyTarget(null)}>✕</button>
            </div>
            <form onSubmit={handleConfirmVerify}>
              <div className="modal-body">
                <p style={{ marginTop: 0, fontSize: '13.5px' }}>
                  Promote <strong>{verifyTarget.doctor_name}</strong> ({verifyTarget.specialization}) to Verified Partner and enable instant chamber slots.
                </p>
                <div className="form-group">
                  <label>Consultation Fee (BDT)</label>
                  <input
                    type="number"
                    step="50"
                    className="form-control"
                    value={verifyFee}
                    onChange={(e) => setVerifyFee(e.target.value)}
                  />
                </div>
                {!verifyTarget.has_portal_account && (
                  <>
                    <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input
                        id="verify_portal_chk"
                        type="checkbox"
                        checked={verifyCreatePortal}
                        onChange={(e) => setVerifyCreatePortal(e.target.checked)}
                        style={{ width: 'auto' }}
                      />
                      <label htmlFor="verify_portal_chk" style={{ margin: 0 }}>
                        Provision Doctor Portal Login (auto-creates Clinician login)
                      </label>
                    </div>
                    {verifyCreatePortal && (
                      <div className="form-group">
                        <label>Portal Email (leave blank to auto-generate)</label>
                        <input
                          type="email"
                          className="form-control"
                          placeholder="e.g. dr.name@medisa.com"
                          value={verifyEmail}
                          onChange={(e) => setVerifyEmail(e.target.value)}
                        />
                      </div>
                    )}
                  </>
                )}
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn-ghost" onClick={() => setVerifyTarget(null)}>Cancel</button>
                <button type="submit" className="btn-primary">Verify &amp; Enable Instant Booking</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Weekly Schedule & Fee Modal */}
      {schedTarget && (
        <div className="modal-backdrop show" onClick={() => setSchedTarget(null)}>
          <div className="modal-box" style={{ maxWidth: '760px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Schedule &amp; Fee · {schedTarget.doctor_name}</h3>
              <button className="modal-close" onClick={() => setSchedTarget(null)}>✕</button>
            </div>
            <form onSubmit={handleSaveSchedule}>
              <div className="modal-body">
                <div className="form-group" style={{ maxWidth: '260px' }}>
                  <label>Consultation Fee (BDT)</label>
                  <input
                    type="number"
                    step="50"
                    className="form-control"
                    value={schedFee}
                    onChange={(e) => setSchedFee(e.target.value)}
                  />
                </div>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>On</th>
                      <th>Day</th>
                      <th>Start</th>
                      <th>End</th>
                      <th>Slot</th>
                      <th>Chamber</th>
                    </tr>
                  </thead>
                  <tbody>
                    {schedRows.map((row, idx) => (
                      <tr key={row.day_of_week} style={{ opacity: row.is_active ? 1 : 0.6 }}>
                        <td>
                          <input
                            type="checkbox"
                            checked={row.is_active}
                            onChange={(e) => {
                              const chk = e.target.checked;
                              setSchedRows((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, is_active: chk } : it))
                              );
                            }}
                          />
                        </td>
                        <td><strong>{row.day_name}</strong></td>
                        <td>
                          <input
                            type="time"
                            disabled={!row.is_active}
                            className="form-control"
                            value={row.start_time}
                            onChange={(e) => {
                              const v = e.target.value;
                              setSchedRows((prev) => prev.map((it, i) => (i === idx ? { ...it, start_time: v } : it)));
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="time"
                            disabled={!row.is_active}
                            className="form-control"
                            value={row.end_time}
                            onChange={(e) => {
                              const v = e.target.value;
                              setSchedRows((prev) => prev.map((it, i) => (i === idx ? { ...it, end_time: v } : it)));
                            }}
                          />
                        </td>
                        <td>
                          <select
                            disabled={!row.is_active}
                            className="form-control"
                            value={row.slot_duration_mins}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              setSchedRows((prev) => prev.map((it, i) => (i === idx ? { ...it, slot_duration_mins: v } : it)));
                            }}
                          >
                            {[15, 20, 30, 45, 60].map((m) => (
                              <option key={m} value={m}>{m}m</option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input
                            type="text"
                            disabled={!row.is_active}
                            className="form-control"
                            value={row.chamber_name}
                            onChange={(e) => {
                              const v = e.target.value;
                              setSchedRows((prev) => prev.map((it, i) => (i === idx ? { ...it, chamber_name: v } : it)));
                            }}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn-ghost" onClick={() => setSchedTarget(null)}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={savingSched}>
                  {savingSched ? 'Saving...' : 'Save Weekly Schedule & Fee'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Onboard Doctor Modal */}
      {showAddModal && (
        <div className="emergency-modal-overlay" onClick={() => setShowAddModal(false)}>
          <div className="emergency-modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '620px' }}>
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

                <div className="form-group" style={{ marginBottom: '14px' }}>
                  <label>Contact Phone</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="+8801700000000"
                    value={contact}
                    onChange={(e) => setContact(e.target.value)}
                  />
                </div>

                <div style={{ background: 'var(--cream)', padding: '12px', borderRadius: '8px', border: '1px solid var(--border)', marginBottom: '16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: createPortalLogin ? '10px' : '0' }}>
                    <input
                      id="create_portal_login"
                      type="checkbox"
                      checked={createPortalLogin}
                      onChange={(e) => setCreatePortalLogin(e.target.checked)}
                    />
                    <label htmlFor="create_portal_login" style={{ margin: 0, fontWeight: 600 }}>
                      Create Doctor Portal Login Account
                    </label>
                  </div>
                  {createPortalLogin && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                      <input
                        type="email"
                        className="form-control"
                        placeholder="Portal email (optional)"
                        value={portalEmail}
                        onChange={(e) => setPortalEmail(e.target.value)}
                      />
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Password (default: password123)"
                        value={portalPassword}
                        onChange={(e) => setPortalPassword(e.target.value)}
                      />
                    </div>
                  )}
                </div>

                <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                  Verify &amp; Register Doctor
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
