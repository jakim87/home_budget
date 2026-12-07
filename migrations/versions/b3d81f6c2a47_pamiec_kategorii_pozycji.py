"""paragony (alfa): pamięć kategorii pozycji (receipt_item_categories)

Revision ID: b3d81f6c2a47
Revises: a7c4e2f91d30
Create Date: 2026-12-07 15:10:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'b3d81f6c2a47'
down_revision = 'a7c4e2f91d30'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('receipt_item_categories',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('user_token', sa.String(length=36), nullable=False),
    sa.Column('name', sa.String(length=100), nullable=False),
    sa.Column('category_id', sa.Integer(), nullable=False),
    sa.Column('updated_at', sa.DateTime(), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['category_id'], ['categories.id'], ),
    sa.ForeignKeyConstraint(['user_token'], ['users.token'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('user_token', 'name', name='uq_receipt_item_categories_user_name')
    )
    with op.batch_alter_table('receipt_item_categories', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_receipt_item_categories_user_token'), ['user_token'], unique=False)


def downgrade():
    with op.batch_alter_table('receipt_item_categories', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_receipt_item_categories_user_token'))

    op.drop_table('receipt_item_categories')
