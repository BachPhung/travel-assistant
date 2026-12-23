#!/usr/bin/env bash
# Resilience checks for the chat API: request timeout, model fallback, search outage, DB pool size,
# graceful shutdown.
# Each case starts its own server on TEST_PORT with the env overrides it needs, so .env and a
# running `npm run dev` are left alone. Needs local Postgres up and a Cognito access token:
#   ACCESS=<token> scripts/test-resilience.sh
# Without ACCESS it tries the refresh token in /tmp/tokens.json. Each run asks ~4 real questions.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${TEST_PORT:-3100}"
BASE="http://localhost:$PORT"
APP_NAME="resilience-test"
LOGS="$(mktemp -d)"
AUTH_DOMAIN="https://travel-assistant-bachphung.auth.eu-north-1.amazoncognito.com"
CLIENT_ID="7nttlpdaa77l4igr870b8ue4c4"
# A fresh thread per case (set in start_server): an earlier case's answer in the history would let
# the model answer from it and mask how the app behaves now
THREAD=""
question() { echo "{\"threadId\":\"$THREAD\",\"message\":\"What is special about saunas in Tampere?\"}"; }

PASSED=0
FAILED=0
SERVER_PID=""

pass() { echo "  ✔ $1"; PASSED=$((PASSED + 1)); }
fail() { echo "  ✘ $1"; FAILED=$((FAILED + 1)); }
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }

stop_server() {
  [ -n "$SERVER_PID" ] || return 0
  kill "$SERVER_PID" 2>/dev/null
  # Give it 5s to shut down gracefully, then force it (it must not keep the port for the next case)
  for _ in 1 2 3 4 5; do kill -0 "$SERVER_PID" 2>/dev/null || break; sleep 1; done
  kill -9 "$SERVER_PID" 2>/dev/null
  wait "$SERVER_PID" 2>/dev/null
  SERVER_PID=""
}
trap 'stop_server; rm -rf "$LOGS"' EXIT

access_token() {
  if [ -n "${ACCESS:-}" ]; then echo "$ACCESS"; return; fi
  [ -f /tmp/tokens.json ] || return 1
  local refresh
  refresh="$(python3 -c 'import json;print(json.load(open("/tmp/tokens.json"))["refresh_token"])')" || return 1
  curl -s -X POST "$AUTH_DOMAIN/oauth2/token" \
    -H 'Content-Type: application/x-www-form-urlencoded' \
    -d grant_type=refresh_token -d client_id="$CLIENT_ID" -d "refresh_token=$refresh" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin).get("access_token", ""))'
}

# start_server <name> [VAR=value ...]: runs src/server.ts with the overrides, waits for /health
start_server() {
  local name="$1"; shift
  stop_server
  THREAD="resilience-$name-$(date +%s)"
  if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN > /dev/null; then
    echo "  port $PORT is already in use (a leftover server?): lsof -nP -iTCP:$PORT -sTCP:LISTEN"
    return 1
  fi
  # exec + node directly: SERVER_PID is the server itself, not an npx/tsx wrapper that outlives kill
  (cd "$ROOT" && exec env PORT="$PORT" PGAPPNAME="$APP_NAME" DAILY_QUESTIONS_PER_USER=1000 \
    DAILY_QUESTIONS_TOTAL=100000 "$@" node --import tsx src/server.ts > "$LOGS/$name.log" 2>&1) &
  SERVER_PID=$!
  for _ in $(seq 1 60); do
    kill -0 "$SERVER_PID" 2>/dev/null || break
    if curl -s -m 2 "$BASE/health" > /dev/null; then
      return 0
    fi
    sleep 1
  done
  echo "  server '$name' did not start; last log lines:"; tail -5 "$LOGS/$name.log"
  return 1
}

chat() { # chat <out-file>: POST /chat, prints the HTTP status, body goes to the file
  curl -s -m 120 -o "$1" -w '%{http_code}' -X POST "$BASE/api/chat" \
    -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$(question)"
}

json_field() { python3 -c "import json,sys; d=json.load(open('$1')); print(d$2)" 2>/dev/null; }

TOKEN="$(access_token)"
if [ -z "$TOKEN" ]; then
  echo "No access token: run with ACCESS=<token>, or keep /tmp/tokens.json from the manual sign-in."
  exit 2
fi

echo "== 0. Auth still guards the API"
start_server auth || exit 1
check "no token → 401" '[ "$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/chat" -H "Content-Type: application/json" -d "$(question)")" = 401 ]'

echo "== 1. Request timeout (CHAT_TIMEOUT_MS=2000)"
if start_server timeout CHAT_TIMEOUT_MS=2000; then
  status="$(chat "$LOGS/timeout.json")"
  check "/chat → 504 (got $status)" '[ "$status" = 504 ]'
  check '/chat body has error "timeout"' '[ "$(json_field "$LOGS/timeout.json" "[\"error\"]")" = timeout ]'
  curl -s -m 30 -N -X POST "$BASE/api/chat/stream" -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' -d "$(question)" > "$LOGS/timeout.sse"
  check "/chat/stream sends event: error" 'grep -q "^event: error" "$LOGS/timeout.sse"'
  check "server logged both timeouts" '[ "$(grep -c "timed out" "$LOGS/timeout.log")" -ge 2 ]'
fi

echo "== 2. Fallback model (ANTHROPIC_MODEL=claude-does-not-exist)"
if start_server fallback ANTHROPIC_MODEL=claude-does-not-exist; then
  status="$(chat "$LOGS/fallback.json")"
  check "/chat → 200 (got $status)" '[ "$status" = 200 ]'
  check "answer is not empty" '[ -n "$(json_field "$LOGS/fallback.json" "[\"answer\"]")" ]'
  echo "    (check the trace in Langfuse: a failed claude-does-not-exist call, then claude-haiku-4-5)"
fi

echo "== 3. Search outage (VOYAGE_API_KEY=invalid)"
if start_server search VOYAGE_API_KEY=invalid; then
  status="$(chat "$LOGS/search.json")"
  check "/chat → 200 (got $status)" '[ "$status" = 200 ]'
  check "no sources" '[ "$(json_field "$LOGS/search.json" "[\"sources\"]")" = "[]" ]'
  failures="$(grep -c "retrieve failed" "$LOGS/search.log")"
  check "search tried once, not retried (retrieve failed ×$failures)" '[ "$failures" = 1 ]'
  echo "    answer: $(json_field "$LOGS/search.json" "[\"answer\"][:160]")"
fi

echo "== 4. DB connections per task (PG_POOL_MAX=8 → at most 8 + 2 for the store)"
if start_server pool; then
  chat "$LOGS/pool.json" > /dev/null
  DB_URL="$(grep '^DATABASE_URL=' "$ROOT/.env" | cut -d= -f2- | tr -d '"')"
  conns="$(psql "$DB_URL" -At -c "select count(*) from pg_stat_activity where application_name = '$APP_NAME'")"
  check "connections from this server: $conns (≤ 10)" '[ "${conns:-99}" -le 10 ]'
  check "thread history still readable (checkpointer on the shared pool)" \
    '[ "$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/threads/$THREAD" -H "Authorization: Bearer $TOKEN")" = 200 ]'
fi

echo "== 5. Graceful shutdown (SIGTERM while a question is being answered)"
if start_server shutdown; then
  ( chat "$LOGS/shutdown.json" > "$LOGS/shutdown.status" ) &
  chat_pid=$!
  sleep 2 # the question is now in flight
  started=$(date +%s)
  kill -TERM "$SERVER_PID"
  sleep 0.5
  new_request="$(curl -s -m 3 -o /dev/null -w '%{http_code}' "$BASE/health")"
  wait "$chat_pid"
  wait "$SERVER_PID"; exit_code=$?; SERVER_PID=""
  took=$(( $(date +%s) - started ))
  check "question in flight still answered (got $(cat "$LOGS/shutdown.status"))" '[ "$(cat "$LOGS/shutdown.status")" = 200 ]'
  check "new requests refused after SIGTERM (got $new_request)" '[ "$new_request" = 000 ]'
  check "server exited with code 0 (got $exit_code) in ${took}s (< 25s)" '[ "$exit_code" = 0 ] && [ "$took" -lt 25 ]'
  check "port $PORT released" '! lsof -nP -iTCP:"$PORT" -sTCP:LISTEN > /dev/null'
fi

stop_server
echo
echo "Passed: $PASSED  Failed: $FAILED"
[ "$FAILED" -eq 0 ]
