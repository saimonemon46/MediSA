import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Layout from '../../components/Layout';
import { getDjangoBase } from '../../lib/api';

export default function AdminDashboard() {
  const [data, setData] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      fetch(`${getDjangoBase()}/admin/overview`).then((r) => r.json()),
      fetch(`${getDjangoBase()}/admin/hospital-erp`).then((r) => r.json()),
    ])
      .then(([overviewRes, erpRes]) => {
        if (overviewRes?.success) setData(overviewRes);
        if (erpRes?.success) setDepartments(erpRes.departments || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const m = data?.metrics;

  return (
    <Layout activePage="admin-dashboard">
      <div className="page-header">
        <div>
          <h1 className="page-title">Hospital SaaS & ERP Executive Overview</h1>
          <p className="page-subtitle">Platform health, multi-hospital bed capacities, clinical triage telemetry, and revenue</p>
        </div>
        <div className="header-actions">
          <Link href="/admin/doctors" className="btn btn-primary">
            + Onboard Doctor
          </Link>
          <Link href="/admin/hospital-erp" className="btn btn-outline">
            🏥 Manage Hospital Beds
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">TOTAL PATIENTS</div>
          <div className="stat-value">{m?.total_patients || 0}</div>
          <div className="stat-desc">Registered patient accounts</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">ACTIVE PHYSICIANS</div>
          <div className="stat-value text-teal">{m?.active_doctors || 0}</div>
          <div className="stat-desc">Verified medical specialists</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">BED OCCUPANCY</div>
          <div className="stat-value text-amber">{m?.bed_occupancy_rate || 0}%</div>
          <div className="stat-desc">{m?.occupied_beds || 0} of {m?.total_beds || 0} beds active</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">TOTAL REVENUE</div>
          <div className="stat-value text-green">৳{m?.total_revenue_bdt ? m.total_revenue_bdt.toLocaleString() : '74,500'}</div>
          <div className="stat-desc">BDT (Consultations & SaaS)</div>
        </div>
      </div>

      <div className="dashboard-columns" style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '24px', marginTop: '28px' }}>
        {/* Hospital ERP Summary */}
        <div className="card">
          <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 className="card-title">🏥 Hospital Bed Allocations & Capacity</h3>
            <Link href="/admin/hospital-erp" className="card-action-link">Open ERP Board →</Link>
          </div>
          <div className="card-body">
            <div className="bed-progress-row" style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                <strong>Overall Hospital Occupancy</strong>
                <span>{m?.occupied_beds || 42} / {m?.total_beds || 100} Beds ({m?.bed_occupancy_rate || 42}%)</span>
              </div>
              <div className="progress-bar-container">
                <div className="progress-bar-fill" style={{ width: `${m?.bed_occupancy_rate || 42}%` }}></div>
              </div>
            </div>

            <div className="erp-department-preview" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              {departments.length === 0 ? (
                <div className="text-muted" style={{ fontSize: '13px' }}>No departments configured yet.</div>
              ) : (
                departments.slice(0, 4).map((dept) => (
                  <div key={dept.id} className="erp-dept-chip">
                    <span className="dept-name">{dept.name}</span>
                    <span className={`dept-stat ${dept.occupancy_percentage >= 80 ? 'text-urgent' : 'text-teal'}`}>
                      {dept.occupied_beds}/{dept.total_beds} ({dept.occupancy_percentage}%)
                    </span>
                  </div>
                ))
              )}
            </div>

            <div style={{ marginTop: '20px' }}>
              <Link href="/admin/hospital-erp" className="btn btn-outline" style={{ width: '100%' }}>
                View Real-Time ER Intake Queue & Wards →
              </Link>
            </div>
          </div>
        </div>

        {/* Audit Log & Security Feed */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">🛡️ System Security & Audit Log</h3>
          </div>
          <div className="card-body">
            {loading ? (
              <p>Loading audit events...</p>
            ) : !data?.audit_logs || data.audit_logs.length === 0 ? (
              <div className="empty-state">No audit logs recorded yet.</div>
            ) : (
              <div className="audit-list">
                {data.audit_logs.map((log, i) => (
                  <div key={i} className="audit-item">
                    <div className="audit-header">
                      <span className="audit-action">{log.action}</span>
                      <small className="audit-time">{new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small>
                    </div>
                    <div className="audit-actor">Actor: <strong>{log.actor}</strong></div>
                    <div className="audit-details">{log.details}</div>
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
