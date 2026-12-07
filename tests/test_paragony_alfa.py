"""Paragony (alfa): przełącznik na koncie. Sam odczyt jest w przeglądarce (tests/js/paragon.test.js)."""
from werkzeug.security import generate_password_hash

from app import db
from app.models import User
from tests.conftest import login_as


def _init(client):
    return client.get('/api/init').get_json()['receipts_alpha']


def test_alfa_domyslnie_wylaczona(logged_in_client):
    assert _init(logged_in_client) is False


def test_wlaczenie_i_wylaczenie(logged_in_client, test_user_id):
    r = logged_in_client.put('/api/receipts/alpha', json={'enabled': True})
    assert r.status_code == 200
    assert _init(logged_in_client) is True
    kiedy = db.session.get(User, test_user_id).receipts_alpha_at
    assert kiedy is not None

    # Ponowne włączenie nie przesuwa momentu zgody.
    logged_in_client.put('/api/receipts/alpha', json={'enabled': True})
    assert db.session.get(User, test_user_id).receipts_alpha_at == kiedy

    assert logged_in_client.put('/api/receipts/alpha', json={'enabled': False}).status_code == 200
    assert _init(logged_in_client) is False
    assert db.session.get(User, test_user_id).receipts_alpha_at is None


def test_zle_dane_400(logged_in_client, test_user_id):
    for zle in [{}, {'enabled': 'tak'}, {'enabled': 1}, None]:
        assert logged_in_client.put('/api/receipts/alpha', json=zle).status_code == 400
    assert db.session.get(User, test_user_id).receipts_alpha_at is None


def test_wymaga_logowania(client):
    assert client.put('/api/receipts/alpha', json={'enabled': True}).status_code == 401


def test_wlacza_tylko_wlasne_konto(logged_in_client, test_user_id, other_user):
    logged_in_client.put('/api/receipts/alpha', json={'enabled': True})
    assert db.session.get(User, other_user.id).receipts_alpha_at is None


def test_konto_demo_nie_wlacza_alfy(app, client):
    app.config['DEMO_USERNAME'] = 'demo'
    db.session.add(User(username='demo', email='demo@test.com', password_hash=generate_password_hash('password')))
    db.session.commit()
    login_as(client, 'demo')
    assert client.put('/api/receipts/alpha', json={'enabled': True}).status_code == 403
    assert db.session.query(User).filter_by(username='demo').one().receipts_alpha_at is None


# --- Pamięć kategorii pozycji ---

import io  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402
import time  # noqa: E402
from datetime import date  # noqa: E402

import pytest  # noqa: E402

from app.models import Category, ReceiptItemCategory  # noqa: E402
from app.services import receipt_service  # noqa: E402


def _kategoria(nazwa, user_token=None, typ='expense'):
    k = Category(name=nazwa, type=typ, user_token=user_token)
    db.session.add(k)
    db.session.commit()
    return k


@pytest.fixture
def alfa(logged_in_client):
    logged_in_client.put('/api/receipts/alpha', json={'enabled': True})
    return logged_in_client


def test_pamiec_zapis_odczyt_i_zapomnienie(alfa, test_user_token):
    jedzenie = _kategoria('Jedzenie', test_user_token)
    chemia = _kategoria('Chemia', test_user_token)
    r = alfa.put('/api/receipts/categories', json={'items': [
        {'name': '  MLEKO   UHT 1L ', 'category_id': jedzenie.id},
        {'name': 'Papier', 'category_id': chemia.id},
    ]})
    assert r.status_code == 200 and r.get_json()['saved'] == 2
    assert alfa.get('/api/receipts/categories').get_json()['items'] == {'mleko uht 1l': 'Jedzenie', 'papier': 'Chemia'}

    # Ta sama pozycja z inną kategorią nadpisuje wpis, a null go kasuje.
    alfa.put('/api/receipts/categories', json={'items': [{'name': 'mleko uht 1l', 'category_id': chemia.id},
                                                         {'name': 'PAPIER', 'category_id': None}]})
    assert db.session.query(ReceiptItemCategory).count() == 1
    assert alfa.get('/api/receipts/categories').get_json()['items'] == {'mleko uht 1l': 'Chemia'}


def test_pamiec_pomija_usunieta_kategorie(alfa, test_user_token):
    k = _kategoria('Stara', test_user_token)
    alfa.put('/api/receipts/categories', json={'items': [{'name': 'chleb', 'category_id': k.id}]})
    k.is_active = False
    db.session.commit()
    assert alfa.get('/api/receipts/categories').get_json()['items'] == {}


def test_pamiec_odrzuca_obca_kategorie_i_przelew(alfa, test_user_token, other_user):
    obca = _kategoria('Cudza', other_user.token)
    przelew = _kategoria('Przelew', test_user_token, typ='transfer')
    moja = _kategoria('Moja', test_user_token)
    for zla in (obca.id, przelew.id, 999999):
        r = alfa.put('/api/receipts/categories', json={'items': [{'name': 'a', 'category_id': moja.id},
                                                                 {'name': 'b', 'category_id': zla}]})
        assert r.status_code == 400
    assert db.session.query(ReceiptItemCategory).count() == 0  # całe żądanie odrzucone


def test_pamiec_zle_dane_400(alfa):
    for zle in [{}, {'items': 'x'}, {'items': [{'name': 1}]}, {'items': [{'name': 'a', 'category_id': '5'}]},
                {'items': [{'name': 'a', 'category_id': True}]}, {'items': [{'name': 'a'}] * 201}]:
        assert alfa.put('/api/receipts/categories', json=zle).status_code == 400


def test_pamiec_tylko_z_wlaczona_alfa(logged_in_client, test_user_token):
    k = _kategoria('Jedzenie', test_user_token)
    assert logged_in_client.get('/api/receipts/categories').status_code == 403
    r = logged_in_client.put('/api/receipts/categories', json={'items': [{'name': 'a', 'category_id': k.id}]})
    assert r.status_code == 403
    assert db.session.query(ReceiptItemCategory).count() == 0


def test_pamiec_jest_osobna_dla_uzytkownika(alfa, test_user_token, other_user):
    k = _kategoria('Jedzenie', test_user_token)
    alfa.put('/api/receipts/categories', json={'items': [{'name': 'chleb', 'category_id': k.id}]})
    other_user.receipts_alpha_at = db.func.now()
    db.session.commit()
    login_as(alfa, 'intruz')
    assert alfa.get('/api/receipts/categories').get_json()['items'] == {}


# --- Próbki do nauki ---

JPEG = b'\xff\xd8\xff\xe0' + b'0' * 100


@pytest.fixture
def probki(app, alfa, tmp_path, monkeypatch):
    app.config['RECEIPT_SAMPLES_DIR'] = str(tmp_path)
    monkeypatch.setattr(receipt_service, 'PROBKI_OD', date(2000, 1, 1))
    return alfa


def _wyslij(client, zdjecie=JPEG, opis=None):
    opis = opis if opis is not None else {'pozycje': [{'nazwa': 'Mleko', 'kwota': 6.98, 'kategoria': 'x'}],
                                          'suma': 6.98, 'tekst': 'MLEKO 6,98 C', 'nip': '123'}
    return client.post('/api/receipts/samples', content_type='multipart/form-data',
                       data={'image': (io.BytesIO(zdjecie), 'p.jpg'), 'opis': json.dumps(opis)})


def test_probka_zapisana_na_dysku_tylko_ze_znanymi_polami(probki, tmp_path, test_user_token):
    assert _wyslij(probki).status_code == 201
    katalog = tmp_path / test_user_token
    [jpg] = katalog.glob('*.jpg')
    assert jpg.read_bytes() == JPEG
    assert json.loads(jpg.with_suffix('.json').read_text(encoding='utf-8')) == {
        'pozycje': [{'nazwa': 'Mleko', 'kwota': 6.98}], 'suma': 6.98, 'tekst': 'MLEKO 6,98 C'}


def test_probka_odrzuca_nie_jpeg_i_zly_opis(probki, tmp_path):
    assert _wyslij(probki, zdjecie=b'GIF89a').status_code == 400
    assert _wyslij(probki, opis=['x']).status_code == 400
    assert _wyslij(probki, opis={'pozycje': [{'nazwa': 'a', 'kwota': 'dużo'}]}).status_code == 400
    assert probki.post('/api/receipts/samples', data={}).status_code == 400
    assert not list(tmp_path.glob('*/*'))


def test_probka_przed_data_z_polityki_403(app, alfa, tmp_path, monkeypatch):
    app.config['RECEIPT_SAMPLES_DIR'] = str(tmp_path)
    monkeypatch.setattr(receipt_service, 'PROBKI_OD', date(2999, 1, 1))
    assert _wyslij(alfa).status_code == 403
    assert alfa.get('/api/init').get_json()['receipts_samples'] is False
    assert not list(tmp_path.glob('*/*'))


def test_probka_wymaga_alfy(app, logged_in_client, tmp_path, monkeypatch):
    app.config['RECEIPT_SAMPLES_DIR'] = str(tmp_path)
    monkeypatch.setattr(receipt_service, 'PROBKI_OD', date(2000, 1, 1))
    assert _wyslij(logged_in_client).status_code == 403


def test_usuniecie_wlasnych_probek(probki, tmp_path, test_user_token, other_user):
    _wyslij(probki)
    _wyslij(probki)
    cudza = tmp_path / other_user.token
    cudza.mkdir()
    (cudza / 'x.jpg').write_bytes(JPEG)
    r = probki.delete('/api/receipts/samples')
    assert r.status_code == 200 and r.get_json()['deleted'] == 2
    assert not (tmp_path / test_user_token).exists()
    assert (cudza / 'x.jpg').exists()


def test_stare_probki_kasowane_po_30_dniach(probki, tmp_path, test_user_token):
    _wyslij(probki)
    _wyslij(probki)
    stara, nowa = sorted((tmp_path / test_user_token).glob('*.jpg'))
    miesiac_temu = time.time() - 31 * 86400
    for plik in (stara, stara.with_suffix('.json')):
        os.utime(plik, (miesiac_temu, miesiac_temu))
    assert receipt_service.usun_stare_probki() == 1
    assert not stara.exists() and nowa.exists()


def test_data_probek_zgodna_z_dziennikiem_zmian():
    from app.services.legal_notice_service import ZMIANY_DOKUMENTOW
    assert any(z['od'] == receipt_service.PROBKI_OD and any('próbk' in p for p in z['punkty'])
               for z in ZMIANY_DOKUMENTOW)
