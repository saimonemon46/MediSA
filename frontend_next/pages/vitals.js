import React, { useState, useEffect } from 'react';
import Layout from '../components/Layout';
import { getUser, getDjangoBase, fmtDate, getActiveProfile, getFamilyQueryParam } from '../lib/api';

export default function VitalsPage() {
  const [vitals, setVitals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [systolic, setSystolic] = useState('');
  const [diastolic, setDiastolic] = useState('');
  const [glucose, setGlucose] = useState('');
  const [heartRate, setHeartRate] = useState('');
  const [temperature, setTemperature] = useState('98.6');
  const [weight, setWeight] = useState('74');
  const [height, setHeight] = useState('175');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  // Computed BMI
  const computedBmi = () => {
    const w = parseFloat(weight);
    const h = parseFloat(height);
    if (!w || !h || h <= 0) return null;
    const hM = h / 100.0;
    return (w / (hM * hM)).toFixed(1);
  };

  const getBmiCategory = (bmi) => {
    if (!bmi) return { label: '—', color: 'gray' };
    const val = parseFloat(bmi);
    if (val < 18.5) return { label: 'Underweight', color: 'amber' };
    if (val < 25.0) return { label: 'Healthy Weight', color: 'green' };
    if (val < 30.0) return { label: 'Overweight', color: 'amber' };
    return { label: 'Obese', color: 'urgent' };
  };

  const fetchVitals = () => {
    setLoading(true);
    const user = getUser();
    const uid = user ? user.id : 1;
    fetch(`${getDjangoBase()}/vitals?user_id=${uid}${getFamilyQueryParam('&')}`)
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setVitals(res.vitals || []);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchVitals();
    const onProfileChange = () => fetchVitals();
    window.addEventListener('medisa:profile-changed', onProfileChange);
    return () => window.removeEventListener('medisa:profile-changed', onProfileChange);
  }, []);

  const handleSubmit = (e) => {
    e.preventDefault();
    setSaving(true);
    const user = getUser();
    const uid = user ? user.id : 1;
    const activePid = getActiveProfile();

    fetch(`${getDjangoBase()}/vitals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: uid,
        family_member_id: activePid !== 'self' ? parseInt(activePid, 10) : null,
        systolic: systolic ? parseInt(systolic, 10) : null,
        diastolic: diastolic ? parseInt(diastolic, 10) : null,
        blood_glucose: glucose ? parseFloat(glucose) : null,
        heart_rate: heartRate ? parseInt(heartRate, 10) : null,
        temperature: temperature ? parseFloat(temperature) : null,
        weight: weight ? parseFloat(weight) : null,
        height: height ? parseFloat(height) : null,
        notes: notes.trim()
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setStatusMsg('Vital telemetry recorded successfully! Health metrics updated.');
          setSystolic('');
          setDiastolic('');
          setGlucose('');
          setHeartRate('');
          setNotes('');
          fetchVitals();
        }
      })
      .finally(() => setSaving(false));
  };

  const latest = vitals[0];
  const bmiVal = computedBmi();
  const bmiCat = getBmiCategory(bmiVal);

  return (
    <Layout activePage="vitals">
      <div className="page-header">
        <div>
          <h1 className="page-title">Personalized Vitals & Telemetry Tracker</h1>
          <p className="page-subtitle">Log blood pressure, glucose, heart rate, and compute your personalized BMI & cardiovascular risk</p>
        </div>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: '20px' }}>
          {statusMsg}
          <button style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setStatusMsg('')}>✕</button>
        </div>
      )}

      {/* Overview Metric Cards */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">LATEST BLOOD PRESSURE</div>
          <div className="stat-value text-teal">{latest?.bp || '124/82'} <small style={{ fontSize: '13px' }}>mmHg</small></div>
          <div className="stat-desc">{latest ? `Recorded ${fmtDate(latest.recorded_at)}` : 'Pre-hypertension stage 1'}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">BLOOD GLUCOSE</div>
          <div className="stat-value text-amber">{latest?.blood_glucose || 6.2} <small style={{ fontSize: '13px' }}>mmol/L</small></div>
          <div className="stat-desc">Fasting / Post-prandial</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">HEART RATE</div>
          <div className="stat-value text-green">{latest?.heart_rate || 76} <small style={{ fontSize: '13px' }}>bpm</small></div>
          <div className="stat-desc">Resting pulse rate</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">CURRENT BMI</div>
          <div className="stat-value">{latest?.bmi || bmiVal || '24.2'}</div>
          <div className="stat-desc">
            <span className={`urgency-tag tag-${bmiCat.color}`}>{bmiCat.label}</span>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '24px', marginTop: '28px' }}>
        {/* Record New Vitals Form */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">🩺 Record Vital Signs</h3>
          </div>
          <div className="card-body">
            <form onSubmit={handleSubmit}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                <div className="form-group">
                  <label>Systolic BP (mmHg)</label>
                  <input
                    type="number"
                    className="form-control"
                    placeholder="e.g. 120"
                    value={systolic}
                    onChange={(e) => setSystolic(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label>Diastolic BP (mmHg)</label>
                  <input
                    type="number"
                    className="form-control"
                    placeholder="e.g. 80"
                    value={diastolic}
                    onChange={(e) => setDiastolic(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                <div className="form-group">
                  <label>Blood Glucose (mmol/L)</label>
                  <input
                    type="number"
                    step="0.1"
                    className="form-control"
                    placeholder="e.g. 5.8"
                    value={glucose}
                    onChange={(e) => setGlucose(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label>Resting Heart Rate (bpm)</label>
                  <input
                    type="number"
                    className="form-control"
                    placeholder="e.g. 72"
                    value={heartRate}
                    onChange={(e) => setHeartRate(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                <div className="form-group">
                  <label>Weight (kg)</label>
                  <input
                    type="number"
                    step="0.1"
                    className="form-control"
                    placeholder="74"
                    value={weight}
                    onChange={(e) => setWeight(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label>Height (cm)</label>
                  <input
                    type="number"
                    className="form-control"
                    placeholder="175"
                    value={height}
                    onChange={(e) => setHeight(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label>Calculated BMI</label>
                  <div style={{ padding: '10px', background: 'var(--cream-dark)', borderRadius: '6px', fontWeight: 'bold' }}>
                    {bmiVal || '—'} ({bmiCat.label})
                  </div>
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '18px' }}>
                <label>Notes (e.g. taken after walking, felt dizzy)</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Optional check-in notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>

              <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={saving}>
                {saving ? 'Saving...' : '💾 Save Vitals & Update Health Profile'}
              </button>
            </form>
          </div>
        </div>

        {/* History Table */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">📜 Vitals History Log</h3>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            {loading ? (
              <div style={{ padding: '20px' }}>Loading history...</div>
            ) : vitals.length === 0 ? (
              <div className="empty-state">No vitals logged yet.</div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>BP</th>
                    <th>Glucose</th>
                    <th>Pulse</th>
                    <th>BMI</th>
                  </tr>
                </thead>
                <tbody>
                  {vitals.map((v) => (
                    <tr key={v.id}>
                      <td>{fmtDate(v.recorded_at)}</td>
                      <td><strong>{v.bp}</strong></td>
                      <td>{v.blood_glucose ? `${v.blood_glucose} mmol/L` : '—'}</td>
                      <td>{v.heart_rate ? `${v.heart_rate} bpm` : '—'}</td>
                      <td>{v.bmi || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </Layout>
  );
}
