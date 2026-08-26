\set ON_ERROR_STOP on

-- Run after postgresql-bootstrap.sql in the same database.
BEGIN;

CREATE TEMP TABLE expected_modular_tables (
    qualified_name TEXT PRIMARY KEY
) ON COMMIT DROP;

INSERT INTO expected_modular_tables (qualified_name) VALUES
    ('access.access_logs'),
    ('auth.client_accounts'),
    ('auth.employee_accounts'),
    ('booking.booking_status_history'),
    ('booking.bookings'),
    ('client.agreement_types'),
    ('client.agreements'),
    ('client.benefit_categories'),
    ('client.clients'),
    ('client.notification_settings'),
    ('client.notification_settings_channels'),
    ('client.organization_bank_accounts'),
    ('client.organizations'),
    ('client.payment_settings'),
    ('client.vehicles'),
    ('contract.contract_inbox_events'),
    ('contract.contract_lifecycle_status_history'),
    ('contract.contract_signing_attempts'),
    ('contract.contract_signing_status_history'),
    ('contract.contract_templates'),
    ('contract.contracts'),
    ('employee.employee_roles'),
    ('employee.employees'),
    ('facility.access_points'),
    ('facility.operational_statuses'),
    ('facility.parking_places'),
    ('facility.parking_schedules'),
    ('facility.parking_types'),
    ('facility.parkings'),
    ('facility.sectors'),
    ('facility.vehicle_types'),
    ('facility.zone_type_tariffs'),
    ('facility.zone_type_vehicle_types'),
    ('facility.zone_types'),
    ('integration.outbox_events'),
    ('notification.notification_templates'),
    ('notification.notifications'),
    ('payment.debts'),
    ('payment.invoices'),
    ('payment.payment_methods'),
    ('payment.payments'),
    ('payment.receipts'),
    ('payment.refunds'),
    ('pii.benefit_documents'),
    ('pii.passport_data'),
    ('session.parking_sessions'),
    ('support.appeals'),
    ('tariff.tariff_rates'),
    ('tariff.tariff_types'),
    ('tariff.tariffs');

CREATE TEMP TABLE expected_modular_views (
    qualified_name TEXT PRIMARY KEY
) ON COMMIT DROP;

INSERT INTO expected_modular_views (qualified_name) VALUES
    ('access.v_access_decision_context_v1'),
    ('booking.v_access_active_booking_v1'),
    ('client.v_access_vehicle_identity_v1'),
    ('contract.v_access_active_contract_by_client'),
    ('contract.v_access_active_contract_by_client_v1'),
    ('contract.v_contract_current_state'),
    ('facility.v_access_point_v1'),
    ('facility.v_booking_inventory_v1'),
    ('payment.v_access_financial_clearance_v1'),
    ('report.v_access_activity_v1'),
    ('session.v_access_active_session_v1');

CREATE TEMP TABLE expected_view_signatures (
    qualified_name TEXT PRIMARY KEY,
    column_names TEXT NOT NULL
) ON COMMIT DROP;

INSERT INTO expected_view_signatures (qualified_name, column_names) VALUES
    (
        'access.v_access_decision_context_v1',
        'vehicle_id,client_id,license_plate,client_status,booking_id,parking_place_id,contract_id,start_at,end_at,booking_status,contract_status,signing_status,parking_session_id,active_debt_count,outstanding_amount_minor'
    ),
    (
        'booking.v_access_active_booking_v1',
        'booking_id,vehicle_id,parking_place_id,contract_id,tariff_id,start_at,end_at,status'
    ),
    (
        'client.v_access_vehicle_identity_v1',
        'vehicle_id,client_id,license_plate,client_status'
    ),
    (
        'contract.v_contract_current_state',
        'contract_id,client_id,contract_number,start_date,end_date,lifecycle_status,lifecycle_version,activated_at,terminated_at,archived_at,current_signing_attempt_id,attempt_no,signing_route,signing_status,document_version,client_signed_at,owner_signed_at,manual_verified_at,signature_deadline_at,completed_at,contract_created_at,contract_updated_at,signing_attempt_updated_at'
    ),
    (
        'contract.v_access_active_contract_by_client',
        'contract_id,client_id,contract_number,start_date,end_date,lifecycle_status,lifecycle_version,activated_at,terminated_at,archived_at,current_signing_attempt_id,attempt_no,signing_route,signing_status,document_version,client_signed_at,owner_signed_at,manual_verified_at,signature_deadline_at,completed_at,contract_created_at,contract_updated_at,signing_attempt_updated_at'
    ),
    (
        'contract.v_access_active_contract_by_client_v1',
        'contract_id,client_id,contract_number,start_date,end_date,lifecycle_status,lifecycle_version,activated_at,terminated_at,archived_at,current_signing_attempt_id,attempt_no,signing_route,signing_status,document_version,client_signed_at,owner_signed_at,manual_verified_at,signature_deadline_at,completed_at,contract_created_at,contract_updated_at,signing_attempt_updated_at'
    ),
    (
        'facility.v_access_point_v1',
        'access_point_id,parking_id,name,type,direction,operational_status'
    ),
    (
        'facility.v_booking_inventory_v1',
        'parking_place_id,parking_place_number,override_tariff_id,sector_id,parking_id,zone_type_id,operational_status'
    ),
    (
        'payment.v_access_financial_clearance_v1',
        'client_id,active_debt_count,outstanding_amount_minor'
    ),
    (
        'report.v_access_activity_v1',
        'id,occurred_at,direction,access_point_id,parking_session_id,vehicle_id,decision,reason'
    ),
    (
        'session.v_access_active_session_v1',
        'parking_session_id,booking_id,entry_time,status'
    );

DO $verify_catalog$
DECLARE
    missing TEXT;
    unexpected TEXT;
    invalid_signatures TEXT;
BEGIN
    SELECT string_agg(expected.qualified_name, ', ' ORDER BY expected.qualified_name)
    INTO missing
    FROM expected_modular_tables AS expected
    LEFT JOIN (
        SELECT format('%I.%I', n.nspname, c.relname) AS qualified_name
        FROM pg_class AS c
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p')
    ) AS actual USING (qualified_name)
    WHERE actual.qualified_name IS NULL;

    IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'DBV001 missing tables: %', missing;
    END IF;

    SELECT string_agg(actual.qualified_name, ', ' ORDER BY actual.qualified_name)
    INTO unexpected
    FROM (
        SELECT format('%I.%I', n.nspname, c.relname) AS qualified_name
        FROM pg_class AS c
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p')
          AND n.nspname = ANY (ARRAY[
              'access', 'auth', 'booking', 'calculation', 'client', 'contract',
              'employee', 'facility', 'integration', 'notification', 'payment',
              'pii', 'report', 'session', 'support', 'tariff'
          ])
    ) AS actual
    LEFT JOIN expected_modular_tables AS expected USING (qualified_name)
    WHERE expected.qualified_name IS NULL;

    IF unexpected IS NOT NULL THEN
        RAISE EXCEPTION 'DBV002 unexpected tables: %', unexpected;
    END IF;

    SELECT string_agg(expected.qualified_name, ', ' ORDER BY expected.qualified_name)
    INTO missing
    FROM expected_modular_views AS expected
    LEFT JOIN (
        SELECT format('%I.%I', n.nspname, c.relname) AS qualified_name
        FROM pg_class AS c
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        WHERE c.relkind = 'v'
    ) AS actual USING (qualified_name)
    WHERE actual.qualified_name IS NULL;

    IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'DBV003 missing views: %', missing;
    END IF;

    SELECT string_agg(
        format(
            '%s expected (%s), got (%s)',
            expected.qualified_name,
            expected.column_names,
            COALESCE(actual.column_names, '<missing>')
        ),
        '; ' ORDER BY expected.qualified_name
    )
    INTO invalid_signatures
    FROM expected_view_signatures AS expected
    LEFT JOIN (
        SELECT
            table_schema || '.' || table_name AS qualified_name,
            string_agg(column_name, ',' ORDER BY ordinal_position) AS column_names
        FROM information_schema.columns
        GROUP BY table_schema, table_name
    ) AS actual USING (qualified_name)
    WHERE actual.column_names IS DISTINCT FROM expected.column_names;

    IF invalid_signatures IS NOT NULL THEN
        RAISE EXCEPTION 'DBV005 invalid view signatures: %', invalid_signatures;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'shared') THEN
        RAISE EXCEPTION 'DBV004 ownerless shared schema must not exist';
    END IF;
END
$verify_catalog$;

CREATE TEMP TABLE expected_foreign_key_columns (
    source_table REGCLASS,
    source_column NAME,
    target_table REGCLASS,
    target_column NAME,
    update_action "char",
    delete_action "char",
    PRIMARY KEY (source_table, source_column, target_table, target_column)
) ON COMMIT DROP;

INSERT INTO expected_foreign_key_columns VALUES
    ('booking.booking_status_history', 'booking_id', 'booking.bookings', 'id', 'a', 'a'),
    ('client.agreements', 'agreement_type_id', 'client.agreement_types', 'id', 'a', 'a'),
    ('client.agreements', 'client_id', 'client.clients', 'id', 'a', 'a'),
    ('client.notification_settings', 'client_id', 'client.clients', 'id', 'a', 'a'),
    ('client.notification_settings_channels', 'settings_id', 'client.notification_settings', 'id', 'a', 'a'),
    ('client.organization_bank_accounts', 'organization_id', 'client.organizations', 'id', 'a', 'a'),
    ('client.organizations', 'client_id', 'client.clients', 'id', 'a', 'a'),
    ('client.payment_settings', 'client_id', 'client.clients', 'id', 'a', 'a'),
    ('client.vehicles', 'client_id', 'client.clients', 'id', 'a', 'a'),
    ('contract.contract_inbox_events', 'signing_attempt_id', 'contract.contract_signing_attempts', 'id', 'a', 'a'),
    ('contract.contract_lifecycle_status_history', 'contract_id', 'contract.contracts', 'id', 'a', 'a'),
    ('contract.contract_signing_attempts', 'contract_id', 'contract.contracts', 'id', 'a', 'a'),
    ('contract.contract_signing_status_history', 'signing_attempt_id', 'contract.contract_signing_attempts', 'id', 'a', 'a'),
    ('contract.contracts', 'client_id', 'client.clients', 'id', 'r', 'r'),
    ('contract.contracts', 'contract_template_id', 'contract.contract_templates', 'id', 'a', 'a'),
    ('contract.contracts', 'current_signing_attempt_id', 'contract.contract_signing_attempts', 'id', 'a', 'a'),
    ('contract.contracts', 'id', 'contract.contract_signing_attempts', 'contract_id', 'a', 'a'),
    ('employee.employees', 'role_id', 'employee.employee_roles', 'id', 'a', 'a'),
    ('facility.access_points', 'operational_status_id', 'facility.operational_statuses', 'id', 'a', 'a'),
    ('facility.access_points', 'parking_id', 'facility.parkings', 'id', 'a', 'a'),
    ('facility.parking_places', 'operational_status_id', 'facility.operational_statuses', 'id', 'a', 'a'),
    ('facility.parking_places', 'sector_id', 'facility.sectors', 'id', 'a', 'a'),
    ('facility.parking_schedules', 'parking_id', 'facility.parkings', 'id', 'a', 'a'),
    ('facility.parkings', 'operational_status_id', 'facility.operational_statuses', 'id', 'a', 'a'),
    ('facility.parkings', 'parking_type_id', 'facility.parking_types', 'id', 'a', 'a'),
    ('facility.sectors', 'operational_status_id', 'facility.operational_statuses', 'id', 'a', 'a'),
    ('facility.sectors', 'parking_id', 'facility.parkings', 'id', 'a', 'a'),
    ('facility.sectors', 'zone_type_id', 'facility.zone_types', 'id', 'a', 'a'),
    ('facility.zone_type_tariffs', 'zone_type_id', 'facility.zone_types', 'id', 'a', 'a'),
    ('facility.zone_type_vehicle_types', 'vehicle_type_id', 'facility.vehicle_types', 'id', 'a', 'a'),
    ('facility.zone_type_vehicle_types', 'zone_type_id', 'facility.zone_types', 'id', 'a', 'a'),
    ('notification.notifications', 'notification_template_id', 'notification.notification_templates', 'id', 'a', 'a'),
    ('payment.debts', 'invoice_id', 'payment.invoices', 'id', 'a', 'a'),
    ('payment.payments', 'invoice_id', 'payment.invoices', 'id', 'a', 'a'),
    ('payment.payments', 'payment_method_id', 'payment.payment_methods', 'id', 'a', 'a'),
    ('payment.receipts', 'payment_id', 'payment.payments', 'id', 'a', 'a'),
    ('payment.refunds', 'payment_id', 'payment.payments', 'id', 'a', 'a'),
    ('session.parking_sessions', 'booking_id', 'booking.bookings', 'id', 'r', 'r'),
    ('tariff.tariff_rates', 'tariff_id', 'tariff.tariffs', 'id', 'a', 'a'),
    ('tariff.tariffs', 'tariff_type_id', 'tariff.tariff_types', 'id', 'a', 'a');

DO $verify_foreign_key_registry$
DECLARE
    mismatch TEXT;
BEGIN
    WITH actual AS (
        SELECT
            c.conrelid::REGCLASS AS source_table,
            source_attribute.attname AS source_column,
            c.confrelid::REGCLASS AS target_table,
            target_attribute.attname AS target_column,
            c.confupdtype AS update_action,
            c.confdeltype AS delete_action
        FROM pg_constraint AS c
        JOIN LATERAL unnest(c.conkey, c.confkey) AS key_pair(source_num, target_num)
          ON true
        JOIN pg_attribute AS source_attribute
          ON source_attribute.attrelid = c.conrelid
         AND source_attribute.attnum = key_pair.source_num
        JOIN pg_attribute AS target_attribute
          ON target_attribute.attrelid = c.confrelid
         AND target_attribute.attnum = key_pair.target_num
        WHERE c.contype = 'f'
          AND c.connamespace IN (
              SELECT oid FROM pg_namespace
              WHERE nspname = ANY (ARRAY[
                  'access', 'auth', 'booking', 'calculation', 'client',
                  'contract', 'employee', 'facility', 'integration',
                  'notification', 'payment', 'pii', 'report', 'session',
                  'support', 'tariff'
              ])
          )
    ), differences AS (
        SELECT 'missing' AS kind, expected.*
        FROM expected_foreign_key_columns AS expected
        LEFT JOIN actual USING (
            source_table, source_column, target_table, target_column,
            update_action, delete_action
        )
        WHERE actual.source_table IS NULL
        UNION ALL
        SELECT 'unexpected' AS kind, actual.*
        FROM actual
        LEFT JOIN expected_foreign_key_columns AS expected USING (
            source_table, source_column, target_table, target_column,
            update_action, delete_action
        )
        WHERE expected.source_table IS NULL
    )
    SELECT string_agg(
        format(
            '%s %s.%I -> %s.%I (%s/%s)',
            kind, source_table, source_column, target_table, target_column,
            update_action, delete_action
        ),
        '; ' ORDER BY kind, source_table::TEXT, source_column
    )
    INTO mismatch
    FROM differences;

    IF mismatch IS NOT NULL THEN
        RAISE EXCEPTION 'DBV006 foreign-key registry mismatch: %', mismatch;
    END IF;
END
$verify_foreign_key_registry$;

DO $verify_foreign_keys$
DECLARE
    update_action "char";
    delete_action "char";
BEGIN
    SELECT c.confupdtype, c.confdeltype
    INTO update_action, delete_action
    FROM pg_constraint AS c
    WHERE c.contype = 'f'
      AND c.conrelid = '"session".parking_sessions'::regclass
      AND c.confrelid = 'booking.bookings'::regclass
      AND c.conkey = ARRAY[
          (SELECT attnum FROM pg_attribute
           WHERE attrelid = '"session".parking_sessions'::regclass
             AND attname = 'booking_id')
      ]::SMALLINT[];

    IF NOT FOUND OR update_action <> 'r' OR delete_action <> 'r' THEN
        RAISE EXCEPTION 'DBV010 Session -> Booking FK must be RESTRICT/RESTRICT';
    END IF;

    SELECT c.confupdtype, c.confdeltype
    INTO update_action, delete_action
    FROM pg_constraint AS c
    WHERE c.contype = 'f'
      AND c.conrelid = 'contract.contracts'::regclass
      AND c.confrelid = 'client.clients'::regclass
      AND c.conkey = ARRAY[
          (SELECT attnum FROM pg_attribute
           WHERE attrelid = 'contract.contracts'::regclass
             AND attname = 'client_id')
      ]::SMALLINT[];

    IF NOT FOUND OR update_action <> 'r' OR delete_action <> 'r' THEN
        RAISE EXCEPTION 'DBV011 Contract -> Customer FK must be RESTRICT/RESTRICT';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint AS c
        WHERE c.contype = 'f'
          AND c.conrelid = 'facility.zone_type_vehicle_types'::regclass
          AND c.confrelid = 'facility.vehicle_types'::regclass
    ) THEN
        RAISE EXCEPTION 'DBV012 missing internal zone type -> vehicle type FK';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_constraint AS c
        WHERE c.contype IN ('p', 'u')
          AND c.conrelid = '"session".parking_sessions'::regclass
          AND c.conkey = ARRAY[
              (SELECT attnum FROM pg_attribute
               WHERE attrelid = '"session".parking_sessions'::regclass
                 AND attname = 'booking_id')
          ]::SMALLINT[]
    ) THEN
        RAISE EXCEPTION 'DBV013 parking_sessions.booking_id must not be UNIQUE';
    END IF;
END
$verify_foreign_keys$;

CREATE TEMP TABLE expected_logical_id_indexes (
    table_name REGCLASS,
    column_name NAME,
    PRIMARY KEY (table_name, column_name)
) ON COMMIT DROP;

INSERT INTO expected_logical_id_indexes (table_name, column_name) VALUES
    ('integration.outbox_events', 'aggregate_id'),
    ('facility.zone_type_tariffs', 'tariff_id'),
    ('facility.parking_places', 'override_tariff_id'),
    ('tariff.tariffs', 'benefit_category_id'),
    ('auth.client_accounts', 'client_id'),
    ('auth.client_accounts', 'provider_subject_id'),
    ('client.payment_settings', 'external_payer_id'),
    ('pii.passport_data', 'client_id'),
    ('pii.benefit_documents', 'benefit_category_id'),
    ('pii.benefit_documents', 'client_id'),
    ('auth.employee_accounts', 'employee_id'),
    ('client.vehicles', 'vehicle_type_id'),
    ('contract.contracts', 'current_signing_attempt_id'),
    ('contract.contract_signing_attempts', 'edo_document_id'),
    ('contract.contract_signing_status_history', 'transition_id'),
    ('contract.contract_signing_status_history', 'source_event_id'),
    ('contract.contract_lifecycle_status_history', 'transition_id'),
    ('contract.contract_lifecycle_status_history', 'source_event_id'),
    ('contract.contract_inbox_events', 'external_event_id'),
    ('booking.bookings', 'vehicle_id'),
    ('booking.bookings', 'parking_place_id'),
    ('booking.bookings', 'contract_id'),
    ('booking.bookings', 'tariff_id'),
    ('booking.booking_status_history', 'changed_by_employee_id'),
    ('booking.booking_status_history', 'changed_by_client_id'),
    ('payment.invoices', 'booking_id'),
    ('payment.invoices', 'contract_id'),
    ('payment.payments', 'provider_id'),
    ('payment.refunds', 'refund_provider_id'),
    ('payment.debts', 'client_id'),
    ('notification.notifications', 'client_id'),
    ('notification.notifications', 'initiator_employee_id'),
    ('notification.notifications', 'subject_id'),
    ('support.appeals', 'client_id'),
    ('support.appeals', 'employee_id'),
    ('support.appeals', 'subject_id'),
    ('access.access_logs', 'access_point_id'),
    ('access.access_logs', 'parking_session_id'),
    ('access.access_logs', 'vehicle_id');

DO $verify_indexes$
DECLARE
    missing TEXT;
BEGIN
    SELECT string_agg(
        format('%s.%I', expected.table_name::TEXT, expected.column_name),
        ', ' ORDER BY expected.table_name::TEXT, expected.column_name
    )
    INTO missing
    FROM expected_logical_id_indexes AS expected
    LEFT JOIN pg_attribute AS a
      ON a.attrelid = expected.table_name
     AND a.attname = expected.column_name
     AND NOT a.attisdropped
    WHERE a.attnum IS NULL
       OR NOT EXISTS (
           SELECT 1
           FROM pg_index AS i
           WHERE i.indrelid = expected.table_name
             AND i.indisvalid
             AND a.attnum = ANY (i.indkey)
       );

    IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'DBV020 logical IDs without indexes: %', missing;
    END IF;
END
$verify_indexes$;

-- Minimal positive and negative DML checks. Everything is rolled back.
DO $verify_dml$
DECLARE
    parking_type_id BIGINT;
    operational_status_id BIGINT;
    parking_id BIGINT;
    created_client_id BIGINT;
    vehicle_type_id BIGINT;
    created_vehicle_id BIGINT;
    template_id BIGINT;
    created_contract_id BIGINT;
    signing_attempt_id BIGINT;
    created_booking_id BIGINT;
    invoice_id BIGINT;
BEGIN
    INSERT INTO facility.parking_types (code, name)
    VALUES ('__VERIFY_TYPE__', 'Verify type')
    RETURNING id INTO parking_type_id;

    INSERT INTO facility.operational_statuses (code, name)
    VALUES ('__VERIFY_OPERATIONAL__', 'Verify operational status')
    RETURNING id INTO operational_status_id;

    INSERT INTO facility.parkings (
        name, address, parking_type_id, operational_status_id
    )
    VALUES (
        'Verify parking', 'Verify address', parking_type_id, operational_status_id
    )
    RETURNING id INTO parking_id;

    BEGIN
        INSERT INTO facility.parking_schedules (
            parking_id, day_of_week, effective_from
        )
        VALUES (parking_id, 8, CURRENT_DATE);
        RAISE EXCEPTION 'DBV030 invalid day_of_week was accepted';
    EXCEPTION
        WHEN check_violation THEN NULL;
    END;

    INSERT INTO facility.parking_schedules (
        parking_id, day_of_week, effective_from
    )
    VALUES (parking_id, 1, CURRENT_DATE);

    BEGIN
        INSERT INTO facility.parking_schedules (
            parking_id, day_of_week, effective_from
        )
        VALUES (parking_id, 1, CURRENT_DATE);
        RAISE EXCEPTION 'DBV033 duplicate parking schedule was accepted';
    EXCEPTION
        WHEN unique_violation THEN NULL;
    END;

    INSERT INTO client.clients (type, status, first_name, last_name)
    VALUES ('FL', 'ACTIVE', 'Verify', 'Client')
    RETURNING id INTO created_client_id;

    INSERT INTO facility.vehicle_types (code, name)
    VALUES ('__VERIFY_VEHICLE_TYPE__', 'Verify vehicle type')
    RETURNING id INTO vehicle_type_id;

    INSERT INTO client.vehicles (
        client_id, vehicle_type_id, license_plate
    )
    VALUES (
        created_client_id, vehicle_type_id, '__VERIFY_PLATE__'
    )
    RETURNING id INTO created_vehicle_id;

    INSERT INTO contract.contract_templates (
        code, name, version, type, body, effective_from
    )
    VALUES (
        '__VERIFY_TEMPLATE__', 'Verify template', '__VERIFY_V1__',
        'INDIVIDUAL', 'verify', CURRENT_DATE
    )
    RETURNING id INTO template_id;

    INSERT INTO contract.contracts (
        client_id, contract_template_id, contract_number, start_date
    )
    VALUES (created_client_id, template_id, '__VERIFY_CONTRACT__', CURRENT_DATE)
    RETURNING id INTO created_contract_id;

    BEGIN
        DELETE FROM client.clients WHERE id = created_client_id;
        RAISE EXCEPTION 'DBV031 Contract -> Customer RESTRICT was not enforced';
    EXCEPTION
        WHEN foreign_key_violation THEN NULL;
    END;

    INSERT INTO contract.contract_signing_attempts (
        contract_id, attempt_no, signing_route, signing_status,
        document_version, client_signed_at, completed_at
    )
    VALUES (
        created_contract_id, 1, 'CLIENT_SMS_ACCEPTANCE', 'SIGNED',
        '__VERIFY_DOCUMENT_V1__', clock_timestamp(), clock_timestamp()
    )
    RETURNING id INTO signing_attempt_id;

    UPDATE contract.contracts
    SET current_signing_attempt_id = signing_attempt_id,
        lifecycle_status = 'ACTIVE',
        activated_at = clock_timestamp()
    WHERE id = created_contract_id;

    IF NOT EXISTS (
        SELECT 1
        FROM contract.v_access_active_contract_by_client_v1
        WHERE contract_id = created_contract_id
    ) THEN
        RAISE EXCEPTION 'DBV034 active signed contract is missing from access view';
    END IF;

    UPDATE contract.contracts
    SET lifecycle_status = 'SUSPENDED'
    WHERE id = created_contract_id;

    IF EXISTS (
        SELECT 1
        FROM contract.v_access_active_contract_by_client_v1
        WHERE contract_id = created_contract_id
    ) THEN
        RAISE EXCEPTION 'DBV035 suspended contract leaked into access view';
    END IF;

    UPDATE contract.contracts
    SET lifecycle_status = 'ACTIVE'
    WHERE id = created_contract_id;

    INSERT INTO booking.bookings (
        booking_number, vehicle_id, contract_id, tariff_id, tariff_billing_step_unit,
        tariff_billing_step_value, tariff_rate_minor, start_at,
        license_plate_snapshot, type, status
    )
    VALUES (
        '__VERIFY_BOOKING__', created_vehicle_id, created_contract_id, -1,
        'HOUR', 1, 0, clock_timestamp(),
        'VERIFY', 'SHORT_TERM', 'CONFIRMED'
    )
    RETURNING id INTO created_booking_id;

    INSERT INTO booking.bookings (
        booking_number, vehicle_id, tariff_id, tariff_billing_step_unit,
        tariff_billing_step_value, tariff_rate_minor, start_at,
        license_plate_snapshot, type, status
    )
    VALUES (
        '__VERIFY_BOOKING_CANCELLED__', -2, -1, 'HOUR', 1, 0,
        clock_timestamp(), 'VERIFY-CANCELLED', 'SHORT_TERM', 'CANCELLED'
    );

    IF NOT EXISTS (
        SELECT 1 FROM booking.v_access_active_booking_v1
        WHERE booking_id = created_booking_id
    ) OR EXISTS (
        SELECT 1 FROM booking.v_access_active_booking_v1
        WHERE vehicle_id = -2
    ) THEN
        RAISE EXCEPTION 'DBV036 active-booking view filter is incorrect';
    END IF;

    INSERT INTO payment.invoices (
        booking_id, invoice_number, type, status, amount_due_minor, issued_date
    )
    VALUES (
        created_booking_id, '__VERIFY_INVOICE__', 'SINGLE', 'OVERDUE',
        500, CURRENT_DATE
    )
    RETURNING id INTO invoice_id;

    INSERT INTO payment.debts (
        invoice_id, client_id, amount_minor, remaining_amount_minor,
        overdue_since, status
    )
    VALUES
        (invoice_id, created_client_id, 500, 300, CURRENT_DATE, 'ACTIVE'),
        (invoice_id, created_client_id, 200, 0, CURRENT_DATE, 'PAID');

    IF NOT EXISTS (
        SELECT 1
        FROM payment.v_access_financial_clearance_v1
        WHERE client_id = created_client_id
          AND active_debt_count = 1
          AND outstanding_amount_minor = 300
    ) THEN
        RAISE EXCEPTION 'DBV038 financial-clearance view filter is incorrect';
    END IF;

    INSERT INTO "session".parking_sessions (
        booking_id, entry_time, status
    )
    VALUES
        (created_booking_id, clock_timestamp(), 'ACTIVE'),
        (created_booking_id, clock_timestamp(), 'COMPLETED');

    IF (
        SELECT count(*)
        FROM "session".v_access_active_session_v1
        WHERE booking_id = created_booking_id
    ) <> 1 THEN
        RAISE EXCEPTION 'DBV037 active-session view filter is incorrect';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM access.v_access_decision_context_v1
        WHERE vehicle_id = created_vehicle_id
          AND client_id = created_client_id
          AND booking_id = created_booking_id
          AND contract_id = created_contract_id
          AND contract_status = 'ACTIVE'
          AND active_debt_count = 1
          AND outstanding_amount_minor = 300
          AND parking_session_id IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'DBV039 access decision composition is incorrect';
    END IF;

    BEGIN
        DELETE FROM booking.bookings WHERE id = created_booking_id;
        RAISE EXCEPTION 'DBV032 Session -> Booking RESTRICT was not enforced';
    EXCEPTION
        WHEN foreign_key_violation THEN NULL;
    END;
END
$verify_dml$;

ROLLBACK;

\echo 'verify-modular-integrity.sql: all checks passed'
