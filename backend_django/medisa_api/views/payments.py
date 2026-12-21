import json
import uuid
from decimal import Decimal
from urllib.parse import urlencode

from django.http import HttpResponse, HttpResponseRedirect, JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt

from ..models import Appointment, Invoice, PaymentTransaction
from ..sslcommerz_service import (
    get_sslcommerz_config,
    init_sslcommerz_session,
    is_sslcommerz_configured,
    mark_sslcommerz_non_success,
    validate_sslcommerz_transaction,
)
from ..stripe_service import (
    get_stripe_config,
    init_stripe_checkout_session,
    is_stripe_configured,
    verify_stripe_checkout_session,
    verify_stripe_webhook_signature,
)
from .helpers import get_request_data, require_auth_if_enabled


def _build_result_redirect(status, *, tran_id='', invoice_id='', return_to='invoices', reason='', gateway=''):
    cfg = get_sslcommerz_config() if gateway != 'stripe' else get_stripe_config()
    params = {'status': status}
    if gateway:
        params['gateway'] = gateway
    if tran_id:
        params['tran_id'] = tran_id
    if invoice_id:
        params['invoice_id'] = invoice_id
    if return_to:
        params['return_to'] = return_to
    if reason:
        params['reason'] = str(reason)[:220]
    return HttpResponseRedirect(f"{cfg['frontend_url']}/payment/result?{urlencode(params)}")


def _extract_callback_params(request):
    source = request.POST if request.method == 'POST' and request.POST else request.GET
    if not source and request.body:
        data = get_request_data(request)
        if isinstance(data, dict):
            return data
    return {k: source.get(k) for k in source.keys()}


def _resolve_invoice_for_init(request, data):
    """Resolve Invoice from invoice_id or appointment_id and enforce ownership auth."""
    inv_id_raw = data.get('invoice_id')
    appt_id_raw = data.get('appointment_id')

    inv = None
    if inv_id_raw:
        if str(inv_id_raw).isdigit():
            inv = Invoice.objects.select_related('patient', 'doctor', 'appointment', 'appointment__doctor').filter(
                id=int(inv_id_raw)
            ).first()
        if not inv:
            inv = Invoice.objects.select_related('patient', 'doctor', 'appointment', 'appointment__doctor').filter(
                invoice_id=str(inv_id_raw).strip()
            ).first()
    elif appt_id_raw and str(appt_id_raw).isdigit():
        appt = Appointment.objects.select_related('doctor', 'user').filter(id=int(appt_id_raw)).first()
        if not appt:
            return None, JsonResponse({'success': False, 'message': 'Appointment not found.'}, status=404)
        auth_err = require_auth_if_enabled(request, owner_user_id=appt.user_id)
        if auth_err:
            return None, auth_err
        inv = appt.invoices.select_related('patient', 'doctor', 'appointment', 'appointment__doctor').order_by('-created_at').first()
        if not inv:
            fee = Decimal(str(appt.fee_amount or appt.doctor.consultation_fee or '500.00')).quantize(Decimal('0.01'))
            inv = Invoice.objects.create(
                invoice_id=f"INV-{timezone.now().strftime('%Y%m%d')}-{uuid.uuid4().hex[:5].upper()}",
                patient=appt.user,
                doctor=appt.doctor,
                appointment=appt,
                service_type=f"{appt.doctor.specialization} Consultation ({appt.doctor.doctor_name})",
                amount=fee,
                currency='BDT',
                status='pending',
            )
    else:
        return None, JsonResponse({'success': False, 'message': 'invoice_id or appointment_id is required.'}, status=400)

    if not inv:
        return None, JsonResponse({'success': False, 'message': 'Invoice not found.'}, status=404)

    auth_err = require_auth_if_enabled(request, owner_user_id=inv.patient_id)
    if auth_err:
        return None, auth_err

    return inv, None


@csrf_exempt
def sslcommerz_config_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'GET':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    cfg = get_sslcommerz_config()
    return JsonResponse({
        'success': True,
        'configured': is_sslcommerz_configured(cfg),
        'is_sandbox': cfg['is_sandbox'],
        'mode': 'sandbox' if cfg['is_sandbox'] else 'live',
    })


@csrf_exempt
def sslcommerz_init_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'POST':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    data = get_request_data(request)
    return_to = str(
        data.get('return_to') or ('appointments' if data.get('appointment_id') and not data.get('invoice_id') else 'invoices')
    ).strip().lower()

    inv, err_resp = _resolve_invoice_for_init(request, data)
    if err_resp:
        return err_resp

    ok, msg, code, txn = init_sslcommerz_session(inv, return_to=return_to)
    if not ok:
        return JsonResponse({
            'success': False,
            'message': msg,
            'tran_id': txn.tran_id if txn else None,
        }, status=code)

    return JsonResponse({
        'success': True,
        'message': msg,
        'gateway_url': txn.gateway_url,
        'tran_id': txn.tran_id,
        'invoice_id': inv.invoice_id,
        'appointment_id': inv.appointment_id,
        'amount': str(txn.amount),
        'currency': txn.currency,
        'is_sandbox': txn.gateway == 'sslcommerz_sandbox',
    })


@csrf_exempt
def sslcommerz_success_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    params = _extract_callback_params(request)
    tran_id = str(params.get('tran_id') or '').strip()
    val_id = str(params.get('val_id') or '').strip()

    ok, msg, txn = validate_sslcommerz_transaction(val_id, tran_id)
    invoice_id = txn.invoice.invoice_id if txn and txn.invoice else str(params.get('value_a') or '')
    return_to = txn.return_to if txn else str(params.get('value_c') or 'invoices')

    if ok:
        return _build_result_redirect(
            'success',
            tran_id=tran_id,
            invoice_id=invoice_id,
            return_to=return_to,
            gateway='sslcommerz',
        )
    return _build_result_redirect(
        'failed',
        tran_id=tran_id,
        invoice_id=invoice_id,
        return_to=return_to,
        reason=msg,
        gateway='sslcommerz',
    )


@csrf_exempt
def sslcommerz_fail_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    params = _extract_callback_params(request)
    tran_id = str(params.get('tran_id') or '').strip()
    reason = str(params.get('error') or params.get('failedreason') or 'Payment failed at gateway.').strip()
    txn = mark_sslcommerz_non_success(tran_id, 'failed', reason)
    invoice_id = txn.invoice.invoice_id if txn and txn.invoice else str(params.get('value_a') or '')
    return_to = txn.return_to if txn else str(params.get('value_c') or 'invoices')
    return _build_result_redirect(
        'failed',
        tran_id=tran_id,
        invoice_id=invoice_id,
        return_to=return_to,
        reason=reason,
        gateway='sslcommerz',
    )


@csrf_exempt
def sslcommerz_cancel_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    params = _extract_callback_params(request)
    tran_id = str(params.get('tran_id') or '').strip()
    txn = mark_sslcommerz_non_success(tran_id, 'cancelled', 'Payment cancelled by user.')
    invoice_id = txn.invoice.invoice_id if txn and txn.invoice else str(params.get('value_a') or '')
    return_to = txn.return_to if txn else str(params.get('value_c') or 'invoices')
    return _build_result_redirect(
        'cancelled',
        tran_id=tran_id,
        invoice_id=invoice_id,
        return_to=return_to,
        reason='Payment was cancelled at SSLCommerz checkout.',
        gateway='sslcommerz',
    )


@csrf_exempt
def sslcommerz_ipn_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'POST':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    params = _extract_callback_params(request)
    tran_id = str(params.get('tran_id') or '').strip()
    val_id = str(params.get('val_id') or '').strip()
    ipn_status = str(params.get('status') or '').strip().upper()

    if ipn_status in ('VALID', 'VALIDATED') and val_id:
        ok, msg, _ = validate_sslcommerz_transaction(val_id, tran_id)
        return JsonResponse({'success': ok, 'message': msg, 'tran_id': tran_id})

    if ipn_status == 'CANCELLED':
        mark_sslcommerz_non_success(tran_id, 'cancelled', 'IPN: Cancelled')
    elif ipn_status in ('FAILED', 'UNATTEMPTED', 'EXPIRED'):
        mark_sslcommerz_non_success(tran_id, 'failed', f"IPN: {ipn_status}")

    return JsonResponse({'success': True, 'message': f"IPN processed ({ipn_status or 'UNKNOWN'}).", 'tran_id': tran_id})


# ---------------------------------------------------------------------------
# Stripe Test Mode Endpoints
# ---------------------------------------------------------------------------

@csrf_exempt
def stripe_config_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'GET':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    cfg = get_stripe_config()
    return JsonResponse({
        'success': True,
        'configured': is_stripe_configured(cfg),
        'is_test_mode': cfg['is_test_mode'],
        'mode': 'test' if cfg['is_test_mode'] else 'unconfigured',
    })


@csrf_exempt
def stripe_init_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'POST':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    data = get_request_data(request)
    return_to = str(
        data.get('return_to') or ('appointments' if data.get('appointment_id') and not data.get('invoice_id') else 'invoices')
    ).strip().lower()

    inv, err_resp = _resolve_invoice_for_init(request, data)
    if err_resp:
        return err_resp

    ok, msg, code, txn = init_stripe_checkout_session(inv, return_to=return_to)
    if not ok:
        return JsonResponse({
            'success': False,
            'message': msg,
            'tran_id': txn.tran_id if txn else None,
        }, status=code)

    return JsonResponse({
        'success': True,
        'message': msg,
        'gateway': 'stripe',
        'gateway_url': txn.gateway_url,
        'session_id': txn.session_key,
        'tran_id': txn.tran_id,
        'invoice_id': inv.invoice_id,
        'appointment_id': inv.appointment_id,
        'amount': str(txn.amount),
        'currency': txn.currency,
        'is_test_mode': txn.gateway == 'stripe_test',
    })


@csrf_exempt
def stripe_success_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    params = _extract_callback_params(request)
    session_id = str(params.get('session_id') or '').strip()
    tran_id = str(params.get('tran_id') or '').strip()

    ok, msg, txn = verify_stripe_checkout_session(session_id, tran_id)
    resolved_tran_id = txn.tran_id if txn else tran_id
    invoice_id = txn.invoice.invoice_id if txn and txn.invoice else ''
    return_to = txn.return_to if txn else 'invoices'

    if ok:
        return _build_result_redirect(
            'success',
            tran_id=resolved_tran_id,
            invoice_id=invoice_id,
            return_to=return_to,
            gateway='stripe',
        )
    return _build_result_redirect(
        'failed',
        tran_id=resolved_tran_id,
        invoice_id=invoice_id,
        return_to=return_to,
        reason=msg,
        gateway='stripe',
    )


@csrf_exempt
def stripe_cancel_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    params = _extract_callback_params(request)
    tran_id = str(params.get('tran_id') or '').strip()
    txn = mark_sslcommerz_non_success(tran_id, 'cancelled', 'Payment cancelled at Stripe Checkout.')
    invoice_id = txn.invoice.invoice_id if txn and txn.invoice else ''
    return_to = txn.return_to if txn else 'invoices'
    return _build_result_redirect(
        'cancelled',
        tran_id=tran_id,
        invoice_id=invoice_id,
        return_to=return_to,
        reason='Payment was cancelled at Stripe Test Checkout.',
        gateway='stripe',
    )


@csrf_exempt
def stripe_webhook_view(request):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'POST':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    cfg = get_stripe_config()
    if cfg['webhook_secret']:
        sig_header = request.META.get('HTTP_STRIPE_SIGNATURE', '')
        if not verify_stripe_webhook_signature(request.body, sig_header, cfg['webhook_secret']):
            return JsonResponse({'success': False, 'message': 'Invalid Stripe webhook signature.'}, status=400)

    try:
        event = json.loads(request.body.decode('utf-8') or '{}')
    except Exception:
        return JsonResponse({'success': False, 'message': 'Invalid JSON payload.'}, status=400)

    event_type = event.get('type', '')
    obj = (event.get('data') or {}).get('object') or {}
    session_id = str(obj.get('id') or '').strip()
    tran_id = str((obj.get('metadata') or {}).get('tran_id') or obj.get('client_reference_id') or '').strip()

    if event_type == 'checkout.session.completed' and session_id:
        ok, msg, _ = verify_stripe_checkout_session(session_id, tran_id)
        return JsonResponse({'success': ok, 'message': msg, 'tran_id': tran_id})

    if event_type == 'checkout.session.expired' and tran_id:
        mark_sslcommerz_non_success(tran_id, 'failed', 'Stripe Checkout session expired.')

    return JsonResponse({'success': True, 'message': f"Webhook event {event_type or 'unknown'} processed."})


@csrf_exempt
def sslcommerz_status_view(request, tran_id):
    if request.method == 'OPTIONS':
        return HttpResponse(status=200)
    if request.method != 'GET':
        return JsonResponse({'success': False, 'message': 'Method not allowed'}, status=405)

    txn = PaymentTransaction.objects.select_related(
        'invoice', 'appointment', 'appointment__doctor', 'patient'
    ).filter(tran_id=str(tran_id).strip()).first()
    if not txn:
        return JsonResponse({'success': False, 'message': 'Transaction not found.'}, status=404)

    auth_err = require_auth_if_enabled(request, owner_user_id=txn.patient_id)
    if auth_err:
        return auth_err

    return JsonResponse({
        'success': True,
        'transaction': {
            'tran_id': txn.tran_id,
            'gateway': txn.gateway,
            'is_sandbox': txn.gateway in ('sslcommerz_sandbox', 'stripe_test'),
            'status': txn.status,
            'amount': str(txn.amount),
            'currency': txn.currency,
            'val_id': txn.val_id or '',
            'bank_tran_id': txn.bank_tran_id or '',
            'card_type': txn.card_type or '',
            'card_brand': txn.card_brand or '',
            'card_issuer': txn.card_issuer or '',
            'return_to': txn.return_to,
            'error_message': txn.error_message or '',
            'created_at': txn.created_at.isoformat(),
            'validated_at': txn.validated_at.isoformat() if txn.validated_at else None,
            'invoice': {
                'invoice_id': txn.invoice.invoice_id,
                'status': txn.invoice.status,
                'service_type': txn.invoice.service_type,
                'payment_method': txn.invoice.payment_method or '',
            } if txn.invoice else None,
            'appointment': {
                'id': txn.appointment.id,
                'status': txn.appointment.status,
                'payment_status': txn.appointment.payment_status,
                'doctor_name': txn.appointment.doctor.doctor_name if txn.appointment.doctor else '',
                'appointment_date': txn.appointment.appointment_date.isoformat(),
            } if txn.appointment else None,
        },
    })


payment_status_view = sslcommerz_status_view
