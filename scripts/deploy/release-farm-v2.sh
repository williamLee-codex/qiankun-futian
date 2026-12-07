#!/usr/bin/env bash
# Farm V2 production release for c6f3778.
#
# Candidate first, switch after the health check passes:
#   API       vercel deploy --prod --skip-domain  ->  healthz/ready  ->  promote
#   Main site same flow, after checking the checkout only touches farm paths
#
# Never applies SQL: migration 0014 is already in production.
# Needs VERCEL_TOKEN with access to the Pro team, and the Vercel CLI.
set -euo pipefail

COMMIT="c6f3778124e15a5dc1777e5dec9c6542e6f7f405"
API_PROJECT="qiankun-farm-v2-api"
API_DOMAIN="qiankun-farm-v2-api.vercel.app"
MAIN_DOMAIN="www.yuceluopan.com"
OUT_DIR="${OUT_DIR:-backups/farm-v2/release-c6f3778}"

say() { printf '%s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

need_vercel() {
  command -v vercel >/dev/null 2>&1 || die "vercel CLI not found (npm i -g vercel)"
  [ -n "${VERCEL_TOKEN:-}" ] || die "VERCEL_TOKEN is not set"
  vercel whoami --token "$VERCEL_TOKEN" >/dev/null || die "VERCEL_TOKEN rejected by Vercel"
}

http_status() { curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$1"; }

check_api() {
  local base="$1" body
  [ "$(http_status "$base/api/healthz")" = "200" ] || return 1
  body="$(curl -s --max-time 30 "$base/api/healthz/ready")"
  case "$body" in *'"ready"'*) return 0 ;; *) return 1 ;; esac
}

check_main() {
  local base="$1" code body
  code="$(http_status "$base/farm-v2/")"
  [ "$code" = "200" ] || return 1
  body="$(curl -s --max-time 30 "$base/farm-v2/")"
  case "$body" in *"Application error"*) return 1 ;; esac
  case "$body" in *"farm-v2"*) return 0 ;; *) return 1 ;; esac
}

baseline() {
  mkdir -p "$OUT_DIR"
  local out="$OUT_DIR/baseline-$(date -u +%Y%m%dT%H%M%SZ).json"
  {
    printf '{\n  "captured_at": "%s",\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf '  "api": {"host": "%s", "healthz": "%s", "ready_body": "%s"},\n' \
      "$API_DOMAIN" "$(http_status "https://$API_DOMAIN/api/healthz")" \
      "$(curl -s --max-time 30 "https://$API_DOMAIN/api/healthz/ready" | tr -d '"')"
    printf '  "main": {"host": "%s", "farm_v2": "%s", "deployment": "%s"}\n}\n' \
      "$MAIN_DOMAIN" "$(http_status "https://$MAIN_DOMAIN/farm-v2/")" \
      "$(curl -s --max-time 30 "https://$MAIN_DOMAIN/farm-v2/" | grep -oE 'dpl_[A-Za-z0-9]+' | sort -u | head -1)"
  } >"$out"
  say "baseline written to $out"
  cat "$out"
}

deploy_api() {
  need_vercel
  say "deploying API candidate from $COMMIT (--prod --skip-domain)"
  local url
  url="$(vercel deploy --prod --skip-domain --yes --token "$VERCEL_TOKEN" | tail -1)"
  [ -n "$url" ] || die "no deployment URL returned"
  say "candidate: $url"
  if ! check_api "$url"; then
    say "candidate failed the health check; production is untouched"
    say "inspect: vercel inspect $url --token \$VERCEL_TOKEN"
    exit 1
  fi
  say "health check passed; promoting $url to $API_DOMAIN"
  vercel promote "$url" --yes --token "$VERCEL_TOKEN"
  check_api "https://$API_DOMAIN" || die "promoted API is not healthy - run: vercel promote <previous-url>"
  say "API live on https://$API_DOMAIN"
}

deploy_main() {
  local platform="$1"
  [ -d "$platform/.git" ] || die "--platform must point at the imperial-compass-platform checkout"
  need_vercel
  say "checking that only farm paths differ in $platform"
  local changed
  changed="$(git -C "$platform" status --porcelain | awk '{print $2}' | grep -v '^artifacts/qiankun-farm/' || true)"
  if [ -n "$changed" ]; then
    printf 'unexpected changes outside artifacts/qiankun-farm:\n%s\n' "$changed" >&2
    die "refusing to deploy a main-site tree with unrelated edits"
  fi
  local url
  say "deploying main-site candidate"
  url="$(cd "$platform" && vercel deploy --prod --skip-domain --yes --token "$VERCEL_TOKEN" | tail -1)"
  say "candidate: $url"
  if ! check_main "$url"; then
    say "candidate failed the /farm-v2/ check; production is untouched"
    exit 1
  fi
  vercel promote "$url" --yes --token "$VERCEL_TOKEN"
  check_main "https://$MAIN_DOMAIN" || die "promoted main site is not healthy - promote the previous deployment"
  say "main site live on https://$MAIN_DOMAIN/farm-v2/"
}

case "${1:-}" in
  --baseline) baseline ;;
  --api) deploy_api ;;
  --main) shift; deploy_main "${1:?usage: --main /path/to/imperial-compass-platform}" ;;
  --check)
    check_api "https://$API_DOMAIN" && say "api ok" || say "api NOT ready"
    check_main "https://$MAIN_DOMAIN" && say "main ok" || say "main NOT ready"
    ;;
  --rollback)
    shift; need_vercel
    [ -n "${1:-}" ] || die "usage: --rollback <deployment-url-to-restore>"
    vercel promote "$1" --yes --token "$VERCEL_TOKEN"
    say "restored $1"
    ;;
  *)
    cat <<'USAGE'
usage: release-farm-v2.sh <command>
  --baseline                      capture the live API and main-site state
  --api                           candidate deploy, health check, then promote
  --main <platform-checkout>      same flow for the main site (farm paths only)
  --check                         re-run both health checks
  --rollback <deployment-url>     promote a previous deployment back to production

environment: VERCEL_TOKEN (required), OUT_DIR (default backups/farm-v2/release-c6f3778)
USAGE
    ;;
esac
