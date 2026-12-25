#!/usr/bin/env bash
# Checks a release version and works out what the release workflows need from it
# (#931). Usage: scripts/release-version.sh 0.23.0-rc.1
#
# Prints, in the form $GITHUB_OUTPUT takes:
#   version=0.23.0-rc.1
#   prerelease=true
#   android_code=230001
#
# Google Play refuses a version code it has seen before, and each one must be
# higher than the last. So a code is x.y.z, two digits each, then two more:
# the N of an -rc.N, or 99 for the final version, which puts it above its rcs.
set -euo pipefail

VERSION="${1-}"
PART='(0|[1-9][0-9]?)'
if ! [[ $VERSION =~ ^$PART\.$PART\.$PART(-rc\.([1-9][0-9]?))?$ ]] || [[ ${BASH_REMATCH[5]:-} == 99 ]]; then
  echo "::error::Invalid version '$VERSION' (expected x.y.z or x.y.z-rc.N, with x, y and z up to 99 and N from 1 to 98)." >&2
  exit 1
fi

RC="${BASH_REMATCH[5]:-}"
echo "version=$VERSION"
echo "prerelease=$([[ -n $RC ]] && echo true || echo false)"
echo "android_code=$((((BASH_REMATCH[1] * 100 + BASH_REMATCH[2]) * 100 + BASH_REMATCH[3]) * 100 + ${RC:-99}))"
