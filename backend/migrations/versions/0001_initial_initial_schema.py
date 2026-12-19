"""initial schema

Revision ID: 0001_initial
Revises: 
Create Date: 2026-12-19 08:32:13.574463

"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = '0001_initial'
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table('chain_events',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('chain_id', sa.Integer(), nullable=False),
    sa.Column('contract_address', sa.String(length=42), nullable=False),
    sa.Column('tx_hash', sa.String(length=66), nullable=False),
    sa.Column('log_index', sa.Integer(), nullable=False),
    sa.Column('block_number', sa.BigInteger(), nullable=False),
    sa.Column('block_hash', sa.String(length=66), nullable=True),
    sa.Column('event_name', sa.String(length=80), nullable=False),
    sa.Column('election_chain_id', sa.String(length=66), nullable=True),
    sa.Column('ballot_chain_id', sa.String(length=66), nullable=True),
    sa.Column('list_chain_id', sa.String(length=66), nullable=True),
    sa.Column('args', sa.JSON(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('chain_id', 'tx_hash', 'log_index', name='uq_chain_events_log')
    )
    op.create_index('ix_chain_events_election_block', 'chain_events', ['election_chain_id', 'block_number'], unique=False)
    op.create_index('ix_chain_events_name', 'chain_events', ['event_name'], unique=False)
    op.create_index(op.f('ix_chain_events_tx_hash'), 'chain_events', ['tx_hash'], unique=False)
    op.create_table('jurisdictions',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('code', sa.String(length=40), nullable=False),
    sa.Column('name', sa.String(length=120), nullable=False),
    sa.Column('level', sa.String(length=20), nullable=False),
    sa.Column('chain_jurisdiction_id', sa.String(length=66), nullable=False),
    sa.Column('parent_code', sa.String(length=40), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint("level IN ('NACIONAL','DEPARTAMENTAL','CAPITULO')", name='ck_jurisdictions_level'),
    sa.ForeignKeyConstraint(['parent_code'], ['jurisdictions.code'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('chain_jurisdiction_id')
    )
    op.create_index(op.f('ix_jurisdictions_code'), 'jurisdictions', ['code'], unique=True)
    op.create_table('users',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('email', sa.String(length=255), nullable=False),
    sa.Column('password_hash', sa.String(length=255), nullable=False),
    sa.Column('role', sa.String(length=32), nullable=False),
    sa.Column('status', sa.String(length=20), nullable=False),
    sa.Column('full_name', sa.String(length=160), nullable=True),
    sa.Column('last_login_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint("role IN ('ADMIN_ELECTORAL','VOTANTE','PERSONERO')", name='ck_users_role'),
    sa.CheckConstraint("status IN ('ACTIVO','INACTIVO')", name='ck_users_status'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_users_email'), 'users', ['email'], unique=True)
    op.create_table('colegiados',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('user_id', sa.String(length=36), nullable=False),
    sa.Column('full_name', sa.String(length=160), nullable=False),
    sa.Column('fictional_dni', sa.String(length=8), nullable=False),
    sa.Column('cip_code', sa.String(length=32), nullable=False),
    sa.Column('department_code', sa.String(length=40), nullable=False),
    sa.Column('chapter_code', sa.String(length=40), nullable=False),
    sa.Column('status', sa.String(length=20), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint("status IN ('ACTIVO','INACTIVO')", name='ck_colegiados_status'),
    sa.ForeignKeyConstraint(['chapter_code'], ['jurisdictions.code'], ),
    sa.ForeignKeyConstraint(['department_code'], ['jurisdictions.code'], ),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('cip_code'),
    sa.UniqueConstraint('fictional_dni')
    )
    op.create_index(op.f('ix_colegiados_user_id'), 'colegiados', ['user_id'], unique=True)
    op.create_table('elections',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('name', sa.String(length=200), nullable=False),
    sa.Column('description', sa.Text(), nullable=True),
    sa.Column('start_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('end_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('chain_election_id', sa.String(length=66), nullable=False),
    sa.Column('chain_id', sa.Integer(), nullable=True),
    sa.Column('contract_address', sa.String(length=42), nullable=True),
    sa.Column('chain_registered', sa.Boolean(), nullable=False),
    sa.Column('chain_registered_tx_hash', sa.String(length=66), nullable=True),
    sa.Column('chain_registered_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('chain_status', sa.String(length=20), nullable=True),
    sa.Column('chain_status_synced_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_by', sa.String(length=36), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('chain_election_id')
    )
    op.create_table('wallet_addresses',
    sa.Column('address', sa.String(length=42), nullable=False),
    sa.Column('first_user_id', sa.String(length=36), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['first_user_id'], ['users.id'], ),
    sa.PrimaryKeyConstraint('address')
    )
    op.create_index(op.f('ix_wallet_addresses_first_user_id'), 'wallet_addresses', ['first_user_id'], unique=False)
    op.create_table('wallet_challenges',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('user_id', sa.String(length=36), nullable=False),
    sa.Column('address', sa.String(length=42), nullable=False),
    sa.Column('nonce', sa.String(length=64), nullable=False),
    sa.Column('message', sa.Text(), nullable=False),
    sa.Column('status', sa.String(length=20), nullable=False),
    sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('used_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('nonce')
    )
    op.create_index(op.f('ix_wallet_challenges_user_id'), 'wallet_challenges', ['user_id'], unique=False)
    op.create_index('ix_wallet_challenges_user_status', 'wallet_challenges', ['user_id', 'status'], unique=False)
    op.create_table('wallet_links',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('user_id', sa.String(length=36), nullable=False),
    sa.Column('address', sa.String(length=42), nullable=False),
    sa.Column('status', sa.String(length=20), nullable=False),
    sa.Column('linked_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('ended_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('ended_reason', sa.String(length=80), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_wallet_links_address'), 'wallet_links', ['address'], unique=False)
    op.create_index(op.f('ix_wallet_links_user_id'), 'wallet_links', ['user_id'], unique=False)
    op.create_index('ix_wallet_links_user_status', 'wallet_links', ['user_id', 'status'], unique=False)
    op.create_index('uq_wallet_links_active_address', 'wallet_links', ['address'], unique=True, postgresql_where=sa.text("status = 'ACTIVA'"), sqlite_where=sa.text("status = 'ACTIVA'"))
    op.create_index('uq_wallet_links_active_user', 'wallet_links', ['user_id'], unique=True, postgresql_where=sa.text("status = 'ACTIVA'"), sqlite_where=sa.text("status = 'ACTIVA'"))
    op.create_table('audit_logs',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('actor_user_id', sa.String(length=36), nullable=True),
    sa.Column('actor_role', sa.String(length=32), nullable=True),
    sa.Column('action', sa.String(length=64), nullable=False),
    sa.Column('entity_type', sa.String(length=48), nullable=False),
    sa.Column('entity_id', sa.String(length=66), nullable=True),
    sa.Column('election_id', sa.String(length=36), nullable=True),
    sa.Column('details', sa.JSON(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['actor_user_id'], ['users.id'], ),
    sa.ForeignKeyConstraint(['election_id'], ['elections.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_audit_logs_action'), 'audit_logs', ['action'], unique=False)
    op.create_index('ix_audit_logs_created_at', 'audit_logs', ['created_at'], unique=False)
    op.create_index('ix_audit_logs_election_action', 'audit_logs', ['election_id', 'action'], unique=False)
    op.create_index(op.f('ix_audit_logs_election_id'), 'audit_logs', ['election_id'], unique=False)
    op.create_table('ballots',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('election_id', sa.String(length=36), nullable=False),
    sa.Column('title', sa.String(length=160), nullable=False),
    sa.Column('description', sa.Text(), nullable=True),
    sa.Column('scope', sa.String(length=20), nullable=False),
    sa.Column('position', sa.Integer(), nullable=False),
    sa.Column('jurisdiction_code', sa.String(length=40), nullable=True),
    sa.Column('jurisdiction_chain_id', sa.String(length=66), nullable=False),
    sa.Column('chain_ballot_id', sa.String(length=66), nullable=False),
    sa.Column('chain_registered', sa.Boolean(), nullable=False),
    sa.Column('chain_registered_tx_hash', sa.String(length=66), nullable=True),
    sa.Column('chain_registered_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['election_id'], ['elections.id'], ),
    sa.ForeignKeyConstraint(['jurisdiction_code'], ['jurisdictions.code'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('chain_ballot_id')
    )
    op.create_index(op.f('ix_ballots_election_id'), 'ballots', ['election_id'], unique=False)
    op.create_table('chain_index_state',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('election_id', sa.String(length=36), nullable=False),
    sa.Column('last_indexed_block', sa.BigInteger(), nullable=True),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['election_id'], ['elections.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('election_id')
    )
    op.create_table('chain_operations',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('election_id', sa.String(length=36), nullable=False),
    sa.Column('operation_type', sa.String(length=40), nullable=False),
    sa.Column('target_type', sa.String(length=32), nullable=True),
    sa.Column('target_id', sa.String(length=66), nullable=True),
    sa.Column('idempotency_key', sa.String(length=120), nullable=False),
    sa.Column('request_hash', sa.String(length=64), nullable=False),
    sa.Column('payload', sa.JSON(), nullable=False),
    sa.Column('status', sa.String(length=20), nullable=False),
    sa.Column('tx_hash', sa.String(length=66), nullable=True),
    sa.Column('chain_id', sa.Integer(), nullable=False),
    sa.Column('contract_address', sa.String(length=42), nullable=False),
    sa.Column('call_function', sa.String(length=64), nullable=True),
    sa.Column('call_args', sa.JSON(), nullable=False),
    sa.Column('call_data', sa.Text(), nullable=True),
    sa.Column('tx_from', sa.String(length=42), nullable=True),
    sa.Column('block_number', sa.BigInteger(), nullable=True),
    sa.Column('block_hash', sa.String(length=66), nullable=True),
    sa.Column('log_index', sa.Integer(), nullable=True),
    sa.Column('event_name', sa.String(length=80), nullable=True),
    sa.Column('confirmations', sa.Integer(), nullable=False),
    sa.Column('required_confirmations', sa.Integer(), nullable=False),
    sa.Column('attempts', sa.Integer(), nullable=False),
    sa.Column('max_attempts', sa.Integer(), nullable=False),
    sa.Column('next_retry_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('last_error_code', sa.String(length=64), nullable=True),
    sa.Column('last_error', sa.Text(), nullable=True),
    sa.Column('failure_code', sa.String(length=64), nullable=True),
    sa.Column('created_by', sa.String(length=36), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('submitted_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('verified_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('confirmed_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('failed_at', sa.DateTime(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['election_id'], ['elections.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('election_id', 'idempotency_key', name='uq_chain_operations_idem'),
    sa.UniqueConstraint('tx_hash', name='uq_chain_operations_tx_hash')
    )
    op.create_index(op.f('ix_chain_operations_election_id'), 'chain_operations', ['election_id'], unique=False)
    op.create_index('ix_chain_operations_election_status', 'chain_operations', ['election_id', 'status'], unique=False)
    op.create_index('ix_chain_operations_status_retry', 'chain_operations', ['status', 'next_retry_at'], unique=False)
    op.create_table('roll_entries',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('election_id', sa.String(length=36), nullable=False),
    sa.Column('participant_id', sa.String(length=36), nullable=False),
    sa.Column('chain_registered', sa.Boolean(), nullable=False),
    sa.Column('chain_registered_tx_hash', sa.String(length=66), nullable=True),
    sa.Column('chain_registered_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('credential_status', sa.String(length=32), nullable=False),
    sa.Column('credential_token_id', sa.String(length=78), nullable=True),
    sa.Column('credential_wallet', sa.String(length=42), nullable=True),
    sa.Column('credential_tx_hash', sa.String(length=66), nullable=True),
    sa.Column('credential_issued_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('credential_revoked_tx_hash', sa.String(length=66), nullable=True),
    sa.Column('credential_revoked_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_by', sa.String(length=36), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['election_id'], ['elections.id'], ),
    sa.ForeignKeyConstraint(['participant_id'], ['colegiados.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('election_id', 'participant_id', name='uq_roll_election_participant')
    )
    op.create_index(op.f('ix_roll_entries_election_id'), 'roll_entries', ['election_id'], unique=False)
    op.create_index(op.f('ix_roll_entries_participant_id'), 'roll_entries', ['participant_id'], unique=False)
    op.create_table('eligibilities',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('roll_entry_id', sa.String(length=36), nullable=False),
    sa.Column('election_id', sa.String(length=36), nullable=False),
    sa.Column('ballot_id', sa.String(length=36), nullable=False),
    sa.Column('jurisdiction_chain_id', sa.String(length=66), nullable=False),
    sa.Column('status', sa.String(length=20), nullable=False),
    sa.Column('enabled_tx_hash', sa.String(length=66), nullable=True),
    sa.Column('enabled_wallet', sa.String(length=42), nullable=True),
    sa.Column('enabled_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['ballot_id'], ['ballots.id'], ),
    sa.ForeignKeyConstraint(['election_id'], ['elections.id'], ),
    sa.ForeignKeyConstraint(['roll_entry_id'], ['roll_entries.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('roll_entry_id', 'ballot_id', name='uq_eligibility_entry_ballot')
    )
    op.create_index(op.f('ix_eligibilities_ballot_id'), 'eligibilities', ['ballot_id'], unique=False)
    op.create_index(op.f('ix_eligibilities_election_id'), 'eligibilities', ['election_id'], unique=False)
    op.create_index(op.f('ix_eligibilities_roll_entry_id'), 'eligibilities', ['roll_entry_id'], unique=False)
    op.create_table('lists',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('election_id', sa.String(length=36), nullable=False),
    sa.Column('ballot_id', sa.String(length=36), nullable=False),
    sa.Column('name', sa.String(length=160), nullable=False),
    sa.Column('number', sa.Integer(), nullable=False),
    sa.Column('jurisdiction_code', sa.String(length=40), nullable=True),
    sa.Column('jurisdiction_chain_id', sa.String(length=66), nullable=False),
    sa.Column('color', sa.String(length=20), nullable=True),
    sa.Column('chain_list_id', sa.String(length=66), nullable=False),
    sa.Column('chain_registered', sa.Boolean(), nullable=False),
    sa.Column('chain_registered_tx_hash', sa.String(length=66), nullable=True),
    sa.Column('chain_registered_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['ballot_id'], ['ballots.id'], ),
    sa.ForeignKeyConstraint(['election_id'], ['elections.id'], ),
    sa.ForeignKeyConstraint(['jurisdiction_code'], ['jurisdictions.code'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('chain_list_id')
    )
    op.create_index(op.f('ix_lists_ballot_id'), 'lists', ['ballot_id'], unique=False)
    op.create_index(op.f('ix_lists_election_id'), 'lists', ['election_id'], unique=False)
    op.create_table('candidates',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('list_id', sa.String(length=36), nullable=False),
    sa.Column('full_name', sa.String(length=160), nullable=False),
    sa.Column('position', sa.Integer(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['list_id'], ['lists.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_candidates_list_id'), 'candidates', ['list_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_candidates_list_id'), table_name='candidates')
    op.drop_table('candidates')
    op.drop_index(op.f('ix_lists_election_id'), table_name='lists')
    op.drop_index(op.f('ix_lists_ballot_id'), table_name='lists')
    op.drop_table('lists')
    op.drop_index(op.f('ix_eligibilities_roll_entry_id'), table_name='eligibilities')
    op.drop_index(op.f('ix_eligibilities_election_id'), table_name='eligibilities')
    op.drop_index(op.f('ix_eligibilities_ballot_id'), table_name='eligibilities')
    op.drop_table('eligibilities')
    op.drop_index(op.f('ix_roll_entries_participant_id'), table_name='roll_entries')
    op.drop_index(op.f('ix_roll_entries_election_id'), table_name='roll_entries')
    op.drop_table('roll_entries')
    op.drop_index('ix_chain_operations_status_retry', table_name='chain_operations')
    op.drop_index('ix_chain_operations_election_status', table_name='chain_operations')
    op.drop_index(op.f('ix_chain_operations_election_id'), table_name='chain_operations')
    op.drop_table('chain_operations')
    op.drop_table('chain_index_state')
    op.drop_index(op.f('ix_ballots_election_id'), table_name='ballots')
    op.drop_table('ballots')
    op.drop_index(op.f('ix_audit_logs_election_id'), table_name='audit_logs')
    op.drop_index('ix_audit_logs_election_action', table_name='audit_logs')
    op.drop_index('ix_audit_logs_created_at', table_name='audit_logs')
    op.drop_index(op.f('ix_audit_logs_action'), table_name='audit_logs')
    op.drop_table('audit_logs')
    op.drop_index('uq_wallet_links_active_user', table_name='wallet_links', postgresql_where=sa.text("status = 'ACTIVA'"), sqlite_where=sa.text("status = 'ACTIVA'"))
    op.drop_index('uq_wallet_links_active_address', table_name='wallet_links', postgresql_where=sa.text("status = 'ACTIVA'"), sqlite_where=sa.text("status = 'ACTIVA'"))
    op.drop_index('ix_wallet_links_user_status', table_name='wallet_links')
    op.drop_index(op.f('ix_wallet_links_user_id'), table_name='wallet_links')
    op.drop_index(op.f('ix_wallet_links_address'), table_name='wallet_links')
    op.drop_table('wallet_links')
    op.drop_index('ix_wallet_challenges_user_status', table_name='wallet_challenges')
    op.drop_index(op.f('ix_wallet_challenges_user_id'), table_name='wallet_challenges')
    op.drop_table('wallet_challenges')
    op.drop_index(op.f('ix_wallet_addresses_first_user_id'), table_name='wallet_addresses')
    op.drop_table('wallet_addresses')
    op.drop_table('elections')
    op.drop_index(op.f('ix_colegiados_user_id'), table_name='colegiados')
    op.drop_table('colegiados')
    op.drop_index(op.f('ix_users_email'), table_name='users')
    op.drop_table('users')
    op.drop_index(op.f('ix_jurisdictions_code'), table_name='jurisdictions')
    op.drop_table('jurisdictions')
    op.drop_index(op.f('ix_chain_events_tx_hash'), table_name='chain_events')
    op.drop_index('ix_chain_events_name', table_name='chain_events')
    op.drop_index('ix_chain_events_election_block', table_name='chain_events')
    op.drop_table('chain_events')
