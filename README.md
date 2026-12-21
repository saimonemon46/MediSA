# MediSA — AI Healthcare Triage, Federated RAG & Hospital SaaS Platform

[![MediSA CI Pipeline](https://github.com/saimonemon46/MediSA/actions/workflows/ci.yml/badge.svg)](https://github.com/saimonemon46/MediSA/actions/workflows/ci.yml)
[![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![Next.js 14](https://img.shields.io/badge/Frontend-Next.js%2014-000000?logo=next.js&logoColor=white)](https://nextjs.org/)
[![Django 5](https://img.shields.io/badge/Core%20API-Django%205%20%2B%20DRF-092E20?logo=django&logoColor=white)](https://www.djangoproject.com/)
[![FastAPI](https://img.shields.io/badge/AI%20Service-FastAPI%20%2B%20LangGraph-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![FAISS](https://img.shields.io/badge/Retrieval-FAISS%20%2B%20FRAG-00599C)](https://github.com/facebookresearch/faiss)
[![MinIO](https://img.shields.io/badge/Storage-MinIO%20S3-C72C48?logo=minio&logoColor=white)](https://min.io/)
[![Video Demo](https://img.shields.io/badge/YouTube-Walkthrough-FF0000?logo=youtube&logoColor=white)](https://youtu.be/N8_rTYncw5M)

**MediSA** is a full-stack clinical decision-support, AI symptom triage, and multi-role hospital ERP/SaaS platform designed to bridge pre-consultation triage and hospital workflows.

* **Recognition:** Top 40 / 400+ teams at **MillionX AI Buildathon 2025** · Shortlisted at **IEEE ICADI 2026**
* **Video Walkthrough:** [MediSA Demo on YouTube](https://youtu.be/N8_rTYncw5M)

---

## System Architecture

```mermaid
flowchart TB
    UI["Next.js 14 Web App (Port 3000)\nPatient • Doctor • Hospital Admin • FRAG Lab"]

    subgraph Transactional["Core Clinical & Hospital ERP Service"]
        Django["Django 5 + DRF (Port 8080 / Host 8082)\nRBAC Auth & IDOR Guards • Appointments • OPD Queue\nPrescriptions • Lab Orders • Vitals • Billing • Family Profiles"]
        DB[("MariaDB 11.8 / SQLite\nTransactional Records")]
        MinIO[("MinIO S3 Storage\nPrescriptions & Symptom Images")]
        Django --> DB
        Django --> MinIO
    end

    subgraph AI["Isolated AI & Retrieval Microservice"]
        FastAPI["FastAPI + LangGraph (Port 8000)\nMulti-Turn Triage • PatientStateManager\nDiagnosticRankingEngine • OCR • Gemini Vision"]
        TradRAG[("Traditional RAG\nGlobal FAISS Index")]
        FRAG[("Federated RAG (FRAG)\n6 Hospital Partitions + National Guidelines\nSHA-256 Fusion + Hybrid Reranker")]
        FastAPI --> TradRAG
        FastAPI --> FRAG
        FastAPI --> MinIO
    end

    UI -->|"REST API"| Django
    UI -->|"Triage / Eval API"| FastAPI
    Django -->|"Document OCR / Vision"| FastAPI
```

### Architecture Decision Record (ADR): Why Both Django and FastAPI?
Using two Python backend frameworks is an intentional boundary, not accidental stack duplication:
* **Django 5 (`backend_django/`) owns transactional state & compliance workflows:** Multi-role RBAC (`patient`, `doctor`, `admin`), IDOR ownership enforcement, relational schema migrations (`medisa_api`), OPD live queue tokens, prescriptions, lab requisitions, invoicing, and audit logging benefit directly from Django's ORM and migration engine.
* **FastAPI (`fastapi_ai/`) isolates async AI/ML compute:** LangGraph conversational orchestration, `sentence-transformers` embeddings, FAISS vector search across hospital partitions, `pdfplumber`/`pytesseract` OCR, and Gemini Vision calls have heavy memory footprints and non-blocking I/O profiles. Isolating them in FastAPI lets the AI service scale independently (and fail gracefully with offline heuristics) without starving transactional API workers.

---

## Empirical Retrieval Benchmark: Traditional RAG vs. Federated RAG (FRAG)

Rather than centralizing private hospital knowledge into one flat vector store, **FRAG** queries independent hospital partitions (`dmch`, `square`, `evercare`, `birdem`, `shishu`, `labaid`, plus `national` clinical guidelines) concurrently, deduplicates passages via SHA-256, and applies hybrid semantic + lexical reranking:

$$\text{Score} = 0.72 \times \text{SemanticSimilarity} + 0.18 \times \text{LexicalSimilarity} + 0.10 \times \text{RetrievalScore} + \text{NationalBonus}$$

Measured on the 36-query dataset-labeled benchmark (`k = 5`, `all-MiniLM-L6-v2`, binary relevance, answer generation excluded — reproducible via `python rag_pipeline/run_evaluation.py`):

| Benchmark Slice | Pipeline | Precision@5 | Recall@5 | MRR | NDCG@5 | Hit Rate@5 | Avg Latency |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Overall (36 queries)** | Traditional RAG | 0.089 | 0.444 | 0.334 | 0.361 | 44.4% | 370.9 ms |
| **Overall (36 queries)** | **FRAG (Federated)** | **0.200** | **1.000** | **0.925** | **0.943** | **100.0%** | **77.6 ms** |
| Doctor Recommendation (24) | Traditional RAG | 0.125 | 0.625 | 0.460 | 0.500 | 62.5% | 363.7 ms |
| Doctor Recommendation (24) | **FRAG (Federated)** | **0.200** | **1.000** | **0.887** | **0.915** | **100.0%** | **98.0 ms** |
| Symptom Triage (12) | Traditional RAG | 0.017 | 0.083 | 0.083 | 0.083 | 8.3% | 385.3 ms |
| Symptom Triage (12) | **FRAG (Federated)** | **0.200** | **1.000** | **1.000** | **1.000** | **100.0%** | **36.8 ms** |

> **Scope & Limitations:** Because each benchmark query has a single canonical ground-truth entity, `Precision@5` is mathematically upper-bounded at `0.200` (`1 / 5`). These numbers evaluate retrieval quality only (not downstream LLM answer faithfulness) on simulated institutional partitions.

---

## Multi-Turn Triage & Differential Diagnosis Engine

```mermaid
flowchart TD
    UserMsg["User Message"] --> StateUpdate["node_update_patient_state\n(Symptoms, severity, duration,\nnegative findings, risk factors)"]
    StateUpdate --> DynamicReasoning["node_dynamic_reasoning\n(Evaluate clinical completeness)"]
    DynamicReasoning --> Branch{"Sufficient Info?"}
    Branch -- "No (< 6 turns)" --> QuestionGen["node_generate_questions_with_memory\n(Deduplicate previously asked questions)"]
    QuestionGen --> ConversationalTurn["Empathetic Follow-Up Response"]
    Branch -- "Yes / Report Requested" --> ProcessAnswers["node_process_answers\n(Enriched FRAG re-retrieval)"]
    ProcessAnswers --> TriageEngine["node_triage_engine\n(RAG + Vision Findings)"]
    TriageEngine --> DiffDiag["node_generate_differential_diagnoses\n(Weighted Evidence Scoring)"]
    DiffDiag --> Urgency["node_assess_urgency\n(Red-flag & severity check)"]
    Urgency --> Report["node_generate_report\n(Structured Triage Report)"]
```

**`DiagnosticRankingEngine` evidence weights:** Symptom Match (`40%`), Risk Factors (`20%`), Negative Findings (`15%`), Severity Coherence (`10%`), Exposure History (`10%`), Past Medical History (`5%`).

---

## Project Structure

```text
MediSA/
├── backend_django/           # Django 5 + DRF core API, RBAC/IDOR guards, ERP models & seed commands
├── fastapi_ai/               # FastAPI + LangGraph triage service, OCR, Gemini Vision & clinical copilot
├── frontend_next/            # Next.js 14 App (Patient, Doctor, Hospital Admin & FRAG Evaluation UI)
├── rag_pipeline/             # FAISS index builder, hospital partitions, FRAG fusion/reranker & evaluator
├── database/                 # Reference SQL schema
├── docker/                   # Dockerfiles for Django, FastAPI AI service, and Next.js frontend
├── tests/                    # Enhancement, SaaS, ERP, and end-to-end workflow test suites
├── .github/workflows/ci.yml  # CI pipeline (AI/workflow tests, Django checks/tests, Next.js build)
└── docker-compose.yml        # Full 5-service stack (MariaDB, MinIO, FastAPI, Django, Next.js)
```

---

## Quick Start

### Option 1: Docker Compose (Full Stack)
```bash
git clone https://github.com/saimonemon46/MediSA.git
cd MediSA
cp .env.example .env

# Boot MariaDB, MinIO, FastAPI AI, Django Backend, and Next.js Frontend
docker compose up --build -d
```
* **Frontend (Next.js):** `http://localhost:3000`
* **Django API:** `http://localhost:8082`
* **FastAPI AI Swagger:** `http://localhost:8000/docs`
* **MinIO Console:** `http://localhost:9001`

### Option 2: Local Development (SQLite)
```bash
# 1. Python environment (AI + Django)
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pip install -r backend_django/requirements.txt

# 2. Migrate and seed demo accounts (patient, doctor, admin)
python backend_django/manage.py migrate
python backend_django/manage.py seed_db
python backend_django/manage.py seed_saas_data

# 3. Start services (in separate terminals)
python backend_django/manage.py runserver 0.0.0.0:8080
uvicorn fastapi_ai.main:app --host 0.0.0.0 --port 8000 --reload
cd frontend_next && npm ci && npm run dev
```

Demo accounts created by `seed_saas_data` (password: `password123`):
* **Patient:** `john.doe@example.com`
* **Doctor:** `dr.rahim@medisa.com`
* **Hospital Admin:** `admin@medisa.com`

---

## Running Tests & Verification

```bash
# 1. Django checks, migration drift check & security/IDOR unit tests
cd backend_django
python manage.py check
python manage.py makemigrations --check --dry-run
python manage.py test medisa_api

# 2. AI triage, SaaS, ERP & workflow tests (from repo root)
python tests/test_enhancements.py
python tests/test_industry_features.py
python tests/test_saas_features.py
python tests/test_workflow_fixes.py

# 3. Next.js production build verification
cd frontend_next
DJANGO_URL=http://localhost:8080 AI_URL=http://localhost:8000 npm run build
```

---

## Medical Disclaimer

> [!IMPORTANT]
> **MediSA is a pre-consultation decision-support and educational platform, NOT a medical diagnostic system or physician replacement.**
>
> - Triage reports, differential rankings, and supportive skin/wound image summaries are informational only and do not constitute clinical diagnoses or prescriptions.
> - For red-flag symptoms (acute chest pain, severe dyspnea, sudden numbness, uncontrolled bleeding, or signs of stroke), seek immediate emergency medical care.
> - Always consult qualified physicians registered with the Bangladesh Medical and Dental Council (BMDC).

---

## License

MIT License.
