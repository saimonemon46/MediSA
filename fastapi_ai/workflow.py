# ============================================================
# MediAI — LangGraph Workflow
# Orchestrates the multi-step AI triage pipeline
# ============================================================

import uuid
import json
from datetime import datetime
from typing import TypedDict, List, Annotated, Optional
import operator

try:
    
    from langgraph.graph import StateGraph,END
    LANGGRAPH_AVAILABLE = True
except ImportError:
    LANGGRAPH_AVAILABLE = False

import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from rag_pipeline.rag_engine import retrieve, format_context
from rag_pipeline.frag_engine import build_frag_context
from fastapi_ai.models.llm_client import chat_json, chat
from fastapi_ai.models.patient_state import PatientState as PatientStateModel, create_empty_patient_state
from fastapi_ai.models.state_manager import PatientStateManager
from fastapi_ai.models.diagnostic_engine import DiagnosticRankingEngine
from fastapi_ai.prompts.templates import (
    FOLLOWUP_QUESTIONS_SYSTEM, FOLLOWUP_QUESTIONS_USER,
    TRIAGE_ANALYSIS_SYSTEM, TRIAGE_ANALYSIS_USER,
    EXPLANATION_SYSTEM, EXPLANATION_USER,
    INTENT_DETECTION_SYSTEM, INTENT_DETECTION_USER,
    INPUT_ANALYSIS_SYSTEM, DYNAMIC_REASONING_SYSTEM,
    CONVERSATIONAL_TURN_SYSTEM,
    DIFFERENTIAL_DIAGNOSIS_SYSTEM, DIFFERENTIAL_DIAGNOSIS_USER,
    URGENCY_ASSESSMENT_SYSTEM, URGENCY_ASSESSMENT_USER,
    CONVERSATION_SUMMARY_SYSTEM, CONVERSATION_SUMMARY_USER,
    )


# ---- State schema ----

class TriageState(TypedDict):
    session_id: str
    user_id: int
    primary_symptom: str
    followup_questions: List[str]
    user_answers: List[str]
    image_analysis: Optional[dict]
    retrieved_context: str
    triage_result: dict
    explanation: str
    report: dict
    error: Optional[str]
    is_medical: bool
    intent_message: str
    user_concern: str
    acknowledgment: str
    chat_history: List[dict]  # list of {"role": "user/ai", "content": "..."}
    internal_reasoning: str
    current_question: str
    is_complete: bool
    validation_error: Optional[str]
    # NEW: Patient state tracking
    patient_state: Optional[dict]
    # NEW: Differential diagnosis
    differential_diagnoses: Optional[List[dict]]
    urgency_assessment: Optional[dict]
    conversation_summary: Optional[dict]
    frag_retrieval: Optional[dict]



# ---- Node functions ----

def node_input_analysis(state: TriageState) -> TriageState:
    """V2: Analyze the user's input for intent and validity."""
    latest_user_msg = state["chat_history"][-1]["content"] if state["chat_history"] else state["primary_symptom"]
    
    context = f"Last Question Asked: {state.get('current_question', 'N/A')}\nUser Message: {latest_user_msg}"
    prompt_user = f"Context:\n{context}"
    
    try:
        result = chat_json(INPUT_ANALYSIS_SYSTEM, prompt_user)
        state["is_medical"] = result.get("is_medical", True)
        state["validation_error"] = result.get("validation_error") if not result.get("is_valid") else None
        
        # If it's a new medical concern, update the primary symptom
        if result.get("intent") == "MEDICAL_CONCERN":
            state["primary_symptom"] = result.get("primary_symptom", latest_user_msg)
            
        # Update state with extracted tone/intent if needed
    except Exception as e:
        print(f"Error in input analysis: {e}")
        state["is_medical"] = True
        state["validation_error"] = None
    return state


def node_dynamic_reasoning(state: TriageState) -> TriageState:
    """V2: Update internal understanding and decide next steps with hard stopping guardrails."""
    chat_history = state.get("chat_history", [])
    user_msgs = [m for m in chat_history if m.get("role") in ("user", "human")]
    turn_count = len(user_msgs)
    
    # Check if an image was analyzed by Gemini Vision or uploaded
    has_image = bool(state.get("image_analysis"))
    if not has_image:
        has_image = any(
            "gemini vision" in m.get("content", "").lower() or
            "attached" in m.get("content", "").lower() or
            "photo" in m.get("content", "").lower() or
            "image" in m.get("content", "").lower()
            for m in chat_history
        )

    history_text = "\n".join([f"{m['role']}: {m['content']}" for m in chat_history])
    rag_context = state.get("retrieved_context", "")
    
    prompt_user = (
        f"Total User Turns So Far: {turn_count}\n"
        f"Image Findings / Photo Upload Present: {has_image}\n\n"
        f"Conversation History:\n{history_text}\n\n"
        f"Medical Context:\n{rag_context}"
    )
    
    is_complete = False
    try:
        result = chat_json(DYNAMIC_REASONING_SYSTEM, prompt_user)
        state["internal_reasoning"] = result.get("internal_reasoning", "")
        is_complete = bool(result.get("is_complete", False))
        state["current_question"] = result.get("next_best_question_focus", "") 
    except Exception as e:
        print(f"Error in dynamic reasoning: {e}")
        state["internal_reasoning"] = "Evaluating standard triage progress."
        state["current_question"] = ""
        is_complete = turn_count >= 3

    # =========================================================================
    # HARD PROGRAMMATIC STOPPING GUARDRAILS
    # Triage is risk stratification, NOT an endless interrogation loop.
    # =========================================================================
    # Rule 0: On turn 1 (initial intake), do NOT conclude triage immediately unless critical emergency red flags exist
    if turn_count <= 1:
        has_critical_emergency = False
        if state.get("patient_state"):
            has_critical_emergency = bool(state["patient_state"].get("red_flags_present"))
        if not has_critical_emergency:
            is_complete = False

    # Rule 1: Under any circumstances, max 4 user turns in conversational triage
    if turn_count >= 4:
        is_complete = True

    # Rule 2: If image analysis is present, max 3 user turns
    if has_image and turn_count >= 3:
        is_complete = True

    # Rule 3: Check consecutive negative or brief answers
    # If the user has answered "no" / "none" / "getting worse" repeatedly and turn_count >= 3,
    # they have given all primary data; finalize immediately.
    recent_answers = [m["content"].strip().lower() for m in user_msgs[-2:]]
    if turn_count >= 3 and any(a in ("no", "none", "no.", "nope", "getting worse", "worse") for a in recent_answers):
        is_complete = True

    # Rule 4: Patient State readiness check if available
    if state.get("patient_state"):
        try:
            sm = PatientStateManager()
            ps = sm.from_dict(state["patient_state"])
            readiness = sm.get_conversation_readiness(ps)
            if readiness.get("is_ready_for_report"):
                is_complete = True
        except Exception as e:
            print(f"Error in patient state readiness check: {e}")

    state["is_complete"] = is_complete
    if is_complete:
        state["current_question"] = ""

    return state


def node_conversational_turn(state: TriageState) -> TriageState:
    """V2: Generate the empathetic conversational response with concise, natural clinical delivery."""
    history_text = "\n".join([f"{m['role']}: {m['content']}" for m in state["chat_history"]])
    
    # If triage is already complete, DO NOT ask another question! Wrap up cleanly!
    if state.get("is_complete"):
        state["intent_message"] = (
            "Thank you for providing those details. I have collected sufficient information to assess your condition "
            "and prepare your triage recommendations. Generating your clinical report now..."
        )
        state["current_question"] = ""
        state["chat_history"].append({"role": "ai", "content": state["intent_message"]})
        return state

    # If there was a validation error, we need to ask for clarification
    if state.get("validation_error"):
        prompt_user = (
            f"History:\n{history_text}\n\n"
            f"Validation Error: {state['validation_error']}\n\n"
            f"Task: Politely ask for clarification regarding the error."
        )
    else:
        prompt_user = (
            f"History:\n{history_text}\n\n"
            f"Internal Clinical Reasoning: {state.get('internal_reasoning', '')}\n\n"
            f"Next Question Focus: {state.get('current_question', '')}\n\n"
            f"Instruction: Be natural, concise, and professional (1-2 sentences). Do NOT repeat 'I'm sorry you're dealing with...' or formulaic 'Knowing whether...' explanations."
        )
    
    try:
        result = chat_json(CONVERSATIONAL_TURN_SYSTEM, prompt_user)
        state["intent_message"] = result.get("message", "")
        state["current_question"] = result.get("current_question", "")
        
        # Add to history
        state["chat_history"].append({"role": "ai", "content": state["intent_message"]})
    except Exception as e:
        print(f"Error in conversational turn: {e}")
        state["intent_message"] = "Could you tell me a bit more about how long you've noticed these symptoms?"
    return state


# NEW NODES FOR PATIENT STATE AND DIFFERENTIAL DIAGNOSIS

def node_update_patient_state(state: TriageState) -> TriageState:
    """NEW: Update patient state based on latest user message."""
    state_manager = PatientStateManager()
    
    # Initialize or retrieve patient state
    if not state.get("patient_state"):
        patient_state = state_manager.initialize_state(state["session_id"], state["user_id"])
    else:
        patient_state = state_manager.from_dict(state["patient_state"])
    
    # Get latest user message. Report-generation requests often provide
    # symptom/answers without chat_history, so seed state from those fields.
    if state["chat_history"]:
        latest_user_msg = state["chat_history"][-1]["content"]
    else:
        answer_text = " ".join(state.get("user_answers") or [])
        latest_user_msg = " ".join(
            part for part in [state.get("primary_symptom", ""), answer_text] if part
        )
    if latest_user_msg:
        # Update state from message
        patient_state = state_manager.update_state_from_message(
            patient_state,
            latest_user_msg,
            state.get("current_question"),
            state.get("current_turn", 1)
        )
    
    # Store updated state
    state["patient_state"] = state_manager.to_dict(patient_state)
    
    return state


def node_generate_questions_with_memory(state: TriageState) -> TriageState:
    """NEW: Generate questions while avoiding repeats (memory-aware)."""
    state_manager = PatientStateManager()
    patient_state = state_manager.from_dict(state.get("patient_state", {}))
    
    # Generate initial questions
    image_hint = (
        "\n\nIf this may involve a visible rash, cut, wound, burn, swelling, pus, skin infection, or injury, "
        "include one question asking the user to upload a clear photo of the affected area if they feel comfortable."
    )
    prompt_user = FOLLOWUP_QUESTIONS_USER.format(
        concern=state.get("user_concern", ""),
        symptom=state["primary_symptom"] + image_hint,
        context=state["retrieved_context"]
    )
    try:
        result = chat_json(FOLLOWUP_QUESTIONS_SYSTEM, prompt_user)
        questions = result.get("questions", [])
    except Exception as e:
        print(f"Error generating AI questions: {e}")
        questions = []
    
    if not questions:
        visible_keywords = ["infection", "rash", "wound", "cut", "burn", "swelling", "pus", "eye", "skin", "injury"]
        is_visible = any(kw in state["primary_symptom"].lower() for kw in visible_keywords)
        
        questions = [
            f"How long have you been experiencing {state['primary_symptom']}?",
            "On a scale of 1 to 10, how severe is the discomfort?"
        ]
        
        if is_visible:
            questions.append("Could you please upload a clear photo of the affected area if you haven't already?")
            questions.append("Is there any discharge, pus, or spreading redness?")
        else:
            questions.append("Did this start suddenly or gradually?")
            questions.append("Do you have any known allergies related to these symptoms?")
            
        questions.extend([
            "Do you have any other symptoms such as fever, nausea, or fatigue?",
            "Are you currently taking any medications for this or other conditions?"
        ])
    
    # FILTER OUT ALREADY ASKED QUESTIONS
    questions = state_manager.filter_questions(questions, patient_state)
    
    # Record the questions being asked
    for q in questions:
        patient_state = state_manager.record_question(patient_state, q)
    
    state["followup_questions"] = questions[:6]
    state["patient_state"] = state_manager.to_dict(patient_state)
    
    return state




def node_rag_retrieval(state: TriageState) -> TriageState:
    """Retrieve relevant medical knowledge from federated hospital stores."""
    query = state["primary_symptom"]
    if state.get("user_answers"):
        query += " " + " ".join(state["user_answers"])
    if state.get("image_analysis"):
        img = state["image_analysis"]
        img_type = img.get("image_type", "")
        obs = " ".join(img.get("visible_observations", []))
        if img_type and img_type not in ("other", "unclear"):
            query += f" {img_type}"
        if obs:
            query += f" {obs}"
    try:
        frag = build_frag_context(query, top_k_per_hospital=4, final_top_k=10)
        state["retrieved_context"] = frag["context"]
        state["frag_retrieval"] = {
            "raw_evidence_count": frag["raw_evidence_count"],
            "fused_evidence_count": len(frag["fused_evidence"]),
            "per_hospital_counts": {hid: len(items) for hid, items in frag["per_hospital"].items()},
            "evidence": frag["fused_evidence"],
        }
    except Exception as exc:
        print(f"FRAG retrieval unavailable; falling back to traditional RAG. {exc}")
        docs = retrieve(query, top_k=6)
        state["retrieved_context"] = format_context(docs)
        state["frag_retrieval"] = None
    return state

def node_generate_questions(state: TriageState) -> TriageState:
    """Generate follow-up questions using LLM + RAG context."""
    image_hint = (
        "\n\nIf this may involve a visible rash, cut, wound, burn, swelling, pus, skin infection, or injury, "
        "include one question asking the user to upload a clear photo of the affected area if they feel comfortable."
    )
    prompt_user = FOLLOWUP_QUESTIONS_USER.format(
        concern=state.get("user_concern", ""),
        symptom=state["primary_symptom"] + image_hint,
        context=state["retrieved_context"]
    )
    try:
        result = chat_json(FOLLOWUP_QUESTIONS_SYSTEM, prompt_user)
        questions = result.get("questions", [])
    except Exception as e:
        print(f"Error generating AI questions: {e}")
        questions = []
    
    if not questions:
        # Check if the symptom suggests a visible issue
        visible_keywords = ["infection", "rash", "wound", "cut", "burn", "swelling", "pus", "eye", "skin", "injury"]
        is_visible = any(kw in state["primary_symptom"].lower() for kw in visible_keywords)
        
        questions = [
            f"How long have you been experiencing {state['primary_symptom']}?",
            "On a scale of 1 to 10, how severe is the discomfort?"
        ]
        
        if is_visible:
            questions.append("Could you please upload a clear photo of the affected area if you haven't already?")
            questions.append("Is there any discharge, pus, or spreading redness?")
        else:
            questions.append("Did this start suddenly or gradually?")
            questions.append("Do you have any known allergies related to these symptoms?")
            
        questions.extend([
            "Do you have any other symptoms such as fever, nausea, or fatigue?",
            "Are you currently taking any medications for this or other conditions?"
        ])
    
    state["followup_questions"] = questions[:6]  # Ensure exactly 6
    return state


def node_process_answers(state: TriageState) -> TriageState:
    """Re-retrieve federated context enriched by answers, conversation history, and image findings."""
    query = state["primary_symptom"]
    if state.get("chat_history"):
        query += " " + " ".join([m["content"] for m in state["chat_history"] if m["role"] == "user"])
    elif state.get("user_answers"):
        query += " " + " ".join(state["user_answers"])

    if state.get("image_analysis"):
        img = state["image_analysis"]
        img_type = img.get("image_type", "")
        obs = " ".join(img.get("visible_observations", []))
        if img_type and img_type not in ("other", "unclear"):
            query += f" {img_type}"
        if obs:
            query += f" {obs}"

    try:
        frag = build_frag_context(query, top_k_per_hospital=5, final_top_k=12)
        state["retrieved_context"] = frag["context"]
        state["frag_retrieval"] = {
            "raw_evidence_count": frag["raw_evidence_count"],
            "fused_evidence_count": len(frag["fused_evidence"]),
            "per_hospital_counts": {hid: len(items) for hid, items in frag["per_hospital"].items()},
            "evidence": frag["fused_evidence"],
        }
    except Exception as exc:
        print(f"FRAG retrieval unavailable; falling back to traditional RAG. {exc}")
        docs = retrieve(query, top_k=8)
        state["retrieved_context"] = format_context(docs)
        state["frag_retrieval"] = None
    return state

def node_triage_engine(state: TriageState) -> TriageState:
    """Run triage analysis using LLM + enriched RAG context + conversation history."""
    if state.get("chat_history"):
        answers_text = "\n".join([f"{m['role'].upper()}: {m['content']}" for m in state["chat_history"]])
    else:
        answers_text = "\n".join(
            f"Q{i+1}: {q}\nA: {a}"
            for i, (q, a) in enumerate(zip(
                state.get("followup_questions", []),
                state.get("user_answers", [])
            ))
        ) or "No follow-up answers provided."
    
    # Include image analysis data if available
    image_context = ""
    if state.get("image_analysis"):
        image_data = state["image_analysis"]
        image_context = f"""
Clinical Image Visual Extraction (Gemini Vision):
- Suspected Area/Type: {image_data.get('image_type', 'Unknown')}
- Visible Findings & Lesions: {', '.join(image_data.get('visible_observations', []))}
- Clinical Correlation: {image_data.get('possible_relevance', 'N/A')}
- Visual Red Flags: {', '.join(image_data.get('red_flags', [])) if image_data.get('red_flags') else 'None'}
- Assessment Urgency: {image_data.get('assessment_flag', 'yellow')}
CRITICAL INSTRUCTION: You MUST directly synthesize these visual image findings with the reported symptoms when determining the possible condition, differential diagnoses, recommended specialist, and explanation.
"""
        answers_text += "\n\n" + image_context
    
    if state.get("user_answers"):
        image_answers = [a for a in state["user_answers"] if "Uploaded image observations:" in a]
        if image_answers:
            answers_text += (
                "\n\nAdditional user-provided image context:\n" + "\n".join(image_answers)
            )

    prompt_user = TRIAGE_ANALYSIS_USER.format(
        symptom=state["primary_symptom"],
        answers=answers_text,
        context=state["retrieved_context"]
    )

    try:
        result = chat_json(TRIAGE_ANALYSIS_SYSTEM, prompt_user, max_tokens=1024)
        if not result.get("possible_condition"):
            raise ValueError("Empty triage result")
    except Exception:
        result = {
            "possible_condition": "Undetermined — insufficient information",
            "urgency": "medium",
            "recommended_specialist": "General Physician",
            "reasoning": "Based on the symptoms described and retrieved medical knowledge, a definitive assessment could not be determined. Professional evaluation is recommended.",
            "guidance": "Please consult a General Physician for a thorough in-person examination.",
            "symptoms_listed": [state["primary_symptom"]]
        }

    state["triage_result"] = result
    return state


def node_generate_differential_diagnoses(state: TriageState) -> TriageState:
    """NEW: Generate ranked differential diagnoses using patient state."""
    state_manager = PatientStateManager()
    patient_state = state_manager.from_dict(state.get("patient_state", {}))
    
    # Extract patient information
    symptoms_present = patient_state.get("symptoms", {})
    symptoms_absent = patient_state.get("negative_findings", {})
    risk_factors = patient_state.get("risk_factors", {})
    exposure_history = patient_state.get("exposure_history", {})
    medical_history = patient_state.get("medical_history", {})
    
    # Format for prompt
    symptoms_summary = ", ".join([f"{name} ({data.get('severity', 'unknown') if isinstance(data, dict) else data})" for name, data in symptoms_present.items()]) or "None recorded"
    risk_summary = ", ".join([name for name, data in risk_factors.items() if (data.get('status') if isinstance(data, dict) else str(data)) == 'present']) or "None identified"
    negative_summary = ", ".join([str(k) for k in (symptoms_absent.keys() if isinstance(symptoms_absent, dict) else symptoms_absent)]) or "None noted"
    exposure_summary = ", ".join([str(k) for k in (exposure_history.keys() if isinstance(exposure_history, dict) else exposure_history)]) or "None mentioned"
    medical_summary = ", ".join([str(k) for k in (medical_history.keys() if isinstance(medical_history, dict) else medical_history)]) or "None provided"
    
    # Get preliminary conditions from triage result
    triage_cond = state["triage_result"].get("possible_condition", "Unknown")
    preliminary = [triage_cond]
    
    # Add complementary diagnoses based on symptoms and image findings
    if "fever" in symptoms_summary.lower() or "cough" in symptoms_summary.lower():
        preliminary.extend(["COVID-19", "Influenza", "Pneumonia"])
    if "rash" in symptoms_summary.lower():
        preliminary.extend(["Allergic Reaction", "Dermatitis"])
    if "chest pain" in symptoms_summary.lower():
        preliminary.extend(["Myocarditis", "Pleurisy"])

    if state.get("image_analysis"):
        img = state["image_analysis"]
        img_type = str(img.get("image_type", "")).lower()
        obs_text = " ".join(img.get("visible_observations", [])).lower()
        if "rash" in img_type or "skin" in img_type or "rash" in obs_text or "erythema" in obs_text:
            preliminary.extend(["Contact Dermatitis", "Urticaria / Allergic Exanthem", "Atopic Eczema", "Cellulitis"])
        elif "wound" in img_type or "cut" in img_type or "wound" in obs_text or "laceration" in obs_text:
            preliminary.extend(["Laceration / Soft Tissue Injury", "Superficial Wound Infection", "Abscess"])
        elif "burn" in img_type or "burn" in obs_text:
            preliminary.extend(["Thermal Burn Injury", "Partial Thickness Burn"])
        elif "eye" in img_type or "conjunctiv" in obs_text:
            preliminary.extend(["Acute Conjunctivitis", "Subconjunctival Hemorrhage"])
        elif "swelling" in img_type or "edema" in obs_text:
            preliminary.extend(["Localized Soft Tissue Edema", "Angioedema"])
    
    preliminary = list(dict.fromkeys([c for c in preliminary if c]))[:5]  # Preserve order, unique, top 5

    # Run quantitative DiagnosticRankingEngine scoring
    ranking_engine = DiagnosticRankingEngine()
    engine_scores = ranking_engine.rank_diagnoses(
        symptoms_present=symptoms_present if isinstance(symptoms_present, dict) else {},
        symptoms_absent=symptoms_absent if isinstance(symptoms_absent, dict) else {},
        risk_factors=risk_factors if isinstance(risk_factors, dict) else {},
        exposure_history=exposure_history if isinstance(exposure_history, dict) else {},
        medical_history=medical_history if isinstance(medical_history, dict) else {},
        preliminary_conditions=preliminary,
        retrieved_context=state.get("retrieved_context", ""),
    )
    preliminary_summary = "\n".join(
        f"- {s.condition}: confidence={s.overall_confidence:.2f} ({s.reasoning})"
        for s in engine_scores
    ) or ", ".join(preliminary)

    # Call differential diagnosis prompt
    prompt_user = DIFFERENTIAL_DIAGNOSIS_USER.format(
        chief_complaint=patient_state.get("primary_concern") or state.get("primary_symptom", "Unknown"),
        symptoms_summary=symptoms_summary,
        risk_factors_summary=risk_summary,
        negative_findings_summary=negative_summary,
        exposure_history_summary=exposure_summary,
        medical_history_summary=medical_summary,
        preliminary_summary=preliminary_summary,
        medical_context=state.get("retrieved_context", "")[:1500]
    )

    try:
        result = chat_json(DIFFERENTIAL_DIAGNOSIS_SYSTEM, prompt_user, max_tokens=1500)
        diagnoses = result.get("ranked_diagnoses", [])
        if not diagnoses:
            raise ValueError("Empty ranked_diagnoses")
        state["differential_diagnoses"] = diagnoses
    except Exception as e:
        print(f"Error generating differential diagnoses: {e}")
        state["differential_diagnoses"] = [
            {
                "rank": idx,
                "condition": score.condition,
                "confidence": round(score.overall_confidence, 2),
                "likelihood_category": "high" if score.overall_confidence >= 0.65 else ("moderate" if score.overall_confidence >= 0.4 else "low"),
                "supporting_evidence": score.supporting_findings or state["triage_result"].get("symptoms_listed", []),
                "contradicting_evidence": score.contradicting_findings,
                "requires_emergency": state["triage_result"].get("urgency") == "high",
                "reasoning": score.reasoning or state["triage_result"].get("reasoning", "")
            }
            for idx, score in enumerate(engine_scores, 1)
        ] or [{
            "rank": 1,
            "condition": state["triage_result"].get("possible_condition", "Unknown"),
            "confidence": 0.6,
            "likelihood_category": "moderate",
            "supporting_evidence": state["triage_result"].get("symptoms_listed", []),
            "contradicting_evidence": [],
            "requires_emergency": False,
            "reasoning": state["triage_result"].get("reasoning", "")
        }]
    
    return state


def node_assess_urgency(state: TriageState) -> TriageState:
    """NEW: Assess urgency independently from diagnosis."""
    state_manager = PatientStateManager()
    patient_state = state_manager.from_dict(state.get("patient_state", {}))
    
    # Get symptom severity info
    symptoms_present = patient_state.get("symptoms", {})
    severity_list = [
        data.get("severity", "moderate") if isinstance(data, dict) else (str(data) if str(data).lower() in ["mild", "moderate", "severe"] else "moderate")
        for data in symptoms_present.values()
    ]
    
    severity_mapping = {"mild": 1, "moderate": 2, "severe": 3, "unknown": 2}
    avg_severity = sum(severity_mapping.get(s.lower(), 2) for s in severity_list) / len(severity_list) if severity_list else 2
    
    red_flags = patient_state.get("red_flags_present", [])
    
    # Format for prompt
    symptoms_str = ", ".join([f"{name} ({data.get('severity', 'unknown') if isinstance(data, dict) else data})" for name, data in symptoms_present.items()]) or "No symptoms"
    red_flags_str = ", ".join(red_flags) if red_flags else "None"
    severity_str = "Severe" if avg_severity >= 3 else ("Moderate" if avg_severity >= 2 else "Mild")
    
    prompt_user = URGENCY_ASSESSMENT_USER.format(
        symptoms=symptoms_str,
        red_flags=red_flags_str,
        severity_assessment=severity_str
    )
    
    try:
        result = chat_json(URGENCY_ASSESSMENT_SYSTEM, prompt_user)
        state["urgency_assessment"] = result
    except Exception as e:
        print(f"Error assessing urgency: {e}")
        state["urgency_assessment"] = {
            "urgency_level": "ROUTINE",
            "key_factors": [],
            "red_flag_concerns": red_flags,
            "immediate_actions": "Monitor symptoms",
            "follow_up_timeline": "1 week",
            "reasoning": "Assessment based on current symptoms"
        }
    
    return state


def node_generate_explanation(state: TriageState) -> TriageState:
    """Generate a patient-friendly explanation."""
    try:
        explanation = chat(
            EXPLANATION_SYSTEM,
            EXPLANATION_USER.format(
                triage_result=json.dumps(state["triage_result"]),
                context=state["retrieved_context"][:800]
            ),
            max_tokens=300
        )
    except Exception:
        r = state["triage_result"]
        explanation = (
            f"Based on your symptoms, the assessment suggests {r.get('possible_condition', 'an unspecified condition')}. "
            f"The urgency level is {r.get('urgency', 'medium')}. "
            f"It is recommended you consult a {r.get('recommended_specialist', 'General Physician')}."
        )
    state["explanation"] = explanation
    return state


def node_generate_report(state: TriageState) -> TriageState:
    """Compile the final structured report with differential diagnoses."""
    r = state["triage_result"]
    reasoning = r.get("reasoning", "")
    
    # Enrich reasoning with image assessment if available
    recommended_specialist = r.get("recommended_specialist", "General Physician")
    if state.get("image_analysis"):
        img = state["image_analysis"]
        obs = ", ".join(img.get("visible_observations", []))
        img_summary = f"\n\nVISUAL INSPECTION (Gemini Vision): Visual examination of the uploaded {img.get('image_type', 'image')} identified: {obs or 'no specific findings'}. Relevance: {img.get('possible_relevance', 'N/A')}."
        reasoning += img_summary

        # Specialize recommendations based on image findings if still generic
        img_type = str(img.get("image_type", "")).lower()
        if ("rash" in img_type or "skin" in img_type or "eczema" in img_type) and recommended_specialist in ("General Physician", "General Practitioner", "General Medicine", "Unknown"):
            recommended_specialist = "Dermatologist"
        elif ("eye" in img_type or "vision" in img_type) and recommended_specialist in ("General Physician", "General Practitioner", "General Medicine", "Unknown"):
            recommended_specialist = "Ophthalmologist"
        elif ("wound" in img_type or "cut" in img_type or "burn" in img_type) and recommended_specialist in ("General Physician", "General Practitioner", "General Medicine", "Unknown"):
            recommended_specialist = "General Surgeon / Wound Specialist"

    # Build enhanced report with differential diagnoses
    report = {
        "session_id":            state["session_id"],
        "user_id":               state["user_id"],
        "possible_condition":    r.get("possible_condition", "Unknown"),
        "urgency":               r.get("urgency", "medium"),
        "recommended_specialist":recommended_specialist,
        "reasoning":             reasoning,
        "guidance":              r.get("guidance", ""),
        "symptoms_listed":       r.get("symptoms_listed", [state["primary_symptom"]]),
        "explanation":           state.get("explanation", ""),
        "image_analysis":        state.get("image_analysis"),
        "generated_at":          datetime.utcnow().isoformat() + "Z",
        # NEW: Differential diagnoses
        "differential_diagnoses": state.get("differential_diagnoses", []),
        # NEW: Urgency assessment
        "urgency_assessment":    state.get("urgency_assessment", {}),
        # NEW: Patient state summary
        "patient_state":         state.get("patient_state"),
        "frag_retrieval":        state.get("frag_retrieval"),
        "retrieval_mode":        "FRAG" if state.get("frag_retrieval") else "RAG_FALLBACK",
    }
    
    state["report"] = report
    return state



# ---- Graph construction ----

def build_graph():
    if not LANGGRAPH_AVAILABLE:
        return None

    graph = StateGraph(TriageState)

    graph.add_node("input_analysis",        node_input_analysis)
    graph.add_node("rag_retrieval",         node_rag_retrieval)
    graph.add_node("dynamic_reasoning",     node_dynamic_reasoning)
    graph.add_node("conversational_turn",   node_conversational_turn)

    graph.set_entry_point("input_analysis")
    
    def route_after_input(state: TriageState):
        if not state.get("is_medical", True):
            return "conversational_turn"
        return "rag_retrieval"

    graph.add_conditional_edges(
        "input_analysis",
        route_after_input,
        {
            "conversational_turn": "conversational_turn",
            "rag_retrieval": "rag_retrieval"
        }
    )
    
    graph.add_edge("rag_retrieval",        "dynamic_reasoning")
    graph.add_edge("dynamic_reasoning",    "conversational_turn")
    graph.add_edge("conversational_turn",  END)

    return graph.compile()


def build_report_graph():
    """Separate graph for the report generation phase (after answers collected)."""
    if not LANGGRAPH_AVAILABLE:
        return None

    graph = StateGraph(TriageState)

    graph.add_node("process_answers",                node_process_answers)
    graph.add_node("update_patient_state",           node_update_patient_state)
    graph.add_node("triage_engine",                  node_triage_engine)
    graph.add_node("generate_differential",          node_generate_differential_diagnoses)
    graph.add_node("assess_urgency",                 node_assess_urgency)
    graph.add_node("generate_explanation",           node_generate_explanation)
    graph.add_node("generate_report",                node_generate_report)

    graph.set_entry_point("process_answers")
    graph.add_edge("process_answers",                "update_patient_state")
    graph.add_edge("update_patient_state",           "triage_engine")
    graph.add_edge("triage_engine",                  "generate_differential")
    graph.add_edge("generate_differential",          "assess_urgency")
    graph.add_edge("assess_urgency",                 "generate_explanation")
    graph.add_edge("generate_explanation",           "generate_report")
    graph.add_edge("generate_report",                END)

    return graph.compile()



# ---- High-level API functions ----

def run_conversational_step(
    session_id: str,
    message: str,
    user_id: int,
    chat_history: List[dict] = None,
    patient_state: dict = None,
    image_analysis: dict = None
) -> dict:
    """V2: Run a single turn of the conversational triage."""
    if chat_history is None:
        chat_history = []
    
    # Add latest user message to history
    chat_history.append({"role": "user", "content": message})
    
    # Initialize state manager for patient state
    state_manager = PatientStateManager()
    if not patient_state:
        ps = state_manager.initialize_state(session_id, user_id)
    else:
        ps = state_manager.from_dict(patient_state)
    
    user_answers = [m["content"] for m in chat_history if m.get("role") in ("user", "human")]
    turn_count = len(user_answers)
    ps["current_turn"] = turn_count

    state: TriageState = {
        "session_id":          session_id,
        "user_id":             user_id,
        "primary_symptom":     user_answers[0] if user_answers else message,
        "chat_history":        chat_history,
        "followup_questions":  [],
        "user_answers":        user_answers,
        "retrieved_context":   "",
        "triage_result":       {},
        "explanation":         "",
        "report":              {},
        "error":               None,
        "is_medical":          True,
        "intent_message":      "",
        "user_concern":        "",
        "acknowledgment":      "",
        "internal_reasoning":  "",
        "current_question":    "",
        "is_complete":         False,
        "validation_error":    None,
        "patient_state":       state_manager.to_dict(ps),
        "differential_diagnoses": None,
        "urgency_assessment":  None,
        "conversation_summary": None,
        "frag_retrieval":       None,
        "image_analysis":      image_analysis,
    }

    graph = build_graph()
    if graph:
        final_state = graph.invoke(state)
    else:
        # Manual execution fallback
        state = node_input_analysis(state)
        if state.get("is_medical", True):
            state = node_rag_retrieval(state)
            state = node_dynamic_reasoning(state)
        state = node_conversational_turn(state)
        final_state = state

    # Record question in patient state if asked
    if final_state.get("current_question"):
        ps = state_manager.record_question(ps, final_state["current_question"])
        final_state["patient_state"] = state_manager.to_dict(ps)

    return {
        "session_id":     final_state["session_id"],
        "message":        final_state["intent_message"],
        "is_medical":     final_state.get("is_medical", True),
        "is_complete":    final_state.get("is_complete", False),
        "chat_history":   final_state["chat_history"],
        "internal_reasoning": final_state.get("internal_reasoning", ""),
        "patient_state":  final_state.get("patient_state"),  # Return updated patient state
    }


def run_question_generation(
    symptom: str,
    user_id: int,
    session_id: str = None,
    chat_history: list = None,
    image_analysis: dict = None
) -> dict:
    """Initial step: starts the conversation with optional image and history context."""
    return run_conversational_step(
        session_id=session_id or str(uuid.uuid4())[:8].upper(),
        message=symptom,
        user_id=user_id,
        chat_history=chat_history or [],
        image_analysis=image_analysis
    )


def run_report_generation(
    session_id: str,
    symptom: str,
    answers: list,
    user_id: int,
    image_analysis: dict = None,
    chat_history: list = None,
    patient_state: dict = None
) -> dict:
    """Run the full triage analysis and report generation phase with patient state tracking."""
    
    # Initialize patient state if not provided
    state_manager = PatientStateManager()
    if not patient_state:
        ps = state_manager.initialize_state(session_id, user_id)
    else:
        ps = state_manager.from_dict(patient_state)
    
    state: TriageState = {
        "session_id":          session_id,
        "user_id":             user_id,
        "primary_symptom":     symptom,
        "followup_questions":  [],
        "user_answers":        answers,
        "chat_history":        chat_history or [],
        "image_analysis":      image_analysis,
        "retrieved_context":   "",
        "triage_result":       {},
        "explanation":         "",
        "report":              {},
        "error":               None,
        "patient_state":       state_manager.to_dict(ps),
        "differential_diagnoses": None,
        "urgency_assessment":  None,
        "conversation_summary": None,
        "frag_retrieval":       None,
    }

    graph = build_report_graph()
    if graph:
        final_state = graph.invoke(state)
    else:
        state = node_process_answers(state)
        state = node_update_patient_state(state)
        state = node_triage_engine(state)
        state = node_generate_differential_diagnoses(state)
        state = node_assess_urgency(state)
        state = node_generate_explanation(state)
        state = node_generate_report(state)
        final_state = state

    return {"report": final_state["report"]}








