import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { getUser, logout, switchRole, getDjangoBase, getActiveProfile, setActiveProfileId } from '../lib/api';
import { getLang, setLang, t } from '../lib/i18n';
import NotificationDropdown from './NotificationDropdown';
import EmergencyCardModal from './EmergencyCardModal';

export default function Layout({ children, activePage = 'dashboard' }) {
  const router = useRouter();
  const [user, setCurrentUser] = useState(null);
  const [showEmergencyModal, setShowEmergencyModal] = useState(false);
  const [lang, setCurrentLang] = useState('en');
  const [familyMembers, setFamilyMembers] = useState([]);
  const [activeProfile, setActiveProfile] = useState('self');

  useEffect(() => {
    setCurrentLang(getLang());
    setActiveProfile(getActiveProfile());

    const onProfileChange = (e) => {
      setActiveProfile(e.detail || getActiveProfile());
    };
    window.addEventListener('medisa:profile-changed', onProfileChange);

    const u = getUser();
    if (!u) {
      router.push('/login');
    } else {
      setCurrentUser(u);
      if (u.role === 'patient') {
        fetch(`${getDjangoBase()}/family?user_id=${u.id}`)
          .then((r) => r.json())
          .then((res) => {
            if (res.success) {
              setFamilyMembers(res.family_members || []);
            }
          })
          .catch(() => {});
      }
    }

    return () => window.removeEventListener('medisa:profile-changed', onProfileChange);
  }, [router]);

  const role = user?.role || 'patient';

  const handleRoleChange = (e) => {
    const newRole = e.target.value;
    switchRole(newRole, router);
  };

  const handleToggleLang = () => {
    const nextLang = lang === 'en' ? 'bn' : 'en';
    setLang(nextLang);
    setCurrentLang(nextLang);
  };

  const handleProfileChange = (e) => {
    const val = e.target.value;
    setActiveProfile(val);
    setActiveProfileId(val);
  };

  const selfLabel = user ? `Self (${user.first_name} ${user.last_name})` : 'Self (Primary)';

  return (
    <div className="dashboard-layout">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="sidebar-brand">
          <Link href={role === 'admin' ? '/admin/dashboard' : (role === 'doctor' ? '/doctor/dashboard' : '/dashboard')} style={{ textDecoration: 'none', color: 'inherit' }}>
            Medi<span>SA</span>
          </Link>
          <span className={`role-pill role-${role}`}>
            {role.toUpperCase()}
          </span>
        </div>

        <nav className="sidebar-nav">
          {/* ADMIN NAVIGATION */}
          {role === 'admin' && (
            <>
              <div className="nav-section-title">ADMINISTRATION & ERP</div>
              <Link href="/admin/dashboard" className={activePage === 'admin-dashboard' ? 'active' : ''}>
                <span className="nav-icon">◈</span> {t('nav_admin_overview', lang)}
              </Link>
              <Link href="/admin/doctors" className={activePage === 'admin-doctors' ? 'active' : ''}>
                <span className="nav-icon">⊕</span> {t('nav_admin_doctors', lang)}
              </Link>
              <Link href="/admin/hospital-erp" className={activePage === 'admin-hospital-erp' ? 'active' : ''}>
                <span className="nav-icon">◫</span> {t('nav_admin_erp', lang)}
              </Link>
              <Link href="/admin/opd-queue" className={activePage === 'admin-opd-queue' ? 'active' : ''}>
                <span className="nav-icon">🎟️</span> {t('nav_admin_queue', lang)}
              </Link>
              <Link href="/admin/analytics" className={activePage === 'admin-analytics' ? 'active' : ''}>
                <span className="nav-icon">⬡</span> {t('nav_admin_analytics', lang)}
              </Link>
              <Link href="/invoices" className={activePage === 'invoices' ? 'active' : ''}>
                <span className="nav-icon">🧾</span> {t('nav_invoices', lang)}
              </Link>
              <div className="nav-section-title">RESEARCH & NODES</div>
              <Link href="/research-evaluation" className={activePage === 'research-evaluation' ? 'active' : ''}>
                <span className="nav-icon">◫</span> {t('nav_research', lang)}
              </Link>
            </>
          )}

          {/* DOCTOR NAVIGATION */}
          {role === 'doctor' && (
            <>
              <div className="nav-section-title">CLINICIAN WORKSPACE</div>
              <Link href="/doctor/dashboard" className={activePage === 'doctor-dashboard' ? 'active' : ''}>
                <span className="nav-icon">◈</span> {t('nav_doctor_hub', lang)}
              </Link>
              <Link href="/doctor/appointments" className={activePage === 'doctor-appointments' ? 'active' : ''}>
                <span className="nav-icon">▷</span> {t('nav_consultations', lang)}
              </Link>
              <Link href="/doctor/prescriptions" className={activePage === 'doctor-prescriptions' ? 'active' : ''}>
                <span className="nav-icon">☤</span> {t('nav_erx', lang)}
              </Link>
              <Link href="/doctor/lab-orders" className={activePage === 'doctor-lab-orders' ? 'active' : ''}>
                <span className="nav-icon">🧪</span> {t('nav_doctor_labs', lang)}
              </Link>
              <Link href="/doctor/opd-queue" className={activePage === 'doctor-opd-queue' ? 'active' : ''}>
                <span className="nav-icon">🎟️</span> {t('nav_opd_queue', lang)}
              </Link>
              <Link href="/doctor/patients" className={activePage === 'doctor-patients' ? 'active' : ''}>
                <span className="nav-icon">⬡</span> {t('nav_patient_emr', lang)}
              </Link>
              <div className="nav-section-title">RESEARCH & TOOLS</div>
              <Link href="/research-evaluation" className={activePage === 'research-evaluation' ? 'active' : ''}>
                <span className="nav-icon">◫</span> {t('nav_research', lang)}
              </Link>
            </>
          )}

          {/* PATIENT NAVIGATION */}
          {role === 'patient' && (
            <>
              <div className="nav-section-title">PATIENT PORTAL</div>
              <Link href="/dashboard" className={activePage === 'dashboard' ? 'active' : ''}>
                <span className="nav-icon">◈</span> {t('nav_dashboard', lang)}
              </Link>
              <Link href="/symptom-chat" className={activePage === 'symptom-chat' ? 'active' : ''}>
                <span className="nav-icon">◎</span> {t('nav_symptom_chat', lang)}
              </Link>
              <Link href="/pill-tracker" className={activePage === 'pill-tracker' ? 'active' : ''}>
                <span className="nav-icon">💊</span> {t('nav_pill_tracker', lang)}
              </Link>
              <Link href="/lab-orders" className={activePage === 'lab-orders' ? 'active' : ''}>
                <span className="nav-icon">🧪</span> {t('nav_lab_orders', lang)}
              </Link>
              <Link href="/vitals" className={activePage === 'vitals' ? 'active' : ''}>
                <span className="nav-icon">♥</span> {t('nav_vitals', lang)}
              </Link>
              <Link href="/family" className={activePage === 'family' ? 'active' : ''}>
                <span className="nav-icon">👥</span> {t('nav_family', lang)}
              </Link>
              <Link href="/reports" className={activePage === 'reports' ? 'active' : ''}>
                <span className="nav-icon">◉</span> {t('nav_reports', lang)}
              </Link>
              <Link href="/documents" className={activePage === 'documents' ? 'active' : ''}>
                <span className="nav-icon">⬡</span> {t('nav_documents', lang)}
              </Link>
              <Link href="/medications" className={activePage === 'medications' ? 'active' : ''}>
                <span className="nav-icon">◇</span> {t('nav_medications', lang)}
              </Link>
              <Link href="/doctors" className={activePage === 'doctors' ? 'active' : ''}>
                <span className="nav-icon">⊕</span> {t('nav_doctors', lang)}
              </Link>
              <Link href="/appointments" className={activePage === 'appointments' ? 'active' : ''}>
                <span className="nav-icon">▷</span> {t('nav_appointments', lang)}
              </Link>
              <Link href="/opd-queue" className={activePage === 'opd-queue' ? 'active' : ''}>
                <span className="nav-icon">🎟️</span> {t('nav_opd_status', lang)}
              </Link>
              <Link href="/invoices" className={activePage === 'invoices' ? 'active' : ''}>
                <span className="nav-icon">🧾</span> {t('nav_invoices', lang)}
              </Link>
              <Link href="/profile" className={activePage === 'profile' ? 'active' : ''}>
                <span className="nav-icon">🪪</span> {t('nav_profile', lang)}
              </Link>
              <Link href="/research-evaluation" className={activePage === 'research-evaluation' ? 'active' : ''}>
                <span className="nav-icon">◫</span> {t('nav_research', lang)}
              </Link>
            </>
          )}
        </nav>

        {/* Sidebar user footer */}
        <div className="sidebar-user">
          <strong id="sidebarUserName">
            {user ? `${user.first_name} ${user.last_name}` : 'Loading...'}
          </strong>
          <small style={{ display: 'block', color: 'var(--ink-muted)', fontSize: '12px' }}>
            {user?.email}
          </small>
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              logout();
            }}
          >
            {t('sign_out', lang)}
          </a>
        </div>
      </aside>

      {/* Main content wrapper */}
      <div className="main-viewport">
        {/* Top Header Bar for SaaS Utilities */}
        <header className="top-saas-bar">
          <div className="saas-bar-left">
            <span className="saas-system-tag">🏥 {t('saas_title', lang)}</span>
          </div>

          <div className="saas-bar-right">
            {/* Language Switcher Toggle */}
            <button
              type="button"
              className="lang-toggle-btn"
              onClick={handleToggleLang}
              title="Toggle English / বাংলা"
            >
              🌐 <strong>{lang === 'en' ? 'বাংলা' : 'English'}</strong>
            </button>

            {/* Family Profile Proxy Switcher for Patients */}
            {role === 'patient' && (
              <div className="family-proxy-switcher" title="Active Patient Profile">
                <span className="switcher-label">👤 {t('switch_profile', lang)}</span>
                <select value={activeProfile} onChange={handleProfileChange} className="profile-select">
                  <option value="self">{selfLabel}</option>
                  {familyMembers.map((m) => (
                    <option key={m.id} value={String(m.id)}>
                      {m.full_name} ({m.relationship})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Quick Demo Role Switcher */}
            <div className="demo-role-switcher" title="Switch role for demo and evaluation">
              <span className="switcher-label">{t('view_as', lang)}</span>
              <select value={role} onChange={handleRoleChange} className="role-select">
                <option value="patient">👤 Patient (John Doe)</option>
                <option value="doctor">🩺 Doctor (Dr. Rahim Ahmed)</option>
                <option value="admin">🛡️ Hospital Admin</option>
              </select>
            </div>

            {/* Emergency Card Modal Trigger */}
            <button
              type="button"
              className="emergency-btn-trigger"
              onClick={() => setShowEmergencyModal(true)}
              title="Open Emergency Medical ID"
            >
              <span className="emergency-icon">✚</span>
              <span>{t('emergency_id', lang)}</span>
            </button>

            {/* In-App Notification Center */}
            <NotificationDropdown userId={user?.id || 1} />
          </div>
        </header>

        {/* Page Content */}
        <main className="main-content">{children}</main>
      </div>

      {/* Emergency Medical ID Modal */}
      <EmergencyCardModal
        isOpen={showEmergencyModal}
        onClose={() => setShowEmergencyModal(false)}
        userId={user?.id || 1}
        familyMemberId={activeProfile !== 'self' ? activeProfile : null}
      />
    </div>
  );
}
