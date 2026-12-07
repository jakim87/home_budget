"""Paragony (wersja alfa). Stan przełącznika idzie do frontu w /api/init (`receipts_alpha`)."""
import json

from flask import Blueprint, jsonify, request
from flask_login import current_user, login_required

from app import limiter
from app.services import receipt_service

receipts_bp = Blueprint('receipts', __name__, url_prefix='/api/receipts')


@receipts_bp.route('/alpha', methods=['PUT'])
@login_required
def ustaw_alfe():
    wlaczona = (request.get_json(silent=True) or {}).get('enabled')
    if not isinstance(wlaczona, bool):
        return jsonify({'error': "Pole 'enabled' musi mieć wartość true albo false."}), 400
    try:
        receipt_service.ustaw_alfe(current_user.token, wlaczona)
    except PermissionError as err:
        return jsonify({'error': str(err)}), 403
    return jsonify({'enabled': wlaczona}), 200


@receipts_bp.route('/categories', methods=['GET'])
@login_required
def pamiec_kategorii():
    try:
        return jsonify({'items': receipt_service.pamiec_kategorii(current_user.token)}), 200
    except PermissionError as err:
        return jsonify({'error': str(err)}), 403


@receipts_bp.route('/categories', methods=['PUT'])
@login_required
def zapamietaj_kategorie():
    """{"items": [{"name": "MLEKO 1L", "category_id": 5}, ...]}; category_id null = zapomnij."""
    items = (request.get_json(silent=True) or {}).get('items')
    poprawne = isinstance(items, list) and len(items) <= 200 and all(
        isinstance(i, dict) and isinstance(i.get('name'), str)
        and (i.get('category_id') is None or (isinstance(i['category_id'], int) and not isinstance(i['category_id'], bool)))
        for i in items
    )
    if not poprawne:
        return jsonify({'error': "Pole 'items' musi być listą (do 200) par name/category_id."}), 400
    try:
        ile = receipt_service.zapamietaj_kategorie(current_user.token, [(i['name'], i.get('category_id')) for i in items])
    except PermissionError as err:
        return jsonify({'error': str(err)}), 403
    except ValueError as err:
        return jsonify({'error': str(err)}), 400
    return jsonify({'saved': ile}), 200


@receipts_bp.route('/samples', methods=['POST'])
@login_required
@limiter.limit("20 per hour")
def wyslij_probke():
    """multipart: `image` (JPEG z zamalowanymi liniami wrażliwymi) + `opis` (JSON)."""
    zdjecie = request.files.get('image')
    try:
        opis = json.loads(request.form.get('opis', ''))
    except ValueError:
        opis = None
    if zdjecie is None or opis is None:
        return jsonify({'error': "Brak zdjęcia albo opisu próbki."}), 400
    try:
        nazwa = receipt_service.zapisz_probke(current_user.token, zdjecie.read(), opis)
    except PermissionError as err:
        return jsonify({'error': str(err)}), 403
    except ValueError as err:
        return jsonify({'error': str(err)}), 400
    return jsonify({'id': nazwa}), 201


@receipts_bp.route('/samples', methods=['DELETE'])
@login_required
def usun_probki():
    return jsonify({'deleted': receipt_service.usun_probki(current_user.token)}), 200
