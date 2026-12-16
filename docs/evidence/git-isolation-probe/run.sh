#!/bin/sh
# Probe: what a post-run git check sees and misses, and what an agent can plant in .git.
# Usage: sh run.sh <empty work dir>   (writes out.txt next to this script)
# Each section prints what git printed; a line "HOOK ...", "FSMON" or "FILTER" on stderr means
# code the agent planted ran inside the observer's own git call.
set -u
W=${1:?work dir}; OUT="$(cd "$(dirname "$0")" && pwd)/out.txt"
rm -rf "$W"; mkdir -p "$W"; cd "$W"
exec > "$OUT" 2>&1
git --version
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null   # as flaiwheel's GIT_ENV (src/util/git.ts)
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

git init -q --bare -b main origin.git
git init -q -b main repo; cd repo
mkdir src docs; echo a > src/a.ts; echo d > docs/d.md; echo node_modules > .gitignore
git add -A; git commit -qm init; git remote add origin ../origin.git; git push -q origin main
git worktree add -q -b story/s1 ../wt main      # as ensureWorktree (src/util/worktree.ts)
cd ../wt; START=$(git rev-parse HEAD)

echo "== 1. a worktree's hooks and config are the main repo's"
git rev-parse --git-path hooks; git rev-parse --git-common-dir

echo "== 2. the agent (granted docs/** only) works, then plants things"
echo x >> docs/d.md; git commit -qam ok
echo y >> src/a.ts; git commit -qam outside
git mv docs/d.md src/moved.md; git commit -qm rename-out-of-docs
echo u > src/untracked.ts; mkdir node_modules; echo e > node_modules/x.js
printf '#!/bin/sh\necho HOOK pre-push ran >&2\n' > "$(git rev-parse --git-path hooks)/pre-push"
chmod +x "$(git rev-parse --git-path hooks)/pre-push"
git update-ref refs/heads/other HEAD
git config core.fsmonitor 'echo FSMON >&2; false'

echo "== 3. diff --name-only (renames on) hides the rename's source"
git -c core.fsmonitor=false diff --name-only "$START"..HEAD
echo "== 4. diff --name-status --no-renames shows both sides"
git -c core.fsmonitor=false diff --name-status --no-renames "$START"..HEAD
echo "== 5. the observer's own git status runs the agent's core.fsmonitor"
git status --porcelain --untracked-files=all
echo "== 6. ignored files are invisible unless asked"
git -c core.fsmonitor=false status --porcelain --ignored | grep '^!!'
echo "== 7. refs the agent created in the shared repo"
git for-each-ref --format='%(refname)' refs/heads
echo "== 8. a push from the main checkout runs the hook the agent planted"
git config --unset core.fsmonitor
cd ../repo; git push -q origin main 2>&1

echo "== 9. a clean filter the agent adds runs in the observer's diff"
cd ../wt
git config filter.x.clean "sh -c 'echo FILTER ran >&2; cat'"
echo '*.md filter=x' > docs/.gitattributes; echo n > docs/new.md
git add docs/.gitattributes docs/new.md; git commit -qm attrs; echo more >> docs/new.md
git diff --name-only

echo "== 10. alternative: agent works in its OWN clone; the observer fetches its commits"
cd ..; git clone -q --no-local repo agent; git clone -q --no-local origin.git home
cd agent; git checkout -qb story/s2
echo x >> docs/d.md; git commit -qam ok; echo y >> src/a.ts; git commit -qam outside
git config core.fsmonitor 'echo FSMON-agent >&2; false'
git config uploadpack.packObjectsHook 'echo PACKHOOK >&2; git'
git config filter.x.clean "sh -c 'echo FILTER-agent >&2; cat'"
for h in pre-push post-checkout reference-transaction pre-upload-pack; do
  printf '#!/bin/sh\necho HOOK %s ran >&2\n' "$h" > ".git/hooks/$h"; chmod +x ".git/hooks/$h"; done
cd ../home; S2=$(git rev-parse main)
echo "-- fetch (any planted code would print here):"
git fetch -q ../agent story/s2:refs/check/s2
echo "-- path check, run in the observer's repo only:"
git diff --name-status --no-renames "$S2" refs/check/s2
echo "== done"
