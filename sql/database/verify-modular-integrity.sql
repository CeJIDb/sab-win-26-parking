\set ON_ERROR_STOP on

-- Run after postgresql-bootstrap.sql in the same database.
BEGIN;

-- Structural catalog checks live in schema-manifest-postgres.mjs.
-- This verifier keeps only transactional DML and behavioral invariants.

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
        -- PostgreSQL 18 reports ON DELETE RESTRICT as SQLSTATE 23001;
        -- older releases used the generic foreign-key violation SQLSTATE.
        WHEN foreign_key_violation OR restrict_violation THEN NULL;
    END;
END
$verify_dml$;

ROLLBACK;

\echo 'verify-modular-integrity.sql: all checks passed'
