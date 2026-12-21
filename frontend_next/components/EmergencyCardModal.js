import React, { useState, useEffect } from 'react';
import { getDjangoBase, getAuthHeaders } from '../lib/api';

export default function EmergencyCardModal({ isOpen, onClose, userId, familyMemberId = null }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isOpen || !userId) return;
    setLoading(true);
    let url = `${getDjangoBase()}/emergency-card?user_id=${userId}`;
    if (familyMemberId && familyMemberId !== 'self') {
      url += `&family_member_id=${encodeURIComponent(familyMemberId)}`;
    }
    fetch(url, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setData(res.emergency_card);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [isOpen, userId, familyMemberId]);

  if (!isOpen) return null;

  return (
    <div className="emergency-modal-overlay" onClick={onClose}>
      <div className="emergency-modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="emergency-card-header">
          <div className="emergency-badge">
            <span className="emergency-cross">✚</span> EMERGENCY MEDICAL ID
          </div>
          <button className="emergency-close-btn" onClick={onClose}>✕</button>
        </div>

        {loading ? (
          <div style={{ padding: '30px', textAlign: 'center' }}>Loading emergency health profile...</div>
        ) : data ? (
          <div className="emergency-card-body">
            <div className="emergency-blood-banner">
              <div className="blood-type-box">
                <span className="blood-label">BLOOD GROUP</span>
                <span className="blood-val">{data.blood_group}</span>
              </div>
              <div className="emergency-patient-meta">
                <h3>{data.name}</h3>
                <p>ID: <code>{data.patient_id}</code> | DOB: {data.dob}</p>
                <p className="emergency-hotline">National Emergency: {data.emergency_hotline}</p>
              </div>
            </div>

            <div className="emergency-grid">
              <div className="emergency-field urgent-field">
                <label>CRITICAL ALLERGIES</label>
                <div className="field-value danger-text">⚠️ {data.allergies}</div>
              </div>

              <div className="emergency-field">
                <label>CHRONIC CONDITIONS</label>
                <div className="field-value">{data.chronic_conditions}</div>
              </div>

              <div className="emergency-field">
                <label>EMERGENCY CONTACT</label>
                <div className="field-value phone-value">
                  📞 <a href={`tel:${data.emergency_contact}`}>{data.emergency_contact}</a>
                </div>
              </div>

              <div className="emergency-field">
                <label>LATEST RECORDED BP</label>
                <div className="field-value">{data.latest_bp}</div>
              </div>
            </div>

            <div className="emergency-meds-box">
              <label>ACTIVE MEDICATIONS</label>
              <div className="meds-tags">
                {data.active_medications && data.active_medications.map((m, i) => (
                  <span key={i} className="med-tag">💊 {m}</span>
                ))}
              </div>
            </div>

            <div className="emergency-footer">
              <div className="qr-sim">
                <div className="qr-code-box">
                  <span style={{ fontSize: '32px' }}>▦</span>
                </div>
                <small>Scan for Verified EHR / Intravenous Contraindications</small>
              </div>
              <button className="btn-print" onClick={() => window.print()}>
                🖨️ Print Card
              </button>
            </div>
          </div>
        ) : (
          <div style={{ padding: '20px' }}>Unable to load emergency card details.</div>
        )}
      </div>
    </div>
  );
}
