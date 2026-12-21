import os
import uuid
from decimal import Decimal, InvalidOperation

import requests
from django.db import transaction
from django.utils import timezone

from .appointment_service import pay_appointment_fee
from .models import AuditLog, Invoice, Notification, PaymentTransaction

_PLACEHOLDER_VALUES = {
    '',
    'your_sandbox_store_id',
    'your_sandbox_store_password',
    'changeme',
}


def get_sslcommerz_config():
    """Read SSLCommerz configuration from environment variables (defaults to sandbox)."""
    store_id = os.getenv('SSLCOMMERZ_STORE_ID', '').strip()
    store_passwd = os.getenv('SSLCOMMERZ_STORE_PASSWD', '').strip()
    is_sandbox = os.getenv('SSLCOMMERZ_IS_SANDBOX', 'true').strip().lower() not in ('false', '0', 'no')
    backend_url = (
        os.getenv('SSLCOMMERZ_BACKEND_URL', '').strip()
        or os.getenv('DJANGO_URL', '').strip()
        or 'http://localhost:8082'
    ).rstrip('/')
    frontend_url = (
        os.getenv('SSLCOMMERZ_FRONTEND_URL', '').strip()
        or os.getenv('FRONTEND_URL', '').strip()
        or 'http://localhost:3000'
    ).rstrip('/')

    base_url = 'https://sandbox.sslcommerz.com' if is_sandbox else 'https://securepay.sslcommerz.com'
    return {
        'store_id': store_id,
        'store_passwd': store_passwd,
        'is_sandbox': is_sandbox,
        'base_url': base_url,
        'init_url': f"{base_url}/gwprocess/v4/api.php",
        'validation_url': f"{base_url}/validator/api/validationserverAPI.php",
        'backend_url': backend_url,
        'frontend_url': frontend_url,
    }


def is_sslcommerz_configured(config=None):
    cfg = config or get_sslcommerz_config()
    return (
        cfg['store_id'].lower() not in _PLACEHOLDER_VALUES
        and cfg['store_passwd'].lower() not in _PLACEHOLDER_VALUES
    )


def _check_invoice_payable(invoice):
    if invoice.status == 'paid':
        return False, 'Invoice is already paid.'
    if invoice.status in ('cancelled', 'refunded', 'partially_refunded'):
        return False, f"Cannot pay a {invoice.status.replace('_', ' ')} invoice."

    appt = invoice.appointment
    if appt:
        if appt.status in ('cancelled', 'completed', 'no_show'):
            return False, f"Cannot pay fee for a {appt.status} appointment."
        if appt.payment_status == 'paid':
            return False, 'Consultation fee has already been paid for this appointment.'
        if appt.doctor and appt.doctor.verification_tier == 'directory_unclaimed' and appt.status == 'pending':
            return (
                False,
                'Upfront payment is disabled for unverified directory doctors until the clinic confirms your slot.',
            )
    return True, ''


def init_sslcommerz_session(invoice, *, return_to='invoices'):
    """Initiate an SSLCommerz checkout session and persist a PaymentTransaction."""
    eligible, err_msg = _check_invoice_payable(invoice)
    if not eligible:
        return False, err_msg, 400, None

    cfg = get_sslcommerz_config()
    if not is_sslcommerz_configured(cfg):
        return (
            False,
            (
                'SSLCommerz Sandbox credentials are not configured. Register a free sandbox store at '
                'https://developer.sslcommerz.com/registration/ and set SSLCOMMERZ_STORE_ID and '
                'SSLCOMMERZ_STORE_PASSWD in .env.'
            ),
            503,
            None,
        )

    safe_return_to = return_to if return_to in ('invoices', 'appointments') else 'invoices'
    amount = Decimal(str(invoice.amount or '0.00')).quantize(Decimal('0.01'))
    if amount <= Decimal('0.00'):
        return False, 'Invoice amount must be greater than 0.00 to initiate payment.', 400, None

    currency = (invoice.currency or 'BDT').strip().upper() or 'BDT'
    tran_id = f"SSLC-{uuid.uuid4().hex[:12].upper()}"

    txn = PaymentTransaction.objects.create(
        tran_id=tran_id,
        invoice=invoice,
        appointment=invoice.appointment,
        patient=invoice.patient,
        gateway='sslcommerz_sandbox' if cfg['is_sandbox'] else 'sslcommerz_live',
        amount=amount,
        currency=currency,
        status='initiated',
        return_to=safe_return_to,
    )

    patient = invoice.patient
    cus_name = f"{patient.first_name or ''} {patient.last_name or ''}".strip() or 'MediSA Patient'
    cus_email = (patient.email or '').strip() or 'patient@medisa.local'
    cus_phone = (getattr(patient, 'phone', None) or '').strip() or '01700000000'
    product_name = (invoice.service_type or 'MediSA Healthcare Consultation')[:250]

    payload = {
        'store_id': cfg['store_id'],
        'store_passwd': cfg['store_passwd'],
        'total_amount': f"{amount:.2f}",
        'currency': currency,
        'tran_id': tran_id,
        'success_url': f"{cfg['backend_url']}/api/payments/sslcommerz/success",
        'fail_url': f"{cfg['backend_url']}/api/payments/sslcommerz/fail",
        'cancel_url': f"{cfg['backend_url']}/api/payments/sslcommerz/cancel",
        'ipn_url': f"{cfg['backend_url']}/api/payments/sslcommerz/ipn",
        'shipping_method': 'NO',
        'product_name': product_name,
        'product_category': 'Healthcare',
        'product_profile': 'non-physical-goods',
        'cus_name': cus_name,
        'cus_email': cus_email,
        'cus_add1': 'Dhaka',
        'cus_city': 'Dhaka',
        'cus_postcode': '1200',
        'cus_country': 'Bangladesh',
        'cus_phone': cus_phone,
        'value_a': invoice.invoice_id,
        'value_b': str(invoice.appointment_id or ''),
        'value_c': safe_return_to,
    }

    try:
        resp = requests.post(cfg['init_url'], data=payload, timeout=20)
        resp_json = resp.json()
    except Exception as exc:
        txn.status = 'failed'
        txn.error_message = f"SSLCommerz init request failed: {exc}"
        txn.save(update_fields=['status', 'error_message', 'updated_at'])
        return False, 'Unable to reach SSLCommerz Sandbox gateway. Please try again.', 502, txn

    txn.raw_init_response = resp_json if isinstance(resp_json, dict) else {'raw': str(resp_json)}
    if isinstance(resp_json, dict) and resp_json.get('status') == 'SUCCESS' and resp_json.get('GatewayPageURL'):
        txn.session_key = resp_json.get('sessionkey') or ''
        txn.gateway_url = resp_json.get('GatewayPageURL')
        txn.save(update_fields=['session_key', 'gateway_url', 'raw_init_response', 'updated_at'])
        return True, 'SSLCommerz sandbox session created.', 200, txn

    reason = (
        resp_json.get('failedreason')
        if isinstance(resp_json, dict)
        else None
    ) or 'SSLCommerz session initiation failed.'
    txn.status = 'failed'
    txn.error_message = reason
    txn.save(update_fields=['status', 'error_message', 'raw_init_response', 'updated_at'])
    return False, reason, 502, txn


def validate_sslcommerz_transaction(val_id, tran_id):
    """Validate an SSLCommerz callback via the Validator API and settle Invoice/Appointment."""
    clean_tran_id = (tran_id or '').strip()
    clean_val_id = (val_id or '').strip()

    if not clean_tran_id:
        return False, 'Missing transaction ID (tran_id).', None

    txn = PaymentTransaction.objects.select_related('invoice', 'appointment', 'patient').filter(
        tran_id=clean_tran_id
    ).first()
    if not txn:
        return False, f"Payment transaction {clean_tran_id} not found.", None

    if txn.status == 'validated':
        return True, 'Payment already validated.', txn

    if not clean_val_id:
        txn.status = 'validation_failed'
        txn.error_message = 'Missing validation ID (val_id).'
        txn.save(update_fields=['status', 'error_message', 'updated_at'])
        return False, txn.error_message, txn

    cfg = get_sslcommerz_config()
    if not is_sslcommerz_configured(cfg):
        return False, 'SSLCommerz credentials are not configured.', txn

    try:
        resp = requests.get(
            cfg['validation_url'],
            params={
                'val_id': clean_val_id,
                'store_id': cfg['store_id'],
                'store_passwd': cfg['store_passwd'],
                'format': 'json',
            },
            timeout=20,
        )
        val_data = resp.json()
    except Exception as exc:
        txn.status = 'validation_failed'
        txn.error_message = f"Validation API error: {exc}"
        txn.save(update_fields=['status', 'error_message', 'updated_at'])
        return False, txn.error_message, txn

    if not isinstance(val_data, dict):
        txn.status = 'validation_failed'
        txn.error_message = 'Invalid response from SSLCommerz validation server.'
        txn.save(update_fields=['status', 'error_message', 'updated_at'])
        return False, txn.error_message, txn

    status_ok = str(val_data.get('status') or '').upper() in ('VALID', 'VALIDATED')
    tran_match = str(val_data.get('tran_id') or '').strip() == txn.tran_id
    currency_match = (str(val_data.get('currency') or 'BDT').strip().upper() == (txn.currency or 'BDT').upper())

    try:
        paid_amount = Decimal(str(val_data.get('amount') or '0'))
    except (InvalidOperation, TypeError):
        paid_amount = Decimal('0')
    amount_match = abs(paid_amount - txn.amount) <= Decimal('0.01')

    if not (status_ok and tran_match and currency_match and amount_match):
        reasons = []
        if not status_ok:
            reasons.append(f"status={val_data.get('status')}")
        if not tran_match:
            reasons.append('tran_id mismatch')
        if not currency_match:
            reasons.append('currency mismatch')
        if not amount_match:
            reasons.append(f"amount mismatch ({paid_amount} vs {txn.amount})")
        txn.status = 'validation_failed'
        txn.error_message = 'SSLCommerz validation failed: ' + ', '.join(reasons)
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
        card_type = (val_data.get('card_type') or '').strip()
        method_label = f"SSLCommerz ({card_type})"[:40] if card_type else 'SSLCommerz Sandbox'

        locked_txn.status = 'validated'
        locked_txn.val_id = clean_val_id
        locked_txn.bank_tran_id = (val_data.get('bank_tran_id') or '').strip()
        locked_txn.card_type = card_type[:80]
        locked_txn.card_brand = (val_data.get('card_brand') or '').strip()[:40]
        locked_txn.card_issuer = (val_data.get('card_issuer') or '').strip()[:80]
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
                action='INVOICE_PAID_SSLCOMMERZ',
                actor=f"{inv.patient.first_name} {inv.patient.last_name}".strip() or inv.patient.email,
                details=(
                    f"Invoice {inv.invoice_id} paid ৳{inv.amount} {inv.currency} via {method_label} "
                    f"(tran_id={locked_txn.tran_id}, val_id={clean_val_id})."
                ),
            )

        return True, 'Payment verified and settled.', locked_txn


def mark_sslcommerz_non_success(tran_id, new_status, reason=''):
    """Mark an initiated SSLCommerz transaction as failed or cancelled without altering settled records."""
    clean_tran_id = (tran_id or '').strip()
    if not clean_tran_id:
        return None
    txn = PaymentTransaction.objects.select_related('invoice', 'appointment').filter(
        tran_id=clean_tran_id
    ).first()
    if not txn:
        return None
    if txn.status == 'initiated':
        txn.status = new_status if new_status in ('failed', 'cancelled') else 'failed'
        txn.error_message = (reason or '').strip()[:500]
        txn.save(update_fields=['status', 'error_message', 'updated_at'])
    return txn
