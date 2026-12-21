import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Layout from '../components/Layout';
import { getUser, getDjangoBase, fmtDate, getAuthHeaders, initiateSslcommerzPayment, initiateStripePayment } from '../lib/api';

export default function InvoicesPage() {
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [banner, setBanner] = useState('');
  const [payInvoice, setPayInvoice] = useState(null);
  const [gateway, setGateway] = useState('stripe');
  const [receiptInvoice, setReceiptInvoice] = useState(null);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState('');

  const loadInvoices = () => {
    const u = getUser();
    if (!u) {
      setLoading(false);
      return;
    }
    const url = u.role === 'admin'
      ? `${getDjangoBase()}/invoices`
      : `${getDjangoBase()}/invoices?user_id=${u.id}`;

    fetch(url, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setInvoices(res.invoices || []);
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setPayInvoice(null);
        setReceiptInvoice(null);
      }
    };
    if (payInvoice || receiptInvoice) window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [payInvoice, receiptInvoice]);

  useEffect(() => {
    loadInvoices();
  }, []);

  const handlePaySubmit = async (e) => {
    e.preventDefault();
    if (!payInvoice) return;
    setPaying(true);
    setPayError('');
    try {
      const initiator = gateway === 'sslcommerz' ? initiateSslcommerzPayment : initiateStripePayment;
      const { ok, data } = await initiator({
        invoiceId: payInvoice.invoice_id,
        returnTo: 'invoices',
      });
      if (ok && data?.gateway_url) {
        window.location.href = data.gateway_url;
        return;
      }
      setPayError(data?.message || 'Unable to initiate payment checkout.');
    } catch {
      setPayError('Network error while connecting to payment gateway.');
    } finally {
      setPaying(false);
    }
  };

  const totalPaid = invoices
    .filter((i) => i.status === 'paid' || i.status === 'partially_refunded')
    .reduce((sum, i) => sum + parseFloat(i.amount || 0) - parseFloat(i.refund_amount || 0), 0);

  const totalRefunded = invoices
    .reduce((sum, i) => sum + parseFloat(i.refund_amount || 0), 0);

  const filteredInvoices = invoices.filter((inv) => {
    if (filter === 'pending') return inv.status === 'pending';
    if (filter === 'paid') return inv.status === 'paid';
    if (filter === 'refunded') return ['refunded', 'partially_refunded', 'cancelled'].includes(inv.status);
    return true;
  });

  return (
    <Layout activePage="invoices">
      <div className="page-header">
        <div>
          <h1 className="page-title">Billing Statements &amp; Invoices</h1>
          <p className="page-subtitle">Consultation fees, AI triage plan billing, printable receipts, and cancellation refunds</p>
        </div>
        <Link href="/appointments" className="btn btn-outline">
          View Appointments
        </Link>
      </div>

      {banner && (
        <div className="alert alert-success mb-24" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{banner}</span>
          <button style={{ background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => setBanner('')}>✕</button>
        </div>
      )}

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">TOTAL INVOICES</div>
          <div className="stat-value">{invoices.length}</div>
          <div className="stat-desc">Generated statements</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">NET PAID TOTAL</div>
          <div className="stat-value text-green">৳{totalPaid.toLocaleString()}</div>
          <div className="stat-desc">Settled net of refunds (BDT)</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">PENDING</div>
          <div className="stat-value text-amber">{invoices.filter((i) => i.status === 'pending').length}</div>
          <div className="stat-desc">Awaiting settlement</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">REFUNDED TOTAL</div>
          <div className="stat-value" style={{ color: '#2563eb' }}>৳{totalRefunded.toLocaleString()}</div>
          <div className="stat-desc">Returned on cancellations</div>
        </div>
      </div>

      {/* Filter Tabs */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
        {[
          { key: 'all', label: `All (${invoices.length})` },
          { key: 'pending', label: `Pending (${invoices.filter((i) => i.status === 'pending').length})` },
          { key: 'paid', label: `Paid (${invoices.filter((i) => i.status === 'paid').length})` },
          { key: 'refunded', label: `Refunded / Cancelled (${invoices.filter((i) => ['refunded', 'partially_refunded', 'cancelled'].includes(i.status)).length})` },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`btn-tab ${filter === tab.key ? 'active' : ''}`}
            onClick={() => setFilter(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="card">
        {loading ? (
          <div className="empty-state">Loading billing records...</div>
        ) : filteredInvoices.length === 0 ? (
          <div className="empty-state">No invoices match this filter.</div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Invoice ID</th>
                <th>Patient</th>
                <th>Service &amp; Provider</th>
                <th>Amount</th>
                <th>Method / Txn Ref</th>
                <th>Status &amp; Refunds</th>
                <th>Date</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredInvoices.map((inv) => (
                <tr key={inv.id}>
                  <td>
                    <code>{inv.invoice_id}</code>
                    {inv.appointment_id && (
                      <div style={{ fontSize: '11px', marginTop: '3px' }}>
                        <Link href="/appointments" style={{ color: 'var(--teal)', textDecoration: 'none' }}>
                          Appt #{inv.appointment_id}
                        </Link>
                      </div>
                    )}
                  </td>
                  <td><strong>{inv.patient_name}</strong></td>
                  <td>
                    <div>{inv.service_type}</div>
                    <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{inv.doctor_name}</div>
                  </td>
                  <td><strong>৳{inv.amount}</strong> {inv.currency}</td>
                  <td style={{ fontSize: '12px' }}>
                    {inv.payment_method ? (
                      <>
                        <div><strong>{inv.payment_method}</strong></div>
                        {inv.transaction_ref && <code style={{ fontSize: '11px' }}>{inv.transaction_ref}</code>}
                      </>
                    ) : (
                      <span style={{ color: 'var(--ink-muted)' }}>—</span>
                    )}
                  </td>
                  <td>
                    <span className={`status-pill ${
                      inv.status === 'paid'
                        ? 'status-confirmed'
                        : inv.status === 'cancelled'
                          ? 'status-cancelled'
                          : inv.status === 'refunded' || inv.status === 'partially_refunded'
                            ? 'status-rescheduled'
                            : 'status-pending'
                    }`}>
                      {inv.status.replace('_', ' ')}
                    </span>
                    {parseFloat(inv.refund_amount || 0) > 0 && (
                      <div style={{ fontSize: '11px', color: '#2563eb', marginTop: '4px' }}>
                        Refunded: ৳{inv.refund_amount} {inv.refund_reason ? `(${inv.refund_reason})` : ''}
                      </div>
                    )}
                  </td>
                  <td>{fmtDate(inv.created_at)}</td>
                  <td>
                    {inv.status === 'pending' ? (
                      <button
                        className="btn-primary"
                        style={{ padding: '4px 10px', fontSize: '12px' }}
                        onClick={() => {
                          setPayInvoice(inv);
                          setPayError('');
                        }}
                      >
                        Pay Now
                      </button>
                    ) : ['paid', 'refunded', 'partially_refunded'].includes(inv.status) ? (
                      <button
                        className="btn-ghost"
                        style={{ padding: '4px 10px', fontSize: '12px', border: '1px solid var(--border)' }}
                        onClick={() => setReceiptInvoice(inv)}
                      >
                        Receipt
                      </button>
                    ) : (
                      <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pay Invoice Modal */}
      {payInvoice && (
        <div className="modal-backdrop show" onClick={() => setPayInvoice(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Pay Invoice {payInvoice.invoice_id}</h3>
              <button className="modal-close" onClick={() => setPayInvoice(null)}>✕</button>
            </div>
            <form onSubmit={handlePaySubmit}>
              <div className="modal-body">
                <div className="modal-summary-card">
                  <strong>{payInvoice.service_type}</strong><br />
                  Amount Due: <strong>৳{payInvoice.amount} {payInvoice.currency}</strong>
                </div>
                {payError && <div className="form-error show mb-16">{payError}</div>}
                <div className="form-group">
                  <label>Select Payment Gateway</label>
                  <div className="segment-group">
                    <button
                      type="button"
                      onClick={() => setGateway('stripe')}
                      className={`segment-btn${gateway === 'stripe' ? ' active' : ''}`}
                    >
                      Stripe (Test Mode)
                    </button>
                    <button
                      type="button"
                      onClick={() => setGateway('sslcommerz')}
                      className={`segment-btn${gateway === 'sslcommerz' ? ' active' : ''}`}
                    >
                      SSLCommerz (Sandbox)
                    </button>
                  </div>
                  <div className="gateway-hint">
                    {gateway === 'stripe'
                      ? 'Redirects to Stripe Test Checkout (use test card 4242 4242 4242 4242).'
                      : 'Redirects to SSLCommerz Sandbox (supports test bKash, Nagad, Rocket & Card).'}
                  </div>
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn-ghost" onClick={() => setPayInvoice(null)}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={paying}>
                  {paying
                    ? 'Redirecting...'
                    : `Pay ৳${payInvoice.amount} via ${gateway === 'stripe' ? 'Stripe Test' : 'SSLCommerz'}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Digital Receipt Modal */}
      {receiptInvoice && (
        <div className="modal-backdrop show" onClick={() => setReceiptInvoice(null)}>
          <div className="modal-box" style={{ maxWidth: '520px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>MediSA Official Digital Receipt</h3>
              <button className="modal-close" onClick={() => setReceiptInvoice(null)}>✕</button>
            </div>
            <div className="modal-body">
              <div style={{ border: '1px dashed var(--border)', borderRadius: '12px', padding: '18px', background: 'var(--cream)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                  <strong style={{ fontSize: '18px', fontFamily: 'var(--font-display)' }}>Medi<span style={{ color: 'var(--teal)' }}>SA</span> Healthcare</strong>
                  <span className="status-pill status-confirmed">{receiptInvoice.status.replace('_', ' ').toUpperCase()}</span>
                </div>
                <div style={{ display: 'grid', gap: '8px', fontSize: '13px' }}>
                  <div><strong>Invoice ID:</strong> <code>{receiptInvoice.invoice_id}</code></div>
                  <div><strong>Issued Date:</strong> {fmtDate(receiptInvoice.created_at)}</div>
                  <div><strong>Patient:</strong> {receiptInvoice.patient_name}</div>
                  <div><strong>Provider / Physician:</strong> {receiptInvoice.doctor_name}</div>
                  <div><strong>Service:</strong> {receiptInvoice.service_type}</div>
                  <div><strong>Gross Amount:</strong> ৳{receiptInvoice.amount} {receiptInvoice.currency}</div>
                  {receiptInvoice.payment_method && (
                    <div><strong>Payment Gateway:</strong> {receiptInvoice.payment_method}</div>
                  )}
                  {receiptInvoice.transaction_ref && (
                    <div><strong>Transaction Reference:</strong> <code>{receiptInvoice.transaction_ref}</code></div>
                  )}
                  {parseFloat(receiptInvoice.refund_amount || 0) > 0 && (
                    <div style={{ color: '#2563eb' }}>
                      <strong>Refund Issued:</strong> ৳{receiptInvoice.refund_amount} ({receiptInvoice.refund_reason || 'Cancellation Policy'})
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
              <button type="button" className="btn-ghost" onClick={() => window.print()}>
                🖨 Print Receipt
              </button>
              <button type="button" className="btn-primary" onClick={() => setReceiptInvoice(null)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
