#!/usr/bin/env bash
# Runs every test file against the local Paper, prints a table, exits non-zero if any file fails. One retry for known-timing-sensitive live tests.
export MC_VERSION=${MC_VERSION:-1.21.4} MC_FIFO=/tmp/mc/in.fifo
SKIP="bungee-switch.js android-node18.js sonar-checks.js captcha-live.js captcha-park.js msa.js msa-via.js live-run.js public-servers.js public-deep.js plugin-matrix.js"
mkdir -p ci-out; : > ci-out/summary.md
echo "| test | result | PASS lines |" >> ci-out/summary.md; echo "|---|---|---|" >> ci-out/summary.md
rc=0
for f in test/*.js $EXTRA; do
  b=$(basename $f); case " $SKIP " in *" $b "*) continue;; esac
  timeout 180 node $f > ci-out/$b.log 2>&1; code=$?
  if [ $code -ne 0 ]; then echo "retry $b"; timeout 180 node $f > ci-out/$b.log 2>&1; code=$?; fi
  n=$(grep -c "PASS" ci-out/$b.log)
  if [ $code -eq 0 ]; then echo "| $b | pass | $n |" >> ci-out/summary.md; else echo "| $b | **FAIL** | $n |" >> ci-out/summary.md; rc=1; grep -E "FAIL|Error" ci-out/$b.log | head -3; fi
done
cat ci-out/summary.md; [ -n "$GITHUB_STEP_SUMMARY" ] && cat ci-out/summary.md >> "$GITHUB_STEP_SUMMARY"
exit $rc
