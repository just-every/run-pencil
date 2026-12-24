import { withoutDevRows } from './deployment-data-dev.mjs';
import { failure } from './deployment-data-errors.mjs';
// Every persisted column is reviewed here. A migration cannot silently add data
// to an archive: both new tables and new columns fail closed until classified.
const retained = {
  // Door decisions contain private product data. Pending authority and signed
  // Business bindings are inventoried but never travel to another installation.
  // Value-free denials of retired Business bearers. A restore must not let one back in.
  agent_door_access_revocations: 'issuer origin business installation_id token_id token_exp',
  agent_door_agents: 'id name specialist sponsor sponsor_name revoked window requests tombstone',
  // 0079 restores legacy Business principal provenance; saved authority still never travels.
  agent_door_approvals: 'id state saved approvals result version',
  agent_door_audit: 'sequence id at agent classes row evidence',
  agent_door_calls: 'agent key digest decision_id created_at state outcome expires_at',
  agent_door_events: 'sequence id uri event',
  // Installation authority (the installing agent's own grant): never archived, exported or restored.
  agent_door_installer_grants: 'id token_hash request_jti kid agent agent_name job scopes sponsor issued_at expires_at revoked_at revoked_by revoked_person',
  // 0078 repairs relay memberships/triggers; all Business feed custody stays excluded.
  agent_door_relay: 'sequence decision_id business',
  agent_door_retired_refs: 'digest marker',
  agent_door_reviews: 'id state saved marked_by marked_at version',
  // The owner's word on imports. It names no customer and travels, as in Base.
  agent_door_standing_approvals: 'id business installation owner native_owner surface rule classes granted_at granted_by_approval revoked_at revoked_by',
  agent_door_state: 'id envelope local_document local_revision local_paused decision_lock decision_until',
  agent_door_usage: 'decision_id at seed specialist agent classes',
  bs_assert: 'value',
  bs_audit: 'id actor action field changed_at',
  bs_logo: 'singleton sha256 type bytes',
  bs_overrides: 'field value actor changed_at',
  // Value-free retirement markers preserve roster erasure across restoration.
  bs_retired: 'digest invite erasure_id',
  bs_settings: 'singleton rev document applied_at stopped token owner_id',
  bs_team: 'email operator_id invite state business_id business_role',
  chat_form_links: 'id workspace_id flow_id platform settings_json updated_at',
  chat_action_targets: 'id action_id link_id operator_id platform user_id',
  chat_deliveries: 'id link_id response_id action_target_id kind due_date review_date idempotency_key state attempts available_at started_at reason updated_at',
  chat_attempts: 'id delivery_id ordinal outcome http_status reason created_at',
  chat_interactions: 'delivery_id action_id created_at',
  answer_alert_evaluations: 'response_id created_at',
  answer_alert_deliveries: 'id response_id rule_id rule_name operator_id status idempotency_key attempts first_attempt_at last_attempt_at available_at reason read_at created_at updated_at',
  answer_alert_attempts: 'id delivery_id ordinal event provider provider_code created_at',
  response_versions: 'response_id number answers_json context_json created_at',
  response_edit_links: 'hash response_id version expires_at used_claim created_at',
  google_oauth_states: 'hash operator_id workspace_id sealed expires_at',
  google_sheet_links: 'id workspace_id flow_id spreadsheet_id tab columns_json updated_at',
  google_sheet_rows: 'id link_id response_id generation state attempts available_at started_at reason updated_at',
  google_sheet_attempts: 'id row_id ordinal generation outcome http_status reason created_at',
  sms_consent_events: 'id contact_id mobile given wording source created_at actor_operator_id actor_kind',
  form_address_aliases: 'slug flow_id retired_at',
  confirmation_deliveries: 'id response_id recipient message_json status attempts first_attempt_at last_attempt_at available_at provider_id reason created_at updated_at',
  confirmation_attempts: 'id delivery_id ordinal event provider provider_code created_at',
  // Response webhooks hold identifiers, states and attempt outcomes only; the signing secret never travels (exclusions below).
  response_webhook_endpoints: 'id workspace_id flow_id url secret_version state disabled_reason disabled_at failure_streak failure_streak_started_at created_by_operator_id created_at updated_at',
  response_event_deliveries: 'id endpoint_id event_id event_type workspace_id flow_id revision_id response_id detail occurred_at status attempts first_attempt_at last_attempt_at available_at reason created_at updated_at',
  response_event_attempts: 'id delivery_id ordinal event http_status outcome_class reason created_at',

  search_unicode_map: 'code value ccc',
  search_unicode_composition: 'first second composed',
  response_search_values: 'id response_id answer_id value',
  response_search_input: 'id response_id answer_id value',
  form_retention: 'flow_id days legal_hold version change_id created_at updated_at',
  retention_notices: 'flow_id kind item_id policy_version notified_at delete_after',
  form_access_rules: 'id flow_id mode domains_json emails_json public_key created_at',
  access_challenges: 'id rule_id revision_id email code_hash attempts expires_at created_at delivery_state',
  session_access: 'session_id rule_id email subject',
  response_access: 'response_id flow_id email subject',
  workspace_codes: 'id workspace_id label normalized_label created_by_operator_id created_at',
  answer_code_assignments: 'id workspace_id answer_id code_id source actor_operator_id quote_id created_at',
  code_suggestion_decisions: 'quote_id workspace_id decision code_id actor_operator_id decided_at',
  revision_view_counters: 'revision_id source day count',
  revision_start_counters: 'revision_id source day count',
  session_traffic: 'session_id source day',
  response_traffic: 'response_id source day',
  traffic_tracking: 'id started_at',
  team_templates: 'id workspace_id name structure_json created_by created_at retired_at',
  // Explicit saves travel as private session history, with no live capability or delivery address.
  ended_form_reminders: 'id participant_id version requested_at expires_at withdrawn_at attempted_at delivery delivery_reason manager_scope ended_at reason',
  resume_reminders: 'id workspace_id flow_id revision_id participant_id kind save_id response_id attempt contact_version expires_at requested_at withdrawn_at version delivery reason sponsor_id operation due_at attempted_at token_hash retry_at manager_scope first_operation',
  respondent_saves: 'privacy_email_hash response_context_json session_id revision_id token_hash command_key delivery_id delivery_email delivery_state current_step_id answers_json participant_id response_id completion_step_id expires_at created_at updated_at',
  // Operator workflow and internal notes are private product history; response erasure cascades all sidecars.
  submission_statuses: 'id flow_id name created_at',
  submission_workflows: 'response_id status_id assignee_id version updated_at follow_up_metric follow_up_score due_at contacted_at closed_at outcome reply_state reply_reason reply_at reply_due',
  submission_tags: 'response_id tag',
  submission_notes: 'id response_id text author_id created_at',
  submission_write_assertions: 'ok',
  collectors: 'id flow_id name channel public_key system_source deadline_at deadline_time_zone response_limit closed_at created_at updated_at',
  session_collector: 'session_id collector_id',
  response_collector: 'response_id collector_id',
  invitation_launch_collector: 'launch_id collector_id',
  notification_timer: 'id last_started_at',
  integration_connections: 'kind sealed updated_at',
  d1_migrations: 'id name applied_at sha256 state',
  _rer_deploy_migrations: 'name sha256 state',
  // Platform's applied_at is the destination's own record; only the committed history travels.
  rer_migrations: 'name sha256',
  // Actions hold operator-written text and frozen aggregate counts, never answers or response IDs. The task key is
  // never stored, so nothing here is a credential; the confirmed payload and every attempt travel as recorded.
  actions: 'id workspace_id title rationale owner_operator_id state verdict review_date source analysis_id metric_name metric_unit metric_direction baseline_value baseline_source baseline_observed_at version last_event_id created_by_operator_id created_at updated_at',
  action_reminders: 'id action_id operator_id kind due_date review_date status idempotency_key attempts first_attempt_at last_attempt_at available_at reason provider_id provider provider_code created_at updated_at',
  action_reminder_attempts: 'id reminder_id ordinal event provider provider_code created_at',
  action_evidence: 'action_id flow_id revision_id question_stable_id figures_json captured_at',
  action_events: 'id action_id kind from_state to_state note changes_json operator_id created_at',
  action_measurements: 'id action_id flow_id revision_id observed_value unit observed_at operator_id created_at',
  action_task_deliveries: 'action_id idempotency_key state payload_json payload_sha256 action_version confirmed_by_operator_id confirmed_at in_flight_attempt_id remote_task_id updated_at',
  action_task_attempts: 'id action_id ordinal idempotency_key payload_sha256 operator_id started_at outcome outcome_class http_status remote_task_id finished_at',
  // Respondent sessions and responses travel as history; the token that resumes a session does not (exclusions below).
  // Analysis: runs, their fixed evidence (response IDs), validated themes, members, exact quotes, the one recommendation, the
  // policies and per-call usage. No provider credential or request body is stored; erasure removes a response from all of them.
  draft_rewrites: 'id workspace_id flow_id draft_id step_id operator_id draft_version source style context proposal state error decision_token created_at updated_at',
  draft_ai_calls: 'id workspace_id draft_id rewrite_id feature provider provider_origin model outcome error_code input_tokens output_tokens cost_microusd cost_source receipt_id created_at',
  analysis_attention_preferences: 'operator_id muted',
  analysis_attention: 'run_id operator_id created_at read_at',
  digest_preferences: 'flow_id operator_id epoch enabled cutoff next_opening next_day zone window_start failure_reason',
  digest_deliveries: 'id flow_id operator_id day zone epoch cutoff_start cutoff_end status idempotency_key attempts retry_count first_attempt_at last_attempt_at available_at reason provider_id created_at updated_at',
  digest_members: 'delivery_id response_id',
  digest_attempts: 'id delivery_id ordinal event provider provider_code created_at',
  analysis_policies: 'workspace_id autorun_enabled autorun_minimum disclosure_threshold selection updated_by_operator_id updated_at',
  analysis_runs: 'id workspace_id flow_id revision_id trigger requested_by_operator_id state question_ids_json policy_json evidence_count evidence_cutoff request_sha256 provider_origin model attempts first_attempt_at error_code error_message insufficient_reason summary redacted_at created_at started_at finished_at updated_at',
  analysis_evidence: 'run_id response_id position',
  analysis_contradictions: 'id run_id position payload_json',
  analysis_finding_decisions: 'run_id finding_id decision operator_id decided_at',
  analysis_themes: 'id run_id rank title summary is_primary',
  analysis_theme_members: 'theme_id run_id response_id',
  analysis_quotes: 'id theme_id run_id response_id question_id start_offset end_offset excerpt',
  analysis_recommendations: 'run_id title rationale theme_ids_json confidence expected_impact effort',
  analysis_calls: 'id workspace_id run_id feature provider provider_origin model attempt outcome error_code input_tokens output_tokens cost_microusd cost_source receipt_id day created_at',
  // Base ai's local dev capture: the schema travels, rows never do.
  rer_ai_development_outbox: 'sequence id created_at',
  audit_entries: 'id workspace_id kind actor_operator_id subject_type subject_id details_json created_at',
  auth_magic_links: 'id operator_id token_hash expires_at consumed_at created_at revoked_at',
  choice_options: 'id step_id value label position created_at updated_at stable_id',
  contact_consent_events: 'id contact_id workspace_id consent actor source created_at',
  invitation_pairing: 'singleton generation',
  invitation_exclusions: 'workspace_id fingerprint',
  distribution_contacts: 'id workspace_id email name opted_out_at created_at updated_at fields_json mobile sms_consent_at sms_consent_mobile sms_stopped_at time_zone',
  distribution_segments: 'id workspace_id name rules_json created_at updated_at',
  invitation_candidates: 'id launch_id contact_id email_snapshot name_snapshot outcome sms_mobile_snapshot',
  flow_branch_rules: 'id revision_id source_step_stable_id predicate_kind expected_value_json condition_json destination_step_stable_id position created_at updated_at',
  // Upgrade-time public preview defaults travel with their immutable revision.
  revision_link_previews: 'revision_id preview_json',
  flow_admissions: 'revision_id sequence changed_at reason',
  flow_revisions: 'form_settings_json id flow_id number state title published_at created_at updated_at is_current admission_closed_at admission_close_reason deadline_at deadline_time_zone target_completed_responses policy_snapshot_json invitation_reserved_count',
  flow_steps: 'id revision_id position kind question_type prompt helper_text required created_at updated_at stable_id next_step_stable_id question_settings_json',
  flows: 'id workspace_id slug title status draft_version last_activity_at created_at updated_at follow_up_metric follow_up_threshold follow_up_hours follow_up_assignee',
  invitation_launches: 'id workspace_id revision_id command_key policy_json actor_operator_id created_at',
  invitation_participants: 'id launch_id workspace_id revision_id contact_id email_snapshot name_snapshot sms_mobile_snapshot delivery_status response_status completed_at completion_step_id created_at',
  local_dev_inbox: 'id to_email expires_at created_at',
  local_fixture_initializations: 'id initialized_at',
  local_mail_outbox: 'delivery_id created_at',
  mail_deliveries: 'sms_mobile refusal_code id participant_id kind status idempotency_key available_at first_attempt_at last_attempt_at attempts provider_id reason created_at updated_at',
  mail_delivery_attempts: 'id delivery_id ordinal event actor_operator_id reason provider_id created_at',
  // One-time Opens from the Business: sign-in authorization, never archived.
  oa_business_opens: 'id token_hash operator_id operator_version created_at expires_at consumed_at issuer_origin tool_origin',
  oa_bootstrap: 'singleton claim_id claimed_at',
  // Local dev identity bookkeeping: its rows never travel (deployment-data-dev.mjs).
  oa_dev_credentials: 'credential id created_at',
  oa_domain_rules: 'domain provider_id created_by created_at',
  oa_step_up_challenges: 'id token_hash session_id operator_id operator_version action return_to created_at expires_at consumed_at',
  oa_external_identities: 'issuer subject operator_id',
  oa_limits: 'key window count',
  oa_operators: 'id email display_name role status version created_at',
  oa_owner_signins: 'id token_hash operator_id operator_version created_at expires_at consumed_at',
  oa_sessions: 'id token_hash operator_id operator_version kind source_token_id created_at expires_at revoked_at',
  oa_tokens: 'id token_hash kind operator_id operator_version issuer_id issuer_version return_to created_at expires_at consumed_at revoked_at',
  oa_invitation_cancellations: 'operator_id operator_version',
  // Provider sign-in controls (off until an identity provider is linked): the setting, its audit and consumed logout
  // token ids travel. Provider session bindings, session pins and minted credentials are sign-in authorization (below).
  oa_auth_settings: 'singleton idp_sign_in generation first_setup',
  oa_auth_audit: 'id actor_id action value created_at',
  oa_provider_sessions: 'session_id issuer subject sid generation',
  oa_logout_events: 'issuer jti consumed_at',
  oa_credentials: 'id token_hash operator_id operator_version kind expires_at revoked_at',
  oa_provider_session_pins: 'session_id provider_id issuer client_id linked_at',
  // Ephemeral app-local provider setup attempts: the schema travels, rows never do.
  oa_setup_links: 'interface attempt_id expires_at owner_id owner_version session_id completed',
  oc_idp_grants: 'issuer client_id jti subject sector_id',
  // Consumed claim identity and the one-time owner grant are durable admission and replay state, never a bearer token.
  oc_owner_claims: 'singleton jti installation_id email issued_at expires_at consumed_at operator_id session_id completed',
  operator_auth_links: 'operator_id auth_id',
  operator_sessions: 'id operator_id token_hash expires_at last_active_at revoked_at created_at updated_at',
  operators: 'id workspace_id email display_name created_at updated_at is_setup_operator',
  public_rate_limit_windows: 'id scope address_hash window_started_at count expires_at created_at updated_at',
  respondent_session_step_events: 'id session_id revision_id step_stable_id counted_at created_at',
  respondent_sessions: 'presentation_json id revision_id source device_class furthest_step_id completed_at expires_at created_at updated_at session_token_hash metric_folded_at completion_outcome',
  // Anonymous report consistency metadata contains no answers or respondent identities.
  reporting_generations: 'workspace_id generation',
  reporting_changes: 'workspace_id flow_id eligible_at generation',
  // Saved definitions and dashboard order are private product configuration, including identity filters.
  saved_report_views: 'id workspace_id flow_id revision_id name definition_json cutoff threshold saved_by saved_by_name created_at',
  saved_report_dashboards: 'id workspace_id name scope flow_id view_ids_json saved_by saved_by_name created_at updated_at',
  saved_report_shares: 'id workspace_id view_id token_hash password_verifier expires_at revoked_at threshold created_at',
  response_answers: 'id response_id step_id value_json created_at updated_at',
  response_outbox: 'id workspace_id response_id kind idempotency_key payload_json status available_at dispatched_at failure_reason created_at updated_at',
  responses: 'is_test response_context_json id workspace_id flow_id revision_id session_id session_token_hash idempotency_key state quarantine_reason released_at released_by_operator_id completion_milliseconds completed_at created_at updated_at source started_at participant_id device_class',
  // PAY-001 payment state and Stripe IDs travel with their response. No card or bank detail exists to travel;
  // the Stripe key and signing secret stay sealed in integration_connections, whose rows never travel.
  response_payments: 'response_id step_id completion_step_id provider livemode state attempt amount currency lines_json checkout_settings_json discount tax total refunded_amount refund_requested other_refunded method_type method_last4 subscription_id subscription_status subscription_event_at checkout_session_id checkout_url checkout_expires_at payment_intent_id provider_amount return_token_hash state_changed_at created_at updated_at',
  checkout_attempts: 'response_id attempt livemode session_id started_at operation_hash claim_until ending_at ended_at conflict_session_id conflict_event_id support_code quoted_amount offer_mode end_state replaced_at asked_at answer offered_at offered_by_owner alert_after',
  payment_refund_attempts: 'id response_id amount stripe_id status created_at sent_at',
  payment_other_refunds: 'stripe_id response_id amount status',
  payment_movements: 'id response_id amount occurred_at',
  // 0092 anonymous change marks by revision and UTC day. The epoch never
  // travels, so a restore ends every continuation sealed before it.
  payment_period_clock: 'singleton generation',
  payment_period_changes: 'revision_id day generation',
  payment_events: 'id type response_id outcome created_at received_at',
  revision_metric_counters: 'id revision_id starts completions total_completion_milliseconds mobile_starts tablet_starts desktop_starts created_at updated_at',
  revision_step_metric_counters: 'id revision_id step_stable_id reached dropped created_at updated_at',
  workspaces: 'id name time_zone created_at updated_at sending_window_start sending_window_end setup_operator_initialized_at embed_allowed_origins_json brand_configured brand_supporting_line brand_accent brand_logo_base64 brand_logo_mime brand_logo_version public_flow_slug first_run_completed_at reminder_delay_hours',
  notification_preferences: 'flow_id operator_id mode failure_reason updated_at',
  notification_deliveries: 'id response_id operator_id status idempotency_key attempts first_attempt_at last_attempt_at available_at reason provider_id provider provider_code created_at updated_at',
  notification_attempts: 'id delivery_id ordinal event provider provider_code created_at',
  rer_mail_development_outbox: 'sequence id created_at',
  ik_jobs: 'id destination namespace mapping_version principal_id fingerprint operation_key plan_json state checkpoint total fence error reversal_policy reversal_policy_hash reversal_cursor reversal_hash',
  ik_original_sets: 'job_id version',
  ik_originals: 'job_id kind original_key name sha256 size',
  ik_sources: 'identity source_hash mapping_version effects_hash job_id',
  ik_provenance: 'id job_id ordinal effect_ordinal source_identity destination target_kind target_id reversed record_json',
  ik_stages: 'job_id fence effect_id sha256',
  ik_batches: 'job_id action position end_position fence',
  ik_targets: 'destination kind id revision value_json attachment_json',
  ik_d1_plan_chunks: 'job_id ordinal body',
  ik_d1_original_chunks: 'job_id kind original_key ordinal',
  ik_d1_history: 'id job_id ordinal effect_ordinal source_identity destination target_kind target_id reversed record_json successor_id',
  ik_d1_entries: 'job_id ordinal source_identity owner_job_id effects_hash',
  ik_d1_assertions: 'ok',
  ik_d1_creation_plans: 'job_id ordinal body released',
  ik_d1_reversal_reports: 'job_id effect_id position record_json',
  ik_d1_streams: 'id destination namespace mapping_version principal_id fingerprint operation_key total layout_hash state',
  ik_d1_stream_revisions: 'stream_id destination namespace mapping_version principal_id fingerprint operation_key total layout_hash layout_revision progress_revision',
  ik_d1_stream_pages: 'stream_id ordinal job_id total erased_records',
  ik_d1_stream_origins: 'job_id stream_id ordinal page_total job_operation_key parent_destination parent_namespace parent_mapping_version parent_principal_id parent_fingerprint parent_operation_key parent_total parent_layout_hash',
  ik_d1_erased_sources: 'destination identity',
  ik_d1_erased_targets: 'destination identity',
  ik_d1_indexed_jobs: 'job_id fingerprint',
  ik_d1_plan_index: 'job_id ordinal source_identity target_identity',
  ik_d1_staging: 'id generation destination namespace mapping_version principal_id fingerprint operation_key total pages layout_hash reversal_policy revision registered_revision sealed_revision',
  ik_d1_staging_pages: 'stage_id ordinal job_id total fingerprint plan_json body_hash body_size chunks identities index_hash policy_hash inline_plan',
  ik_d1_staging_chunks: 'stage_id page_ordinal ordinal body body_hash body_size',
  ik_d1_staging_index: 'stage_id page_ordinal ordinal source_identity target_identity',
  ik_d1_staging_originals: 'stage_id original_key name sha256 size',
  // Preparation checkpoints retain staged import progress; completed erasure progress retains replay protection.
  ik_d1_preparation_steps: 'id destination namespace mapping_version principal_id operation_key reversal_policy codec_id source_digest total records stages phase hash_json fingerprint verified_revision revision',
  ik_d1_stream_sources: 'stream_id destination source_digest',
  ik_d1_erasure_progress: 'id destination request_hash generation phase index_rows value_rows revision records_erased field_matches_json created_at',
  ik_d1_preparation_receipts: 'stage_id generation codec_id header_hash header_size header_chunks',
  ik_d1_staging_headers: 'stage_id ordinal body body_hash body_size',
  ik_d1_publication_fences: 'stream_id job_id',
  ik_d1_custody_revisions: 'job_id revision seal',
  ik_d1_native_staging: 'id generation destination namespace mapping_version principal_id job_id fingerprint job_fence action values_count chunks_count identities revision registered_revision sealed_revision',
  ik_d1_native_staging_index: 'stage_id ordinal source_identity target_identity',
  ik_d1_native_staging_values: 'stage_id value_ordinal ordinal body body_hash body_size value_chunks',
  ik_d1_custody_states: 'job_id revision',
  ik_d1_reversal_fences: 'job_id action fence state_revision erased_records reused',
  // The append-only erasure journal and retired jobs travel, so an older archive's custody can be explained and fenced.
  // Neither holds an erased value; the tally is transaction-local and always empty between batches.
  ik_d1_erasure_journal: 'id destination recorded_at records_erased jobs_retired streams_retired stores_json',
  ik_d1_retirements: 'id kind destination receipt_id retired_at',
  ik_d1_erasure_tally: 'receipt_id store image',
  restore_erasure_checkpoint: 'singleton epoch',
  form_import_native_clock: 'id revision',
  form_import_native_epochs: 'target_id revision seal',
  form_import_native_publication_fences: 'stage_id target_id',
  form_import_targets: 'target_id workspace_id kind revision flow_id committed_at',
  form_import_revisions: 'revision_id flow_id source_digest mapping_version',
};
const nul = { type: 'null' };
const captured = { local_mail_outbox: ['message_json'], rer_mail_development_outbox: ['message'], rer_ai_development_outbox: ['record'] };
export const exclusions = {
  // Preserve delivery facts, never the link to a live agent admission.
  ended_form_reminders: { manager_scope: nul },
  resume_reminders: { token_hash: nul, retry_at: nul, operation: nul, sponsor_id: nul, manager_scope: nul, first_operation: nul },
  submission_workflows: { reply_operation: nul },
  chat_form_links: {armed:{type:'integer',value:'0'}},
  answer_alert_deliveries: { armed: {type:'integer',value:'0'} },
  google_sheet_links: { armed: {type:'integer',value:'0'} },
  confirmation_deliveries: { armed: { type: 'integer', value: '0' } },
  // A restored endpoint has no signing secret, so it queues and sends nothing until the owner rotates a new one.
  response_webhook_endpoints: { sealed_secret: nul },
  // Retain reminder history while refusing queued and future replay for restored actions.
  actions: { reminders_enabled: { type: 'integer', value: '0' } },
  form_access_rules: {password_verifier:nul},
  respondent_saves: { token_hash: nul, delivery_email: nul },
  digest_deliveries: { replay_enabled: { type: 'integer', value: '0' }, retry_authorized: { type: 'integer', value: '0' } },
  invitation_launches: { resume_enabled: { type: 'integer', value: '0' } },
  invitation_participants: { token: nul, opt_out_token: nul },
  local_dev_inbox: { magic_link_token: { type: 'text', value: '' } },
  ik_jobs: { lease_token: nul, lease_expires: nul },
  ik_originals: { bytes: nul },
  ik_stages: { bytes: { type: 'blob', value: '' } },
  ik_d1_original_chunks: { bytes: { type: 'blob', value: '' } },
  // A respondent's resume token never travels: a restored session or response cannot be continued by an old cookie.
  respondent_sessions: { session_token_hash: nul },
  // Restoring old response history cannot make it eligible for a new send.
  responses: { session_token_hash: { type: 'text', value: '' }, notification_eligible: { type: 'integer', value: '0' } },
  // A restored payment keeps its state and Stripe IDs, but no live checkout link or respondent return key.
  response_payments: { checkout_url: nul, return_token_hash: nul },
  checkout_attempts: { operation_hash: nul, claim_until: nul },
  payment_period_clock: { epoch: { type: 'text', value: '' } },
  response_outbox: { notification_eligible: { type: 'integer', value: '0' } },
  notification_deliveries: { explicit_retry_authorized: { type: 'integer', value: '0' } },
  // A restored analysis never calls a provider by itself: a queued run waits for an operator's retry, a running one fails.
  analysis_runs: { next_attempt_at: nul, lease_until: nul },
};
export function classify(table) {
  const known = retained[table.name];
  if (!known || table.columns.some(column => !known.split(' ').includes(column) && !(column in (exclusions[table.name] ?? {})) && !(captured[table.name] ?? []).includes(column))) {
    throw Object.assign(new Error('Archive schema differs from the explicit table/column privacy classification.'), { recoveryCode: 'UNCLASSIFIED_SCHEMA' });
  }
  return Object.fromEntries(table.columns.map(column => [column, table.name in captured ? 'excluded-capture' : authorizationTables.has(table.name) ? 'excluded-authorization' : column in (exclusions[table.name] ?? {}) ? 'redacted' : /(?:^|_)token_hash$|^address_hash$/.test(column) ? 'credential-hash' : 'retained']));
}
// Base messages require a real sender and at least one recipient. Captured mail
// cannot be represented as valid empty-address messages without fabrication.
// Preserve these tables in the required schema, but exclude their private rows.
const excludedCaptureTables = new Set(['notification_timer', 'local_mail_outbox', 'rer_mail_development_outbox', 'oa_dev_credentials', 'oa_setup_links', 'rer_ai_development_outbox', 'integration_connections','google_oauth_states','response_edit_links']);
// Sign-in authorization never travels: sessions (native, dev, review, provider), sign-in and invitation links, step-up
// challenges, minted API credentials and the provider bindings of those sessions. A restore cannot revive a session that
// was signed out or revoked after the backup, so everyone signs in again. Operators, roles and the audit history stay.
export const authorizationTables = new Set(['invitation_pairing', 'agent_door_agents', 'agent_door_approvals', 'agent_door_calls', 'agent_door_installer_grants', 'agent_door_relay', 'agent_door_retired_refs', 'agent_door_reviews', 'agent_door_state', 'bs_settings', 'bs_team', 'bs_assert', 'saved_report_shares','access_challenges','session_access','oa_sessions', 'oa_tokens', 'oa_owner_signins', 'oa_business_opens', 'oa_credentials', 'oa_step_up_challenges', 'oa_provider_sessions', 'oa_provider_session_pins', 'operator_sessions', 'auth_magic_links']);
export const rowsNeverTravel = name => excludedCaptureTables.has(name) || authorizationTables.has(name);
export function refuseAuthorization(table, rows) {
  if (authorizationTables.has(table.name) && rows.length) throw failure('LIVE_AUTHORIZATION', 'Archive holds sign-in authorization (sessions, sign-in or invitation links, or credentials). Export again from the source; sign-in authorization never travels.');
}
export function sanitize(table) {
  classify(table);
  if (rowsNeverTravel(table.name)) return { ...table, rows: [] };
  const replacements = exclusions[table.name] ?? {};
  const rows = withoutDevRows(table, table.rows.map(row => row.map((value, index) => replacements[table.columns[index]] ?? (table.name==='confirmation_deliveries' && table.columns[index]==='message_json' && value.type==='text' ? {...value,value:value.value.replace(/https?:\/\/[^\s\"<>]*[?&]edit=[a-f0-9]{64}/g,'[Edit link excluded from backup]')} : value))));
  rows.sort((left, right) => JSON.stringify(left) < JSON.stringify(right) ? -1 : JSON.stringify(left) > JSON.stringify(right) ? 1 : 0);
  return { ...table, rows };
}
