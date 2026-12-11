import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Layout from '../components/Layout';
import { getUser, fmtDate, fmtTime, getDjangoBase, getFamilyQueryParam, getAuthHeaders } from '../lib/api';

export default function Dashboard() {
  const [stats, setStats] = useState({
    sessions: 0,
    reports: 0,
    medications: 0,
    appointments: 0,
    recent_reports: [],
    latest_vitals: null,
    next_appointment: null,
    pending_invoices_count: 0,
    pending_invoices_amount: '0.00',
    adherence_percentage: 0,
    prescriptions_count: 0,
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
      fetch(`${getDjangoBase()}/dashboard?user_id=${u.id}${famQ}`, { headers: getAuthHeaders() }).then((r) => r.json()),
      fetch(`${getDjangoBase()}/medications?user_id=${u.id}${famQ}`, { headers: getAuthHeaders() }).then((r) => r.json()),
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

  const nextAppt = stats.next_appointment;

  return (
    <Layout activePage="dashboard">
      <div className="page-header">
        <div>
          <h1>
            Good day, <span>{user?.first_name || 'there'}</span>
          </h1>
          <p>Your personalized triage, specialist appointments, prescriptions, and health telemetry overview</p>
        </div>
        <div className="header-actions">
          <Link href="/symptom-chat" className="btn btn-primary">
            ◎ Start Symptom Check
          </Link>
          <Link href="/doctors" className="btn btn-outline">
            ⊕ Find &amp; Book Doctor
          </Link>
        </div>
      </div>

      {/* Pending Invoices Banner */}
      {stats.pending_invoices_count > 0 && (
        <div
          className="alert mb-24"
          style={{
            background: 'var(--amber-light)',
            borderColor: 'rgba(193, 123, 42, 0.35)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <strong style={{ color: 'var(--amber)' }}>💳 Pending Consultation Billing:</strong>{' '}
            You have <strong>{stats.pending_invoices_count}</strong> unpaid{' '}
            {stats.pending_invoices_count === 1 ? 'invoice' : 'invoices'} totaling{' '}
            <strong>৳{Number(stats.pending_invoices_amount || 0).toLocaleString()} BDT</strong>.
          </div>
          <Link href="/invoices" className="btn btn-sm btn-primary">
            Review &amp; Pay Invoices →
          </Link>
        </div>
      )}

      {/* Stats KPI Row */}
      <div className="stats-row">
        <div className="stat-card">
          <div className="stat-label">Upcoming Visits</div>
          <div className="stat-value">{loading ? '–' : stats.appointments}</div>
          <div className="stat-desc">Scheduled consultations</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Triage Reports</div>
          <div className="stat-value">{loading ? '–' : stats.reports}</div>
          <div className="stat-desc">{stats.sessions} total AI sessions</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Active Medications</div>
          <div className="stat-value">{loading ? '–' : stats.medications}</div>
          <div className="stat-desc">{stats.prescriptions_count || 0} digital E-Rx issued</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">7-Day Adherence</div>
          <div className="stat-value">{loading ? '–' : `${stats.adherence_percentage ?? 0}%`}</div>
          <div className="stat-desc">Medication compliance</div>
        </div>
      </div>

      {/* Next Upcoming Appointment + Latest Vitals Row */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: '16px', marginBottom: '24px' }}>
        <div className="card" style={{ padding: '18px 22px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
          {nextAppt ? (
            <>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--teal)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  NEXT UPCOMING CONSULTATION
                </div>
                <div style={{ fontSize: '17px', fontWeight: 700, marginTop: '3px' }}>
                  {nextAppt.doctor_name}{' '}
                  <span style={{ fontWeight: 400, fontSize: '13px', color: 'var(--ink-muted)' }}>
                    ({nextAppt.specialization})
                  </span>
                </div>
                <div style={{ fontSize: '13px', color: 'var(--ink-muted)', marginTop: '4px' }}>
                  📅 {fmtDate(nextAppt.date)} at {fmtTime(nextAppt.date)} ·{' '}
                  {nextAppt.consultation_type === 'telemedicine' ? '💻 Telemedicine' : '🏥 In-Person'}
                  {nextAppt.hospital ? ` · ${nextAppt.hospital}` : ''}
                </div>
                <div style={{ display: 'flex', gap: '8px', marginTop: '8px', flexWrap: 'wrap' }}>
                  <span className={`status-pill status-${nextAppt.status}`}>{nextAppt.status.replace('_', ' ')}</span>
                  <span className={`badge ${nextAppt.payment_status === 'paid' ? 'badge-low' : 'badge-medium'}`}>
                    {nextAppt.payment_status === 'paid' ? `Paid · ৳${nextAppt.fee_amount}` : `Unpaid · ৳${nextAppt.fee_amount}`}
                  </span>
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <Link href="/appointments" className="btn btn-sm btn-primary">
                  {nextAppt.can_pay ? 'Pay Fee / Manage →' : 'Manage Visit →'}
                </Link>
                {nextAppt.doctor_id && (
                  <Link href={`/doctors/${nextAppt.doctor_id}`} className="btn btn-sm btn-outline">
                    Doctor Profile
                  </Link>
                )}
              </div>
            </>
          ) : (
            <>
              <div>
                <div style={{ fontSize: '11px', color: 'var(--ink-muted)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  SPECIALIST CONSULTATIONS
                </div>
                <div style={{ fontSize: '15px', fontWeight: 600, marginTop: '4px' }}>
                  No upcoming appointments scheduled
                </div>
                <div style={{ fontSize: '13px', color: 'var(--ink-muted)', marginTop: '2px' }}>
                  Book instant slots with verified specialists or request an appointment from 6,200+ doctors.
                </div>
              </div>
              <Link href="/doctors" className="btn btn-sm btn-primary">
                Find a Doctor →
              </Link>
            </>
          )}
        </div>

        <div className="card" style={{ padding: '18px 22px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
          <div>
            <div style={{ fontSize: '11px', color: 'var(--ink-muted)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              MY LATEST VITALS
            </div>
            <div style={{ fontSize: '16px', fontWeight: 'bold', marginTop: '4px' }}>
              {stats.latest_vitals
                ? `BP: ${stats.latest_vitals.bp || '—'} mmHg • BMI: ${stats.latest_vitals.bmi || '—'}`
                : 'No vitals logged yet'}
            </div>
            {stats.latest_vitals?.recorded_at && (
              <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginTop: '2px' }}>
                Logged {fmtDate(stats.latest_vitals.recorded_at)}
              </div>
            )}
          </div>
          <Link href="/vitals" className="btn btn-sm btn-outline" style={{ whiteSpace: 'nowrap' }}>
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
              <Link href="/doctors" className="btn-ghost" style={{ textAlign: 'center', padding: '12px 8px' }}>
                ⊕ Find Doctors
              </Link>
              <Link href="/documents" className="btn-ghost" style={{ textAlign: 'center', padding: '12px 8px' }}>
                ⬡ Prescription OCR
              </Link>
              <Link href="/reports" className="btn-ghost" style={{ textAlign: 'center', padding: '12px 8px' }}>
                ◉ My Reports
              </Link>
            </div>
          </div>

          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <div className="card-title" style={{ margin: 0 }}>Active Medications &amp; Adherence</div>
              <span className="badge badge-teal">{stats.adherence_percentage ?? 0}% 7d Compliance</span>
            </div>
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
            <div style={{ marginTop: '16px', display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
              <Link href="/medications" style={{ fontSize: '13px', color: 'var(--teal)' }}>
                Medication schedule →
              </Link>
              <Link href="/medications?tab=tracker" style={{ fontSize: '13px', color: 'var(--teal)' }}>
                Daily pill tracker →
              </Link>
              <Link href="/medications?tab=prescriptions" style={{ fontSize: '13px', color: 'var(--teal)' }}>
                Digital E-Rx →
              </Link>
            </div>
          </div>
        </div>
      </div>
    </Layout>
  );
}
