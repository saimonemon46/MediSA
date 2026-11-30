import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Layout from '../components/Layout';
import { getUser, fmtDate, getDjangoBase, getFamilyQueryParam } from '../lib/api';

export default function Dashboard() {
  const [stats, setStats] = useState({
    sessions: 0,
    reports: 0,
    medications: 0,
    appointments: 0,
    recent_reports: [],
    latest_vitals: null,
    next_appointment: null
  });
  const [activeMeds, setActiveMeds] = useState([]);
  const [user, setCurrentUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadDashboard = () => {
    const u = getUser();
    if (!u) return;
    setCurrentUser(u);
    setLoading(true);
    const famQ = getFamilyQueryParam('&');

    Promise.all([
      fetch(`${getDjangoBase()}/dashboard?user_id=${u.id}${famQ}`).then((r) => r.json()),
      fetch(`${getDjangoBase()}/medications?user_id=${u.id}${famQ}`).then((r) => r.json()),
    ])
      .then(([dashData, medsData]) => {
        if (dashData?.success) {
          setStats(dashData);
        }
        if (medsData?.success && Array.isArray(medsData.medications)) {
          setActiveMeds(medsData.medications);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadDashboard();
    const onProfileChange = () => loadDashboard();
    window.addEventListener('medisa:profile-changed', onProfileChange);
    return () => window.removeEventListener('medisa:profile-changed', onProfileChange);
  }, []);

  return (
    <Layout activePage="dashboard">
      <div className="page-header">
        <div>
          <h1>
            Good day, <span>{user?.first_name || 'there'}</span>
          </h1>
          <p>Here's your comprehensive healthcare & personalization summary</p>
        </div>
      </div>

      {/* Stats KPI Row */}
      <div className="stats-row">
        <div className="stat-card">
          <div className="stat-label">Triage Sessions</div>
          <div className="stat-value">{loading ? '–' : stats.sessions}</div>
          <div className="stat-desc">Total assessments</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Reports</div>
          <div className="stat-value">{loading ? '–' : stats.reports}</div>
          <div className="stat-desc">Generated this month</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Medications</div>
          <div className="stat-value">{loading ? '–' : stats.medications}</div>
          <div className="stat-desc">Active reminders</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Appointments</div>
          <div className="stat-value">{loading ? '–' : stats.appointments}</div>
          <div className="stat-desc">Upcoming visits</div>
        </div>
      </div>

      {/* Personalization & Vitals Alert Row */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '16px', marginBottom: '24px' }}>
        <div className="alert alert-info" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: 0 }}>
          <div>
            <span style={{ marginRight: '8px', fontWeight: 'bold' }}>◎</span>
            <span>Start a new AI symptom check backed by medical retrieval & multi-turn clinical reasoning.</span>
          </div>
          <Link href="/symptom-chat" className="btn-primary" style={{ padding: '8px 16px', fontSize: '14px', whiteSpace: 'nowrap' }}>
            Start Triage Now
          </Link>
        </div>

        <div className="vitals-quick-card" style={{ background: '#fff', border: '1px solid var(--border)', borderRadius: '12px', padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: '12px', color: 'var(--ink-muted)', fontWeight: 'bold' }}>MY LATEST VITALS</div>
            <div style={{ fontSize: '16px', fontWeight: 'bold', marginTop: '2px' }}>
              {stats.latest_vitals
                ? `BP: ${stats.latest_vitals.bp || '—'} mmHg • BMI: ${stats.latest_vitals.bmi || '—'}`
                : 'No vitals logged yet'}
            </div>
          </div>
          <Link href="/vitals" className="btn-outline" style={{ padding: '6px 12px', fontSize: '13px' }}>
            Track Vitals →
          </Link>
        </div>
      </div>

      <div className="grid-2">
        {/* Recent Reports */}
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <div className="card-title" style={{ margin: 0 }}>Recent Triage Reports</div>
            <Link href="/reports" style={{ fontSize: '13px', color: 'var(--teal)' }}>
              View all →
            </Link>
          </div>
          <div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Condition</th>
                  <th>Urgency</th>
                </tr>
              </thead>
              <tbody>
                {stats.recent_reports?.length > 0 ? (
                  stats.recent_reports.map((r, i) => (
                    <tr key={i}>
                      <td>{fmtDate(r.created_at)}</td>
                      <td><strong>{r.possible_condition}</strong></td>
                      <td>
                        <span className={`badge badge-${r.urgency || 'medium'}`}>
                          {r.urgency || 'medium'}
                        </span>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="3" className="text-muted" style={{ padding: '20px', textAlign: 'center' }}>
                      No recent triage reports found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Quick Actions & Reminders */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div className="card">
            <div className="card-title">Quick Actions</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '12px' }}>
              <Link href="/symptom-chat" className="btn-ghost" style={{ textAlign: 'center', padding: '12px 8px' }}>
                ◎ AI Triage
              </Link>
              <Link href="/vitals" className="btn-ghost" style={{ textAlign: 'center', padding: '12px 8px' }}>
                ♥ Vitals & BMI
              </Link>
              <Link href="/documents" className="btn-ghost" style={{ textAlign: 'center', padding: '12px 8px' }}>
                ⬡ Prescription OCR
              </Link>
              <Link href="/doctors" className="btn-ghost" style={{ textAlign: 'center', padding: '12px 8px' }}>
                ⊕ Find Doctors
              </Link>
            </div>
          </div>

          <div className="card">
            <div className="card-title">Active Medication Reminders</div>
            {activeMeds.length === 0 ? (
              <p className="text-muted" style={{ fontSize: '13px' }}>No active medications scheduled.</p>
            ) : (
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                {activeMeds.slice(0, 6).map((m) => (
                  <span key={m.id} className="med-pill">
                    ◇ {m.medicine_name} {m.dosage ? `${m.dosage} ` : ''}· {m.frequency?.replace(/_/g, ' ')}
                  </span>
                ))}
              </div>
            )}
            <div style={{ marginTop: '16px', display: 'flex', gap: '16px' }}>
              <Link href="/medications" style={{ fontSize: '13px', color: 'var(--teal)' }}>
                Manage medication schedule →
              </Link>
              <Link href="/pill-tracker" style={{ fontSize: '13px', color: 'var(--teal)' }}>
                Daily pill tracker →
              </Link>
            </div>
          </div>
        </div>
      </div>
    </Layout>
  );
}
