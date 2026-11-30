import React, { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import { getUser, setUser, getDjangoBase } from '../lib/api';

export default function ProfilePage() {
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

  useEffect(() => {
    const u = getUser();
    if (!u) return;
    fetch(`${getDjangoBase()}/profile?user_id=${u.id}`)
      .then((r) => r.json())
      .then((res) => {
        if (res.success && res.profile) {
          setForm({
            first_name: res.profile.first_name || '',
            last_name: res.profile.last_name || '',
            email: res.profile.email || '',
            phone: res.profile.phone || '',
            dob: res.profile.dob || '',
            blood_group: res.profile.blood_group || '',
            allergies: res.profile.allergies || '',
            chronic_conditions: res.profile.chronic_conditions || '',
            emergency_contact: res.profile.emergency_contact || '',
          });
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const handleSubmit = (e) => {
    e.preventDefault();
    const u = getUser();
    if (!u) return;
    setSaving(true);
    setStatusMsg('');

    fetch(`${getDjangoBase()}/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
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

  return (
    <Layout activePage="profile">
      <div className="page-header">
        <div>
          <h1 className="page-title">Personal & Emergency Health Profile</h1>
          <p className="page-subtitle">Keep your blood group, drug allergies, chronic conditions, and emergency contact accurate for Emergency ID & Clinical Co-Pilot checks</p>
        </div>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px' }}>
          {statusMsg}
        </div>
      )}

      <div className="card" style={{ maxWidth: '720px' }}>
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
    </Layout>
  );
}
