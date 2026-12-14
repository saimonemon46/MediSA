import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Layout from '../../components/Layout';
import { getUser, getDjangoBase, getAuthHeaders } from '../../lib/api';

export default function DoctorDashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const user = getUser();
    const uid = user?.id || 4;
    const docParam = user?.doctor?.id ? `&doctor_id=${user.doctor.id}` : '';
    fetch(`${getDjangoBase()}/doctor/dashboard?user_id=${uid}${docParam}`, {
      headers: getAuthHeaders(),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setData(res);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <Layout activePage="doctor-dashboard">
      <div className="page-header">
        <div>
          <h1 className="page-title">Clinician Command Center</h1>
          <p className="page-subtitle">
            Welcome back, {data?.doctor?.name || 'Clinician'} ({data?.doctor?.specialization || 'Specialist'}) | License: <code>{data?.doctor?.license_number || 'BMDC-VERIFIED'}</code>
            {data?.doctor?.consultation_fee ? ` | Fee: ৳${Number(data.doctor.consultation_fee).toLocaleString()} BDT` : ''}
            {data?.doctor?.availability ? ` | Hours: ${data.doctor.availability}` : ''}
          </p>
        </div>
        <div className="header-actions">
          <Link href="/doctor/reports" className="btn btn-primary">
            + Generate Patient Report
          </Link>
          <Link href="/doctor/prescriptions" className="btn btn-outline">
            + Write E-Prescription
          </Link>
          <Link href="/doctor/appointments" className="btn btn-outline">
            Manage Schedule &amp; Availability
          </Link>
        </div>
      </div>

      {/* KPI Stat Cards */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">UPCOMING CONSULTATIONS</div>
          <div className="stat-value">{data?.stats?.upcoming_appointments ?? data?.stats?.today_appointments ?? 0}</div>
          <div className="stat-desc">{data?.stats?.today_appointments ?? 0} active today</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">PENDING CONFIRMATION</div>
          <div className="stat-value text-amber">{data?.stats?.pending_appointments ?? 0}</div>
          <div className="stat-desc">Awaiting doctor / desk confirmation</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">COMPLETED SESSIONS</div>
          <div className="stat-value text-green">{data?.stats?.completed_consultations ?? 0}</div>
          <div className="stat-desc">
            E-Rx issued: {data?.stats?.prescriptions_issued ?? 0} · Reports: {data?.stats?.clinical_reports_generated ?? 0}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">TODAY&apos;S COLLECTED FEES</div>
          <div className="stat-value text-teal">৳{Number(data?.stats?.today_revenue_bdt ?? 0).toLocaleString()}</div>
          <div className="stat-desc">{data?.stats?.paid_appointments ?? 0} paid bookings total</div>
        </div>
      </div>

      <div className="dashboard-columns" style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '24px', marginTop: '28px' }}>
        {/* Today's Schedule Card */}
        <div className="card">
          <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 className="card-title">📅 Consultation Schedule</h3>
            <Link href="/doctor/appointments" className="card-action-link">See all →</Link>
          </div>
          <div className="card-body">
            {loading ? (
              <p>Loading schedule...</p>
            ) : !data?.schedule || data.schedule.length === 0 ? (
              <div className="empty-state">No appointments booked yet.</div>
            ) : (
              <div className="appointment-queue-list">
                {data.schedule.map((appt) => (
                  <div key={appt.id} className="queue-item">
                    <div className="queue-patient-info">
                      <span className="queue-patient-name">
                        {appt.patient_name}
                        {appt.family_member_name ? ` (Dependent: ${appt.family_member_name})` : ''}
                      </span>
                      <span className="queue-patient-email">{appt.patient_email}</span>
                      <small className="queue-time">
                        🕒 {new Date(appt.appointment_date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {appt.payment_status === 'paid' ? 'Paid' : `Due ৳${appt.fee_amount}`}
                      </small>
                    </div>
                    <div className="queue-status-actions">
                      <span className={`status-pill status-${appt.status}`}>{appt.status.replace('_', ' ')}</span>
                      <Link href={`/doctor/appointments?id=${appt.id}`} className="btn btn-sm btn-outline">
                        Consult
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Urgent AI Triage Referrals */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">🚨 Urgent AI Triage Referrals</h3>
            <span className="badge badge-urgent">Priority Intake</span>
          </div>
          <div className="card-body">
            {loading ? (
              <p>Loading referrals...</p>
            ) : !data?.urgent_referrals || data.urgent_referrals.length === 0 ? (
              <div className="empty-state">No urgent triage escalations right now.</div>
            ) : (
              <div className="urgent-referrals-list">
                {data.urgent_referrals.map((r) => (
                  <div key={r.id} className="referral-item">
                    <div className="referral-header">
                      <strong>{r.patient_name}</strong>
                      <span className={`urgency-tag tag-${r.urgency}`}>{r.urgency.toUpperCase()}</span>
                    </div>
                    <div className="referral-condition">Assessment: <strong>{r.condition}</strong></div>
                    <div className="referral-meta">
                      <span>Specialist: {r.specialist_recommended || 'Cardiology'}</span>
                      <Link href={`/doctor/patients?id=${r.patient_id}`} className="referral-link">
                        Review EMR →
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </Layout>
  );
}
