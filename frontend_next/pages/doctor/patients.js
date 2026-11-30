import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Layout from '../../components/Layout';
import { getDjangoBase, getAiBase } from '../../lib/api';

export default function DoctorPatients() {
  const [patients, setPatients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [copilot, setCopilot] = useState(null);
  const [runningCopilot, setRunningCopilot] = useState(false);

  const runPatientCopilot = async (p) => {
    if (!p) return;
    setRunningCopilot(true);
    setCopilot(null);
    try {
      const res = await fetch(`${getAiBase()}/clinical-copilot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patient_name: p.name,
          symptoms: p.last_triage_condition || p.chronic_conditions || 'EMR review',
          triage_condition: p.last_triage_condition || '',
          allergies: p.allergies || '',
          chronic_conditions: p.chronic_conditions || '',
          vital_signs: {
            bp: p.last_bp || undefined,
            blood_glucose: p.last_glucose || undefined,
          },
        }),
      });
      const data = await res.json();
      if (data?.success) setCopilot(data);
    } finally {
      setRunningCopilot(false);
    }
  };

  const fetchPatients = (q = '') => {
    setLoading(true);
    let url = `${getDjangoBase()}/doctor/patients`;
    if (q) url += `?search=${encodeURIComponent(q)}`;

    fetch(url)
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setPatients(res.patients || []);
          if (res.patients.length > 0 && !selectedPatient) {
            setSelectedPatient(res.patients[0]);
          }
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchPatients(search);
  }, []);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    fetchPatients(search);
  };

  return (
    <Layout activePage="doctor-patients">
      <div className="page-header">
        <div>
          <h1 className="page-title">Patient EMR Directory</h1>
          <p className="page-subtitle">Longitudinal electronic medical records, allergies, triage history, and vital telemetry</p>
        </div>
      </div>

      {/* Search Bar */}
      <form onSubmit={handleSearchSubmit} style={{ display: 'flex', gap: '10px', marginBottom: '20px', maxWidth: '500px' }}>
        <input
          type="text"
          className="form-control"
          placeholder="Search patient by name or email..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="submit" className="btn btn-primary">Search</button>
      </form>

      <div style={{ display: 'grid', gridTemplateColumns: selectedPatient ? '1.2fr 1fr' : '1fr', gap: '24px' }}>
        {/* Patients Table */}
        <div className="card">
          <div className="card-body" style={{ padding: '0' }}>
            {loading ? (
              <div style={{ padding: '30px', textAlign: 'center' }}>Loading patient records...</div>
            ) : patients.length === 0 ? (
              <div className="empty-state">No matching patients found.</div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Blood</th>
                    <th>Known Conditions</th>
                    <th>Latest BP</th>
                    <th>Last Triage</th>
                  </tr>
                </thead>
                <tbody>
                  {patients.map((p) => (
                    <tr
                      key={p.id}
                      className={selectedPatient?.id === p.id ? 'selected-row' : ''}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelectedPatient(p)}
                    >
                      <td>
                        <strong>{p.name}</strong>
                        <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{p.email}</div>
                      </td>
                      <td>
                        <span className="badge badge-blood">{p.blood_group}</span>
                      </td>
                      <td style={{ maxWidth: '180px' }}>
                        <small>{p.chronic_conditions}</small>
                      </td>
                      <td>{p.last_bp || '124/82'}</td>
                      <td>
                        {p.last_triage_condition ? (
                          <div>
                            <span className={`urgency-tag tag-${p.last_triage_urgency || 'medium'}`}>
                              {p.last_triage_condition}
                            </span>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--ink-muted)' }}>—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Selected Patient Longitudinal Chart */}
        {selectedPatient && (
          <div className="card">
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="card-title">Patient Clinical File</h3>
              <Link
                href={`/doctor/prescriptions?patient_id=${selectedPatient.id}`}
                className="btn btn-sm btn-primary"
              >
                + Issue Rx
              </Link>
            </div>
            <div className="card-body">
              <div className="patient-profile-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <h2 style={{ margin: 0 }}>{selectedPatient.name}</h2>
                    <p style={{ margin: '4px 0 0', color: 'var(--ink-muted)' }}>
                      {selectedPatient.email} • {selectedPatient.phone || '+8801712345678'}
                    </p>
                  </div>
                  <div className="blood-circle">{selectedPatient.blood_group}</div>
                </div>

                <div className="clinical-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginTop: '16px' }}>
                  <div className="clinical-item alert-danger-box">
                    <label>⚠️ DRUG ALLERGIES</label>
                    <p>{selectedPatient.allergies}</p>
                  </div>
                  <div className="clinical-item">
                    <label>CHRONIC CONDITIONS</label>
                    <p>{selectedPatient.chronic_conditions}</p>
                  </div>
                  <div className="clinical-item">
                    <label>LATEST BLOOD PRESSURE</label>
                    <p><strong>{selectedPatient.last_bp || '124/82 mmHg'}</strong></p>
                  </div>
                  <div className="clinical-item">
                    <label>ACTIVE MEDICATIONS</label>
                    <p><strong>{selectedPatient.active_medications_count} Active Prescriptions</strong></p>
                  </div>
                </div>

                {selectedPatient.last_triage_condition && (
                  <div className="triage-history-callout" style={{ marginTop: '18px', padding: '12px', background: 'var(--amber-light)', borderRadius: '8px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <strong>Latest AI Triage Assessment:</strong>
                      <span className={`urgency-tag tag-${selectedPatient.last_triage_urgency}`}>
                        {selectedPatient.last_triage_urgency?.toUpperCase()}
                      </span>
                    </div>
                    <p style={{ margin: '6px 0 0' }}>{selectedPatient.last_triage_condition}</p>
                  </div>
                )}

                <div style={{ marginTop: '20px', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <Link href={`/doctor/prescriptions?patient_id=${selectedPatient.id}`} className="btn btn-primary" style={{ flex: 1 }}>
                    📝 Write E-Prescription
                  </Link>
                  <Link href={`/doctor/lab-orders?patient_id=${selectedPatient.id}`} className="btn btn-outline" style={{ flex: 1 }}>
                    🧪 Order Lab Test
                  </Link>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => runPatientCopilot(selectedPatient)}
                    disabled={runningCopilot}
                  >
                    {runningCopilot ? 'Running...' : '🤖 AI Co-Pilot'}
                  </button>
                </div>

                {copilot && (
                  <div className="copilot-box">
                    <strong style={{ color: 'var(--teal)' }}>🤖 AI Co-Pilot Summary</strong>
                    <div style={{ marginTop: '6px' }}><strong>Assessment:</strong> {copilot.soap?.assessment}</div>
                    {copilot.red_flags?.length > 0 && (
                      <div style={{ marginTop: '6px', color: 'var(--red-urgent)', fontWeight: 600 }}>
                        🚨 {copilot.red_flags.join(' • ')}
                      </div>
                    )}
                    {copilot.drug_interaction_warnings?.length > 0 && (
                      <div style={{ marginTop: '6px', color: 'var(--amber)', fontWeight: 600 }}>
                        ⚠️ {copilot.drug_interaction_warnings.join(' • ')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
