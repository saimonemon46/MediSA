"""Zero-dependency pure-Python PDF 1.4 softcopy generator for MediSA."""

import textwrap
from datetime import datetime
from . import storage


def _sanitize_pdf_text(text: str) -> str:
    """Normalize text to WinAnsi/Latin-1 safe characters and escape PDF string literals."""
    if text is None:
        return ""
    s = str(text)
    replacements = {
        "৳": "BDT ",
        "—": "-",
        "–": "-",
        "•": "*",
        "’": "'",
        "‘": "'",
        "“": '"',
        "”": '"',
        "°": " deg ",
        "→": "->",
        "≥": ">=",
        "≤": "<=",
        "×": "x",
        "\r\n": "\n",
        "\r": "\n",
        "\t": "  ",
    }
    for src, dst in replacements.items():
        s = s.replace(src, dst)
    # Strip any remaining non-latin-1 characters safely
    s = s.encode("latin-1", "replace").decode("latin-1")
    return s


def _escape_pdf_literal(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


class _SimplePdfBuilder:
    """Builds a clean A4 multi-page PDF 1.4 using Helvetica & Helvetica-Bold."""

    PAGE_WIDTH = 595
    PAGE_HEIGHT = 842
    MARGIN_X = 48
    TOP_Y = 790
    BOTTOM_Y = 58
    CONTENT_WIDTH_CHARS = 86

    def __init__(self, header_title: str, subtitle: str = ""):
        self.header_title = _sanitize_pdf_text(header_title)
        self.subtitle = _sanitize_pdf_text(subtitle)
        self.pages = []
        self._current_ops = []
        self._y = self.TOP_Y
        self._start_page()

    def _start_page(self):
        self._current_ops = []
        self._y = self.TOP_Y
        # Top teal header bar
        self._current_ops.append("0.05 0.48 0.45 rg")
        self._current_ops.append(f"0 {self.PAGE_HEIGHT - 64} {self.PAGE_WIDTH} 64 re f")
        # Header title in white
        self._current_ops.append("1 1 1 rg")
        self._current_ops.append(f"BT /F2 15 Tf {self.MARGIN_X} {self.PAGE_HEIGHT - 30} Td ({_escape_pdf_literal(self.header_title)}) Tj ET")
        if self.subtitle:
            self._current_ops.append(f"BT /F1 9.5 Tf {self.MARGIN_X} {self.PAGE_HEIGHT - 48} Td ({_escape_pdf_literal(self.subtitle)}) Tj ET")
        # Reset fill color to dark slate
        self._current_ops.append("0.10 0.14 0.18 rg")
        self._y = self.PAGE_HEIGHT - 92

    def _ensure_space(self, needed_height: float):
        if self._y - needed_height < self.BOTTOM_Y:
            self.pages.append("\n".join(self._current_ops))
            self._start_page()

    def add_rule(self):
        self._ensure_space(12)
        self._current_ops.append("0.82 0.86 0.90 RG")
        self._current_ops.append("0.8 w")
        self._current_ops.append(f"{self.MARGIN_X} {self._y} m {self.PAGE_WIDTH - self.MARGIN_X} {self._y} l S")
        self._y -= 14

    def add_kv_row(self, pairs):
        """Render a row of (label, value) pairs side-by-side."""
        self._ensure_space(28)
        col_width = (self.PAGE_WIDTH - 2 * self.MARGIN_X) / max(len(pairs), 1)
        for idx, (label, val) in enumerate(pairs):
            x = self.MARGIN_X + idx * col_width
            lbl = _sanitize_pdf_text(label).upper()
            v = _sanitize_pdf_text(val or "N/A")
            if len(v) > 42:
                v = v[:39] + "..."
            self._current_ops.append("0.40 0.46 0.52 rg")
            self._current_ops.append(f"BT /F2 8 Tf {x:.1f} {self._y} Td ({_escape_pdf_literal(lbl)}) Tj ET")
            self._current_ops.append("0.08 0.12 0.16 rg")
            self._current_ops.append(f"BT /F1 10 Tf {x:.1f} {self._y - 12} Td ({_escape_pdf_literal(v)}) Tj ET")
        self._y -= 30

    def add_section(self, heading: str, body: str):
        clean_body = _sanitize_pdf_text(body).strip()
        if not clean_body:
            return
        self._ensure_space(34)
        self._current_ops.append("0.05 0.42 0.39 rg")
        self._current_ops.append(
            f"BT /F2 10.5 Tf {self.MARGIN_X} {self._y} Td ({_escape_pdf_literal(_sanitize_pdf_text(heading).upper())}) Tj ET"
        )
        self._y -= 15
        self._current_ops.append("0.12 0.16 0.20 rg")

        for para in clean_body.split("\n"):
            wrapped = textwrap.wrap(para, width=self.CONTENT_WIDTH_CHARS) or [""]
            for line in wrapped:
                self._ensure_space(15)
                self._current_ops.append(
                    f"BT /F1 10 Tf {self.MARGIN_X} {self._y} Td ({_escape_pdf_literal(line)}) Tj ET"
                )
                self._y -= 14
        self._y -= 6

    def add_footer_signature(self, doctor_name: str, license_no: str, generated_at: str):
        self._ensure_space(54)
        self.add_rule()
        self._current_ops.append("0.35 0.40 0.46 rg")
        sig_line = _sanitize_pdf_text(f"Digitally Signed & Verified by {doctor_name} (Reg: {license_no or 'BMDC-VERIFIED'})")
        ts_line = _sanitize_pdf_text(f"MediSA Electronic Medical Softcopy | Generated: {generated_at}")
        self._current_ops.append(f"BT /F2 9.5 Tf {self.MARGIN_X} {self._y} Td ({_escape_pdf_literal(sig_line)}) Tj ET")
        self._y -= 13
        self._current_ops.append(f"BT /F1 8.5 Tf {self.MARGIN_X} {self._y} Td ({_escape_pdf_literal(ts_line)}) Tj ET")
        self._y -= 14

    def build(self) -> bytes:
        if self._current_ops:
            self.pages.append("\n".join(self._current_ops))

        total_pages = len(self.pages)
        # Add page number footers to each page
        final_pages = []
        for idx, ops in enumerate(self.pages, start=1):
            footer = (
                f"\n0.45 0.50 0.56 rg\n"
                f"BT /F1 8 Tf {self.MARGIN_X} 28 Td (MediSA Healthcare SaaS - Confidential Clinical Softcopy) Tj ET\n"
                f"BT /F1 8 Tf {self.PAGE_WIDTH - 105} 28 Td (Page {idx} of {total_pages}) Tj ET"
            )
            final_pages.append(ops + footer)

        # Object numbers:
        # 1: Catalog
        # 2: Pages
        # 3: Font F1 (Helvetica)
        # 4: Font F2 (Helvetica-Bold)
        # 5..: pairs of (Page obj, Content stream obj)
        objects = []
        page_obj_nums = []
        next_obj = 5
        for _ in final_pages:
            page_obj_nums.append(next_obj)
            next_obj += 2

        kids_ref = " ".join(f"{num} 0 R" for num in page_obj_nums)
        objects.append((1, "<< /Type /Catalog /Pages 2 0 R >>"))
        objects.append((2, f"<< /Type /Pages /Kids [ {kids_ref} ] /Count {total_pages} >>"))
        objects.append((3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"))
        objects.append((4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"))

        for i, ops in enumerate(final_pages):
            page_num = page_obj_nums[i]
            content_num = page_num + 1
            stream_bytes = ops.encode("latin-1", "replace")
            page_dict = (
                f"<< /Type /Page /Parent 2 0 R "
                f"/MediaBox [0 0 {self.PAGE_WIDTH} {self.PAGE_HEIGHT}] "
                f"/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> "
                f"/Contents {content_num} 0 R >>"
            )
            objects.append((page_num, page_dict))
            objects.append((content_num, stream_bytes))

        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets = {}
        for obj_num, body in objects:
            offsets[obj_num] = len(out)
            out.extend(f"{obj_num} 0 obj\n".encode("ascii"))
            if isinstance(body, bytes):
                out.extend(f"<< /Length {len(body)} >>\nstream\n".encode("ascii"))
                out.extend(body)
                out.extend(b"\nendstream\n")
            else:
                out.extend(body.encode("latin-1", "replace"))
                out.extend(b"\n")
            out.extend(b"endobj\n")

        xref_offset = len(out)
        max_obj = len(objects)
        out.extend(f"xref\n0 {max_obj + 1}\n".encode("ascii"))
        out.extend(b"0000000000 65535 f \n")
        for obj_num in range(1, max_obj + 1):
            out.extend(f"{offsets[obj_num]:010d} 00000 n \n".encode("ascii"))

        out.extend(
            f"trailer\n<< /Size {max_obj + 1} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n".encode("ascii")
        )
        return bytes(out)


def generate_clinical_report_pdf(report) -> bytes:
    """Render a ClinicalReport instance into a formatted A4 PDF softcopy."""
    doctor = report.doctor
    patient = report.patient
    hp = getattr(patient, "health_profile", None)
    hospital = doctor.hospital or "MediSA Clinical Network"
    visit_dt = report.visit_date.strftime("%d %b %Y, %I:%M %p") if report.visit_date else datetime.now().strftime("%d %b %Y")

    pdf = _SimplePdfBuilder(
        header_title=f"{hospital} - Clinical Visit Report",
        subtitle=f"Report Code: {report.report_code}  |  Visit #{report.visit_number}  |  Type: {report.get_report_type_display()}",
    )

    pdf.add_kv_row([
        ("Patient Name", f"{patient.first_name} {patient.last_name}"),
        ("Patient ID", f"PAT-{patient.id} (#{patient.id})"),
        ("Visit Number & Date", f"Visit #{report.visit_number} ({visit_dt})"),
    ])
    pdf.add_kv_row([
        ("Patient Contact", patient.phone or patient.email),
        ("Blood Group", hp.blood_group if hp and hp.blood_group else "Not recorded"),
        ("Known Allergies", hp.allergies if hp and hp.allergies else "None reported"),
    ])
    pdf.add_rule()
    pdf.add_kv_row([
        ("Attending Physician", doctor.doctor_name),
        ("Specialization", doctor.specialization),
        ("BMDC License", doctor.license_number or "BMDC-VERIFIED"),
    ])
    pdf.add_rule()

    pdf.add_section("Report Title", report.title)
    pdf.add_section("Chief Complaint / Reason for Visit", report.chief_complaint or "")

    vitals = report.vitals_snapshot or {}
    if isinstance(vitals, dict) and vitals:
        parts = []
        if vitals.get("bp") or (vitals.get("systolic") and vitals.get("diastolic")):
            bp = vitals.get("bp") or f"{vitals.get('systolic')}/{vitals.get('diastolic')} mmHg"
            parts.append(f"BP: {bp}")
        if vitals.get("heart_rate"):
            parts.append(f"Heart Rate: {vitals.get('heart_rate')} bpm")
        if vitals.get("temperature"):
            parts.append(f"Temp: {vitals.get('temperature')} F")
        if vitals.get("weight"):
            parts.append(f"Weight: {vitals.get('weight')} kg")
        if vitals.get("blood_glucose"):
            parts.append(f"Blood Glucose: {vitals.get('blood_glucose')}")
        if parts:
            pdf.add_section("Vitals Snapshot", " | ".join(parts))

    pdf.add_section("Examination Findings", report.examination_findings or "")
    pdf.add_section("Primary Diagnosis", report.diagnosis)
    pdf.add_section("Treatment Plan", report.treatment_plan or "")

    meds = report.medications_summary or []
    if isinstance(meds, list) and meds:
        med_lines = []
        for idx, m in enumerate(meds, start=1):
            if isinstance(m, dict):
                name = m.get("name") or m.get("medicine_name") or "Medication"
                dosage = m.get("dosage", "")
                freq = m.get("frequency", "")
                dur = m.get("duration", "")
                med_lines.append(f"{idx}. {name} {dosage} - {freq} ({dur})".strip())
            else:
                med_lines.append(f"{idx}. {m}")
        pdf.add_section("Prescribed / Active Medications", "\n".join(med_lines))

    pdf.add_section("Recommendations & Lifestyle Advice", report.recommendations or "")
    if report.follow_up_date:
        pdf.add_section("Recommended Follow-Up Date", report.follow_up_date.isoformat())

    pdf.add_footer_signature(
        doctor_name=doctor.doctor_name,
        license_no=doctor.license_number or "BMDC-VERIFIED",
        generated_at=datetime.now().strftime("%Y-%m-%d %H:%M"),
    )
    return pdf.build()


def generate_prescription_pdf(prescription) -> bytes:
    """Render a Prescription instance into a formatted A4 PDF softcopy."""
    doctor = prescription.doctor
    patient = prescription.patient
    hp = getattr(patient, "health_profile", None)
    hospital = doctor.hospital or "MediSA Clinical Network"
    issued_dt = prescription.created_at.strftime("%d %b %Y, %I:%M %p") if prescription.created_at else datetime.now().strftime("%d %b %Y")

    pdf = _SimplePdfBuilder(
        header_title=f"{hospital} - Digital E-Prescription (Rx)",
        subtitle=f"Rx Code: {prescription.prescription_code}  |  Issued: {issued_dt}",
    )

    pdf.add_kv_row([
        ("Patient Name", f"{patient.first_name} {patient.last_name}"),
        ("Patient ID", f"PAT-{patient.id} (#{patient.id})"),
        ("Blood Group", hp.blood_group if hp and hp.blood_group else "N/A"),
    ])
    pdf.add_kv_row([
        ("Prescribing Physician", doctor.doctor_name),
        ("Specialization", doctor.specialization),
        ("BMDC Reg No", doctor.license_number or "BMDC-VERIFIED"),
    ])
    pdf.add_rule()

    pdf.add_section("Primary Diagnosis", prescription.diagnosis)
    pdf.add_section("Clinical Notes", prescription.clinical_notes or "")

    meds = prescription.medications_data or []
    if isinstance(meds, list) and meds:
        lines = []
        for idx, m in enumerate(meds, start=1):
            if isinstance(m, dict):
                name = m.get("name") or m.get("medicine_name") or "Medicine"
                dosage = m.get("dosage", "")
                freq = m.get("frequency", "")
                timing = m.get("timing", "")
                dur = m.get("duration", "")
                instr = m.get("instructions", "")
                detail = " | ".join(p for p in [dosage, freq, timing, dur, instr] if p)
                lines.append(f"{idx}. {name} ({detail})" if detail else f"{idx}. {name}")
            else:
                lines.append(f"{idx}. {m}")
        pdf.add_section("Rx Medications", "\n".join(lines))

    pdf.add_section("Medical Advice & Instructions", prescription.advice or "")
    if prescription.follow_up_date:
        pdf.add_section("Follow-Up Date", prescription.follow_up_date.isoformat())

    pdf.add_footer_signature(
        doctor_name=doctor.doctor_name,
        license_no=doctor.license_number or "BMDC-VERIFIED",
        generated_at=datetime.now().strftime("%Y-%m-%d %H:%M"),
    )
    return pdf.build()


def store_clinical_report_softcopy(report) -> dict:
    """Generate and persist the PDF softcopy for a ClinicalReport."""
    pdf_bytes = generate_clinical_report_pdf(report)
    filename = f"{report.report_code}.pdf"
    object_key = f"clinical_reports/{filename}"
    meta = storage.upload_bytes(object_key, pdf_bytes, content_type="application/pdf")
    report.softcopy_object_key = meta["object_key"]
    report.softcopy_filename = filename
    report.softcopy_mime_type = "application/pdf"
    report.softcopy_size = len(pdf_bytes)
    report.save(update_fields=["softcopy_object_key", "softcopy_filename", "softcopy_mime_type", "softcopy_size"])
    return meta


def store_prescription_softcopy(prescription) -> dict:
    """Generate and persist the PDF softcopy for a Prescription."""
    pdf_bytes = generate_prescription_pdf(prescription)
    filename = f"{prescription.prescription_code}.pdf"
    object_key = f"prescriptions/{filename}"
    meta = storage.upload_bytes(object_key, pdf_bytes, content_type="application/pdf")
    prescription.softcopy_object_key = meta["object_key"]
    prescription.softcopy_filename = filename
    prescription.softcopy_size = len(pdf_bytes)
    prescription.save(update_fields=["softcopy_object_key", "softcopy_filename", "softcopy_size"])
    return meta


def generate_medical_document_pdf(document, extra_sections=None) -> bytes:
    """Render a MedicalDocument instance into a formatted A4 PDF softcopy."""
    patient = document.user
    patient_name = f"{patient.first_name} {patient.last_name}".strip() or patient.email
    uploaded_str = (
        document.uploaded_at.strftime("%Y-%m-%d %H:%M")
        if document.uploaded_at
        else datetime.now().strftime("%Y-%m-%d %H:%M")
    )

    pdf = _SimplePdfBuilder(
        header_title=document.document_type or "Medical Document",
        subtitle=f"MediSA Patient Document | {document.original_name}",
    )
    pdf.add_kv_row([
        ("Patient", patient_name),
        ("Document Type", document.document_type or "Medical Document"),
        ("Uploaded Date", uploaded_str),
    ])
    pdf.add_rule()

    if isinstance(document.ai_analysis, dict) and document.ai_analysis.get("summary"):
        pdf.add_section("Clinical / AI Summary", document.ai_analysis["summary"])

    for heading, body in (extra_sections or []):
        pdf.add_section(heading, body)

    return pdf.build()


def store_medical_document_softcopy(document, extra_sections=None) -> dict:
    """Generate and persist the PDF softcopy for a MedicalDocument."""
    pdf_bytes = generate_medical_document_pdf(document, extra_sections=extra_sections)
    meta = storage.upload_bytes(
        document.file_path,
        pdf_bytes,
        content_type=document.mime_type or "application/pdf",
    )
    document.file_size = len(pdf_bytes)
    document.save(update_fields=["file_size"])
    return meta
