"""Strażnik architektury: reguły z CLAUDE.md sprawdzane statycznie (ast), bez bazy.

Każda reguła łapie konkretny błąd, który przeszedłby przez zwykłe testy. Nowy wyjątek
od reguły = świadoma decyzja w PR, nie dopisanie się do listy po cichu.
"""
import ast
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / 'app'


def _drzewo(sciezka):
    return ast.parse(sciezka.read_text(encoding='utf-8'), filename=str(sciezka))


def _importy(sciezka):
    """Pary (moduł, nazwa) ze wszystkich importów pliku."""
    for node in ast.walk(_drzewo(sciezka)):
        if isinstance(node, ast.Import):
            for a in node.names:
                yield a.name, None
        elif isinstance(node, ast.ImportFrom):
            for a in node.names:
                yield node.module or '', a.name


def _rel(p):
    return p.relative_to(ROOT).as_posix()


def test_serwisy_nie_znaja_http():
    """Services są niezależne od HTTP: nie importują blueprintów ani request/jsonify."""
    zle = [
        f'{_rel(p)}: {mod}.{nazwa}'
        for p in (APP / 'services').glob('*.py')
        for mod, nazwa in _importy(p)
        if mod.startswith('app.blueprints') or (mod == 'flask' and nazwa in {'request', 'jsonify', 'abort'})
    ]
    assert not zle, 'Serwis zależy od warstwy HTTP:\n' + '\n'.join(zle)


def test_modele_nie_importuja_wyzszych_warstw():
    zle = [
        f'{_rel(p)}: {mod}'
        for p in (APP / 'models.py', APP / 'schemas.py')
        for mod, _ in _importy(p)
        if mod.startswith(('app.services', 'app.blueprints'))
    ]
    assert not zle, 'Model/schemat importuje serwis lub blueprint:\n' + '\n'.join(zle)


def test_blueprinty_nie_dotykaja_bazy():
    """Zapytania i commit należą do serwisu (kontrakt warstw + filtr user_token)."""
    zle = [
        _rel(p)
        for p in (APP / 'blueprints').glob('*.py')
        for mod, nazwa in _importy(p)
        if (mod == 'app' and nazwa == 'db') or mod.startswith('sqlalchemy')
    ]
    assert not zle, 'Blueprint importuje db/sqlalchemy — przenieś logikę do serwisu:\n' + '\n'.join(zle)


def test_float_w_serwisach_tylko_do_serializacji():
    """float() wolno tylko jako wartość wysyłana w JSON-ie, nigdy w obliczeniach."""
    zle = []
    for p in (APP / 'services').glob('*.py'):
        drzewo = _drzewo(p)
        dozwolone = set()
        for node in ast.walk(drzewo):
            if isinstance(node, ast.Dict):
                dozwolone.update(id(v) for v in node.values)
            elif isinstance(node, ast.Assign) and all(isinstance(t, ast.Subscript) for t in node.targets):
                dozwolone.add(id(node.value))
        for node in ast.walk(drzewo):
            if (isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                    and node.func.id == 'float' and id(node) not in dozwolone):
                zle.append(f'{_rel(p)}:{node.lineno}')
    assert not zle, 'float() poza serializacją — użyj Decimal(str(...)):\n' + '\n'.join(zle)


def test_zmiana_salda_pod_blokada():
    """Funkcja serwisu, która przypisuje .balance, musi wczytać konto przez zablokuj_konto()."""
    zle = []
    for p in (APP / 'services').glob('*.py'):
        if p.name == 'demo_service.py':  # buduje konto demo od zera, bez równoległych żądań
            continue
        for fn in ast.walk(_drzewo(p)):
            if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            wezly = list(ast.walk(fn))
            zmienia = any(
                isinstance(n, (ast.Assign, ast.AugAssign))
                and any(isinstance(t, ast.Attribute) and t.attr == 'balance'
                        for t in (n.targets if isinstance(n, ast.Assign) else [n.target]))
                for n in wezly
            )
            blokuje = any(isinstance(n, ast.Name) and n.id == 'zablokuj_konto' for n in wezly)
            if zmienia and not blokuje:
                zle.append(f'{_rel(p)}:{fn.lineno} {fn.name}()')
    assert not zle, 'Zmiana salda bez zablokuj_konto():\n' + '\n'.join(zle)


def test_kazda_trasa_z_id_ma_test_idor(app):
    """Każda trasa z <int:...> w ścieżce musi pojawić się w tests/test_authorization.py."""
    testy = (ROOT / 'tests' / 'test_authorization.py').read_text(encoding='utf-8')
    brak = []
    for rule in app.url_map.iter_rules():
        if '<int:' not in rule.rule:
            continue
        wzor = ''
        for kawalek in re.split(r'(<[^>]+>)', rule.rule):
            if kawalek.startswith('<int:'):
                wzor += r'(\{[^}]+\}|\d+)'
            elif kawalek.startswith('<'):
                wzor += r'(\{[^}]+\}|[^/\'"{}]+)'
            else:  # stały segment albo {zmienna} z parametryzacji testu
                wzor += '/'.join(f'({re.escape(s)}|\\{{[^}}]+\\}})' if s else ''
                                 for s in kawalek.split('/'))
        if not re.search(wzor + r'[\'"/?]', testy):
            brak.append(rule.rule)
    assert not brak, 'Trasa z ID bez testu IDOR w test_authorization.py:\n' + '\n'.join(sorted(brak))
