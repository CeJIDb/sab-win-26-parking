#!/usr/bin/env bash

set -Eeuo pipefail
IFS=$'\n\t'
umask 077

readonly SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SQL_FILE="${SCRIPT_DIR}/audit-read-only.sql"
readonly TEST_FILE="${SCRIPT_DIR}/audit-read-only.test.mjs"
readonly WRAPPER_FILE="${SCRIPT_DIR}/audit-remote.sh"
readonly BASELINE_FILE="${SCRIPT_DIR}/../database/postgres-baseline.mjs"
readonly TARGET_DATABASE="parking_sql_practice"

declare -A AUDIT_STATUS=(
  [inputs]="not-run"
  [artifacts]="not-run"
  [manifest]="not-run"
  [host-key-scan]="not-run"
  [host-key-match]="not-run"
  [host-access]="not-run"
  [hostname]="not-run"
  [container-discovery]="not-run"
  [container-identity]="not-run"
  [postgresql-access]="not-run"
  [postgresql-policy]="not-run"
  [drift]="not-run"
)

TEMP_DIR=""
CLEANED_UP=0

cleanup() {
  if [[ ${CLEANED_UP} -eq 1 ]]; then
    return
  fi
  CLEANED_UP=1

  if [[ -n ${TEMP_DIR} && -d ${TEMP_DIR} && ${TEMP_DIR} == */parking-sql-audit.* ]]; then
    rm -rf -- "${TEMP_DIR}"
  fi
}

trap cleanup EXIT
trap 'cleanup; trap - EXIT; exit 129' HUP
trap 'cleanup; trap - EXIT; exit 130' INT
trap 'cleanup; trap - EXIT; exit 143' TERM

emit_summary() {
  local check
  for check in \
    inputs \
    artifacts \
    manifest \
    host-key-scan \
    host-key-match \
    host-access \
    hostname \
    container-discovery \
    container-identity \
    postgresql-access \
    postgresql-policy \
    drift; do
    printf '%s: %s\n' "${check}" "${AUDIT_STATUS[${check}]}"
  done
}

fail() {
  local check=$1
  AUDIT_STATUS["${check}"]="fail"
  emit_summary
  exit 1
}

contains_control_character() {
  local value=$1
  [[ ${value} =~ [[:cntrl:]] ]]
}

require_value() {
  local name=$1
  local value=${!name-}
  [[ -n ${value} ]] || return 1
  ! contains_control_character "${value}"
}

require_identifier() {
  local value=$1
  [[ ${value} =~ ^[a-z_][a-z0-9_]{0,62}$ ]]
}

sha256_text() {
  local value=$1
  local output
  output=$(printf '%s' "${value}" | sha256sum) || return 1
  printf '%s' "${output%% *}"
}

normalize_sql_snapshot() {
  local source_file=$1
  local destination_file=$2
  local line

  : >"${destination_file}"
  while IFS= read -r line || [[ -n ${line} ]]; do
    line=${line//"${PARKING_SQL_PG_ADMIN_USER}"/<audit-user>}
    line=${line//"${PARKING_SQL_OWNER_ROLE}"/<owner-role>}
    line=${line//"${PARKING_SQL_STUDENT_ROLE}"/<student-role>}
    printf '%s\n' "${line}" >>"${destination_file}"
  done <"${source_file}"
}

normalize_container_snapshot() {
  local source_file=$1
  local destination_file=$2
  local state image_id snapshot_container_id started_at extra
  local image_hash container_hash

  IFS=',' read -r state image_id snapshot_container_id started_at extra <"${source_file}" || return 1
  [[ -z ${extra-} && -n ${state} && -n ${image_id} && -n ${snapshot_container_id} && -n ${started_at} ]] || return 1

  image_hash=$(sha256_text "${image_id}") || return 1
  container_hash=$(sha256_text "${snapshot_container_id}") || return 1
  {
    printf 'state=%s\n' "${state}"
    printf 'image-sha256=%s\n' "${image_hash}"
    printf 'container-sha256=%s\n' "${container_hash}"
    printf 'started-at=%s\n' "${started_at}"
  } >"${destination_file}"
}

validate_postgresql_snapshot() {
  local source_file=$1
  local -a lines=()
  local connected_database connected_user session_read_only transaction_read_only
  local database_line owner_line student_line
  local version_num major_version

  mapfile -t lines <"${source_file}" || return 1
  ((${#lines[@]} >= 10)) || return 1

  IFS='|' read -r connected_database connected_user session_read_only transaction_read_only <<<"${lines[0]}" || return 1
  [[ ${connected_database} == postgres ]] || return 1
  [[ ${connected_user} == "${PARKING_SQL_PG_ADMIN_USER}" ]] || return 1
  [[ ${session_read_only} == on ]] || return 1
  [[ ${transaction_read_only} == on ]] || return 1
  [[ ${lines[1]} == on ]] || return 1
  [[ ${lines[2]} == on ]] || return 1

  version_num=${lines[4]}
  [[ ${version_num} =~ ^[0-9]{6}$ ]] || return 1
  major_version=$((10#${version_num} / 10000))
  [[ ${major_version} -eq ${EXPECTED_POSTGRES_MAJOR} ]] || return 1
  [[ ${lines[6]} == Europe/Moscow ]] || return 1

  database_line=${lines[${#lines[@]}-3]}
  owner_line=${lines[${#lines[@]}-2]}
  student_line=${lines[${#lines[@]}-1]}
  [[ ${database_line} == "${TARGET_DATABASE}|f" ]] || return 1
  [[ ${owner_line} == "owner|${PARKING_SQL_OWNER_ROLE}|f" ]] || return 1
  [[ ${student_line} == "student|${PARKING_SQL_STUDENT_ROLE}|f" ]] || return 1
}

if (($# != 0)); then
  fail inputs
fi

TEMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/parking-sql-audit.XXXXXXXX") || fail inputs

required_commands=(ssh ssh-keyscan ssh-keygen sha256sum node stat cmp)
for required_command in "${required_commands[@]}"; do
  command -v "${required_command}" >/dev/null 2>&1 || fail inputs
done

EXPECTED_POSTGRES_MAJOR=$(node "${BASELINE_FILE}" major 2>"${TEMP_DIR}/baseline.err") || fail inputs
readonly EXPECTED_POSTGRES_MAJOR
[[ ${EXPECTED_POSTGRES_MAJOR} =~ ^[1-9][0-9]*$ ]] || fail inputs

required_variables=(
  PARKING_SQL_SSH_HOST
  PARKING_SQL_SSH_PORT
  PARKING_SQL_SSH_USER
  PARKING_SQL_SSH_KEY_PATH
  PARKING_SQL_EXPECTED_HOSTNAME
  PARKING_SQL_SSH_HOST_KEY_ALGORITHM
  PARKING_SQL_SSH_HOST_KEY_FINGERPRINT
  PARKING_SQL_SSH_HOST_KEY_VERIFIED
  PARKING_SQL_PG_CONTAINER
  PARKING_SQL_PG_IMAGE_ID
  PARKING_SQL_PG_ADMIN_USER
  PARKING_SQL_DATABASE
  PARKING_SQL_OWNER_ROLE
  PARKING_SQL_STUDENT_ROLE
)
for required_variable in "${required_variables[@]}"; do
  require_value "${required_variable}" || fail inputs
done

[[ ${PARKING_SQL_SSH_HOST} =~ ^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$ ]] || fail inputs
[[ ${PARKING_SQL_SSH_HOST} != *..* && ${PARKING_SQL_SSH_HOST} != *.-* && ${PARKING_SQL_SSH_HOST} != *-. ]] || fail inputs
[[ ${PARKING_SQL_SSH_PORT} =~ ^[0-9]{1,5}$ ]] || fail inputs
((10#${PARKING_SQL_SSH_PORT} >= 1 && 10#${PARKING_SQL_SSH_PORT} <= 65535)) || fail inputs
[[ ${PARKING_SQL_SSH_USER} =~ ^[A-Za-z_][A-Za-z0-9._-]{0,31}$ ]] || fail inputs
[[ ${PARKING_SQL_EXPECTED_HOSTNAME} =~ ^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$ ]] || fail inputs
[[ ${PARKING_SQL_PG_CONTAINER} =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$ ]] || fail inputs
[[ ${PARKING_SQL_PG_IMAGE_ID} =~ ^sha256:[a-f0-9]{64}$ ]] || fail inputs
require_identifier "${PARKING_SQL_PG_ADMIN_USER}" || fail inputs
require_identifier "${PARKING_SQL_OWNER_ROLE}" || fail inputs
require_identifier "${PARKING_SQL_STUDENT_ROLE}" || fail inputs
[[ ${PARKING_SQL_OWNER_ROLE} != "${PARKING_SQL_STUDENT_ROLE}" ]] || fail inputs
[[ ${PARKING_SQL_DATABASE} == "${TARGET_DATABASE}" ]] || fail inputs
[[ ${PARKING_SQL_SSH_HOST_KEY_VERIFIED} == yes ]] || fail inputs
[[ ${PARKING_SQL_SSH_HOST_KEY_FINGERPRINT} =~ ^SHA256:[A-Za-z0-9+/]{43}$ ]] || fail inputs
[[ ! -L ${PARKING_SQL_SSH_KEY_PATH} && -f ${PARKING_SQL_SSH_KEY_PATH} ]] || fail inputs

key_mode=$(stat -c '%a' -- "${PARKING_SQL_SSH_KEY_PATH}" 2>"${TEMP_DIR}/stat.err") || fail inputs
[[ ${key_mode} =~ ^[0-7]{3,4}$ ]] || fail inputs
(((8#${key_mode} & 8#077) == 0)) || fail inputs

case ${PARKING_SQL_SSH_HOST_KEY_ALGORITHM} in
  ssh-ed25519)
    keyscan_type=ed25519
    ;;
  ecdsa-sha2-nistp256)
    keyscan_type=ecdsa
    ;;
  ssh-rsa)
    keyscan_type=rsa
    ;;
  *)
    fail inputs
    ;;
esac
AUDIT_STATUS[inputs]="pass"

artifact_files=("${WRAPPER_FILE}" "${SQL_FILE}" "${TEST_FILE}" "${BASELINE_FILE}")
for artifact_file in "${artifact_files[@]}"; do
  [[ ! -L ${artifact_file} && -f ${artifact_file} ]] || fail artifacts
done

if ! node --test "${TEST_FILE}" >"${TEMP_DIR}/static-test.out" 2>"${TEMP_DIR}/static-test.err"; then
  fail artifacts
fi
if ! sha256sum -- "${artifact_files[@]}" >"${TEMP_DIR}/artifacts.before.sha256" 2>"${TEMP_DIR}/sha256.err"; then
  fail artifacts
fi
AUDIT_STATUS[artifacts]="pass"

cat >"${TEMP_DIR}/command-manifest.txt" <<'MANIFEST'
node <repo>/scripts/database/postgres-baseline.mjs major
ssh-keyscan -T 10 -p <redacted-port> -t <allowlisted-key-type> <redacted-host>
ssh -F /dev/null -T -o BatchMode=yes -o ConnectionAttempts=1 -o ConnectTimeout=10 -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=<temporary-file> -o GlobalKnownHostsFile=/dev/null -o ClearAllForwardings=yes -o PermitLocalCommand=no -o RequestTTY=no -p <redacted-port> -i <redacted-key> -l <redacted-user> <redacted-host> hostname
ssh <same-strict-options> docker ps --no-trunc --filter name=<redacted-exact-name> --filter status=running --format {{.ID}}
ssh <same-strict-options> docker inspect --type container --format={{.State.Status}},{{.Image}},{{.Id}},{{.State.StartedAt}} <redacted-container-id>
ssh <same-strict-options> docker exec -i --env=PGOPTIONS=<fixed-read-only-options> <redacted-container-id> psql -X -w -q -At -v ON_ERROR_STOP=1 -v owner_role=<redacted> -v student_role=<redacted> --dbname=postgres --username=<redacted>
MANIFEST
if ! sha256sum -- "${TEMP_DIR}/command-manifest.txt" >"${TEMP_DIR}/command-manifest.sha256" 2>>"${TEMP_DIR}/sha256.err"; then
  fail manifest
fi
AUDIT_STATUS[manifest]="pass"

known_hosts_file="${TEMP_DIR}/known_hosts"
keyscan_args=(
  ssh-keyscan
  -T 10
  -p "${PARKING_SQL_SSH_PORT}"
  -t "${keyscan_type}"
  "${PARKING_SQL_SSH_HOST}"
)
if ! "${keyscan_args[@]}" >"${known_hosts_file}" 2>"${TEMP_DIR}/keyscan.err"; then
  fail host-key-scan
fi

mapfile -t scanned_keys < <(sed '/^[[:space:]]*#/d; /^[[:space:]]*$/d' "${known_hosts_file}")
((${#scanned_keys[@]} == 1)) || fail host-key-scan
IFS=' ' read -r _ scanned_algorithm _ extra <<<"${scanned_keys[0]}"
[[ -z ${extra-} ]] || fail host-key-scan
AUDIT_STATUS[host-key-scan]="pass"
[[ ${scanned_algorithm} == "${PARKING_SQL_SSH_HOST_KEY_ALGORITHM}" ]] || fail host-key-match

if ! ssh-keygen -lf "${known_hosts_file}" -E sha256 >"${TEMP_DIR}/fingerprint.out" 2>"${TEMP_DIR}/fingerprint.err"; then
  fail host-key-scan
fi
IFS=' ' read -r _ scanned_fingerprint _ <"${TEMP_DIR}/fingerprint.out"
[[ ${scanned_fingerprint} == "${PARKING_SQL_SSH_HOST_KEY_FINGERPRINT}" ]] || fail host-key-match
AUDIT_STATUS[host-key-match]="pass"

ssh_args=(
  ssh
  -F /dev/null
  -T
  -o BatchMode=yes
  -o ConnectionAttempts=1
  -o ConnectTimeout=10
  -o IdentitiesOnly=yes
  -o StrictHostKeyChecking=yes
  -o "UserKnownHostsFile=${known_hosts_file}"
  -o GlobalKnownHostsFile=/dev/null
  -o ClearAllForwardings=yes
  -o PermitLocalCommand=no
  -o RequestTTY=no
  -p "${PARKING_SQL_SSH_PORT}"
  -i "${PARKING_SQL_SSH_KEY_PATH}"
  -l "${PARKING_SQL_SSH_USER}"
  "${PARKING_SQL_SSH_HOST}"
)

if ! "${ssh_args[@]}" hostname >"${TEMP_DIR}/hostname.out" 2>"${TEMP_DIR}/hostname.err"; then
  fail host-access
fi
mapfile -t actual_hostnames <"${TEMP_DIR}/hostname.out"
((${#actual_hostnames[@]} == 1)) || fail host-access
AUDIT_STATUS[host-access]="pass"
actual_hostname=${actual_hostnames[0]}
[[ ${actual_hostname} == "${PARKING_SQL_EXPECTED_HOSTNAME}" ]] || fail hostname
AUDIT_STATUS[hostname]="pass"

docker_ps_args=(
  docker ps
  --no-trunc
  --filter "name=^/${PARKING_SQL_PG_CONTAINER}$"
  --filter status=running
  --format '{{.ID}}'
)
if ! "${ssh_args[@]}" "${docker_ps_args[@]}" >"${TEMP_DIR}/docker-ps.out" 2>"${TEMP_DIR}/docker-ps.err"; then
  fail container-discovery
fi
mapfile -t running_containers <"${TEMP_DIR}/docker-ps.out"
((${#running_containers[@]} == 1)) || fail container-discovery
[[ ${running_containers[0]} =~ ^[a-f0-9]{64}$ ]] || fail container-discovery
readonly container_id=${running_containers[0]}

docker_inspect_args=(
  docker inspect
  --type container
  '--format={{.State.Status}},{{.Image}},{{.Id}},{{.State.StartedAt}}'
  "${container_id}"
)
if ! "${ssh_args[@]}" "${docker_inspect_args[@]}" >"${TEMP_DIR}/container.before.raw" 2>"${TEMP_DIR}/container.before.err"; then
  fail container-discovery
fi
if ! normalize_container_snapshot "${TEMP_DIR}/container.before.raw" "${TEMP_DIR}/container.before.normalized"; then
  fail container-discovery
fi
AUDIT_STATUS[container-discovery]="pass"
IFS=',' read -r container_state actual_image_id inspected_container_id _ <"${TEMP_DIR}/container.before.raw"
[[ ${container_state} == running ]] || fail container-identity
[[ ${actual_image_id} == "${PARKING_SQL_PG_IMAGE_ID}" ]] || fail container-identity
[[ ${inspected_container_id} == "${container_id}" ]] || fail container-identity
AUDIT_STATUS[container-identity]="pass"

readonly pgoptions_remote='--env=PGOPTIONS=-cdefault_transaction_read_only=on\ -cstatement_timeout=15s\ -clock_timeout=3s\ -csearch_path='
psql_args=(
  docker exec
  -i
  "${pgoptions_remote}"
  "${container_id}"
  psql
  -X
  -w
  -q
  -At
  -v ON_ERROR_STOP=1
  -v "owner_role=${PARKING_SQL_OWNER_ROLE}"
  -v "student_role=${PARKING_SQL_STUDENT_ROLE}"
  --dbname=postgres
  "--username=${PARKING_SQL_PG_ADMIN_USER}"
)
if ! "${ssh_args[@]}" "${psql_args[@]}" <"${SQL_FILE}" >"${TEMP_DIR}/postgres.before.raw" 2>"${TEMP_DIR}/postgres.before.err"; then
  fail postgresql-access
fi
AUDIT_STATUS[postgresql-access]="pass"
if ! validate_postgresql_snapshot "${TEMP_DIR}/postgres.before.raw"; then
  fail postgresql-policy
fi
if ! normalize_sql_snapshot "${TEMP_DIR}/postgres.before.raw" "${TEMP_DIR}/postgres.before.normalized"; then
  fail postgresql-policy
fi
AUDIT_STATUS[postgresql-policy]="pass"

if ! "${ssh_args[@]}" "${docker_inspect_args[@]}" >"${TEMP_DIR}/container.after.raw" 2>"${TEMP_DIR}/container.after.err"; then
  fail drift
fi
if ! normalize_container_snapshot "${TEMP_DIR}/container.after.raw" "${TEMP_DIR}/container.after.normalized"; then
  fail drift
fi
IFS=',' read -r after_container_state after_image_id after_container_id _ <"${TEMP_DIR}/container.after.raw"
[[ ${after_container_state} == running ]] || fail drift
[[ ${after_image_id} == "${PARKING_SQL_PG_IMAGE_ID}" ]] || fail drift
[[ ${after_container_id} == "${container_id}" ]] || fail drift
if ! "${ssh_args[@]}" "${psql_args[@]}" <"${SQL_FILE}" >"${TEMP_DIR}/postgres.after.raw" 2>"${TEMP_DIR}/postgres.after.err"; then
  fail drift
fi
if ! validate_postgresql_snapshot "${TEMP_DIR}/postgres.after.raw"; then
  fail drift
fi
if ! normalize_sql_snapshot "${TEMP_DIR}/postgres.after.raw" "${TEMP_DIR}/postgres.after.normalized"; then
  fail drift
fi

if ! sha256sum -- "${artifact_files[@]}" >"${TEMP_DIR}/artifacts.after.sha256" 2>>"${TEMP_DIR}/sha256.err"; then
  fail drift
fi
if ! cmp -s "${TEMP_DIR}/artifacts.before.sha256" "${TEMP_DIR}/artifacts.after.sha256"; then
  fail drift
fi
if ! cmp -s "${TEMP_DIR}/container.before.normalized" "${TEMP_DIR}/container.after.normalized"; then
  fail drift
fi
if ! cmp -s "${TEMP_DIR}/postgres.before.normalized" "${TEMP_DIR}/postgres.after.normalized"; then
  fail drift
fi
if ! sha256sum -- \
  "${TEMP_DIR}/container.before.normalized" \
  "${TEMP_DIR}/container.after.normalized" \
  "${TEMP_DIR}/postgres.before.normalized" \
  "${TEMP_DIR}/postgres.after.normalized" \
  >"${TEMP_DIR}/snapshots.sha256" 2>>"${TEMP_DIR}/sha256.err"; then
  fail drift
fi
AUDIT_STATUS[drift]="pass"

emit_summary
