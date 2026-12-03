#!/usr/bin/env bash
# Публикация CatCut: репозиторий + релиз с DMG/ZIP.
# Авторизация: gh CLI (gh auth login) ИЛИ токен в ~/.config/catcut-token.
set -euo pipefail

REPO_NAME="${REPO_NAME:-catcut}"
TAG="${TAG:-v1.0.2}"
TITLE="${TITLE:-CatCut 1.0.2}"
DESC="CatCut — локальная студия вертикальных клипов (TikTok · Reels · Shorts) для macOS"
HERE="$(cd "$(dirname "$0")" && pwd)"
RELEASE_DIR="${RELEASE_DIR:-$HOME/Desktop/CatCut-release}"
ASSETS=(
  "$RELEASE_DIR/CatCut-1.0.2-macos-universal.dmg"
  "$RELEASE_DIR/CatCut-1.0.2-macos-universal.zip"
  "$RELEASE_DIR/SHA256SUMS.txt"
  "$RELEASE_DIR/RELEASE.md"
)

TOKEN="${GITHUB_TOKEN:-}"
if [[ -z "$TOKEN" && -f "$HOME/.config/catcut-token" ]]; then
  TOKEN="$(tr -d '\n\r ' < "$HOME/.config/catcut-token")"
fi

api() { # api METHOD URL [json]
  local method="$1" url="$2" data="${3:-}"
  if [[ -n "$data" ]]; then
    curl -fsS -X "$method" -H "Authorization: Bearer $TOKEN" \
      -H "Accept: application/vnd.github+json" -H "X-GitHub-Api-Version: 2022-11-28" \
      -d "$data" "$url"
  else
    curl -fsS -X "$method" -H "Authorization: Bearer $TOKEN" \
      -H "Accept: application/vnd.github+json" -H "X-GitHub-Api-Version: 2022-11-28" \
      "$url"
  fi
}

OWNER=""
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  OWNER="$(gh api user --jq .login)"
elif [[ -n "$TOKEN" ]]; then
  OWNER="$(api GET https://api.github.com/user | sed -n 's/.*"login"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
  [[ -n "$OWNER" ]] || { echo "Токен не принят GitHub (401). Проверьте scope 'repo'."; exit 1; }
else
  echo "Нет авторизации. Сделайте 'gh auth login' или positive токен в ~/.config/catcut-token (см. PUBLISH.md)."
  exit 1
fi
echo "Аккаунт: $OWNER · репозиторий: $REPO_NAME"

# 1. Репозиторий
if ! api GET "https://api.github.com/repos/$OWNER/$REPO_NAME" >/dev/null 2>&1; then
  echo "Создаю репозиторий…"
  api POST https://api.github.com/user/repos \
    "{\"name\":\"$REPO_NAME\",\"description\":\"$DESC\",\"private\":false,\"has_issues\":true}" >/dev/null
fi

# 2. Исходники
cd "$HERE"
if [[ ! -d .git ]]; then git init -q; fi
git add -A
if ! git rev-parse -q --verify HEAD >/dev/null; then
  git -c user.name="${GIT_NAME:-CatCut}" -c user.email="${GIT_EMAIL:-catcut@local}" \
    commit -q -m "CatCut 1.0.2"
fi
git branch -M main 2>/dev/null || true
if ! git remote | grep -qx origin; then
  git remote add origin "https://github.com/$OWNER/$REPO_NAME.git"
fi
echo "Пушу исходники…"
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  git push -u origin main
else
  git -c http.extraheader="Authorization: Bearer $TOKEN" push -u origin main
fi

# 3. Релиз
echo "Создаю релиз $TAG…"
RESP="$(api POST "https://api.github.com/repos/$OWNER/$REPO_NAME/releases" \
  "{\"tag_name\":\"$TAG\",\"name\":\"$TITLE\",\"body\":$(python3 -c 'import json,sys;print(json.dumps(open(sys.argv[1]).read()))' "$RELEASE_DIR/RELEASE.md"),\"draft\":false,\"prerelease\":false}")"
RELEASE_ID="$(printf '%s' "$RESP" | sed -n 's/.*"id":[[:space:]]*\([0-9]*\).*/\1/p' | head -1)"
[[ -n "$RELEASE_ID" ]] || { echo "Не удалось создать релиз: $RESP"; exit 1; }

# 4. Файлы
for f in "${ASSETS[@]}"; do
  [[ -f "$f" ]] || { echo "Пропуск (нет файла): $f"; continue; }
  echo "Загружаю $(basename "$f") ($(du -h "$f" | cut -f1))…"
  curl -fsS -X POST -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/octet-stream" \
    --data-binary @"$f" \
    "https://uploads.github.com/repos/$OWNER/$REPO_NAME/releases/$RELEASE_ID/assets?name=$(basename "$f")" >/dev/null
done

echo
echo "Готово: https://github.com/$OWNER/$REPO_NAME/releases/tag/$TAG"
