"""Paragony (wersja alfa): przełącznik na koncie użytkownika.

Sam odczyt paragonu dzieje się w przeglądarce (25_paragon.js) — serwer nie dostaje
zdjęcia ani tekstu z OCR, tylko gotowe podziały transakcji przy jej zapisie.
"""
import logging
from datetime import datetime, timezone

from flask import current_app

from app import db
from app.models import User

logger = logging.getLogger(__name__)


def _uzytkownik(user_token: str) -> User:
    user = db.session.query(User).filter_by(token=user_token).first()
    if user is None:
        raise ValueError("Nie znaleziono użytkownika.")
    return user


def alfa_wlaczona(user_token: str) -> bool:
    return _uzytkownik(user_token).receipts_alpha_at is not None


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
