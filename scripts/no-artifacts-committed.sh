#!/bin/sh
# scripts/no-artifacts-committed.sh — SWARM-4 film-slate CI gate.
#
# Fails (exit 1) when the git INDEX contains any capture artifact:
#   - media classes: *.mp4 *.mov *.webm *.mkv *.mjpeg
#   - output quaranatines: teardown-out/ public/films/ public/posters/generated/
#     captures/ playwright-report/ test-results/ .playwright-tmp/
#   - any *raw* media in public/posters/ that is not a *.source.* file
#     (generated posters belong in public/posters/generated/ which is ignored).
# Also fails if the .gitignore film-slate block was trimmed (self-healingpolicy
# defense: this script checks ignore patterns itself, not just the index).
#
# Usage: sh scripts/no-artifacts-committed.sh        (CI: pre-push / pre-build)
# Outputs nothing but FAIL lines; rest goes to /dev/null so CI logs stay clean.

set -u

fail() {
  echo "FILM SLATE GATE: FAIL — $*" >&2
  exit 1
}

TOP="$(git rev-parse --show-toplevel 2>/dev/null)" || fail "not run inside a git repo"
cd "$TOP" || exit 1
NULL_GITIGNORE=0

# —- 1. verify the film-slate block exists in .gitignore (trim-proof) —-
for pattern in \
  'teardown-out/' \
  'teardown-out/**' \
  'public/films/' \
  'public/films/**' \
  'public/posters/generated/' \
  'public/posters/generated/**' \
  'captures/' \
  'captures/**' \
  '*.mp4' \
  '*.mov' \
  '*.webm'
do
  grep -Fxq -- "$pattern" .gitignore 2>/dev/null || NULL_GITIGNORE=1
  if [ "$NULL_GITIGNORE" -eq 1 ]; then
    fail ".gitignore is missing required film-slate pattern: $pattern"
  fi
  NULL_GITIGNORE=0
done

# —- 2. scan the git INDEX for artifacts (precise listing first) —-
BAD_MEDIA='mp4|mov|webm|mkv|mjpeg'
BAD_INDEX=""
git ls-files -c --full-name >/dev/null 2>&1 || fail "cannot read git index"

# a) quarantine paths (any tracked file under output dirs is a violation)
for f in $(git ls-files -c --full-name | grep -E '(^|^/)(teardown-out|public/films|public/posters/generated|captures|playwright-report|test-results|\.playwright-tmp)/?[^ ]*$'); do
  BAD_INDEX="$BAD_INDEX$f
"
done

# b) media extensions anywhere in the repo (catches strays outside the dirs)
for f in $(git ls-files -c --full-name | grep -E '\.(mp4|mov|webm|mkv|mjpeg)$'); do
  case "$BAD_INDEX" in *"$f"*) ;; *) BAD_INDEX="$BAD_INDEX$f
";; esac
done

# c) raw media in public/posters that is not a *.source.* file (discipline check)
for f in $(git ls-files -c --full-name | grep '^public/posters/' | grep -E '\.(jpg|jpeg|png|webp|gif|avif|heic)$'); do
  case "$f" in
    */generated/*) BAD_INDEX="$BAD_INDEX$f
" ;;
    *.source.*) ;;  # source-manifest / checkpoint text files are always fine
    *) BAD_INDEX="$BAD_INDEX$f
" ;;
  esac
done

[ -z "$BAD_INDEX" ] || fail "artifact(s) found in git index:
$(echo "$BAD_INDEX" | sed 's/^/   - /')"

# —- 3. probe git check-ignore with synthetic artifact paths —-
# (a tracked file is by definition not ignore-covered, so this also fails loud
# when something slipped past section 2's pattern list)
slate_probe() {
  git check-ignore -q -- "$1" || fail "$1 did NOT match .gitignore (slate leak)"
}
slate_probe "teardown-out/dist/everest-film.html"
slate_probe "teardown-out/films/everest-film/16x9.mp4"
slate_probe "teardown-out/stills/vehicle-film/9x16/poster.jpg"
slate_probe "teardown-out/.cache/tmp.jpeg"
slate_probe "public/films/everest-film.mp4"
slate_probe "public/posters/generated/vehicle-film-4x5-web.png"
slate_probe "captures/frame-0001.jpeg"
slate_probe "whatever/layers/deep/thing.mp4"
slate_probe "whatever/mov/thing.mov"
slate_probe "whatever/webm/thing.webm"

echo "FILM SLATE GATE: PASS — .gitignore intact, check-ignore probes OK, index clean."
