import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import Layout from '../../components/Layout';
import { getUser, getDjangoBase, fmtDate, getAuthHeaders, openSoftcopyPdf } from '../../lib/api';

export default function DoctorPrescriptions() {
  const router = useRouter();
  const [patients, setPatients] = useState([]);
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [appointmentId, setAppointmentId] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [clinicalNotes, setClinicalNotes] = useState('');
  const [advice, setAdvice] = useState('Maintain adequate hydration and follow a low-sodium diet.');
  const [followUpDate, setFollowUpDate] = useState('');

  // Dynamic medications list
  const [medications, setMedications] = useState([
    { name: '', dosage: '', frequency: 'once_daily', timing: 'After meals', duration: '7 days', instructions: '' }
  ]);

  const [saving, setSaving] = useState(false);
  const [issuedRx, setIssuedRx] = useState(null);
  const [pastPrescriptions, setPastPrescriptions] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  useEffect(() => {
    // Load patients
    fetch(`${getDjangoBase()}/doctor/patients`, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setPatients(res.patients || []);
          if (router.query.patient_id) {
            setSelectedPatientId(router.query.patient_id);
          } else if (res.patients.length > 0) {
            setSelectedPatientId(res.patients[0].id);
          }
        }
      });

    if (router.query.appointment_id) {
      setAppointmentId(router.query.appointment_id);
    }

    loadPrescriptions();
  }, [router.query]);

  const loadPrescriptions = () => {
    setLoadingHistory(true);
    const user = getUser();
    const docId = user?.doctor?.id;
    const url = docId ? `${getDjangoBase()}/doctor/prescriptions?doctor_id=${docId}` : `${getDjangoBase()}/doctor/prescriptions`;
    fetch(url, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setPastPrescriptions(res.prescriptions || []);
        }
      })
      .finally(() => setLoadingHistory(false));
  };

  const handleAddMedication = () => {
    setMedications([
      ...medications,
      { name: '', dosage: '', frequency: 'twice_daily', timing: 'After meals', duration: '7 days', instructions: '' }
    ]);
  };

  const handleRemoveMedication = (index) => {
    setMedications(medications.filter((_, i) => i !== index));
  };

  const handleMedChange = (index, field, value) => {
    const updated = [...medications];
    updated[index][field] = value;
    setMedications(updated);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!selectedPatientId || !diagnosis.trim()) {
      alert('Please select a patient and enter a primary diagnosis.');
      return;
    }
    const validMeds = medications.filter((m) => m.name.trim() !== '');
    if (validMeds.length === 0) {
      alert('Please add at least one medication to the prescription.');
      return;
    }

    setSaving(true);
    const user = getUser();
    const payload = {
      doctor_id: user?.doctor?.id || 1,
      patient_id: parseInt(selectedPatientId, 10),
      appointment_id: appointmentId ? parseInt(appointmentId, 10) : null,
      diagnosis: diagnosis.trim(),
      clinical_notes: clinicalNotes.trim(),
      medications: validMeds,
      advice: advice.trim(),
      follow_up_date: followUpDate || null
    };

    fetch(`${getDjangoBase()}/doctor/prescriptions`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload)
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          const patientObj = patients.find((p) => String(p.id) === String(selectedPatientId));
          setIssuedRx({
            id: res.prescription_id,
            code: res.prescription_code,
            softcopyUrl: res.softcopy_url,
            patientName: patientObj?.name || 'Patient',
            patientEmail: patientObj?.email || '',
            patientAge: patientObj?.dob || '32',
            patientBlood: patientObj?.blood_group || 'B+',
            diagnosis,
            clinicalNotes,
            medications: validMeds,
            advice,
            followUpDate,
            doctorName: user?.doctor?.doctor_name || 'Dr. Rahim Ahmed',
            specialization: user?.doctor?.specialization || 'Cardiologist',
            hospital: user?.doctor?.hospital || 'Dhaka Medical College Hospital',
            licenseNumber: user?.doctor?.license_number || 'BMDC-DOC-7712'
          });
          loadPrescriptions();
        } else {
          alert(`Error: ${res.message || 'Failed to issue prescription'}`);
        }
      })
      .catch((err) => alert(`Request error: ${err}`))
      .finally(() => setSaving(false));
  };

  return (
    <Layout activePage="doctor-prescriptions">
      <div className="page-header">
        <div>
          <h1 className="page-title">Digital Prescription (E-Rx) Studio</h1>
          <p className="page-subtitle">
            Issue verified electronic prescriptions with automated patient schedule synchronization
          </p>
        </div>
      </div>

      {issuedRx ? (
        /* Printable E-Rx Sheet View */
        <div className="card prescription-paper">
          <div className="prescription-header">
            <div className="rx-hospital-banner">
              <h2>{issuedRx.hospital}</h2>
              <p>Department of {issuedRx.specialization} • Electronic Medical System</p>
            </div>
            <div className="rx-doctor-banner">
              <h3>{issuedRx.doctorName}</h3>
              <p>{issuedRx.specialization} • Reg No: {issuedRx.licenseNumber}</p>
            </div>
          </div>
          <hr className="rx-divider" />

          <div className="rx-patient-bar">
            <span><strong>Patient:</strong> {issuedRx.patientName}</span>
            <span><strong>Blood Group:</strong> {issuedRx.patientBlood}</span>
            <span><strong>Date:</strong> {new Date().toLocaleDateString()}</span>
            <span><strong>Rx Code:</strong> <code>{issuedRx.code}</code></span>
          </div>

          <div className="rx-clinical-section">
            <p><strong>Primary Diagnosis:</strong> {issuedRx.diagnosis}</p>
            {issuedRx.clinicalNotes && <p><strong>Clinical Notes:</strong> {issuedRx.clinicalNotes}</p>}
          </div>

          <div className="rx-body">
            <div className="rx-symbol">℞</div>
            <table className="rx-table">
              <thead>
                <tr>
                  <th>Medication</th>
                  <th>Dosage</th>
                  <th>Frequency</th>
                  <th>Timing</th>
                  <th>Duration</th>
                  <th>Instructions</th>
                </tr>
              </thead>
              <tbody>
                {issuedRx.medications.map((m, idx) => (
                  <tr key={idx}>
                    <td><strong>{m.name}</strong></td>
                    <td>{m.dosage}</td>
                    <td>{m.frequency.replace('_', ' ')}</td>
                    <td>{m.timing}</td>
                    <td>{m.duration}</td>
                    <td>{m.instructions || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {issuedRx.advice && (
            <div className="rx-advice-box">
              <strong>Advice & Lifestyle Counseling:</strong>
              <p>{issuedRx.advice}</p>
            </div>
          )}

          {issuedRx.followUpDate && (
            <div style={{ marginTop: '12px', fontSize: '14px' }}>
              <strong>Follow-up Visit:</strong> {fmtDate(issuedRx.followUpDate)}
            </div>
          )}

          <div className="rx-footer">
            <div className="rx-seal">
              <small>Digitally Verified by MediSA E-Rx Engine</small>
            </div>
            <div className="rx-sign">
              <div style={{ borderBottom: '1px solid #000', width: '200px', marginBottom: '4px' }}></div>
              <small>{issuedRx.doctorName} (Signed Electronically)</small>
            </div>
          </div>

          <div className="rx-actions-bar" style={{ display: 'flex', gap: '12px', marginTop: '24px', flexWrap: 'wrap' }}>
            <button className="btn btn-primary" onClick={() => window.print()}>
              🖨️ Print Prescription
            </button>
            {issuedRx.id && (
              <>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => openSoftcopyPdf(issuedRx.softcopyUrl || `/api/prescriptions/${issuedRx.id}/softcopy`, { download: false, filename: `${issuedRx.code}.pdf` })}
                >
                  View PDF Softcopy
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => openSoftcopyPdf(issuedRx.softcopyUrl || `/api/prescriptions/${issuedRx.id}/softcopy`, { download: true, filename: `${issuedRx.code}.pdf` })}
                >
                  Download PDF
                </button>
              </>
            )}
            <button className="btn btn-outline" onClick={() => setIssuedRx(null)}>
              + Write Another Prescription
            </button>
          </div>
        </div>
      ) : (
        /* Prescription Creation Form */
        <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '24px' }}>
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">📝 New Electronic Prescription</h3>
            </div>
            <div className="card-body">
              <form onSubmit={handleSubmit}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '16px' }}>
                  <div className="form-group">
                    <label>Select Patient *</label>
                    <select
                      className="form-control"
                      value={selectedPatientId}
                      onChange={(e) => setSelectedPatientId(e.target.value)}
                      required
                    >
                      <option value="">-- Choose Patient --</option>
                      {patients.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.email}) - Blood: {p.blood_group}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group">
                    <label>Associated Appointment # (Optional)</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="e.g. 1"
                      value={appointmentId}
                      onChange={(e) => setAppointmentId(e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: '16px' }}>
                  <label>Primary Diagnosis / Clinical Impression *</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Acute Bronchitis, Essential Hypertension, Viral Febrile Illness"
                    value={diagnosis}
                    onChange={(e) => setDiagnosis(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group" style={{ marginBottom: '16px' }}>
                  <label>Clinical Notes / Findings</label>
                  <textarea
                    rows="2"
                    className="form-control"
                    placeholder="Blood pressure, chest auscultation, clinical history..."
                    value={clinicalNotes}
                    onChange={(e) => setClinicalNotes(e.target.value)}
                  />
                </div>

                {/* Medications List */}
                <div style={{ marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <label style={{ fontWeight: '600', fontSize: '15px' }}>℞ Prescribed Medications</label>
                    <button type="button" className="btn btn-sm btn-outline" onClick={handleAddMedication}>
                      + Add Medication
                    </button>
                  </div>

                  {medications.map((med, index) => (
                    <div key={index} className="med-builder-row">
                      <div className="med-row-top">
                        <span className="med-number">#{index + 1}</span>
                        <input
                          type="text"
                          className="form-control"
                          placeholder="Medicine name (e.g. Amlodipine, Paracetamol)"
                          value={med.name}
                          onChange={(e) => handleMedChange(index, 'name', e.target.value)}
                          required
                          style={{ flex: 2 }}
                        />
                        <input
                          type="text"
                          className="form-control"
                          placeholder="Dose (e.g. 500mg, 5mg)"
                          value={med.dosage}
                          onChange={(e) => handleMedChange(index, 'dosage', e.target.value)}
                          style={{ flex: 1 }}
                        />
                        {medications.length > 1 && (
                          <button
                            type="button"
                            className="btn-remove-med"
                            onClick={() => handleRemoveMedication(index)}
                          >
                            ✕
                          </button>
                        )}
                      </div>
                      <div className="med-row-bottom">
                        <select
                          className="form-control"
                          value={med.frequency}
                          onChange={(e) => handleMedChange(index, 'frequency', e.target.value)}
                        >
                          <option value="once_daily">Once daily (OD)</option>
                          <option value="twice_daily">Twice daily (BID)</option>
                          <option value="three_times">Three times daily (TID)</option>
                          <option value="four_times">Four times daily (QID)</option>
                          <option value="as_needed">As needed (PRN)</option>
                        </select>
                        <select
                          className="form-control"
                          value={med.timing}
                          onChange={(e) => handleMedChange(index, 'timing', e.target.value)}
                        >
                          <option value="After meals">After meals</option>
                          <option value="Before meals">Before meals</option>
                          <option value="With meals">With meals</option>
                          <option value="At bedtime">At bedtime</option>
                        </select>
                        <input
                          type="text"
                          className="form-control"
                          placeholder="Duration (e.g. 7 days)"
                          value={med.duration}
                          onChange={(e) => handleMedChange(index, 'duration', e.target.value)}
                        />
                        <input
                          type="text"
                          className="form-control"
                          placeholder="Instructions (e.g. with warm water)"
                          value={med.instructions}
                          onChange={(e) => handleMedChange(index, 'instructions', e.target.value)}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="form-group" style={{ marginBottom: '16px' }}>
                  <label>Advice & Patient Counseling</label>
                  <textarea
                    rows="2"
                    className="form-control"
                    placeholder="Dietary precautions, lifestyle guidance, warning symptoms..."
                    value={advice}
                    onChange={(e) => setAdvice(e.target.value)}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: '20px' }}>
                  <label>Follow-up Date (Optional)</label>
                  <input
                    type="date"
                    className="form-control"
                    value={followUpDate}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                  />
                </div>

                <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={saving}>
                  {saving ? 'Synchronizing & Issuing...' : '✨ Issue E-Prescription & Sync Medication Schedule'}
                </button>
              </form>
            </div>
          </div>

          {/* Past Prescriptions History */}
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">📜 Issued Prescriptions</h3>
            </div>
            <div className="card-body">
              {loadingHistory ? (
                <p>Loading history...</p>
              ) : pastPrescriptions.length === 0 ? (
                <div className="empty-state">No prescriptions recorded yet.</div>
              ) : (
                <div className="prescription-history-list">
                  {pastPrescriptions.map((rx) => (
                    <div
                      key={rx.id}
                      className="history-rx-item"
                      onClick={() => setIssuedRx({
                        id: rx.id,
                        code: rx.prescription_code,
                        softcopyUrl: rx.softcopy_url,
                        patientName: rx.patient_name,
                        patientEmail: rx.patient_email,
                        patientBlood: '—',
                        diagnosis: rx.diagnosis,
                        clinicalNotes: rx.clinical_notes,
                        medications: rx.medications || [],
                        advice: rx.advice,
                        followUpDate: rx.follow_up_date,
                        doctorName: rx.doctor_name,
                        specialization: rx.doctor_specialization,
                        hospital: rx.doctor_hospital || 'Dhaka Medical College Hospital',
                        licenseNumber: rx.doctor_license || 'BMDC-VERIFIED',
                      })}
                    >
                      <div className="history-rx-header">
                        <code>{rx.prescription_code}</code>
                        <span className="rx-date">{fmtDate(rx.created_at)}</span>
                      </div>
                      <div className="history-patient">{rx.patient_name}</div>
                      <div className="history-diag">Dx: <strong>{rx.diagnosis}</strong></div>
                      <small style={{ color: 'var(--ink-muted)' }}>
                        {rx.medications ? `${rx.medications.length} drug(s) prescribed` : ''} • Click to view/print
                      </small>
                      <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }} onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={() => openSoftcopyPdf(rx.softcopy_url || `/api/prescriptions/${rx.id}/softcopy`, { download: false, filename: `${rx.prescription_code}.pdf` })}
                        >
                          View PDF
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={() => openSoftcopyPdf(rx.softcopy_url || `/api/prescriptions/${rx.id}/softcopy`, { download: true, filename: `${rx.prescription_code}.pdf` })}
                        >
                          Download
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
