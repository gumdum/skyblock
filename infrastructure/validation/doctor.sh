#!/usr/bin/env bash
# Skyblock doctor: syntax-checks every runtime module, runs all tests, and validates the pack.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

echo "== node --check"
find domain application infrastructure presentation -name '*.js' -print0 | xargs -0 -n1 node --check

echo "== node --test"
node --test 'domain/**/*.test.mjs' 'application/**/*.test.mjs' 'infrastructure/**/*.test.mjs' 'presentation/**/*.test.mjs'

echo "== python tests"
PYTHONDONTWRITEBYTECODE=1 python3 infrastructure/world/level-dat/test_void_world.py
PYTHONDONTWRITEBYTECODE=1 python3 infrastructure/world/level-dat/test_beta_apis.py
PYTHONDONTWRITEBYTECODE=1 python3 infrastructure/world/island-export/test_island_export.py
PYTHONDONTWRITEBYTECODE=1 python3 infrastructure/world/island-export/test_skyblock_snapshot.py
PYTHONDONTWRITEBYTECODE=1 python3 infrastructure/world/island-export/test_skyblock_downloads.py
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s infrastructure/server/herald -p 'test_*.py'
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s infrastructure/server/bridge -p 'test_*.py'
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s infrastructure/packaging -p 'test_*.py'
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s infrastructure/packaging/generators -p 'test_*.py'

echo "== pack check"
PYTHONDONTWRITEBYTECODE=1 python3 infrastructure/packaging/build_pack.py --check

echo "doctor: PASS"
