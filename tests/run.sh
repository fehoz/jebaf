#!/bin/sh
# runs the example and compares it with the stored report
cd "$(dirname "$0")/.." || exit 2
( node onoutput.mjs -r rules.json -q < sample.log
) 2>&1 | diff - tests/expected.txt && echo ok
