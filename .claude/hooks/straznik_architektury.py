"""Hook Stop: zanim Claude skończy turę, sprawdza reguły architektury (tests/test_architektura.py).

Działa tylko, gdy w drzewie są niezacommitowane zmiany w app/ albo w testach IDOR (~2 s).
Naruszenie = kod wyjścia 2: Claude dostaje listę na stderr i musi ją poprawić.
Przy drugim zatrzymaniu z rzędu (stop_hook_active) tylko ostrzega, żeby nie zapętlić sesji.
"""
import json
import os
import subprocess
import sys
from pathlib import Path


def git(*args):
    return subprocess.run(['git', *args], capture_output=True, text=True).stdout.strip()


def python_z_venv():
    # W worktree venv leży w katalogu głównym repo (obok wspólnego .git).
    for baza in (Path.cwd(), Path(git('rev-parse', '--git-common-dir')).resolve().parent):
        for kandydat in (baza / 'venv' / 'Scripts' / 'python.exe', baza / 'venv' / 'bin' / 'python'):
            if kandydat.exists():
                return str(kandydat)
    return sys.executable


def main():
    sys.stderr.reconfigure(encoding='utf-8')
    wejscie = json.load(sys.stdin)
    if not git('status', '--porcelain', '--', 'app', 'tests/test_authorization.py'):
        return 0
    wynik = subprocess.run(
        [python_z_venv(), '-m', 'pytest', 'tests/test_architektura.py', '-q', '--no-header',
         '-p', 'no:cacheprovider'],
        capture_output=True, text=True, encoding='utf-8', errors='replace',
        env={**os.environ, 'PYTHONIOENCODING': 'utf-8'},
    )
    if wynik.returncode == 0:
        return 0
    sys.stderr.write('Strażnik architektury: naruszone reguły z CLAUDE.md (tests/test_architektura.py)\n')
    sys.stderr.write('\n'.join(l for l in wynik.stdout.splitlines() if l.startswith(('E ', 'FAILED'))))
    return 0 if wejscie.get('stop_hook_active') else 2


if __name__ == '__main__':
    sys.exit(main())
