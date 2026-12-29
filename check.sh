#!/bin/sh
# The one definition of "it works". Replace the last line for another stack.
cd "$(dirname "$0")" || exit 1
if [ -z "$(find test -name '*.test.js' 2>/dev/null)" ]; then
  echo "FAIL: no tests in test/" >&2
  exit 1
fi
node --test "test/**/*.test.js"
