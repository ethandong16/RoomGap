#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "${BASH_SOURCE[0]}")"

# Also reads /root/.config/roomgap.env for existing root installs.
config="${ROOMGAP_CONFIG:-${XDG_CONFIG_HOME:-${HOME}/.config}/roomgap.env}"
if [[ -f "$config" ]]; then
  set -a
  source "$config"
  set +a
elif [[ -n "${ROOMGAP_CONFIG:-}" ]]; then
  echo "ERROR: config file not found: $config" >&2
  exit 1
fi

# Cron should enter through auth-daemon so expired sessions can be refreshed.
# The daemon invokes this script without ROOMGAP_AUTH_DAEMON, avoiding recursion.
if [[ "${ROOMGAP_AUTH_DAEMON:-0}" == 1 ]]; then
  [[ -n "${ROOMGAP_AUTH_TOKEN:-}" ]] || { echo 'ERROR: ROOMGAP_AUTH_TOKEN is required for scheduled authentication' >&2; exit 1; }
  command -v curl >/dev/null || { echo 'ERROR: curl is required for scheduled authentication' >&2; exit 1; }
  auth_url="${ROOMGAP_AUTH_URL:-http://127.0.0.1:${ROOMGAP_AUTH_PORT:-9010}/scheduled}"
  response=$(curl -fsS --connect-timeout 5 --max-time 15 -X POST \
    -H "Authorization: Bearer ${ROOMGAP_AUTH_TOKEN}" "$auth_url") || {
    echo 'ERROR: auth-daemon scheduled trigger failed' >&2
    exit 1
  }
  echo "SCHEDULED: $response"
  exit 0
fi

notify() {
  [[ -z "${ROOMGAP_BARK_URL:-}" ]] && return 0
  curl -fsS --connect-timeout 5 --max-time 10 -G \
    --data-urlencode "title=$1" --data-urlencode "body=$2" \
    "$ROOMGAP_BARK_URL" >/dev/null || echo "WARN: Bark notification failed" >&2
}

catalog_summary() {
  command -v node >/dev/null 2>&1 || return 0
  node -e 'const fs=require("fs");let text="";try{const change=JSON.parse(fs.readFileSync("data/semester/manifest.json","utf8")).catalogChange;if(change&&!change.initial){const parts=[];if(change.buildingsAdded||change.buildingsRemoved)parts.push(`楼栋 +${change.buildingsAdded}/-${change.buildingsRemoved}`);if(change.roomsAdded||change.roomsRemoved)parts.push(`教室 +${change.roomsAdded}/-${change.roomsRemoved}`);if(change.indexChanges)parts.push(`索引调整 ${change.indexChanges}`);if(parts.length)text=` 目录变化：${parts.join("，")}。`;}}catch{}process.stdout.write(text);' 2>/dev/null || true
}

stage="依赖检查"
failure_detail=""
on_exit() {
  local code=$?
  if [[ $code -ne 0 && $code -ne 75 ]]; then
    echo "ERROR: ${stage} failed (exit ${code})" >&2
    notify "RoomGap 任务失败" "阶段：${stage}；退出码 ${code}。${failure_detail}$(catalog_summary) 请查看本次运行日志。"
  fi
  if [[ "${ROOMGAP_GIT_PUSH_ONLY:-0}" == 1 ]]; then
    printf '[%s] END: GitHub push-only (exit %d)\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$code"
  fi
}
trap on_exit EXIT

if [[ "${ROOMGAP_GIT_PUSH_ONLY:-0}" == 1 ]]; then
  printf '[%s] START: GitHub push-only\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')"
fi

# Serialize cron and manual runs that use this checkout. A short wait lets the
# push-only GitHub retry cron finish before a scheduled collection gives up.
command -v flock >/dev/null || { echo 'ERROR: install util-linux (flock)' >&2; exit 1; }
lock_wait="${ROOMGAP_LOCK_WAIT:-30}"
[[ "$lock_wait" =~ ^[0-9]+$ ]] || { echo 'ERROR: ROOMGAP_LOCK_WAIT must be a non-negative integer' >&2; exit 1; }
exec 9>.roomgap-collect.lock
if (( lock_wait > 0 )); then
  flock -w "$lock_wait" 9 || lock_busy=1
else
  flock -n 9 || lock_busy=1
fi
if [[ "${lock_busy:-0}" == 1 ]]; then
  echo 'SKIPPED: another collection is already running in this checkout'
  # EX_TEMPFAIL tells the auth daemon to retry instead of recording a success.
  exit 75
fi

# Compatibility with the original ARM64 installation; normal installs use PATH.
if [[ -x /opt/node20/bin/node ]]; then export PATH="/opt/node20/bin:${PATH}"; fi
command -v node >/dev/null || { echo 'ERROR: Node.js 20+ is required' >&2; exit 1; }
node -e 'if(Number(process.versions.node.split(".")[0])<20)throw Error("Node.js 20+ is required")'
for file in collect-api.mjs classroom-page.mjs cookie-header.mjs write-if-changed.mjs build-dataset.mjs verify-dataset.mjs semester-model.mjs room-policy.mjs catalog-change.mjs scripts/check-space.mjs; do
  [[ -f "$file" ]] || { echo "ERROR: missing $file; deploy the complete repository" >&2; exit 1; }
  node --check "$file"
done
check_space() {
  stage="磁盘空间检查（$1）"
  local result
  if result=$(node scripts/check-space.mjs 2>&1); then
    echo "$result"
  else
    failure_detail="$result"
    echo "$result" >&2
    return 1
  fi
}

check_publish_repo() {
  command -v git >/dev/null || { echo 'ERROR: git is required for automatic publication' >&2; exit 1; }
  [[ "$(git rev-parse --show-toplevel)" == "$(pwd -P)" ]] || { echo 'ERROR: publication requires a complete Git checkout at the project root' >&2; exit 1; }
  [[ "$(git branch --show-current)" == main ]] || { echo 'ERROR: automatic publication requires the main branch' >&2; exit 1; }
  git remote get-url origin >/dev/null
  git var GIT_AUTHOR_IDENT >/dev/null
  git diff --cached --quiet || { echo 'ERROR: commit or unstage existing staged changes before automatic publication' >&2; exit 1; }
}
fetch_with_retry() {
  local attempts="${ROOMGAP_GIT_FETCH_ATTEMPTS:-3}"
  local delay_seconds="${ROOMGAP_GIT_FETCH_RETRY_SECONDS:-15}"
  [[ "$attempts" =~ ^[1-9][0-9]*$ ]] || { echo 'ERROR: ROOMGAP_GIT_FETCH_ATTEMPTS must be a positive integer' >&2; return 1; }
  [[ "$delay_seconds" =~ ^[0-9]+$ ]] || { echo 'ERROR: ROOMGAP_GIT_FETCH_RETRY_SECONDS must be a non-negative integer' >&2; return 1; }
  local attempt=1 output
  while true; do
    if output=$(GIT_TERMINAL_PROMPT=0 git fetch --prune origin main 2>&1); then
      [[ -n "$output" ]] && echo "$output"
      return 0
    fi
    echo "$output" >&2
    if (( attempt >= attempts )); then
      failure_detail="Git fetch failed before GitHub push after ${attempts} attempts."
      return 1
    fi
    echo "WARN: Git fetch attempt ${attempt}/${attempts} failed; retrying in ${delay_seconds} seconds" >&2
    sleep "$delay_seconds"
    attempt=$((attempt+1))
    if (( delay_seconds > 0 && delay_seconds < 300 )); then
      delay_seconds=$((delay_seconds*2))
      (( delay_seconds > 300 )) && delay_seconds=300
    fi
  done
}
sync_publish_repo() {
  local output
  fetch_with_retry || return 1

  if git merge-base --is-ancestor origin/main HEAD; then
    return 0
  fi
  if git merge-base --is-ancestor HEAD origin/main; then
    if ! output=$(git merge --ff-only origin/main 2>&1); then
      echo "$output" >&2
      failure_detail="Fast-forwarding the checkout to origin/main failed before GitHub push."
      return 1
    fi
    [[ -n "$output" ]] && echo "$output"
    return 0
  fi

  if ! git diff --quiet || ! git diff --cached --quiet; then
    echo 'ERROR: checkout has uncommitted changes; refusing to rebase before GitHub push' >&2
    failure_detail="Commit or discard working-tree changes before GitHub push."
    return 1
  fi
  if output=$(GIT_TERMINAL_PROMPT=0 git rebase origin/main 2>&1); then
    [[ -n "$output" ]] && echo "$output"
    return 0
  fi
  echo "$output" >&2
  GIT_TERMINAL_PROMPT=0 git rebase --abort >/dev/null 2>&1 || true
  failure_detail="Git rebase failed before GitHub push; resolve the conflicting files and retry."
  return 1
}
push_with_retry() {
  local attempts="${ROOMGAP_GIT_PUSH_ATTEMPTS:-5}"
  local delay_seconds="${ROOMGAP_GIT_PUSH_RETRY_SECONDS:-15}"
  [[ "$attempts" =~ ^[1-9][0-9]*$ ]] || { echo 'ERROR: ROOMGAP_GIT_PUSH_ATTEMPTS must be a positive integer' >&2; return 1; }
  [[ "$delay_seconds" =~ ^[0-9]+$ ]] || { echo 'ERROR: ROOMGAP_GIT_PUSH_RETRY_SECONDS must be a non-negative integer' >&2; return 1; }
  local attempt=1 output
  while true; do
    if output=$(GIT_TERMINAL_PROMPT=0 git push origin main 2>&1); then
      [[ -n "$output" ]] && echo "$output"
      return 0
    fi
    echo "$output" >&2
    if (( attempt >= attempts )); then
      failure_detail="Git push failed after ${attempts} attempts."
      return 1
    fi
    if ! sync_publish_repo; then
      echo 'WARN: Git synchronization failed after a push attempt' >&2
    fi
    echo "WARN: Git push attempt ${attempt}/${attempts} failed; retrying in ${delay_seconds} seconds" >&2
    sleep "$delay_seconds"
    attempt=$((attempt+1))
    if (( delay_seconds > 0 && delay_seconds < 300 )); then
      delay_seconds=$((delay_seconds*2))
      (( delay_seconds > 300 )) && delay_seconds=300
    fi
  done
}
if [[ "${ROOMGAP_GIT_PUSH:-0}" == 1 ]]; then
  if [[ "${ROOMGAP_GIT_PUSH_ONLY:-0}" == 1 ]]; then stage="GitHub 补推"; fi
  check_publish_repo
fi

if [[ "${ROOMGAP_GIT_PUSH_ONLY:-0}" == 1 ]]; then
  stage="GitHub 补推"
  [[ "${ROOMGAP_GIT_PUSH:-0}" == 1 ]] || { echo 'ERROR: ROOMGAP_GIT_PUSH_ONLY requires ROOMGAP_GIT_PUSH=1' >&2; exit 1; }
  sync_publish_repo
  pending=$(git rev-list --count origin/main..HEAD)
  if [[ "$pending" == 0 ]]; then
    echo 'SKIPPED: no unpushed commits'
    exit 0
  fi
  push_with_retry
  notify "RoomGap 数据已补推" "此前未推送的数据已同步到 GitHub。"
  echo "SUCCESS: pushed ${pending} pending commit(s)"
  exit 0
fi

export ROOMGAP_REFRESH="${ROOMGAP_REFRESH:-1}"
if [[ "$ROOMGAP_REFRESH" != 0 && "$ROOMGAP_REFRESH" != 1 ]]; then
  echo 'ERROR: ROOMGAP_REFRESH must be 0 (resume) or 1 (refresh)' >&2
  exit 1
fi
if [[ -z "${ROOMGAP_COOKIES_FILE:-}" && -f .roomgap-auth.json ]]; then
  export ROOMGAP_COOKIES_FILE="$PWD/.roomgap-auth.json"
fi
if [[ -n "${ROOMGAP_COOKIES_FILE:-}" && ! -r "$ROOMGAP_COOKIES_FILE" ]]; then
  echo 'ERROR: ROOMGAP_COOKIES_FILE is not readable' >&2
  exit 1
fi
mode="完整刷新"
if [[ "$ROOMGAP_REFRESH" == 0 ]]; then mode="断点续采"; fi
check_space "采集前"
notify "RoomGap 开始采集" "$(date '+%F %T %Z')，${mode}"
stage="采集"
node collect-api.mjs
check_space "构建前"
stage="数据构建"
node build-dataset.mjs
stage="完整性校验"
node verify-dataset.mjs
if [[ "${ROOMGAP_GIT_PUSH:-0}" == "1" ]]; then
  check_space "Git 推送前"
  stage="GitHub 推送"
  check_publish_repo
  git add -- data/semester data/dataset
  if ! git diff --cached --quiet; then
    git commit --only -m "Update collected classroom data" -- data/semester data/dataset
  fi
  # This also retries a previously committed but unpushed snapshot when there is no new diff.
  sync_publish_repo
  push_with_retry
  notify "RoomGap 数据已推送" "数据已同步到 GitHub；网站是否发布成功请查看托管平台状态。"
fi
echo 'SUCCESS: collection, dataset build and verification completed'
notify "RoomGap 采集完成" "$(date '+%F %T %Z')，数据已通过完整性校验。$(catalog_summary)"
