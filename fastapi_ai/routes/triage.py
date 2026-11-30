# MediAI — Triage Routes
import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import asyncio
from fastapi import APIRouter, HTTPException
from models.schemas import SymptomRequest, ReportRequest, ConversationalRequest, ClinicalCopilotRequest
from models.llm_client import chat_json
from workflow import run_question_generation, run_report_generation, run_conversational_step

router = APIRouter(tags=["Triage"])


@router.post("/generate-questions")
def generate_questions(req: SymptomRequest):
    """
    Step 1: Starts the conversational triage.
    """
    if not req.symptom.strip():
        raise HTTPException(status_code=400, detail="Symptom text is required")
    try:
        result = run_question_generation(
            symptom=req.symptom,
            user_id=req.user_id,
            session_id=req.session_id,
            chat_history=req.chat_history,
            image_analysis=req.image_analysis
        )
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/process-message")
def process_message(req: ConversationalRequest):
    """
    Handles subsequent conversational turns with patient state tracking.
    """
    try:
        result = run_conversational_step(
            session_id=req.session_id,
            message=req.message,
            user_id=req.user_id,
            chat_history=req.chat_history,
            patient_state=req.patient_state,
            image_analysis=req.image_analysis
        )
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/generate-report")
def generate_report(req: ReportRequest):
    """
    Step 2 of the triage pipeline.
    Accepts session ID, symptom, user answers, optional image analysis, and patient state.
    Runs full triage analysis via LangGraph and returns enhanced report with differential diagnoses.
    """
    if not req.symptom.strip():
        raise HTTPException(status_code=400, detail="Symptom text is required")
    try:
        result = run_report_generation(
            session_id=req.session_id,
            symptom=req.symptom,
            answers=req.answers,
            chat_history=req.chat_history,
            user_id=req.user_id,
            image_analysis=req.image_analysis,
            patient_state=req.patient_state  # NEW: pass patient state
        )
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/submit-answers")
def submit_answers(req: ReportRequest):
    """Alias for /generate-report for compatibility."""
    return generate_report(req)


@router.post("/clinical-copilot")
async def clinical_copilot(req: ClinicalCopilotRequest):
    """
    Clinician AI Co-Pilot: Synthesizes patient triage, vitals, and allergies
    into a structured SOAP clinical consultation briefing with rule-based fallback.
    """
    vitals = req.vital_signs or {}
    bp = vitals.get('bp') or (f"{vitals.get('systolic')}/{vitals.get('diastolic')}" if vitals.get('systolic') else "Not recorded")
    hr = vitals.get('heart_rate') or "Not recorded"
    glu = vitals.get('blood_glucose') or "Not recorded"
    bmi = vitals.get('bmi') or "Not recorded"

    red_flags = []
    symp_lower = (req.symptoms or "").lower()
    if "chest" in symp_lower or "breath" in symp_lower or "pain" in symp_lower:
        red_flags.append("Cardiorespiratory concern: Rule out acute coronary syndrome / pulmonary compromise.")
    if vitals.get('systolic') and int(vitals['systolic']) >= 140:
        red_flags.append(f"Systolic BP {vitals['systolic']} mmHg indicates Stage 2 Hypertension.")
    if vitals.get('blood_glucose') and float(vitals['blood_glucose']) >= 10.0:
        red_flags.append(f"Elevated blood glucose ({vitals['blood_glucose']} mmol/L): Evaluate for hyperglycemia / DM2.")

    contraindications = []
    allergies_lower = (req.allergies or "").lower()
    if "penicillin" in allergies_lower:
        contraindications.append("Allergic to Penicillin: Avoid amoxicillin, ampicillin, and caution with beta-lactams.")
    if "nsaid" in allergies_lower or "aspirin" in allergies_lower:
        contraindications.append("NSAID sensitivity: Avoid ibuprofen, naproxen, diclofenac, aspirin.")

    llm_prompt = (
        f"Patient: {req.patient_name}\n"
        f"Symptoms: {req.symptoms or 'Not specified'}\n"
        f"Triage condition: {req.triage_condition or 'Undifferentiated'}\n"
        f"Chronic conditions: {req.chronic_conditions or 'None reported'}\n"
        f"Allergies: {req.allergies or 'None reported'}\n"
        f"Vitals: BP={bp}, HR={hr}, Glucose={glu}, BMI={bmi}\n"
        "Return JSON with keys: soap (object with subjective, objective, assessment, plan), "
        "red_flags (list of strings), drug_interaction_warnings (list of strings), "
        "recommended_investigations (list of strings)."
    )
    ai_result = await asyncio.to_thread(
        chat_json,
        "You are a clinical decision-support copilot for licensed physicians. Be concise, accurate, and do not invent missing vitals.",
        llm_prompt,
        900,
    )
    if isinstance(ai_result, dict) and isinstance(ai_result.get("soap"), dict):
        return {
            "success": True,
            "analysis_mode": "llm",
            "soap": ai_result["soap"],
            "red_flags": ai_result.get("red_flags") or red_flags,
            "drug_interaction_warnings": ai_result.get("drug_interaction_warnings") or contraindications,
            "recommended_investigations": ai_result.get("recommended_investigations") or ["Routine Baseline Profile"],
        }

    soap = {
        "subjective": f"Patient {req.patient_name} reports: {req.symptoms or 'General discomfort'}. Known conditions: {req.chronic_conditions or 'None reported'}. Known drug/food allergies: {req.allergies or 'None reported'}.",
        "objective": f"Vitals: Blood Pressure {bp}, Heart Rate {hr}, Blood Glucose {glu}, BMI {bmi}.",
        "assessment": f"Primary clinical assessment: {req.triage_condition or 'Undifferentiated clinical presentation'}.",
        "plan": "1. Targeted physical examination and vitals confirmation.\n2. Review uploaded laboratory investigations.\n3. Formulate electronic prescription (E-Rx) and schedule follow-up."
    }

    return {
        "success": True,
        "analysis_mode": "rule_based_fallback",
        "soap": soap,
        "red_flags": red_flags,
        "drug_interaction_warnings": contraindications,
        "recommended_investigations": [
            "Complete Blood Count (CBC) with ESR",
            "12-Lead Electrocardiogram (ECG)",
            "Serum Electrolytes & Creatinine"
        ] if ("chest" in symp_lower or "breath" in symp_lower) else ["Routine Baseline Profile"]
    }


