import os
import json
import time
import uuid
import hmac
import hashlib
import base64
import bcrypt
from datetime import datetime
from django.conf import settings
from django.utils import timezone
from django.db.models import Count, Sum, Q
from django.http import JsonResponse, HttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods
from ..models import (
    User, HealthProfile, Doctor, SymptomSession,
    TriageReport, Appointment, MedicalDocument, MedicationSchedule,
    Notification, PatientVital, Prescription, HospitalDepartment,
    Invoice, AuditLog, FamilyMember, LabOrder, MedicationLog, QueueToken
)
from .. import storage

TOKEN_TTL_SECONDS = int(os.getenv('AUTH_TOKEN_TTL_SECONDS', 86400))


def issue_auth_token(user):
    """Issue a compact HMAC-SHA256 bearer token with expiration for API sessions."""
    now = int(time.time())
    payload = json.dumps({
        'user_id': user.id,
        'role': user.role,
        'iat': now,
        'exp': now + TOKEN_TTL_SECONDS,
    }, separators=(',', ':')).encode('utf-8')
    b64 = base64.urlsafe_b64encode(payload).decode('ascii').rstrip('=')
    sig = hmac.new(settings.SECRET_KEY.encode('utf-8'), b64.encode('ascii'), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"



def verify_auth_token(request):
    """Verify Authorization Bearer token and expiration; returns decoded dict or None."""
    auth_header = request.headers.get('Authorization', '') if hasattr(request, 'headers') else ''
    if not auth_header.startswith('Bearer '):
        return None
    token = auth_header[7:].strip()
    if '.' not in token:
        return None
    b64, sig = token.split('.', 1)
    expected = hmac.new(settings.SECRET_KEY.encode('utf-8'), b64.encode('ascii'), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        padded = b64 + '=' * (-len(b64) % 4)
        claims = json.loads(base64.urlsafe_b64decode(padded.encode('ascii')).decode('utf-8'))
        exp = claims.get('exp')
        if exp is not None and int(time.time()) > int(exp):
            return None
        return claims
    except Exception:
        return None



def require_auth_if_enabled(request, allowed_roles=None, owner_user_id=None):
    """Enforce bearer token, role, and ownership when ENFORCE_API_AUTH=true."""
    if os.getenv('ENFORCE_API_AUTH', 'false').strip().lower() not in ('1', 'true', 'yes'):
        return None
    claims = verify_auth_token(request)
    if not claims:
        return JsonResponse({'success': False, 'message': 'Authentication required'}, status=401)
    role = claims.get('role')
    if allowed_roles and role not in allowed_roles:
        return JsonResponse({'success': False, 'message': 'Forbidden for current role'}, status=403)
    if owner_user_id is not None and role not in ('doctor', 'admin'):
        try:
            if int(claims.get('user_id')) != int(owner_user_id):
                return JsonResponse({'success': False, 'message': 'Forbidden: resource belongs to another user'}, status=403)
        except (TypeError, ValueError):
            return JsonResponse({'success': False, 'message': 'Invalid user_id'}, status=400)
    return None



def parse_family_member_id(request, data=None):
    """Extract an optional integer family_member_id ('self', '', None -> None)."""
    raw = request.GET.get('family_member_id')
    if raw is None and isinstance(data, dict):
        raw = data.get('family_member_id')
    if raw is None:
        return None
    val = str(raw).strip().lower()
    if not val or val in ('self', 'none', 'null', '0'):
        return None
    try:
        return int(val)
    except (TypeError, ValueError):
        return None



def apply_family_filter(qs, family_member_id):
    if family_member_id:
        return qs.filter(family_member_id=family_member_id)
    return qs.filter(family_member__isnull=True)



def get_request_data(request):
    """Parse JSON or POST form data flexibly."""
    if request.content_type and 'application/json' in request.content_type:
        try:
            return json.loads(request.body.decode('utf-8'))
        except Exception:
            return {}
    data = {}
    for k, v in request.POST.items():
        data[k] = v
    if not data and request.body:
        try:
            return json.loads(request.body.decode('utf-8'))
        except Exception:
            pass
    return data



def verify_password(plain_password, stored_hash):
    if not plain_password or not stored_hash:
        return False
    try:
        if stored_hash.startswith('$2y$'):
            stored_hash = '$2b$' + stored_hash[4:]
        return bcrypt.checkpw(plain_password.encode('utf-8'), stored_hash.encode('utf-8'))
    except Exception:
        return False



def hash_password(plain_password):
    return bcrypt.hashpw(plain_password.encode('utf-8'), bcrypt.gensalt(12)).decode('utf-8')



def normalize_frequency(val):
    if not val:
        return 'once_daily'
    v = str(val).lower().strip().replace('-', '_').replace(' ', '_')
    freq_map = {
        'once_daily': 'once_daily', 'once_a_day': 'once_daily', 'daily': 'once_daily', 'od': 'once_daily',
        'twice_daily': 'twice_daily', 'twice_a_day': 'twice_daily', 'two_times_daily': 'twice_daily', 'bid': 'twice_daily',
        'three_times': 'three_times', 'three_times_daily': 'three_times', 'three_times_a_day': 'three_times', 'tid': 'three_times',
        'four_times': 'four_times', 'four_times_daily': 'four_times', 'qid': 'four_times',
        'every_8h': 'every_8h', 'every_8_hours': 'every_8h', 'q8h': 'every_8h',
        'every_6h': 'every_6h', 'every_6_hours': 'every_6h', 'q6h': 'every_6h',
        'as_needed': 'as_needed', 'prn': 'as_needed', 'weekly': 'weekly',
    }
    if v in freq_map:
        return freq_map[v]
    if 'twice' in v or '2' in v:
        return 'twice_daily'
    if 'three' in v or '3' in v:
        return 'three_times'
    if 'four' in v or '4' in v:
        return 'four_times'
    if '8' in v:
        return 'every_8h'
    if '6' in v:
        return 'every_6h'
    if 'need' in v or 'prn' in v:
        return 'as_needed'
    if 'week' in v:
        return 'weekly'
    return 'once_daily'

