"""ai gateway: decision ledger and response cache

Revision ID: 7c1e9a4d2b10
Revises: 2af9bcd544f1
Create Date: 2026-12-26 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

import orbit.models


revision: str = '7c1e9a4d2b10'
down_revision: Union[str, Sequence[str], None] = '2af9bcd544f1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('ai_decisions',
    sa.Column('id', sa.String(length=40), nullable=False),
    sa.Column('created_at', orbit.models.UTCDateTime(), nullable=False),
    sa.Column('purpose', sa.String(length=48), nullable=False),
    sa.Column('incident_id', sa.String(length=16), nullable=True),
    sa.Column('investigation_id', sa.String(length=40), nullable=True),
    sa.Column('actor', sa.String(length=64), nullable=False),
    sa.Column('outcome', sa.String(length=16), nullable=False),
    sa.Column('engine', sa.String(length=16), nullable=False),
    sa.Column('model_id', sa.String(length=48), nullable=True),
    sa.Column('model_name', sa.String(length=64), nullable=True),
    sa.Column('location', sa.String(length=16), nullable=True),
    sa.Column('steps', sa.JSON(), nullable=False),
    sa.Column('redactions', sa.JSON(), nullable=False),
    sa.Column('injection', sa.JSON(), nullable=False),
    sa.Column('input_tokens', sa.Integer(), nullable=False),
    sa.Column('output_tokens', sa.Integer(), nullable=False),
    sa.Column('cost_usd', sa.Float(), nullable=False),
    sa.Column('reference_cost_usd', sa.Float(), nullable=False),
    sa.Column('fingerprint', sa.String(length=64), nullable=True),
    sa.Column('policy_version', sa.Integer(), nullable=False),
    sa.Column('policy_sha256', sa.String(length=64), nullable=False),
    sa.Column('latency_ms', sa.Float(), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('ai_decisions', schema=None) as batch_op:
        batch_op.create_index('ix_ai_decisions_created', ['created_at'], unique=False)
        batch_op.create_index(batch_op.f('ix_ai_decisions_incident_id'), ['incident_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_ai_decisions_outcome'), ['outcome'], unique=False)
        batch_op.create_index(batch_op.f('ix_ai_decisions_fingerprint'), ['fingerprint'], unique=False)

    op.create_table('ai_response_cache',
    sa.Column('fingerprint', sa.String(length=64), nullable=False),
    sa.Column('model_name', sa.String(length=64), nullable=False),
    sa.Column('response', sa.Text(), nullable=False),
    sa.Column('output_tokens', sa.Integer(), nullable=False),
    sa.Column('created_at', orbit.models.UTCDateTime(), nullable=False),
    sa.Column('hits', sa.Integer(), nullable=False),
    sa.PrimaryKeyConstraint('fingerprint')
    )


def downgrade() -> None:
    op.drop_table('ai_response_cache')
    with op.batch_alter_table('ai_decisions', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_ai_decisions_fingerprint'))
        batch_op.drop_index(batch_op.f('ix_ai_decisions_outcome'))
        batch_op.drop_index(batch_op.f('ix_ai_decisions_incident_id'))
        batch_op.drop_index('ix_ai_decisions_created')
    op.drop_table('ai_decisions')
