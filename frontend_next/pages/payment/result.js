import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Layout from '../../components/Layout';
import {
  fmtDate,
  getAuthHeaders,
  getDjangoBase,
  initiateSslcommerzPayment,
  initiateStripePayment,
} from '../../lib/api';

export default function PaymentResultPage() {
  const router = useRouter();
  const { status, tran_id: tranId, invoice_id: invoiceId, return_to: returnTo, reason, gateway } = router.query;

  const [loading, setLoading] = useState(true);
  const [txn, setTxn] = useState(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState('');

  useEffect(() => {
    if (!router.isReady) return;
    if (!tranId) {
      setLoading(false);
      return;
    }
    fetch(`${getDjangoBase()}/payments/status/${encodeURIComponent(String(tranId))}`, {
      headers: getAuthHeaders(),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res?.success && res?.transaction) {
          setTxn(res.transaction);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [router.isReady, tranId]);

  const effectiveStatus = String(
    txn?.status === 'validated'
      ? 'success'
      : status || txn?.status || 'failed'
  ).toLowerCase();

  const isSuccess = effectiveStatus === 'success' || effectiveStatus === 'validated';
  const isCancelled = effectiveStatus === 'cancelled';

  const isStripe =
    String(gateway || '').toLowerCase() === 'stripe' ||
    String(txn?.gateway || '').toLowerCase().startsWith('stripe');
  const gatewayLabel = isStripe ? 'Stripe Test Mode' : 'SSLCommerz Sandbox';

  const handleRetry = async () => {
    const targetInvoiceId = txn?.invoice?.invoice_id || invoiceId;
    if (!targetInvoiceId) return;
    setRetrying(true);
    setRetryError('');
    try {
      const initiator = isStripe ? initiateStripePayment : initiateSslcommerzPayment;
      const { ok, data } = await initiator({
        invoiceId: targetInvoiceId,
        returnTo: txn?.return_to || returnTo || 'invoices',
      });
      if (ok && data?.gateway_url) {
        window.location.href = data.gateway_url;
        return;
      }
      setRetryError(data?.message || `Unable to restart ${gatewayLabel} checkout.`);
    } catch {
      setRetryError(`Network error while connecting to ${gatewayLabel}.`);
    } finally {
      setRetrying(false);
    }
  };

  return (
    <Layout activePage={returnTo === 'appointments' ? 'appointments' : 'invoices'}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Payment Gateway Result</h1>
          <p className="page-subtitle">{gatewayLabel} transaction verification &amp; billing status</p>
        </div>
        <span className="status-pill status-rescheduled">{gatewayLabel}</span>
      </div>

      <div className="card" style={{ maxWidth: '640px', margin: '0 auto', padding: '28px' }}>
        {loading ? (
          <div className="empty-state">Verifying {gatewayLabel} transaction...</div>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '18px' }}>
              <span
                className={`status-pill ${
                  isSuccess ? 'status-confirmed' : isCancelled ? 'status-rescheduled' : 'status-cancelled'
                }`}
              >
                {isSuccess ? 'PAYMENT VERIFIED' : isCancelled ? 'PAYMENT CANCELLED' : 'PAYMENT FAILED'}
              </span>
              {txn?.is_sandbox !== false && (
                <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                  Development Test Mode
                </span>
              )}
            </div>

            <h2 style={{ marginBottom: '8px' }}>
              {isSuccess
                ? 'Your payment has been confirmed.'
                : isCancelled
                  ? `You cancelled the ${gatewayLabel} checkout.`
                  : 'Payment could not be completed.'}
            </h2>

            {!isSuccess && (reason || txn?.error_message) && (
              <div className="alert alert-danger mb-16">
                {txn?.error_message || reason}
              </div>
            )}

            {retryError && (
              <div className="form-error show mb-16">{retryError}</div>
            )}

            <div
              style={{
                border: '1px dashed var(--border)',
                borderRadius: '12px',
                padding: '16px',
                background: 'var(--cream)',
                display: 'grid',
                gap: '8px',
                fontSize: '13px',
                marginBottom: '20px',
              }}
            >
              <div>
                <strong>Transaction ID:</strong> <code>{txn?.tran_id || tranId || '—'}</code>
              </div>
              {(txn?.invoice?.invoice_id || invoiceId) && (
                <div>
                  <strong>Invoice ID:</strong> <code>{txn?.invoice?.invoice_id || invoiceId}</code>
                </div>
              )}
              {txn?.amount && (
                <div>
                  <strong>Amount:</strong> ৳{txn.amount} {txn.currency}
                </div>
              )}
              {txn?.card_type && (
                <div>
                  <strong>Payment Channel:</strong> {txn.card_type}
                  {txn.card_issuer ? ` (${txn.card_issuer})` : ''}
                </div>
              )}
              {txn?.bank_tran_id && (
                <div>
                  <strong>Gateway / Intent Ref:</strong> <code>{txn.bank_tran_id}</code>
                </div>
              )}
              {txn?.appointment && (
                <div>
                  <strong>Appointment:</strong> #{txn.appointment.id} · {txn.appointment.doctor_name} (
                  {txn.appointment.status})
                </div>
              )}
              {txn?.validated_at && (
                <div>
                  <strong>Verified At:</strong> {fmtDate(txn.validated_at)}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <Link href="/appointments" className="btn btn-primary">
                Go to Appointments
              </Link>
              <Link href="/invoices" className="btn btn-outline">
                View Invoices
              </Link>
              {!isSuccess && (txn?.invoice?.invoice_id || invoiceId) && (
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ border: '1px solid var(--border)' }}
                  onClick={handleRetry}
                  disabled={retrying}
                >
                  {retrying ? 'Redirecting...' : 'Try Payment Again'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}
