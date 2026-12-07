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
