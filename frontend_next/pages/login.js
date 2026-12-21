import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { setUser, getDjangoBase } from '../lib/api';

export default function Login() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [doctorProfiles, setDoctorProfiles] = useState([]);
  const [selectedDoctorEmail, setSelectedDoctorEmail] = useState('');

  const fillDemo = (demoEmail, demoPass) => {
    setEmail(demoEmail);
    setPassword(demoPass);
    setError('');
  };

  useEffect(() => {
    fetch(`${getDjangoBase()}/auth/demo-doctors`)
      .then((r) => r.json())
      .then((res) => {
        if (res?.success && Array.isArray(res.doctors)) {
          setDoctorProfiles(res.doctors);
          if (res.doctors.length > 0) {
            setSelectedDoctorEmail(res.doctors[0].email);
          }
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!router.isReady) return;
    const demo = String(router.query.demo || '').toLowerCase();
    if (demo === 'patient') fillDemo('john.doe@example.com', 'password123');
    else if (demo === 'doctor') fillDemo('dr.rahim@medisa.com', 'password123');
    else if (demo === 'admin') fillDemo('admin@medisa.com', 'password123');
  }, [router.isReady, router.query.demo]);

  const performLogin = async (loginEmail, loginPassword) => {
    setError('');
    setLoading(true);

    try {
      const res = await fetch(`${getDjangoBase()}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      const data = await res.json();

      if (data.success) {
        setUser({
          ...data.user,
          doctor: data.doctor || null,
          token: data.token || null,
        });
        const role = data.user.role;
        if (role === 'admin') {
          router.push('/admin/dashboard');
        } else if (role === 'doctor') {
          router.push('/doctor/dashboard');
        } else {
          router.push('/dashboard');
        }
      } else {
        setError(data.message || 'Invalid email or password.');
      }
    } catch {
      setError('Unable to reach authentication server. Please verify the Django backend is running.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    await performLogin(email, password);
  };

  return (
    <>
      <nav className="navbar">
        <Link href="/" className="nav-brand" style={{ textDecoration: 'none' }}>
          Medi<span>SA</span>
        </Link>
        <div className="nav-links">
          <Link href="/register">Create account</Link>
        </div>
      </nav>

      <div className="auth-page">
        <div className="auth-card">
          <h2>Welcome back</h2>
          <p className="subtitle">Sign in to your Healthcare SaaS & ERP portal</p>

          {/* Quick Demo Selector */}
          <div style={{ marginBottom: '16px' }}>
            <small style={{ fontWeight: 'bold', color: 'var(--ink-muted)', display: 'block', marginBottom: '8px' }}>
              ⚡ 1-Click Demo Accounts:
            </small>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
              <button
                type="button"
                className="btn-tiny"
                style={{ padding: '8px 4px', textAlign: 'center', fontSize: '11px', lineHeight: '1.3' }}
                onClick={() => fillDemo('john.doe@example.com', 'password123')}
              >
                👤 Patient<br /><span style={{ opacity: 0.8 }}>John Doe</span>
              </button>
              <button
                type="button"
                className="btn-tiny"
                style={{ padding: '8px 4px', textAlign: 'center', fontSize: '11px', lineHeight: '1.3' }}
                onClick={() => fillDemo('dr.rahim@medisa.com', 'password123')}
              >
                🩺 Doctor<br /><span style={{ opacity: 0.8 }}>Dr. Rahim</span>
              </button>
              <button
                type="button"
                className="btn-tiny"
                style={{ padding: '8px 4px', textAlign: 'center', fontSize: '11px', lineHeight: '1.3' }}
                onClick={() => fillDemo('admin@medisa.com', 'password123')}
              >
                🛡️ Admin<br /><span style={{ opacity: 0.8 }}>Hospital ERP</span>
              </button>
            </div>

            {doctorProfiles.length > 0 && (
              <div style={{ marginTop: '10px', padding: '10px', borderRadius: '10px', background: 'var(--cream)', border: '1px solid var(--border)' }}>
                <small style={{ fontWeight: 'bold', color: 'var(--ink-muted)', display: 'block', marginBottom: '6px' }}>
                  🩺 All Doctor Profiles ({doctorProfiles.length}):
                </small>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <select
                    aria-label="Select doctor profile"
                    className="form-control"
                    style={{ fontSize: '12px', padding: '7px 10px', flex: 1, minWidth: 0 }}
                    value={selectedDoctorEmail}
                    onChange={(e) => {
                      const nextEmail = e.target.value;
                      setSelectedDoctorEmail(nextEmail);
                      fillDemo(nextEmail, 'password123');
                    }}
                  >
                    {doctorProfiles.map((doc) => (
                      <option key={doc.doctor_id} value={doc.email}>
                        {doc.doctor_name} — {doc.specialization}{doc.hospital ? ` (${doc.hospital})` : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={loading || !selectedDoctorEmail}
                    style={{ padding: '7px 12px', fontSize: '12px', borderRadius: '8px', whiteSpace: 'nowrap' }}
                    onClick={() => {
                      fillDemo(selectedDoctorEmail, 'password123');
                      performLogin(selectedDoctorEmail, 'password123');
                    }}
                  >
                    Login →
                  </button>
                </div>
              </div>
            )}
          </div>

          {error && <div className="form-error show">{error}</div>}

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label htmlFor="email">Email address</label>
              <input
                type="email"
                id="email"
                name="email"
                placeholder="user@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>
            <div className="form-group">
              <label htmlFor="password">Password</label>
              <input
                type="password"
                id="password"
                name="password"
                placeholder="password123"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </div>
            <button type="submit" className="btn-submit" disabled={loading}>
              {loading ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          <p className="auth-link">
            Don't have an account? <Link href="/register">Sign up free</Link>
          </p>
        </div>
      </div>
    </>
  );
}
