import React, { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import { getUser, getDjangoBase, fmtDate } from '../lib/api';

export default function InvoicesPage() {
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const u = getUser();
    if (!u) return;
    const url = u.role === 'admin'
      ? `${getDjangoBase()}/invoices`
      : `${getDjangoBase()}/invoices?user_id=${u.id}`;

    fetch(url)
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setInvoices(res.invoices || []);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const totalPaid = invoices
    .filter((i) => i.status === 'paid')
    .reduce((sum, i) => sum + parseFloat(i.amount || 0), 0);

  return (
    <Layout activePage="invoices">
      <div className="page-header">
        <div>
          <h1 className="page-title">Billing Statements & Invoices</h1>
          <p className="page-subtitle">Consultation fees, AI triage plan billing, and digital payment receipts</p>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">TOTAL INVOICES</div>
          <div className="stat-value">{invoices.length}</div>
          <div className="stat-desc">Generated statements</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">PAID TOTAL</div>
          <div className="stat-value text-green">৳{totalPaid.toLocaleString()}</div>
          <div className="stat-desc">Settled transactions (BDT)</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">PENDING</div>
          <div className="stat-value text-amber">{invoices.filter((i) => i.status === 'pending').length}</div>
          <div className="stat-desc">Awaiting settlement</div>
        </div>
      </div>

      <div className="card">
        {loading ? (
          <div className="empty-state">Loading billing records...</div>
        ) : invoices.length === 0 ? (
          <div className="empty-state">No invoices recorded yet.</div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Invoice ID</th>
                <th>Patient</th>
                <th>Service</th>
                <th>Provider</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <td><code>{inv.invoice_id}</code></td>
                  <td><strong>{inv.patient_name}</strong></td>
                  <td>{inv.service_type}</td>
                  <td>{inv.doctor_name}</td>
                  <td><strong>৳{inv.amount}</strong> {inv.currency}</td>
                  <td>
                    <span className={`status-pill ${inv.status === 'paid' ? 'status-confirmed' : inv.status === 'cancelled' ? 'status-cancelled' : 'status-pending'}`}>
                      {inv.status}
                    </span>
                  </td>
                  <td>{fmtDate(inv.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Layout>
  );
}
