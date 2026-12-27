"""volume anomaly: VOLUME check type, VOLUME_ANOMALY category, ingested_batches.key_count

Revision ID: b3d8f1a6c2e4
Revises: 7c1e9a4d2b10
Create Date: 2026-12-26 18:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'b3d8f1a6c2e4'
down_revision: Union[str, Sequence[str], None] = '7c1e9a4d2b10'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CHECK_TYPES = ['SCHEMA', 'NOT_NULL', 'NULL_RATE', 'UNIQUE', 'FOREIGN_KEY', 'ACCEPTED_VALUES', 'RANGE', 'FRESHNESS',
               'ROW_COUNT']
CATEGORIES = ['SCHEMA_DRIFT', 'NULL_RATE_ANOMALY', 'DUPLICATE_KEYS', 'MISSING_BATCH', 'REFERENTIAL_INTEGRITY',
              'INVALID_VALUES', 'EMPTY_OUTPUT']


def _in(column: str, values: list[str]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def _swap(table: str, name: str, column: str, values: list[str]) -> None:
    # batch mode recreates the table on SQLite (which cannot ALTER a CHECK) and alters in place elsewhere
    with op.batch_alter_table(table, recreate="auto") as b:
        b.drop_constraint(name, type_="check")
        b.create_check_constraint(name, _in(column, values))


def upgrade() -> None:
    with op.batch_alter_table('ingested_batches') as b:
        b.add_column(sa.Column('key_count', sa.Integer(), nullable=True))
    _swap('quality_checks', 'ck_check_type_checktype', 'check_type', CHECK_TYPES + ['VOLUME'])
    _swap('incidents', 'ck_category_incidentcategory', 'category', CATEGORIES + ['VOLUME_ANOMALY'])


def downgrade() -> None:
    _swap('incidents', 'ck_category_incidentcategory', 'category', CATEGORIES)
    _swap('quality_checks', 'ck_check_type_checktype', 'check_type', CHECK_TYPES)
    with op.batch_alter_table('ingested_batches') as b:
        b.drop_column('key_count')
