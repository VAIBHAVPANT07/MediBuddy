#!/usr/bin/env python3
"""Separate reimplementation of the GramHealth Synthea importer's village
assignment and condition aggregation (backend/src/importSynthea.ts).

Reproduces, without the database or the TypeScript code:
  * deterministic village assignment: sha256(f"{seed}:{patient_id}"),
    first 4 bytes big-endian, modulo the number of villages;
  * village-condition-month grouping of conditions.csv;
  * small-cell suppression (groups with fewer than 5 distinct patients).

Usage:  python3 scripts/verify_suppression.py [csv_dir] [--seed 2025] [--villages 5]
"""
import argparse
import csv
import hashlib
import os
from collections import Counter, defaultdict
from datetime import datetime

THRESHOLD = 5


def village_index(seed: str, source_id: str, n_villages: int) -> int:
    digest = hashlib.sha256(f"{seed}:{source_id}".encode()).digest()
    return int.from_bytes(digest[:4], "big") % n_villages


def month_of(value: str):
    value = value.strip()
    try:
        if len(value) == 10:
            d = datetime.strptime(value, "%Y-%m-%d")
        else:
            d = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return f"{d.year:04d}-{d.month:02d}-01"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("csv_dir", nargs="?", default="csv")
    ap.add_argument("--seed", default=os.environ.get("SYNTHEA_SEED", "2025"))
    ap.add_argument("--villages", type=int, default=5)
    args = ap.parse_args()

    # Patients and village assignment
    village_of = {}
    with open(os.path.join(args.csv_dir, "patients.csv"), newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            pid = (row.get("Id") or "").strip()
            if pid:
                village_of[pid] = village_index(args.seed, pid, args.villages)
    split = Counter(village_of.values())

    # Condition aggregation
    people = defaultdict(set)
    rows_in = defaultdict(int)
    total_rows = skipped_missing = failed = 0
    with open(os.path.join(args.csv_dir, "conditions.csv"), newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            total_rows += 1
            pid = (row.get("PATIENT") or "").strip()
            if pid not in village_of:
                skipped_missing += 1
                continue
            month = month_of(row.get("START") or "")
            code = (row.get("CODE") or "").strip()
            desc = (row.get("DESCRIPTION") or "").strip()
            if not month or not code or not desc:
                failed += 1
                continue
            key = (village_of[pid], code, month)
            people[key].add(pid)
            rows_in[key] += 1

    published = [k for k in people if len(people[k]) >= THRESHOLD]
    suppressed = [k for k in people if len(people[k]) < THRESHOLD]
    suppressed_rows = sum(rows_in[k] for k in suppressed)
    smallest = min(len(people[k]) for k in published) if published else None

    print(f"seed={args.seed} villages={args.villages}")
    print(f"patients: {len(village_of)}")
    print(f"patients per village: {sorted(split.values())}")
    print(f"condition rows: {total_rows} (missing patient: {skipped_missing}, invalid: {failed})")
    print(f"village-condition-month groups: {len(people)}")
    print(f"published groups (>= {THRESHOLD} patients): {len(published)} ({100*len(published)/len(people):.1f}%)")
    print(f"suppressed groups: {len(suppressed)} holding {suppressed_rows} rows "
          f"({100*suppressed_rows/total_rows:.1f}% of condition rows)")
    print(f"smallest published cell: {smallest} patients")


if __name__ == "__main__":
    main()
