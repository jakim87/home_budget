"""paragony w wersji alfa (users.receipts_alpha_at)

Revision ID: a7c4e2f91d30
Revises: e5a2c9d4b861
Create Date: 2026-12-07 13:40:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'a7c4e2f91d30'
down_revision = 'e5a2c9d4b861'
branch_labels = None
depends_on = None


def upgrade():
    # NULL = paragony (alfa) wyłączone; data = moment włączenia przez użytkownika.
    op.add_column('users', sa.Column('receipts_alpha_at', sa.DateTime(), nullable=True))


def downgrade():
    op.drop_column('users', 'receipts_alpha_at')
