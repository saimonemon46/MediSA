import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { setUser, getDjangoBase } from '../lib/api';

export default function Register() {
  const router = useRouter();
  const [role, setRole] = useState('patient');
  const [formData, setFormData] = useState({
    first_name: '',
    last_name: '',
    email: '',
    phone: '',
    dob: '',
    password: '',
    password2: '',
    specialization: 'General Medicine',
    hospital: 'Dhaka Medical College Hospital',
  });

  // Directory Doctor Claim Search
  const [claimSearch, setClaimSearch] = useState('');
  const [claimResults, setClaimResults] = useState([]);
  const [claimSearching, setClaimSearching] = useState(false);
  const [claimDoctor, setClaimDoctor] = useState(null);

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleClaimSearch = async () => {
    if (!claimSearch.trim()) return;
    setClaimSearching(true);
    try {
      const res = await fetch(
        `${getDjangoBase()}/doctors?tier=directory_unclaimed&search=${encodeURIComponent(claimSearch.trim())}&page_size=6`
      );
      const data = await res.json();
      if (data.success && Array.isArray(data.doctors)) {
        setClaimResults(data.doctors);
      } else {
        setClaimResults([]);
      }
    } catch {
      setClaimResults([]);
    } finally {
      setClaimSearching(false);
    }
  };

  const selectClaimDoctor = (doc) => {
    setClaimDoctor(doc);
    setClaimResults([]);
    const cleanTokens = String(doc.doctor_name || '')
      .replace(/\b(Prof\.?|Asst\.?|Assoc\.?|Dr\.?|Lt\.?|Col\.?|Brig\.?|Gen\.?|Maj\.?)\b/gi, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    setFormData((prev) => ({
      ...prev,
      first_name: prev.first_name || cleanTokens[0] || '',
      last_name: prev.last_name || cleanTokens.slice(1).join(' ') || cleanTokens[0] || '',
      specialization: doc.specialization || prev.specialization,
      hospital: doc.hospital || prev.hospital,
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (formData.password !== formData.password2) {
      setError('Passwords do not match.');
      return;
    }
    if (formData.password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setLoading(true);
    try {
      const payload = {
        ...formData,
        role,
        ...(role === 'doctor' && claimDoctor ? { claim_doctor_id: claimDoctor.id } : {}),
      };
      const res = await fetch(`${getDjangoBase()}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (data.success) {
        setUser({
          ...data.user,
          doctor: data.doctor || null,
          token: data.token || null,
        });
        if (role === 'doctor') {
          router.push('/doctor/dashboard');
        } else {
          router.push('/dashboard');
        }
      } else {
        setError(data.message || 'Registration failed.');
      }
    } catch {
      setError('Unable to reach registration server. Please verify the Django backend is running.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <nav className="navbar">
        <Link href="/" className="nav-brand" style={{ textDecoration: 'none' }}>
          Medi<span>SA</span>
        </Link>
        <div className="nav-links">
          <Link href="/login">Sign in</Link>
        </div>
      </nav>

      <div className="auth-page">
        <div className="auth-card" style={{ maxWidth: '580px' }}>
          <h2>Join MediSA Healthcare</h2>
          <p className="subtitle">Select your account type to get started</p>

          {/* Account Role Selector */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '20px' }}>
            <button
              type="button"
              className={`btn-tab ${role === 'patient' ? 'active' : ''}`}
              style={{ padding: '12px', fontSize: '14px', borderRadius: '8px' }}
              onClick={() => setRole('patient')}
            >
              👤 Patient Account
            </button>
            <button
              type="button"
              className={`btn-tab ${role === 'doctor' ? 'active' : ''}`}
              style={{ padding: '12px', fontSize: '14px', borderRadius: '8px' }}
              onClick={() => setRole('doctor')}
            >
              🩺 Doctor / Clinician
            </button>
          </div>

          {error && <div className="form-error show">{error}</div>}

          <form onSubmit={handleSubmit}>
            {role === 'doctor' && (
              <div style={{ background: 'var(--cream)', border: '1px solid var(--border)', padding: '12px 14px', borderRadius: '10px', marginBottom: '16px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: 'var(--teal)', marginBottom: '6px' }}>
                  CLAIM EXISTING NATIONAL DIRECTORY PROFILE (OPTIONAL · 6,200+ DOCTORS)
                </label>

                {claimDoctor ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', background: 'var(--teal-light)', padding: '8px 12px', borderRadius: '8px', fontSize: '13px' }}>
                    <div>
                      <strong>Claiming: {claimDoctor.doctor_name}</strong> ({claimDoctor.specialization})<br />
                      <small style={{ color: 'var(--ink-muted)' }}>{claimDoctor.hospital || claimDoctor.city}</small>
                    </div>
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: '4px 10px', fontSize: '12px' }}
                      onClick={() => setClaimDoctor(null)}
                    >
                      Clear
                    </button>
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <input
                        type="text"
                        placeholder="Search your name in directory (e.g. Rahim, Taslima)..."
                        value={claimSearch}
                        onChange={(e) => setClaimSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleClaimSearch();
                          }
                        }}
                        style={{ flex: 1, padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '13px' }}
                      />
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ padding: '8px 12px', fontSize: '12px', border: '1px solid var(--border)' }}
                        onClick={handleClaimSearch}
                        disabled={claimSearching}
                      >
                        {claimSearching ? 'Searching...' : 'Find Profile'}
                      </button>
                    </div>

                    {claimResults.length > 0 && (
                      <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '180px', overflowY: 'auto' }}>
                        {claimResults.map((doc) => (
                          <button
                            key={doc.id}
                            type="button"
                            onClick={() => selectClaimDoctor(doc)}
                            style={{
                              textAlign: 'left',
                              padding: '8px 10px',
                              borderRadius: '8px',
                              border: '1px solid var(--border)',
                              background: '#fff',
                              cursor: 'pointer',
                              fontSize: '12.5px',
                            }}
                          >
                            <strong>{doc.doctor_name}</strong> · <span style={{ color: 'var(--teal)' }}>{doc.specialization}</span>
                            <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>
                              {doc.hospital || doc.city || 'Private Chamber'} · Est. Fee ৳{doc.consultation_fee}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="grid-2">
              <div className="form-group">
                <label htmlFor="first_name">First name</label>
                <input
                  type="text"
                  id="first_name"
                  name="first_name"
                  placeholder="John"
                  value={formData.first_name}
                  onChange={handleChange}
                  required
                />
              </div>
              <div className="form-group">
                <label htmlFor="last_name">Last name</label>
                <input
                  type="text"
                  id="last_name"
                  name="last_name"
                  placeholder="Doe"
                  value={formData.last_name}
                  onChange={handleChange}
                  required
                />
              </div>
            </div>

            {role === 'doctor' && (
              <div className="grid-2" style={{ background: 'var(--teal-light)', padding: '12px', borderRadius: '8px', marginBottom: '14px' }}>
                <div className="form-group">
                  <label htmlFor="specialization">Medical Specialization</label>
                  <input
                    type="text"
                    id="specialization"
                    name="specialization"
                    placeholder="e.g. Cardiology, Neurology"
                    value={formData.specialization}
                    onChange={handleChange}
                    required
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="hospital">Hospital / Chamber</label>
                  <input
                    type="text"
                    id="hospital"
                    name="hospital"
                    placeholder="e.g. Square Hospital"
                    value={formData.hospital}
                    onChange={handleChange}
                    required
                  />
                </div>
              </div>
            )}

            <div className="form-group">
              <label htmlFor="email">Email address</label>
              <input
                type="email"
                id="email"
                name="email"
                placeholder="you@example.com"
                value={formData.email}
                onChange={handleChange}
                required
              />
            </div>

            <div className="grid-2">
              <div className="form-group">
                <label htmlFor="phone">Phone number</label>
                <input
                  type="tel"
                  id="phone"
                  name="phone"
                  placeholder="+880 1712 345678"
                  value={formData.phone}
                  onChange={handleChange}
                />
              </div>
              <div className="form-group">
                <label htmlFor="dob">Date of birth</label>
                <input
                  type="date"
                  id="dob"
                  name="dob"
                  value={formData.dob}
                  onChange={handleChange}
                />
              </div>
            </div>

            <div className="grid-2">
              <div className="form-group">
                <label htmlFor="password">Password</label>
                <input
                  type="password"
                  id="password"
                  name="password"
                  placeholder="Min 8 characters"
                  value={formData.password}
                  onChange={handleChange}
                  required
                  minLength={8}
                />
              </div>
              <div className="form-group">
                <label htmlFor="password2">Confirm password</label>
                <input
                  type="password"
                  id="password2"
                  name="password2"
                  placeholder="Repeat password"
                  value={formData.password2}
                  onChange={handleChange}
                  required
                />
              </div>
            </div>

            <button type="submit" className="btn-submit" disabled={loading}>
              {loading
                ? 'Creating account...'
                : role === 'doctor'
                  ? claimDoctor
                    ? 'Claim Profile & Create Doctor Account'
                    : 'Create Doctor Account'
                  : 'Create Patient Account'}
            </button>
          </form>

          <p className="auth-link">
            Already have an account? <Link href="/login">Sign in</Link>
          </p>
        </div>
      </div>
    </>
  );
}
