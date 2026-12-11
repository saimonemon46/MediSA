import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Layout from '../components/Layout';
import { getUser, getDjangoBase, getFamilyQueryParam, getAuthHeaders } from '../lib/api';

export default function PillTracker() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState('');

  const fetchAdherence = () => {
    setLoading(true);
    const user = getUser();
    const uid = user ? user.id : 1;
    fetch(`${getDjangoBase()}/medications/adherence?user_id=${uid}${getFamilyQueryParam('&')}`, {
      headers: getAuthHeaders(),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setData(res);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchAdherence();
    const onProfileChange = () => fetchAdherence();
    window.addEventListener('medisa:profile-changed', onProfileChange);
    return () => window.removeEventListener('medisa:profile-changed', onProfileChange);
  }, []);

  const handleToggleTaken = (medId, slot, currentTaken) => {
    const user = getUser();
    const uid = user ? user.id : 1;

    fetch(`${getDjangoBase()}/medications/adherence`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        user_id: uid,
        medication_id: medId,
        slot: slot,
        taken: !currentTaken
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg(`Dose updated: ${res.taken ? 'Marked as Taken ✅' : 'Marked as Missed ❌'}`);
          fetchAdherence();
        }
      });
  };

  const compliance = data?.compliance_percentage ?? 0;
  const streak = data?.streak_days ?? 0;

  return (
    <Layout activePage="pill-tracker">
      <div className="page-header">
        <div>
          <h1 className="page-title">Daily Pill Tracker & Medication Adherence</h1>
          <p className="page-subtitle">
            ERPNext & Bahmni-inspired medication compliance checklist with doctor visibility
          </p>
        </div>
        <div className="header-actions">
          <Link href="/medications" className="btn btn-outline">
            Full Medication Schedule →
          </Link>
        </div>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px' }}>
          {statusMsg}
          <button style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMsg('')}>✕</button>
        </div>
      )}

      {/* Compliance Streak Widget */}
      <div className="card compliance-card" style={{ marginBottom: '24px', background: 'linear-gradient(135deg, #0d6b5e 0%, #1a9080 100%)', color: '#fff' }}>
        <div className="card-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <span style={{ fontSize: '12px', letterSpacing: '0.5px', textTransform: 'uppercase', opacity: 0.9 }}>
              7-DAY MEDICATION ADHERENCE SCORE
            </span>
            <h2 style={{ fontSize: '36px', margin: '4px 0 2px', fontWeight: 900, color: '#fff' }}>
              {compliance}% Compliance
            </h2>
            <p style={{ margin: 0, opacity: 0.9, fontSize: '14px' }}>
              {compliance >= 80 ? '🌟 Outstanding adherence! Consistent intake optimizes cardiovascular & metabolic health.' : '⚠️ Adherence below recommended 80% threshold. Consult your physician.'}
            </p>
          </div>
          <div className="adherence-badge-circle" style={{ background: 'rgba(255,255,255,0.2)', padding: '16px 24px', borderRadius: '16px', textAlign: 'center' }}>
            <span style={{ fontSize: '28px' }}>💊</span>
            <div style={{ fontSize: '13px', fontWeight: 'bold' }}>Streak: {streak} {streak === 1 ? 'Day' : 'Days'}</div>
          </div>
        </div>
      </div>

      {/* Today's Dose Checklist */}
      <div className="card">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 className="card-title">📅 Today's Prescribed Dose Checklist</h3>
          <span className="badge badge-teal">{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })}</span>
        </div>
        <div className="card-body">
          {loading ? (
            <div style={{ padding: '30px', textAlign: 'center' }}>Loading daily schedule...</div>
          ) : !data?.today_schedule || data.today_schedule.length === 0 ? (
            <div className="empty-state">No scheduled doses for today.</div>
          ) : (
            <div className="pill-slots-grid" style={{ display: 'grid', gap: '12px' }}>
              {data.today_schedule.map((item, idx) => (
                <div
                  key={idx}
                  className={`pill-check-card ${item.taken ? 'dose-taken' : 'dose-pending'}`}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '16px 20px',
                    borderRadius: '10px',
                    border: '1px solid var(--border)',
                    background: item.taken ? 'var(--green-light)' : '#fff'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                    <div style={{ fontSize: '24px' }}>
                      {item.slot === 'morning' ? '🌅' : item.slot === 'afternoon' ? '☀️' : item.slot === 'evening' ? '🌆' : '🌙'}
                    </div>
                    <div>
                      <div style={{ fontSize: '11px', textTransform: 'uppercase', fontWeight: 800, color: 'var(--ink-muted)' }}>
                        {item.slot} DOSE
                      </div>
                      <h4 style={{ margin: '2px 0', fontSize: '16px' }}>
                        {item.medicine_name} <span style={{ fontWeight: 'normal', color: 'var(--ink-muted)' }}>({item.dosage})</span>
                      </h4>
                      <small style={{ color: 'var(--ink-muted)' }}>
                        {item.instructions || 'Take as advised with water'}
                      </small>
                    </div>
                  </div>

                  <div>
                    <button
                      type="button"
                      className={`btn ${item.taken ? 'btn-green' : 'btn-outline'}`}
                      style={{ padding: '8px 18px', fontSize: '13px', fontWeight: 700 }}
                      onClick={() => handleToggleTaken(item.medication_id, item.slot, item.taken)}
                    >
                      {item.taken ? '✅ Taken' : '⚪ Mark as Taken'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
