import csv
import hashlib
import os
import re
from decimal import Decimal
from pathlib import Path

from django.core.management.base import BaseCommand

from medisa_api.models import Doctor

KNOWN_CITIES = (
    'Dhaka', 'Chittagong', 'Chattogram', 'Sylhet', 'Rajshahi',
    'Khulna', 'Barisal', 'Barishal', 'Rangpur', 'Mymensingh', 'Cumilla', 'Comilla',
)


def compute_external_key(name, chamber, specialization):
    norm = '|'.join([
        re.sub(r'\s+', ' ', (name or '').strip().lower()),
        re.sub(r'\s+', ' ', (chamber or '').strip().lower()),
        re.sub(r'\s+', ' ', (specialization or '').strip().lower()),
    ])
    return hashlib.sha256(norm.encode('utf-8')).hexdigest()[:32]


def parse_chamber_location(chamber_raw, location_raw):
    chamber = (chamber_raw or '').strip()
    location = (location_raw or '').strip()

    hospital = chamber
    area = ''
    if '|' in chamber:
        parts = [p.strip() for p in chamber.split('|', 1)]
        hospital = parts[0]
        area = parts[1]
    elif ',' in chamber:
        parts = [p.strip() for p in chamber.split(',', 1)]
        hospital = parts[0]
        area = parts[1]

    city = location
    if not city:
        combined = f"{chamber} {area}"
        for known in KNOWN_CITIES:
            if known.lower() in combined.lower():
                city = 'Chattogram' if known == 'Chittagong' else known
                break
    if not city:
        city = 'Dhaka'

    return hospital[:150], area[:150], city[:100], (location or city)[:100]


def parse_experience_years(raw_val):
    match = re.search(r'\d+(?:\.\d+)?', str(raw_val or ''))
    if not match:
        return 0.0, ''
    years = float(match.group(0))
    years_int = int(years) if years.is_integer() else round(years, 1)
    return years, f"{years_int} years"


def compute_realistic_fee(name, exp_years=0.0):
    """Derive realistic Bangladesh chamber consultation fee (BDT) from seniority/title."""
    low = (name or '').strip().lower()
    years = float(exp_years or 0.0)
    is_asst_or_assoc = 'asst.' in low or 'assoc.' in low or 'assistant prof' in low or 'associate prof' in low
    is_full_prof = ('prof.' in low or 'professor' in low) and not is_asst_or_assoc
    if is_full_prof or years >= 20.0:
        return Decimal('1200.00')
    if is_asst_or_assoc or years >= 12.0:
        return Decimal('1000.00')
    if years >= 6.0:
        return Decimal('800.00')
    return Decimal('700.00')


class Command(BaseCommand):
    help = 'Bulk-import Bangladesh specialist directory from rag_pipeline/data/doctors.csv into Doctor table.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--csv',
            type=str,
            default='',
            help='Optional path to doctors.csv (defaults to rag_pipeline/data/doctors.csv)',
        )
        parser.add_argument(
            '--limit',
            type=int,
            default=0,
            help='Optional maximum rows to import (0 = all rows)',
        )
        parser.add_argument(
            '--update-fees',
            action='store_true',
            help='Update existing directory_unclaimed doctors to seniority-based realistic fees',
        )

    def handle(self, *args, **options):
        default_csv = (
            Path(__file__).resolve().parents[4] / 'rag_pipeline' / 'data' / 'doctors.csv'
        )
        csv_path = Path(options['csv']) if options['csv'] else default_csv
        if not csv_path.exists():
            self.stderr.write(self.style.ERROR(f"CSV file not found: {csv_path}"))
            return

        limit = int(options.get('limit') or 0)
        existing_keys = set(
            Doctor.objects.exclude(external_key__isnull=True).values_list('external_key', flat=True)
        )
        verified_names = set(
            n.strip().lower()
            for n in Doctor.objects.filter(verification_tier='verified_partner').values_list('doctor_name', flat=True)
        )

        to_create = []
        seen_keys = set(existing_keys)
        skipped = 0

        with open(csv_path, mode='r', encoding='utf-8-sig', newline='') as f:
            reader = csv.DictReader(f)
            for idx, row in enumerate(reader):
                if limit and idx >= limit:
                    break

                name = (row.get('Doctor Name') or row.get('doctor_name') or '').strip()
                spec = (row.get('Speciality') or row.get('specialization') or '').strip()
                if not name or not spec:
                    skipped += 1
                    continue

                if name.lower() in verified_names:
                    skipped += 1
                    continue

                chamber_raw = row.get('Chamber') or row.get('hospital') or ''
                location_raw = row.get('Location') or row.get('location') or ''
                ext_key = compute_external_key(name, chamber_raw, spec)
                if ext_key in seen_keys:
                    skipped += 1
                    continue
                seen_keys.add(ext_key)

                hospital, area, city, loc_str = parse_chamber_location(chamber_raw, location_raw)
                exp_years, exp_label = parse_experience_years(row.get('Experience'))
                education = (row.get('Education') or '').strip()[:255]
                focus = (row.get('Concentration') or row.get('focus_areas') or '').strip()

                to_create.append(
                    Doctor(
                        external_key=ext_key,
                        verification_tier='directory_unclaimed',
                        doctor_name=name[:150],
                        specialization=spec[:100],
                        department=spec[:100],
                        hospital=hospital or 'Private Chamber',
                        location=loc_str,
                        city=city,
                        area=area,
                        focus_areas=focus,
                        availability='Chamber hours by appointment request',
                        education=education or None,
                        experience=exp_label or None,
                        experience_years=exp_years,
                        consultation_fee=compute_realistic_fee(name, exp_years),
                        bio=f"Specialist in {spec}." + (f" Focus: {focus[:180]}" if focus else ''),
                        is_active=True,
                    )
                )

        if to_create:
            Doctor.objects.bulk_create(to_create, batch_size=1000)

        updated_fees = 0
        if options.get('update_fees'):
            to_update = []
            for doc in Doctor.objects.filter(verification_tier='directory_unclaimed'):
                new_fee = compute_realistic_fee(doc.doctor_name, doc.experience_years)
                if doc.consultation_fee != new_fee:
                    doc.consultation_fee = new_fee
                    to_update.append(doc)
            if to_update:
                Doctor.objects.bulk_update(to_update, ['consultation_fee'], batch_size=1000)
                updated_fees = len(to_update)

        total_count = Doctor.objects.count()
        self.stdout.write(
            self.style.SUCCESS(
                f"[OK] Imported {len(to_create)} directory doctors (skipped {skipped} duplicates/verified, updated {updated_fees} fees). Total DB doctors: {total_count}"
            )
        )
