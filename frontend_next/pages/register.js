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
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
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
        role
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
        <div className="auth-card" style={{ maxWidth: '540px' }}>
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
              {loading ? 'Creating account...' : `Create ${role === 'doctor' ? 'Doctor' : 'Patient'} Account`}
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
