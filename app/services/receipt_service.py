"""Paragony (wersja alfa): przełącznik na koncie, pamięć kategorii pozycji, próbki do nauki.

Sam odczyt paragonu dzieje się w przeglądarce (25_paragon.js) — serwer dostaje
gotowe podziały transakcji przy jej zapisie, pary „nazwa pozycji → kategoria”,
które użytkownik kazał zapamiętać, a zdjęcie wyłącznie jako próbkę do nauki,
wysłaną osobnym kliknięciem.
"""
import json
import logging
import re
import secrets
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from flask import current_app

from app import db
from app.models import Category, ReceiptItemCategory, User
from app.services import category_service

logger = logging.getLogger(__name__)


def _uzytkownik(user_token: str) -> User:
    user = db.session.query(User).filter_by(token=user_token).first()
    if user is None:
        raise ValueError("Nie znaleziono użytkownika.")
    return user


def alfa_wlaczona(user_token: str) -> bool:
    return _uzytkownik(user_token).receipts_alpha_at is not None


def _wymagaj_alfy(user_token: str) -> None:
    # Konto demo nie włączy alfy (ustaw_alfe), więc ten warunek zamyka mu też pamięć i próbki.
    if not alfa_wlaczona(user_token):
        raise PermissionError("Paragony (alfa) są wyłączone na tym koncie.")


def ustaw_alfe(user_token: str, wlaczona: bool) -> None:
    """Włącza (zapisuje moment zgody) albo wyłącza paragony w wersji alfa."""
    user = _uzytkownik(user_token)
    # Demo jest publiczne: zgoda jednego gościa „włączałaby” alfę wszystkim następnym.
    if user.username == current_app.config.get('DEMO_USERNAME'):
        raise PermissionError("Konto demo nie włącza wersji alfa.")
    try:
        if not wlaczona:
            user.receipts_alpha_at = None
        elif user.receipts_alpha_at is None:  # ponowne włączenie nie nadpisuje pierwszej zgody
            user.receipts_alpha_at = datetime.now(timezone.utc).replace(tzinfo=None)
        db.session.commit()
        logger.info("Paragony alfa %s (token=%s)", 'włączone' if wlaczona else 'wyłączone', user_token)
    except Exception:
        db.session.rollback()
        raise


# --- Pamięć kategorii pozycji ---

def klucz_pozycji(nazwa) -> str:
    """Nazwa pozycji do porównań: małe litery, pojedyncze spacje (tak samo jak w 25_paragon.js)."""
    return ' '.join(str(nazwa or '').split()).lower()[:100]


def pamiec_kategorii(user_token: str) -> dict:
    """{klucz pozycji: nazwa kategorii} — tylko kategorie nadal aktywne i widoczne."""
    _wymagaj_alfy(user_token)
    wiersze = (
        db.session.query(ReceiptItemCategory.name, Category.name)
        .join(Category, Category.id == ReceiptItemCategory.category_id)
        .filter(ReceiptItemCategory.user_token == user_token, Category.is_active.is_(True))
        .filter(category_service.visible_to(user_token))
    )
    return dict(wiersze)


def zapamietaj_kategorie(user_token: str, wpisy: list) -> int:
    """Zapisuje pary (nazwa pozycji, id kategorii); id None = zapomnij pozycję.

    Obca albo nieistniejąca kategoria unieważnia całe żądanie (ValueError), jak przy
    transakcjach. Zwraca liczbę zapisanych lub zapomnianych pozycji.
    """
    _wymagaj_alfy(user_token)
    try:
        zmienione = 0
        for nazwa, category_id in wpisy:
            klucz = klucz_pozycji(nazwa)
            if not klucz:
                continue
            wiersz = db.session.query(ReceiptItemCategory).filter_by(user_token=user_token, name=klucz).first()
            if category_id is None:
                if wiersz:
                    db.session.delete(wiersz)
                    zmienione += 1
                continue
            kategoria = category_service.find_owned(user_token, category_id)
            if kategoria is None or kategoria.type == 'transfer':
                raise ValueError("Nieprawidłowa kategoria pozycji.")
            if wiersz is None:
                wiersz = ReceiptItemCategory(user_token=user_token, name=klucz, category_id=kategoria.id)
                db.session.add(wiersz)
            wiersz.category_id = kategoria.id
            wiersz.updated_at = datetime.now(timezone.utc)
            db.session.flush()  # druga pozycja o tej samej nazwie w żądaniu znajdzie ten wiersz
            zmienione += 1
        db.session.commit()
        logger.info("Pamięć kategorii pozycji: %d zmian (token=%s)", zmienione, user_token)
        return zmienione
    except Exception:
        db.session.rollback()
        raise


# --- Próbki do nauki odczytu ---
# Zdjęcie (z zamalowanymi w przeglądarce liniami wrażliwymi) + poprawione pozycje, wysyłane
# tylko kliknięciem. Pliki leżą na dysku serwera, nie w bazie — nie trafiają do kopii
# zapasowych bazy i znikają po PROBKI_DNI (timer `flask receipt-samples-purge`).

# Polityka prywatności opisuje próbki od tego dnia (regulamin § 8: zmiana ogłoszona
# 7 dni wcześniej). Musi zgadzać się z `od` wpisu w ZMIANY_DOKUMENTOW.
PROBKI_OD = date(2026, 12, 14)
PROBKI_DNI = 30
PROBKA_MAX_BAJTOW = 3 * 1024 * 1024
_TOKEN = re.compile(r'[0-9a-f-]{36}')


def probki_dostepne(dzis: date | None = None) -> bool:
    return (dzis or date.today()) >= PROBKI_OD


def _katalog() -> Path:
    return Path(current_app.config['RECEIPT_SAMPLES_DIR'])


def _katalog_uzytkownika(user_token: str) -> Path:
    if not _TOKEN.fullmatch(user_token):  # token idzie do ścieżki — nic poza UUID
        raise ValueError("Nieprawidłowy identyfikator użytkownika.")
    return _katalog() / user_token


def _opis_probki(opis: dict) -> dict:
    """Z opisu od przeglądarki zostają tylko znane pola o ograniczonej długości."""
    if not isinstance(opis, dict) or not isinstance(opis.get('pozycje', []), list):
        raise ValueError("Nieprawidłowy opis próbki.")
    pozycje = []
    for p in opis.get('pozycje', [])[:200]:
        if not isinstance(p, dict) or not isinstance(p.get('kwota'), (int, float)):
            raise ValueError("Nieprawidłowa pozycja próbki.")
        pozycje.append({'nazwa': str(p.get('nazwa', ''))[:100], 'kwota': p['kwota']})
    suma = opis.get('suma')
    return {
        'pozycje': pozycje,
        'suma': suma if isinstance(suma, (int, float)) else None,
        'tekst': str(opis.get('tekst', ''))[:10000],
    }


def zapisz_probke(user_token: str, jpeg: bytes, opis: dict) -> str:
    """Zapisuje próbkę (JPEG + opis JSON) i zwraca jej identyfikator."""
    _wymagaj_alfy(user_token)
    if not probki_dostepne():
        raise PermissionError(f"Próbki do nauki będą dostępne od {PROBKI_OD:%d.%m.%Y}.")
    if not jpeg.startswith(b'\xff\xd8\xff') or len(jpeg) > PROBKA_MAX_BAJTOW:
        raise ValueError("Próbka musi być zdjęciem JPEG do 3 MB.")
    opis = _opis_probki(opis)
    usun_stare_probki()
    katalog = _katalog_uzytkownika(user_token)
    katalog.mkdir(parents=True, exist_ok=True)
    nazwa = f"{datetime.now(timezone.utc):%Y%m%d-%H%M%S}-{secrets.token_hex(4)}"
    (katalog / f"{nazwa}.jpg").write_bytes(jpeg)
    (katalog / f"{nazwa}.json").write_text(json.dumps(opis, ensure_ascii=False), encoding='utf-8')
    logger.info("Próbka paragonu zapisana: %s (token=%s)", nazwa, user_token)
    return nazwa


def _usun(pliki) -> int:
    ile = 0
    for plik in pliki:
        plik.unlink(missing_ok=True)
        ile += plik.suffix == '.jpg'
    return ile


def usun_probki(user_token: str) -> int:
    """Kasuje wszystkie próbki użytkownika (wycofanie zgody). Zwraca liczbę zdjęć."""
    katalog = _katalog_uzytkownika(user_token)
    if not katalog.is_dir():
        return 0
    ile = _usun(list(katalog.iterdir()))
    katalog.rmdir()
    logger.info("Próbki paragonów usunięte: %d (token=%s)", ile, user_token)
    return ile


def usun_stare_probki(teraz: datetime | None = None) -> int:
    """Kasuje próbki starsze niż PROBKI_DNI (po czasie zapisu pliku). Zwraca liczbę zdjęć."""
    granica = ((teraz or datetime.now(timezone.utc)) - timedelta(days=PROBKI_DNI)).timestamp()
    if not _katalog().is_dir():
        return 0
    ile = _usun([p for p in _katalog().glob('*/*') if p.stat().st_mtime < granica])
    for katalog in _katalog().iterdir():
        if katalog.is_dir() and not any(katalog.iterdir()):
            katalog.rmdir()
    return ile


def lista_probek() -> list:
    """Wszystkie zdjęcia próbek, od najstarszego (do komendy CLI)."""
    return sorted(_katalog().glob('*/*.jpg'), key=lambda p: p.name) if _katalog().is_dir() else []
