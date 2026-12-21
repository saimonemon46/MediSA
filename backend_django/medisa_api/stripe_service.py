import hashlib
import hmac
import os
import uuid
from decimal import Decimal

import requests
from django.db import transaction
from django.utils import timezone

from .appointment_service import pay_appointment_fee
from .models import AuditLog, Notification, PaymentTransaction
from .sslcommerz_service import _check_invoice_payable

_PLACEHOLDER_KEYS = {
    '',
    'sk_test_your_stripe_test_secret_key',
    'changeme',
}


def get_stripe_config():
    """Read Stripe configuration from environment variables (defaults to Test Mode)."""
    secret_key = os.getenv('STRIPE_SECRET_KEY', '').strip()
    webhook_secret = os.getenv('STRIPE_WEBHOOK_SECRET', '').strip()
    allow_live = os.getenv('STRIPE_ALLOW_LIVE', 'false').strip().lower() in ('true', '1', 'yes')
    backend_url = (
        os.getenv('STRIPE_BACKEND_URL', '').strip()
        or os.getenv('DJANGO_URL', '').strip()
        or 'http://localhost:8082'
    ).rstrip('/')
    frontend_url = (
        os.getenv('STRIPE_FRONTEND_URL', '').strip()
        or os.getenv('FRONTEND_URL', '').strip()
        or 'http://localhost:3000'
    ).rstrip('/')

    return {
        'secret_key': secret_key,
        'webhook_secret': webhook_secret,
        'allow_live': allow_live,
        'is_test_mode': secret_key.startswith('sk_test_'),
        'backend_url': backend_url,
        'frontend_url': frontend_url,
    }


def is_stripe_configured(config=None):
    cfg = config or get_stripe_config()
    key = cfg['secret_key']
    if key.lower() in _PLACEHOLDER_KEYS:
        return False
    if key.startswith('sk_live_') and not cfg['allow_live']:
        return False
    return key.startswith('sk_test_') or (key.startswith('sk_live_') and cfg['allow_live'])


def init_stripe_checkout_session(invoice, *, return_to='invoices'):
    """Create a Stripe Checkout Session (Test Mode) and persist a PaymentTransaction."""
    eligible, err_msg = _check_invoice_payable(invoice)
    if not eligible:
        return False, err_msg, 400, None

    cfg = get_stripe_config()
    key = cfg['secret_key']
    if key.startswith('sk_live_') and not cfg['allow_live']:
        return (
            False,
            'Live Stripe keys are blocked in development mode. Use a Test Mode secret key (sk_test_...).',
            400,
            None,
        )
    if not is_stripe_configured(cfg):
        return (
            False,
            (
                'Stripe Test Mode secret key (STRIPE_SECRET_KEY=sk_test_...) is not configured in .env. '
                'Get your test key from https://dashboard.stripe.com/test/apikeys.'
            ),
            503,
            None,
        )

    safe_return_to = return_to if return_to in ('invoices', 'appointments') else 'invoices'
    amount = Decimal(str(invoice.amount or '0.00')).quantize(Decimal('0.01'))
    if amount <= Decimal('0.00'):
        return False, 'Invoice amount must be greater than 0.00 to initiate payment.', 400, None

    currency = (invoice.currency or 'BDT').strip().upper() or 'BDT'
    unit_amount = int((amount * Decimal('100')).quantize(Decimal('1')))
    tran_id = f"STRP-{uuid.uuid4().hex[:12].upper()}"

    txn = PaymentTransaction.objects.create(
        tran_id=tran_id,
        invoice=invoice,
        appointment=invoice.appointment,
        patient=invoice.patient,
        gateway='stripe_test' if cfg['is_test_mode'] else 'stripe_live',
        amount=amount,
        currency=currency,
        status='initiated',
        return_to=safe_return_to,
    )

    patient = invoice.patient
    product_name = (invoice.service_type or 'MediSA Healthcare Consultation')[:250]

    payload = {
        'mode': 'payment',
        'success_url': f"{cfg['backend_url']}/api/payments/stripe/success?session_id={{CHECKOUT_SESSION_ID}}&tran_id={tran_id}",
        'cancel_url': f"{cfg['backend_url']}/api/payments/stripe/cancel?tran_id={tran_id}",
        'client_reference_id': tran_id,
        'line_items[0][price_data][currency]': currency.lower(),
        'line_items[0][price_data][unit_amount]': str(unit_amount),
        'line_items[0][price_data][product_data][name]': product_name,
        'line_items[0][price_data][product_data][description]': f"MediSA Invoice {invoice.invoice_id}",
        'line_items[0][quantity]': '1',
        'metadata[tran_id]': tran_id,
        'metadata[invoice_id]': invoice.invoice_id,
        'metadata[appointment_id]': str(invoice.appointment_id or ''),
        'metadata[return_to]': safe_return_to,
    }
    if (patient.email or '').strip():
        payload['customer_email'] = patient.email.strip()

    try:
        resp = requests.post(
            'https://api.stripe.com/v1/checkout/sessions',
            auth=(cfg['secret_key'], ''),
            data=payload,
            timeout=20,
        )
        resp_json = resp.json()
    except Exception as exc:
        txn.status = 'failed'
        txn.error_message = f"Stripe init request failed: {exc}"
        txn.save(update_fields=['status', 'error_message', 'updated_at'])
        return False, 'Unable to reach Stripe Test API. Please try again.', 502, txn

    txn.raw_init_response = resp_json if isinstance(resp_json, dict) else {'raw': str(resp_json)}
    if resp.status_code in (200, 201) and isinstance(resp_json, dict) and resp_json.get('id') and resp_json.get('url'):
        txn.session_key = resp_json['id']
        txn.gateway_url = resp_json['url']
        txn.save(update_fields=['session_key', 'gateway_url', 'raw_init_response', 'updated_at'])
        return True, 'Stripe Test checkout session created.', 200, txn

    err_obj = resp_json.get('error', {}) if isinstance(resp_json, dict) else {}
    reason = err_obj.get('message') or 'Stripe Checkout session creation failed.'
    txn.status = 'failed'
    txn.error_message = reason
    txn.save(update_fields=['status', 'error_message', 'raw_init_response', 'updated_at'])
    return False, reason, 502, txn


def verify_stripe_checkout_session(session_id, tran_id=''):
    """Verify a Stripe Checkout Session and settle Invoice/Appointment atomically."""
    clean_session_id = (session_id or '').strip()
    clean_tran_id = (tran_id or '').strip()

    txn = None
    if clean_tran_id:
        txn = PaymentTransaction.objects.select_related('invoice', 'appointment', 'patient').filter(
            tran_id=clean_tran_id
        ).first()
    if not txn and clean_session_id:
        txn = PaymentTransaction.objects.select_related('invoice', 'appointment', 'patient').filter(
            session_key=clean_session_id
        ).first()

    if not txn:
        return False, f"Payment transaction not found (tran_id={clean_tran_id or 'N/A'}).", None

    if txn.status == 'validated':
        return True, 'Payment already validated.', txn

    if not clean_session_id:
        clean_session_id = (txn.session_key or '').strip()
    if not clean_session_id:
        txn.status = 'validation_failed'
        txn.error_message = 'Missing Stripe Checkout session_id.'
        txn.save(update_fields=['status', 'error_message', 'updated_at'])
        return False, txn.error_message, txn

    cfg = get_stripe_config()
    if not is_stripe_configured(cfg):
        return False, 'Stripe Test Mode secret key is not configured.', txn

    try:
        resp = requests.get(
            f"https://api.stripe.com/v1/checkout/sessions/{clean_session_id}",
            auth=(cfg['secret_key'], ''),
            params={'expand[]': 'payment_intent.payment_method'},
            timeout=20,
        )
        val_data = resp.json()
    except Exception as exc:
        txn.status = 'validation_failed'
        txn.error_message = f"Stripe session lookup failed: {exc}"
        txn.save(update_fields=['status', 'error_message', 'updated_at'])
        return False, txn.error_message, txn

    if resp.status_code != 200 or not isinstance(val_data, dict):
        err_msg = (val_data.get('error', {}) if isinstance(val_data, dict) else {}).get('message') or 'Invalid response from Stripe API.'
        txn.status = 'validation_failed'
        txn.error_message = err_msg
        txn.raw_validation_response = val_data if isinstance(val_data, dict) else {'raw': str(val_data)}
        txn.save(update_fields=['status', 'error_message', 'raw_validation_response', 'updated_at'])
        return False, txn.error_message, txn

    expected_units = int((txn.amount * Decimal('100')).quantize(Decimal('1')))
    paid_status_ok = val_data.get('payment_status') == 'paid'
    session_match = not txn.session_key or val_data.get('id') == txn.session_key
    amount_match = int(val_data.get('amount_total') or 0) == expected_units
    currency_match = (val_data.get('currency') or '').strip().upper() == (txn.currency or 'BDT').strip().upper()

    if not (paid_status_ok and session_match and amount_match and currency_match):
        reasons = []
        if not paid_status_ok:
            reasons.append(f"payment_status={val_data.get('payment_status')}")
        if not session_match:
            reasons.append('session_id mismatch')
        if not amount_match:
            reasons.append(f"amount_total mismatch ({val_data.get('amount_total')} vs {expected_units})")
        if not currency_match:
            reasons.append('currency mismatch')
        txn.status = 'validation_failed'
        txn.error_message = 'Stripe verification failed: ' + ', '.join(reasons)
        txn.raw_validation_response = val_data
        txn.save(update_fields=['status', 'error_message', 'raw_validation_response', 'updated_at'])
        return False, txn.error_message, txn

    with transaction.atomic():
        locked_txn = PaymentTransaction.objects.select_for_update().select_related(
            'invoice', 'appointment', 'patient'
        ).get(pk=txn.pk)

        if locked_txn.status == 'validated':
            return True, 'Payment already validated.', locked_txn

        now = timezone.now()
        pi_obj = val_data.get('payment_intent')
        if isinstance(pi_obj, dict):
            pi_id = (pi_obj.get('id') or '').strip()
            pm_obj = pi_obj.get('payment_method') or {}
            card_obj = pm_obj.get('card') or {} if isinstance(pm_obj, dict) else {}
        else:
            pi_id = (str(pi_obj) if pi_obj else '').strip()
            card_obj = {}

        brand = (card_obj.get('brand') or '').strip()
        last4 = (card_obj.get('last4') or '').strip()
        if brand and last4:
            method_label = f"Stripe Test ({brand.title()} •••• {last4})"[:40]
            card_type_label = f"{brand.upper()} •••• {last4}"
        elif brand:
            method_label = f"Stripe Test ({brand.title()})"[:40]
            card_type_label = brand.upper()
        else:
            method_label = 'Stripe Test' if cfg['is_test_mode'] else 'Stripe'
            card_type_label = 'Card'

        locked_txn.status = 'validated'
        locked_txn.session_key = clean_session_id
        locked_txn.val_id = pi_id[:128]
        locked_txn.bank_tran_id = pi_id[:128]
        locked_txn.card_type = card_type_label[:80]
        locked_txn.card_brand = brand[:40]
        locked_txn.validated_at = now
        locked_txn.raw_validation_response = val_data
        locked_txn.error_message = ''
        locked_txn.save()

        inv = locked_txn.invoice
        if inv.appointment and inv.appointment.payment_status != 'paid':
            pay_ok, pay_msg, _, _ = pay_appointment_fee(
                inv.appointment,
                payment_method=method_label,
                actor_role='patient',
                transaction_ref=locked_txn.tran_id,
            )
            if not pay_ok:
                locked_txn.error_message = pay_msg
                locked_txn.save(update_fields=['error_message', 'updated_at'])
                return False, pay_msg, locked_txn
        elif inv.status != 'paid':
            inv.status = 'paid'
            inv.payment_method = method_label
            inv.transaction_ref = locked_txn.tran_id
            inv.paid_at = now
            inv.save()

            Notification.objects.create(
                user=inv.patient,
                title='Invoice Payment Confirmed',
                message=(
                    f"Paid ৳{inv.amount} {inv.currency} via {method_label} "
                    f"for {inv.invoice_id}. Ref: {locked_txn.tran_id}."
                ),
                type='appointment',
                link='/invoices',
            )
            AuditLog.objects.create(
                action='INVOICE_PAID_STRIPE',
                actor=f"{inv.patient.first_name} {inv.patient.last_name}".strip() or inv.patient.email,
                details=(
                    f"Invoice {inv.invoice_id} paid ৳{inv.amount} {inv.currency} via {method_label} "
                    f"(tran_id={locked_txn.tran_id}, session_id={clean_session_id})."
                ),
            )

        return True, 'Stripe test payment verified and settled.', locked_txn


def verify_stripe_webhook_signature(payload_bytes, sig_header, webhook_secret):
    """Verify Stripe-Signature header (HMAC-SHA256) without requiring the stripe SDK."""
    if not webhook_secret:
        return True
    if not sig_header:
        return False

    timestamp = None
    signatures = []
    for part in str(sig_header).split(','):
        kv = part.strip().split('=', 1)
        if len(kv) != 2:
            continue
        k, v = kv[0].strip(), kv[1].strip()
        if k == 't':
            timestamp = v
        elif k == 'v1':
            signatures.append(v)

    if not timestamp or not signatures:
        return False

    signed_payload = f"{timestamp}.".encode('utf-8') + payload_bytes
    expected = hmac.new(webhook_secret.encode('utf-8'), signed_payload, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected, sig) for sig in signatures)
