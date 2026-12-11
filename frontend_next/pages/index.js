import React from 'react';
import Link from 'next/link';

export default function Home() {
  return (
    <>
      <nav className="navbar">
        <Link href="/" className="nav-brand" style={{ textDecoration: 'none' }}>
          Medi<span>SA</span>
        </Link>
        <div className="nav-links">
          <a href="#features">Capabilities</a>
          <a href="#roles">Platform Roles</a>
          <a href="#how-it-works">How It Works</a>
          <Link href="/research-evaluation">FRAG Research</Link>
          <Link href="/login">Sign In</Link>
          <Link href="/register" className="btn-nav">
            Get Started
          </Link>
        </div>
      </nav>

      <section className="hero">
        <div className="hero-inner">
          <div className="hero-badge">AI-Powered Clinical Triage &amp; Healthcare SaaS</div>
          <h1>
            Your intelligent
            <br />
            <em>health companion</em>
          </h1>
          <p className="hero-sub">
            From structured symptom triage and OCR prescription extraction to 6,200+ Bangladeshi
            specialist profiles, live slot booking, electronic prescriptions, and longitudinal EMR.
          </p>
          <div className="hero-actions">
            <Link href="/register" className="btn-primary">
              Start Free Health Check
            </Link>
            <Link href="/login?demo=patient" className="btn-ghost">
              Explore Patient Portal
            </Link>
            <Link href="/research-evaluation" className="btn-ghost" style={{ borderColor: 'var(--teal)' }}>
              FRAG Benchmarks
            </Link>
          </div>
          <div className="hero-stats">
            <div className="stat">
              <span>6,200+</span>
              <small>Bangladeshi Specialists &amp; Chambers</small>
            </div>
            <div className="stat">
              <span>100% Hit@5</span>
              <small>Federated Hospital RAG Accuracy</small>
            </div>
            <div className="stat">
              <span>End-to-End</span>
              <small>Triage → Booking → E-Rx → Billing</small>
            </div>
          </div>
        </div>
      </section>

      <section id="features" className="features">
        <div className="features-header">
          <span className="section-eyebrow">BUILT FOR REAL CLINICAL WORKFLOWS</span>
          <h2>One coordinated platform from triage to recovery</h2>
        </div>
        <div className="feature-grid">
          <div className="feature-card">
            <div className="feature-icon">◎</div>
            <h3>AI Symptom Triage</h3>
            <p>
              LangGraph conducts targeted follow-ups, evaluates red flags without repetition, and
              produces structured differential reports.
            </p>
          </div>
          <div className="feature-card">
            <div className="feature-icon">⬡</div>
            <h3>6,200+ Specialist Profiles</h3>
            <p>
              Explore verified chambers and national directory profiles by specialty, city,
              focus area, and fee — book live slots or request clinic confirmation with ৳0 upfront.
            </p>
          </div>
          <div className="feature-card">
            <div className="feature-icon">◈</div>
            <h3>Prescription &amp; Lab OCR</h3>
            <p>
              Upload handwritten prescriptions or diagnostic lab scans to extract dosages,
              clinical summaries, and automated medication reminders.
            </p>
          </div>
          <div className="feature-card">
            <div className="feature-icon">◉</div>
            <h3>Visual Symptom Review</h3>
            <p>
              Multimodal vision analysis evaluates skin rashes, swelling, and wound imagery directly
              inside triage sessions for safer guidance.
            </p>
          </div>
          <div className="feature-card">
            <div className="feature-icon">☤</div>
            <h3>Longitudinal EMR &amp; Family Care</h3>
            <p>
              Unified patient dossiers track vitals, allergies, 7-day pill adherence, digital E-Rx,
              invoices, and proxy family profiles under one account.
            </p>
          </div>
          <div className="feature-card">
            <div className="feature-icon">◫</div>
            <h3>Privacy-Preserving FRAG</h3>
            <p>
              Federated Retrieval-Augmented Generation queries decentralized Bangladeshi hospital
              partitions without centralizing sensitive patient records.
            </p>
          </div>
        </div>
      </section>

      <section id="roles" className="roles-section">
        <div className="section-head">
          <span className="section-eyebrow" style={{ color: 'var(--teal)' }}>ROLE-BASED SAAS &amp; ERP</span>
          <h2>Tailored workspaces for every stakeholder</h2>
        </div>
        <div className="roles-grid">
          <article className="role-card">
            <span className="role-tag role-patient">PATIENTS &amp; FAMILIES</span>
            <h3>Care Navigation &amp; Adherence</h3>
            <p>
              Run bilingual symptom checks, attach triage reports to specialist bookings, track family
              vitals, pay BDT invoices online, and follow daily medication schedules.
            </p>
            <Link href="/login?demo=patient" className="btn-outline" style={{ padding: '10px 16px' }}>
              Try Patient Demo →
            </Link>
          </article>

          <article className="role-card">
            <span className="role-tag role-doctor">PHYSICIANS &amp; CHAMBERS</span>
            <h3>Clinician Command Center</h3>
            <p>
              Configure weekly chamber hours and slot durations, review longitudinal patient EMRs
              and adherence scores, record SOAP notes, and issue E-Prescriptions.
            </p>
            <Link href="/login?demo=doctor" className="btn-outline" style={{ padding: '10px 16px' }}>
              Try Doctor Demo →
            </Link>
          </article>

          <article className="role-card">
            <span className="role-tag role-admin">HOSPITAL ADMINS &amp; ERP</span>
            <h3>Clinic Desk &amp; Hospital Operations</h3>
            <p>
              Confirm directory appointment requests, settle chamber desk payments, inspect full
              patient EMR &amp; billing dossiers, manage ward beds, and credential doctors.
            </p>
            <Link href="/login?demo=admin" className="btn-outline" style={{ padding: '10px 16px' }}>
              Try Admin ERP Demo →
            </Link>
          </article>
        </div>
      </section>

      <section id="how-it-works" className="how-it-works">
        <span className="section-eyebrow" style={{ color: 'var(--teal)' }}>PATIENT JOURNEY</span>
        <h2>How MediSA coordinates your care</h2>
        <div className="steps-grid">
          <div className="step-card">
            <span className="step-num">01</span>
            <h4>Describe symptoms</h4>
            <p>Share symptoms in English or Bengali and optionally attach an injury or rash photo.</p>
          </div>
          <div className="step-card">
            <span className="step-num">02</span>
            <h4>Clinical AI triage</h4>
            <p>LangGraph asks focused clinical follow-ups and retrieves hospital-partition evidence.</p>
          </div>
          <div className="step-card">
            <span className="step-num">03</span>
            <h4>Choose a specialist</h4>
            <p>Compare 6,200+ profiles, chamber locations, fees, and attach your triage report.</p>
          </div>
          <div className="step-card">
            <span className="step-num">04</span>
            <h4>Ongoing recovery</h4>
            <p>Manage slots, settle BDT bills, and receive digital E-Rx, lab tracking, and pill reminders.</p>
          </div>
        </div>
      </section>

      <section className="frag-proof-wrapper">
        <div className="frag-proof-strip">
          <div>
            <span className="section-eyebrow" style={{ color: 'var(--aqua)' }}>RESEARCH &amp; CLINICAL BENCHMARKS</span>
            <h3>Federated RAG (FRAG) across 5 Bangladeshi hospital nodes</h3>
            <p>
              Evaluated with zero centralized patient data pooling while achieving high retrieval
              accuracy and clinical latency.
            </p>
          </div>
          <div className="frag-metrics-inline">
            <div>
              <strong>100%</strong>
              <span>Hit@5</span>
            </div>
            <div>
              <strong>0.943</strong>
              <span>NDCG@5</span>
            </div>
            <div>
              <strong>77.6 ms</strong>
              <span>Latency</span>
            </div>
            <div>
              <strong>5 Nodes</strong>
              <span>Hospital Partitions</span>
            </div>
          </div>
          <Link href="/research-evaluation" className="btn-primary">
            Inspect FRAG Evaluation →
          </Link>
        </div>
      </section>

      <footer className="footer">
        <div className="footer-inner">
          <div className="footer-grid">
            <div className="footer-col footer-col-brand">
              <Link href="/" className="footer-brand">
                Medi<span>SA</span>
              </Link>
              <p className="footer-desc">
                AI-powered medical triage, prescription OCR, specialist booking, and Federated RAG
                healthcare coordination tailored for Bangladeshi clinical pathways.
              </p>
              <div className="footer-stack" aria-label="Platform assurance">
                <span>BMDC Ready</span>
                <span>Privacy-First FRAG</span>
                <span>BDT Billing</span>
              </div>
            </div>

            <nav className="footer-col" aria-label="Platform">
              <h4>Platform</h4>
              <ul>
                <li><a href="#features">Clinical Capabilities</a></li>
                <li><a href="#roles">Platform Workspaces</a></li>
                <li><a href="#how-it-works">Care Workflow</a></li>
                <li><Link href="/research-evaluation">FRAG Evaluation</Link></li>
              </ul>
            </nav>

            <nav className="footer-col" aria-label="Get started">
              <h4>Get Started</h4>
              <ul>
                <li><Link href="/register">Create Account</Link></li>
                <li><Link href="/login?demo=patient">Patient Portal</Link></li>
                <li><Link href="/login?demo=doctor">Doctor Workspace</Link></li>
                <li><Link href="/login?demo=admin">Hospital Admin ERP</Link></li>
              </ul>
            </nav>

            <div className="footer-col footer-col-safety">
              <h4>Clinical Safety</h4>
              <div className="footer-disclaimer">
                <span className="footer-disclaimer-badge">Medical Notice</span>
                <p>
                  MediSA provides AI-assisted decision support and is not a substitute for
                  licensed medical diagnosis. In an emergency, call{' '}
                  <strong>999</strong> or visit the nearest hospital immediately.
                </p>
              </div>
            </div>
          </div>

          <div className="footer-bottom">
            <p>
              © {new Date().getFullYear()} MediSA Healthcare Assistant Platform · Privacy-Preserving Federated RAG
            </p>
            <div className="footer-bottom-links">
              <a href="#how-it-works">How it works</a>
              <Link href="/research-evaluation">Hospital Partitions</Link>
              <a href="#">Back to top ↑</a>
            </div>
          </div>
        </div>
      </footer>
    </>
  );
}
