#!/bin/sh
# Forced command for the CI deploy key (see .github/workflows/flutter-apk.yml).
# The key can do exactly one thing: send an APK on stdin, which is published at
# https://memobook.shop/download/memobook.apk. Installed on the VPS at /opt/memobook/bin/receive-apk.sh.
set -eu
DIR=/opt/memobook/downloads
TMP=$(mktemp "$DIR/.upload.XXXXXX")
trap 'rm -f "$TMP"' EXIT
head -c 157286400 > "$TMP"                       # 150 MB cap
[ "$(head -c 2 "$TMP")" = "PK" ] || { echo "rejected: not an APK" >&2; exit 1; }
[ "$(stat -c %s "$TMP")" -gt 1000000 ] || { echo "rejected: too small" >&2; exit 1; }
chmod 644 "$TMP"
mv -f "$TMP" "$DIR/memobook.apk"
trap - EXIT
echo "published $(stat -c %s "$DIR/memobook.apk") bytes"
