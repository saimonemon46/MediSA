import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import Layout from '../components/Layout';
import EmergencyCardModal from '../components/EmergencyCardModal';
import {
  getUser,
  setUser,
  getDjangoBase,
  getAuthHeaders,
  fmtDate,
  setActiveProfileId,
  getActiveProfile,
} from '../lib/api';

export default function ProfilePage() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState('personal');
  const [currentUser, setCurrentUser] = useState(null);

  // Personal Health Profile Form
  const [form, setForm] = useState({
    first_name: '',
    last_name: '',
    email: '',
    phone: '',
    dob: '',
    blood_group: '',
    allergies: '',
    chronic_conditions: '',
    emergency_contact: '',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  // Family Dependents State
  const [members, setMembers] = useState([]);
  const [loadingFamily, setLoadingFamily] = useState(true);
  const [activeProfile, setCurrentActiveProfile] = useState('self');
  const [showMemberModal, setShowMemberModal] = useState(false);
  const [editingMember, setEditingMember] = useState(null);
  const [emergencyMemberId, setEmergencyMemberId] = useState(null);
  const [showEmergencyModal, setShowEmergencyModal] = useState(false);

  const [fullName, setFullName] = useState('');
  const [relationship, setRelationship] = useState('Child');
  const [memberDob, setMemberDob] = useState('');
  const [gender, setGender] = useState('Male');
  const [bloodGroup, setBloodGroup] = useState('B+');
  const [memberAllergies, setMemberAllergies] = useState('');
  const [memberConditions, setMemberConditions] = useState('');

  useEffect(() => {
    if (router.isReady && router.query.tab === 'family') {
      setActiveTab('family');
    } else if (router.isReady && router.query.tab === 'personal') {
      setActiveTab('personal');
    }
  }, [router.isReady, router.query.tab]);

  const loadData = () => {
    const u = getUser();
    setCurrentUser(u);
    if (!u) {
      setLoading(false);
      setLoadingFamily(false);
      return;
    }

    setLoading(true);
    setLoadingFamily(true);
    Promise.all([
      fetch(`${getDjangoBase()}/profile?user_id=${u.id}`, { headers: getAuthHeaders() })
        .then((r) => r.json())
        .catch(() => null),
      fetch(`${getDjangoBase()}/family?user_id=${u.id}`, { headers: getAuthHeaders() })
        .then((r) => r.json())
        .catch(() => null),
    ])
      .then(([profRes, famRes]) => {
        if (profRes?.success && profRes.profile) {
          setForm({
            first_name: profRes.profile.first_name || '',
            last_name: profRes.profile.last_name || '',
            email: profRes.profile.email || '',
            phone: profRes.profile.phone || '',
            dob: profRes.profile.dob || '',
            blood_group: profRes.profile.blood_group || '',
            allergies: profRes.profile.allergies || '',
            chronic_conditions: profRes.profile.chronic_conditions || '',
            emergency_contact: profRes.profile.emergency_contact || '',
          });
        }
        if (famRes?.success) {
          setMembers(famRes.family_members || []);
        }
      })
      .finally(() => {
        setLoading(false);
        setLoadingFamily(false);
      });
  };

  useEffect(() => {
    setCurrentActiveProfile(getActiveProfile());
    loadData();
    const onProfileChange = (e) => setCurrentActiveProfile(e.detail || getActiveProfile());
    window.addEventListener('medisa:profile-changed', onProfileChange);
    return () => window.removeEventListener('medisa:profile-changed', onProfileChange);
  }, []);

  const switchTab = (tab) => {
    setActiveTab(tab);
    router.replace({ pathname: '/profile', query: { tab } }, undefined, { shallow: true });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const u = getUser();
    if (!u) return;
    setSaving(true);
    setStatusMsg('');

    fetch(`${getDjangoBase()}/profile`, {
      method: 'PUT',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ user_id: u.id, ...form }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setUser({ ...u, first_name: form.first_name, last_name: form.last_name });
          setStatusMsg('Health profile and Emergency Medical ID baseline updated successfully.');
        }
      })
      .finally(() => setSaving(false));
  };

  const openAddModal = () => {
    setEditingMember(null);
    setFullName('');
    setRelationship('Child');
    setMemberDob('');
    setGender('Male');
    setBloodGroup('B+');
    setMemberAllergies('');
    setMemberConditions('');
    setShowMemberModal(true);
  };

  const openEditModal = (m) => {
    setEditingMember(m);
    setFullName(m.full_name || '');
    setRelationship(m.relationship || 'Child');
    setMemberDob(m.dob || '');
    setGender(m.gender || 'Other');
    setBloodGroup(m.blood_group || 'B+');
    setMemberAllergies(m.allergies === 'None' ? '' : m.allergies || '');
    setMemberConditions(m.chronic_conditions === 'None' ? '' : m.chronic_conditions || '');
    setShowMemberModal(true);
  };

  const handleSaveMember = (e) => {
    e.preventDefault();
    if (!fullName.trim()) return;
    const u = getUser();
    if (!u) return;
    const isEdit = Boolean(editingMember);

    fetch(`${getDjangoBase()}/family`, {
      method: isEdit ? 'PUT' : 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: editingMember?.id,
        user_id: u.id,
        full_name: fullName.trim(),
        relationship,
        dob: memberDob || null,
        gender,
        blood_group: bloodGroup,
        allergies: memberAllergies.trim(),
        chronic_conditions: memberConditions.trim(),
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(isEdit ? `Updated profile for ${fullName}.` : `Dependent profile for ${fullName} created successfully.`);
          setShowMemberModal(false);
          setEditingMember(null);
          loadData();
        }
      });
  };

  const handleDeleteMember = (m) => {
    if (!confirm(`Remove dependent profile for ${m.full_name}?`)) return;
    const u = getUser();
    if (!u) return;
    fetch(`${getDjangoBase()}/family`, {
      method: 'DELETE',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id: m.id, user_id: u.id }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          if (String(activeProfile) === String(m.id)) {
            setActiveProfileId('self');
          }
          setStatusMsg(`Removed ${m.full_name} from family profiles.`);
          loadData();
        }
      });
  };

  const handleSwitchProfile = (profileId, label) => {
    setActiveProfileId(profileId);
    setStatusMsg(`Active patient switched to ${label}. Dashboards, vitals, triage, and bookings now reflect this profile.`);
  };

  return (
    <Layout activePage="profile">
      <div className="page-header">
        <div>
          <h1 className="page-title">Profile, Emergency ID &amp; Family Care</h1>
          <p className="page-subtitle">
            Keep your baseline medical record accurate and manage proxy profiles for children or elderly dependents
          </p>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              setEmergencyMemberId(null);
              setShowEmergencyModal(true);
            }}
          >
            ✚ Preview Emergency Medical ID
          </button>
          {activeTab === 'family' && (
            <button type="button" className="btn btn-primary" onClick={openAddModal}>
              + Add Family Member
            </button>
          )}
        </div>
      </div>

      {/* Unified Hub Tabs */}
      <div className="hub-tabs" style={{ marginBottom: '22px' }}>
        <button
          type="button"
          className={`btn-tab ${activeTab === 'personal' ? 'active' : ''}`}
          onClick={() => switchTab('personal')}
        >
          🪪 Personal &amp; Emergency Profile
        </button>
        <button
          type="button"
          className={`btn-tab ${activeTab === 'family' ? 'active' : ''}`}
          onClick={() => switchTab('family')}
        >
          👪 Family Dependents ({members.length})
        </button>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{statusMsg}</span>
          <button style={{ background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMsg('')}>✕</button>
        </div>
      )}

      {activeTab === 'personal' ? (
        <div className="card" style={{ maxWidth: '760px' }}>
          {loading ? (
            <p className="text-muted">Loading profile...</p>
          ) : (
            <form onSubmit={handleSubmit}>
              <div className="grid-2">
                <div className="form-group">
                  <label>First Name</label>
                  <input
                    type="text"
                    value={form.first_name}
                    onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                    required
                  />
                </div>
                <div className="form-group">
                  <label>Last Name</label>
                  <input
                    type="text"
                    value={form.last_name}
                    onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div className="grid-2">
                <div className="form-group">
                  <label>Phone Number</label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+8801712345678"
                  />
                </div>
                <div className="form-group">
                  <label>Date of Birth</label>
                  <input
                    type="date"
                    value={form.dob}
                    onChange={(e) => setForm({ ...form, dob: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid-2">
                <div className="form-group">
                  <label>Blood Group</label>
                  <select
                    value={form.blood_group}
                    onChange={(e) => setForm({ ...form, blood_group: e.target.value })}
                  >
                    <option value="">-- Select --</option>
                    {['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'].map((bg) => (
                      <option key={bg} value={bg}>{bg}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label>Emergency Contact</label>
                  <input
                    type="text"
                    value={form.emergency_contact}
                    onChange={(e) => setForm({ ...form, emergency_contact: e.target.value })}
                    placeholder="Name & phone number"
                  />
                </div>
              </div>

              <div className="form-group">
                <label>Known Drug / Food Allergies</label>
                <input
                  type="text"
                  value={form.allergies}
                  onChange={(e) => setForm({ ...form, allergies: e.target.value })}
                  placeholder="e.g. Penicillin, Sulfa drugs, Peanuts"
                />
              </div>

              <div className="form-group">
                <label>Chronic Medical Conditions</label>
                <textarea
                  rows={2}
                  value={form.chronic_conditions}
                  onChange={(e) => setForm({ ...form, chronic_conditions: e.target.value })}
                  placeholder="e.g. Hypertension, Type 2 Diabetes, Asthma"
                />
              </div>

              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving Profile...' : 'Save Health Profile'}
              </button>
            </form>
          )}
        </div>
      ) : (
        <>
          {/* Primary Account Card */}
          <div className="card" style={{ marginBottom: '24px', background: 'var(--cream)', borderLeft: '4px solid var(--teal)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <span className="badge badge-teal" style={{ marginBottom: '6px' }}>PRIMARY ACCOUNT HOLDER</span>
                <h3 style={{ margin: '4px 0 2px' }}>
                  {currentUser ? `${currentUser.first_name} ${currentUser.last_name}` : 'Primary Patient'} (Self)
                </h3>
                <p style={{ margin: 0, color: 'var(--ink-muted)', fontSize: '13px' }}>
                  {form.email || currentUser?.email || '—'} • Blood Group: <strong>{form.blood_group || 'Not recorded'}</strong> • Chronic: {form.chronic_conditions || 'None recorded'}
                </p>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                {activeProfile === 'self' ? (
                  <span className="status-pill status-confirmed">Active Profile</span>
                ) : (
                  <button className="btn btn-sm btn-outline" onClick={() => handleSwitchProfile('self', 'Self')}>
                    Switch to Self
                  </button>
                )}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
            <h3 style={{ margin: 0, fontSize: '18px' }}>👥 Linked Family Dependents</h3>
            <button type="button" className="btn btn-sm btn-primary" onClick={openAddModal}>
              + Add Family Member
            </button>
          </div>

          {loadingFamily ? (
            <p className="text-muted">Loading family dependents...</p>
          ) : members.length === 0 ? (
            <div className="card empty-state">
              No family dependents added yet. Add a child, parent, or spouse to book visits and track triage under their profile.
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: '20px' }}>
              {members.map((m) => {
                const isActive = String(activeProfile) === String(m.id);
                return (
                  <div key={m.id} className="card family-card" style={{ borderColor: isActive ? 'var(--teal)' : undefined }}>
                    <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <h4 style={{ margin: 0 }}>{m.full_name}</h4>
                        <span className="badge badge-amber">{m.relationship}</span>
                        {isActive && <span className="badge badge-teal" style={{ marginLeft: '6px' }}>ACTIVE</span>}
                      </div>
                      <div className="blood-circle" style={{ width: '38px', height: '38px', fontSize: '14px' }}>
                        {m.blood_group || '—'}
                      </div>
                    </div>
                    <div className="card-body">
                      <div style={{ fontSize: '13px', display: 'grid', gap: '8px' }}>
                        <div>
                          <strong>DOB / Gender:</strong> {m.dob ? fmtDate(m.dob) : 'N/A'} ({m.gender})
                        </div>
                        {m.allergies && m.allergies !== 'None' && (
                          <div style={{ color: 'var(--red-urgent)' }}>
                            <strong>⚠️ Allergies:</strong> {m.allergies}
                          </div>
                        )}
                        {m.chronic_conditions && m.chronic_conditions !== 'None' && (
                          <div>
                            <strong>Chronic Conditions:</strong> {m.chronic_conditions}
                          </div>
                        )}
                      </div>

                      <div style={{ marginTop: '18px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        {!isActive && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            onClick={() => handleSwitchProfile(m.id, m.full_name)}
                          >
                            Switch Active
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          style={{ flex: 1 }}
                          onClick={() => {
                            handleSwitchProfile(m.id, m.full_name);
                            router.push('/symptom-chat');
                          }}
                        >
                          Triage as {m.relationship}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={() => {
                            setEmergencyMemberId(m.id);
                            setShowEmergencyModal(true);
                          }}
                        >
                          Emergency ID
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => openEditModal(m)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          style={{ color: 'var(--red-urgent)' }}
                          onClick={() => handleDeleteMember(m)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Add / Edit Member Modal */}
      {showMemberModal && (
        <div className="emergency-modal-overlay" onClick={() => setShowMemberModal(false)}>
          <div className="emergency-modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '540px' }}>
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px' }}>
              <h3 className="card-title">{editingMember ? 'Edit Family Dependent' : 'Add Family Dependent'}</h3>
              <button className="btn-close" onClick={() => setShowMemberModal(false)}>✕</button>
            </div>
            <div className="card-body" style={{ padding: '20px' }}>
              <form onSubmit={handleSaveMember}>
                <div className="form-group" style={{ marginBottom: '14px' }}>
                  <label>Full Name *</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Aryan Doe"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                  <div className="form-group">
                    <label>Relationship *</label>
                    <select className="form-control" value={relationship} onChange={(e) => setRelationship(e.target.value)}>
                      <option value="Child">Child</option>
                      <option value="Parent">Parent</option>
                      <option value="Spouse">Spouse</option>
                      <option value="Sibling">Sibling</option>
                      <option value="Other">Other Dependent</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Blood Group</label>
                    <select className="form-control" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)}>
                      {['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'].map((bg) => (
                        <option key={bg} value={bg}>{bg}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                  <div className="form-group">
                    <label>Date of Birth</label>
                    <input type="date" className="form-control" value={memberDob} onChange={(e) => setMemberDob(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label>Gender</label>
                    <select className="form-control" value={gender} onChange={(e) => setGender(e.target.value)}>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: '14px' }}>
                  <label>Known Drug/Food Allergies</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Peanuts, Sulfa drugs"
                    value={memberAllergies}
                    onChange={(e) => setMemberAllergies(e.target.value)}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: '20px' }}>
                  <label>Chronic Medical Conditions</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Asthma, Diabetes"
                    value={memberConditions}
                    onChange={(e) => setMemberConditions(e.target.value)}
                  />
                </div>

                <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                  {editingMember ? 'Update Dependent Profile' : 'Save Dependent Profile'}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      <EmergencyCardModal
        isOpen={showEmergencyModal}
        onClose={() => {
          setShowEmergencyModal(false);
          setEmergencyMemberId(null);
        }}
        userId={currentUser?.id || 1}
        familyMemberId={emergencyMemberId}
      />
    </Layout>
  );
}
