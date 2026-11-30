// MediSA Frontend API Client & State Helpers

export const getDjangoBase = () => {
  if (typeof window !== 'undefined') {
    return '/api-django';
  }
  return process.env.DJANGO_URL ? `${process.env.DJANGO_URL}/api` : 'http://localhost:8082/api';
};

export const getAiBase = () => {
  if (typeof window !== 'undefined') {
    return '/api-ai';
  }
  return process.env.AI_URL || 'http://localhost:8000';
};

export const DEMO_USERS = {
  patient: {
    id: 1,
    first_name: 'John',
    last_name: 'Doe',
    email: 'john.doe@example.com',
    role: 'patient'
  },
  doctor: {
    id: 4,
    first_name: 'Rahim',
    last_name: 'Ahmed',
    email: 'dr.rahim@medisa.com',
    role: 'doctor',
    doctor: {
      id: 1,
      doctor_name: 'Dr. Rahim Ahmed',
      specialization: 'Cardiologist',
      hospital: 'Dhaka Medical College Hospital',
      license_number: 'BMDC-DOC-7712'
    }
  },
  admin: {
    id: 3,
    first_name: 'Hospital',
    last_name: 'Administrator',
    email: 'admin@medisa.com',
    role: 'admin'
  }
};

export const IS_DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === 'true';

export function getUser() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem('mediai_user');
    if (!raw) return IS_DEMO_MODE ? DEMO_USERS.patient : null;
    return JSON.parse(raw);
  } catch {
    return IS_DEMO_MODE ? DEMO_USERS.patient : null;
  }
}

export function setUser(user) {
  if (typeof window === 'undefined') return;
  sessionStorage.setItem('mediai_user', JSON.stringify(user));
}

export function clearUser() {
  if (typeof window === 'undefined') return;
  sessionStorage.removeItem('mediai_user');
  sessionStorage.removeItem('medisa_active_profile');
}

export function getActiveProfile() {
  if (typeof window === 'undefined') return 'self';
  return sessionStorage.getItem('medisa_active_profile') || 'self';
}

export function setActiveProfileId(profileId) {
  if (typeof window === 'undefined') return;
  const val = profileId ? String(profileId) : 'self';
  sessionStorage.setItem('medisa_active_profile', val);
  window.dispatchEvent(new CustomEvent('medisa:profile-changed', { detail: val }));
}

export function getFamilyQueryParam(prefix = '&') {
  const pid = getActiveProfile();
  if (!pid || pid === 'self') return '';
  return `${prefix}family_member_id=${encodeURIComponent(pid)}`;
}

export function getAuthHeaders(extra = {}) {
  const headers = { ...extra };
  const user = getUser();
  if (user?.token) {
    headers.Authorization = `Bearer ${user.token}`;
  }
  return headers;
}

export async function apiFetch(url, options = {}) {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers = getAuthHeaders(
    isFormData ? (options.headers || {}) : { 'Content-Type': 'application/json', ...(options.headers || {}) }
  );
  const res = await fetch(url, { ...options, headers });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw new Error(data?.message || data?.detail || `Request failed (${res.status})`);
  }
  return data;
}

export function switchRole(role, router) {
  if (!IS_DEMO_MODE) return;
  const target = DEMO_USERS[role] || DEMO_USERS.patient;
  setUser(target);
  setActiveProfileId('self');
  if (router) {
    if (role === 'admin') router.push('/admin/dashboard');
    else if (role === 'doctor') router.push('/doctor/dashboard');
    else router.push('/dashboard');
  } else if (typeof window !== 'undefined') {
    if (role === 'admin') window.location.href = '/admin/dashboard';
    else if (role === 'doctor') window.location.href = '/doctor/dashboard';
    else window.location.href = '/dashboard';
  }
}

export function logout() {
  clearUser();
  if (typeof window !== 'undefined') {
    window.location.href = '/login';
  }
}

export function fmtDate(d) {
  if (!d) return '—';
  try {
    return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return String(d);
  }
}

export function fmtTime(d) {
  if (!d) return '';
  try {
    return new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}
