import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import Layout from '../components/Layout';
import EmergencyCardModal from '../components/EmergencyCardModal';
import { getUser, getDjangoBase, fmtDate, setActiveProfileId, getActiveProfile, getAuthHeaders } from '../lib/api';

export default function FamilyProfiles() {
  const router = useRouter();
  const [members, setMembers] = useState([]);
  const [primaryProfile, setPrimaryProfile] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [activeProfile, setCurrentActiveProfile] = useState('self');
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingMember, setEditingMember] = useState(null);
  const [emergencyMemberId, setEmergencyMemberId] = useState(null);
  const [statusMsg, setStatusMsg] = useState('');

  // Form state
  const [fullName, setFullName] = useState('');
  const [relationship, setRelationship] = useState('Child');
  const [dob, setDob] = useState('');
  const [gender, setGender] = useState('Male');
  const [bloodGroup, setBloodGroup] = useState('B+');
  const [allergies, setAllergies] = useState('');
  const [conditions, setConditions] = useState('');

  const fetchFamily = () => {
    setLoading(true);
    const user = getUser();
    setCurrentUser(user);
    const uid = user ? user.id : 1;

    Promise.all([
      fetch(`${getDjangoBase()}/family?user_id=${uid}`, { headers: getAuthHeaders() }).then((r) => r.json()),
      fetch(`${getDjangoBase()}/profile?user_id=${uid}`, { headers: getAuthHeaders() }).then((r) => r.json()).catch(() => null),
    ])
      .then(([famRes, profRes]) => {
        if (famRes?.success) {
          setMembers(famRes.family_members || []);
        }
        if (profRes?.success) {
          setPrimaryProfile(profRes.profile);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    setCurrentActiveProfile(getActiveProfile());
    fetchFamily();
    const onProfileChange = (e) => setCurrentActiveProfile(e.detail || getActiveProfile());
    window.addEventListener('medisa:profile-changed', onProfileChange);
    return () => window.removeEventListener('medisa:profile-changed', onProfileChange);
  }, []);

  const openAddModal = () => {
    setEditingMember(null);
    setFullName('');
    setRelationship('Child');
    setDob('');
    setGender('Male');
    setBloodGroup('B+');
    setAllergies('');
    setConditions('');
    setShowAddModal(true);
  };

  const openEditModal = (m) => {
    setEditingMember(m);
    setFullName(m.full_name || '');
    setRelationship(m.relationship || 'Child');
    setDob(m.dob || '');
    setGender(m.gender || 'Other');
    setBloodGroup(m.blood_group || 'B+');
    setAllergies(m.allergies === 'None' ? '' : (m.allergies || ''));
    setConditions(m.chronic_conditions === 'None' ? '' : (m.chronic_conditions || ''));
    setShowAddModal(true);
  };

  const handleSaveMember = (e) => {
    e.preventDefault();
    if (!fullName.trim()) return;

    const user = getUser();
    const uid = user ? user.id : 1;
    const isEdit = Boolean(editingMember);

    fetch(`${getDjangoBase()}/family`, {
      method: isEdit ? 'PUT' : 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: editingMember?.id,
        user_id: uid,
        full_name: fullName.trim(),
        relationship,
        dob: dob || null,
        gender,
        blood_group: bloodGroup,
        allergies: allergies.trim(),
        chronic_conditions: conditions.trim()
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(isEdit ? `Updated profile for ${fullName}.` : `Dependent profile for ${fullName} created successfully.`);
          setShowAddModal(false);
          setEditingMember(null);
          fetchFamily();
        }
      });
  };

  const handleDeleteMember = (m) => {
    if (!confirm(`Remove dependent profile for ${m.full_name}?`)) return;
    const user = getUser();
    const uid = user ? user.id : 1;
    fetch(`${getDjangoBase()}/family`, {
      method: 'DELETE',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id: m.id, user_id: uid })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          if (String(activeProfile) === String(m.id)) {
            setActiveProfileId('self');
          }
          setStatusMsg(`Removed ${m.full_name} from family profiles.`);
          fetchFamily();
        }
      });
  };

  const handleSwitchProfile = (profileId, label) => {
    setActiveProfileId(profileId);
    setStatusMsg(`Active patient switched to ${label}. All dashboards, vitals, triage, and medications now reflect this profile.`);
  };

  return (
    <Layout activePage="family">
      <div className="page-header">
        <div>
          <h1 className="page-title">Family Health Profiles & Proxy Care</h1>
          <p className="page-subtitle">
            Manage dependent profiles for children and elderly parents under one account
          </p>
        </div>
        <button className="btn btn-primary" onClick={openAddModal}>
          + Add Family Member
        </button>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px' }}>
          {statusMsg}
          <button style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMsg('')}>✕</button>
        </div>
      )}

      {/* Primary Account Card */}
      <div className="card" style={{ marginBottom: '24px', background: 'var(--cream)', borderLeft: '4px solid var(--teal)' }}>
        <div className="card-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <span className="badge badge-teal" style={{ marginBottom: '6px' }}>PRIMARY ACCOUNT HOLDER</span>
            <h3 style={{ margin: '4px 0 2px' }}>
              {currentUser ? `${currentUser.first_name} ${currentUser.last_name}` : 'Primary Patient'} (Self)
            </h3>
            <p style={{ margin: 0, color: 'var(--ink-muted)', fontSize: '13px' }}>
              {currentUser?.email || '—'} • Blood Group: <strong>{primaryProfile?.blood_group || 'Not recorded'}</strong> • Chronic: {primaryProfile?.chronic_conditions || 'None recorded'}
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

      {/* Dependents Grid */}
      <h3 style={{ marginBottom: '16px', fontSize: '18px' }}>👥 Linked Family Dependents</h3>
      {loading ? (
        <p>Loading family members...</p>
      ) : members.length === 0 ? (
        <div className="empty-state">No family members added yet.</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px' }}>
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
                    {m.blood_group}
                  </div>
                </div>
                <div className="card-body">
                  <div style={{ fontSize: '13px', display: 'grid', gap: '8px' }}>
                    <div>
                      <strong>DOB / Gender:</strong> {m.dob ? `${fmtDate(m.dob)}` : 'N/A'} ({m.gender})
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
                    <button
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
                      className="btn btn-sm btn-outline"
                      onClick={() => setEmergencyMemberId(m.id)}
                    >
                      Emergency ID
                    </button>
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={() => openEditModal(m)}
                    >
                      Edit
                    </button>
                    <button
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

      {/* Add / Edit Member Modal */}
      {showAddModal && (
        <div className="emergency-modal-overlay" onClick={() => setShowAddModal(false)}>
          <div className="emergency-modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '540px' }}>
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px' }}>
              <h3 className="card-title">{editingMember ? 'Edit Family Dependent' : 'Add Family Dependent'}</h3>
              <button className="btn-close" onClick={() => setShowAddModal(false)}>✕</button>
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
                      <option value="A+">A+</option>
                      <option value="A-">A-</option>
                      <option value="B+">B+</option>
                      <option value="B-">B-</option>
                      <option value="O+">O+</option>
                      <option value="O-">O-</option>
                      <option value="AB+">AB+</option>
                      <option value="AB-">AB-</option>
                    </select>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                  <div className="form-group">
                    <label>Date of Birth</label>
                    <input type="date" className="form-control" value={dob} onChange={(e) => setDob(e.target.value)} />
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
                    value={allergies}
                    onChange={(e) => setAllergies(e.target.value)}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: '20px' }}>
                  <label>Chronic Medical Conditions</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Asthma, Diabetes"
                    value={conditions}
                    onChange={(e) => setConditions(e.target.value)}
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
        isOpen={Boolean(emergencyMemberId)}
        onClose={() => setEmergencyMemberId(null)}
        userId={currentUser?.id || 1}
        familyMemberId={emergencyMemberId}
      />
    </Layout>
  );
}
