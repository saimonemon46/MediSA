import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Layout from '../../components/Layout';
import { getDjangoBase, getAuthHeaders } from '../../lib/api';

export default function AdminDashboard() {
  const [data, setData] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      fetch(`${getDjangoBase()}/admin/overview`, { headers: getAuthHeaders() }).then((r) => r.json()),
      fetch(`${getDjangoBase()}/admin/hospital-erp`, { headers: getAuthHeaders() }).then((r) => r.json()),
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
          <h1 className="page-title">Hospital SaaS &amp; ERP Executive Overview</h1>
          <p className="page-subtitle">Platform health, clinic appointment desk, multi-hospital bed capacities, and verified revenue</p>
        </div>
        <div className="header-actions">
          <Link href="/admin/appointments" className="btn btn-primary">
            📅 Clinic Appointment Desk
          </Link>
          <Link href="/admin/patients" className="btn btn-outline">
            👥 Patient EMR Registry
          </Link>
          <Link href="/admin/doctors" className="btn btn-outline">
            + Onboard Doctor
          </Link>
        </div>
      </div>

      {/* Pending Directory Requests Action Alert */}
      {(m?.unclaimed_slot_requests || 0) > 0 && (
        <div
          className="alert mb-24"
          style={{
            background: 'var(--amber-light)',
            border: '1px solid rgba(193, 123, 42, 0.3)',
            color: 'var(--ink)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
          }}
        >
          <span>
            📥 <strong>{m.unclaimed_slot_requests} Unclaimed Directory Slot Request{m.unclaimed_slot_requests > 1 ? 's' : ''}</strong> awaiting clinic confirmation &amp; fee unlock.
          </span>
          <Link href="/admin/appointments?status=requests" className="btn btn-sm btn-primary">
            Confirm Slots →
          </Link>
        </div>
      )}

      {/* KPI Cards */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">TOTAL PATIENTS</div>
          <div className="stat-value">{m?.total_patients ?? 0}</div>
          <div className="stat-desc">{m?.total_appointments ?? 0} consultations logged</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">ACTIVE PHYSICIANS</div>
          <div className="stat-value text-teal">{m?.active_doctors ?? 0}</div>
          <div className="stat-desc">
            {m?.verified_doctors ?? 0} verified · {m?.directory_doctors ?? 0} directory
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">BED OCCUPANCY</div>
          <div className="stat-value text-amber">{m?.bed_occupancy_rate ?? 0}%</div>
          <div className="stat-desc">{m?.occupied_beds ?? 0} of {m?.total_beds ?? 0} beds active</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">NET COLLECTED REVENUE</div>
          <div className="stat-value text-green">৳{Number(m?.total_revenue_bdt ?? 0).toLocaleString()}</div>
          <div className="stat-desc">
            Refunded: ৳{Number(m?.total_refunded_bdt ?? 0).toLocaleString()} BDT
          </div>
        </div>
      </div>

      <div className="dashboard-columns" style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '24px', marginTop: '28px' }}>
        {/* Hospital ERP Summary */}
        <div className="card">
          <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 className="card-title">🏥 Hospital Bed Allocations &amp; Capacity</h3>
            <Link href="/admin/hospital-erp" className="card-action-link">Open ERP Board →</Link>
          </div>
          <div className="card-body">
            <div className="bed-progress-row" style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                <strong>Overall Hospital Occupancy</strong>
                <span>{m?.occupied_beds ?? 0} / {m?.total_beds ?? 0} Beds ({m?.bed_occupancy_rate ?? 0}%)</span>
              </div>
              <div className="progress-bar-container">
                <div className="progress-bar-fill" style={{ width: `${m?.bed_occupancy_rate ?? 0}%` }}></div>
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
                View Real-Time ER Intake Queue &amp; Wards →
              </Link>
            </div>
          </div>
        </div>

        {/* Audit Log & Security Feed */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">🛡️ System Security &amp; Audit Log</h3>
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
