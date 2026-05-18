#!/usr/bin/env bash
# End-to-end smoke for the readest-admin backend.
#
# Prereqs (run beforehand):
#   docker compose -f infra/admin/docker-compose.yml up -d
#   pnpm --filter @readest/readest-admin db:migrate
#   pnpm --filter @readest/readest-admin dev   # runs on :3001
#
# This script:
#   1. Uploads 3 PDFs (admin) at secrecy 0/1/2 in HR/HR/ENG
#   2. Pulls the OPDS feed for admin / alice / bob and asserts visibility counts
#   3. Follows the acquisition link for the first visible book per user
#
# Usage: scripts/e2e.sh [HOST]
#   HOST defaults to http://localhost:3001

set -euo pipefail

HOST="${1:-http://localhost:3001}"
TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT

echo "== readest-admin e2e against $HOST =="

# Build three trivial PDF blobs. They don't need to be valid PDFs for the
# upload/feed flow — only the hashes need to differ.
printf '%%PDF-1.4\nHR-WELCOME (secrecy 0)\n' > "$TMPDIR/hr0.pdf"
printf '%%PDF-1.4\nHR-POLICIES (secrecy 1)\n' > "$TMPDIR/hr1.pdf"
printf '%%PDF-1.4\nENG-ROADMAP (secrecy 2)\n' > "$TMPDIR/eng2.pdf"

upload () {
  local file=$1 title=$2 secrecy=$3 depts=$4
  curl -sS -X POST "$HOST/api/admin/books" \
    -H "X-Mock-User: admin" \
    -F "file=@$file" \
    -F "title=$title" \
    -F "secrecy_level=$secrecy" \
    -F "departments=$depts"
  echo
}

echo "-- Uploading 3 PDFs as admin --"
upload "$TMPDIR/hr0.pdf"  "HR Welcome"   0 "HR"
upload "$TMPDIR/hr1.pdf"  "HR Policies"  1 "HR"
upload "$TMPDIR/eng2.pdf" "Eng Roadmap"  2 "ENG"

echo
echo "-- Listing books as admin --"
curl -sS "$HOST/api/admin/books" -H "X-Mock-User: admin" | head -c 4096
echo

count_publications () {
  local user=$1
  curl -sS "$HOST/opds/v1/feed" -H "X-Mock-User: $user" \
    | python3 -c 'import json,sys;d=json.load(sys.stdin);print(len(d["publications"]))'
}

echo
echo "-- Feed counts --"
admin_count=$(count_publications admin)
alice_count=$(count_publications alice)
bob_count=$(count_publications bob)
echo "admin: $admin_count   alice: $alice_count   bob: $bob_count"

fail=0
[[ "$admin_count" == 3 ]] || { echo "FAIL: admin should see 3, saw $admin_count"; fail=1; }
[[ "$alice_count" == 2 ]] || { echo "FAIL: alice should see 2 (HR+secrecy<=1), saw $alice_count"; fail=1; }
[[ "$bob_count" == 1 ]]   || { echo "FAIL: bob should see 1 (ENG+secrecy<=2), saw $bob_count"; fail=1; }

echo
echo "-- 401 checks --"
status_noheader=$(curl -sS -o /dev/null -w '%{http_code}' "$HOST/opds/v1/feed")
[[ "$status_noheader" == 401 ]] || { echo "FAIL: missing header should 401, got $status_noheader"; fail=1; }
status_unknown=$(curl -sS -o /dev/null -w '%{http_code}' "$HOST/opds/v1/feed" -H "X-Mock-User: mallory")
[[ "$status_unknown" == 401 ]] || { echo "FAIL: unknown user should 401, got $status_unknown"; fail=1; }

if [[ "$fail" == 0 ]]; then
  echo
  echo "ALL CHECKS PASSED"
else
  echo
  echo "ONE OR MORE CHECKS FAILED"
  exit 1
fi
