"""Paragony (wersja alfa). Stan przełącznika idzie do frontu w /api/init (`receipts_alpha`)."""
from flask import Blueprint, jsonify, request
from flask_login import current_user, login_required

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
