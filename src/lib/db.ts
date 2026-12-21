import crypto from "crypto";
import { Pool, type PoolClient } from "pg";
import { BASE_FLEET, FLEET, SALOON_MAKES, SALOON_MODEL, applyFleetChanges, fleetModels, joinableModels, modelById, vehicleById, type FleetChange } from "./fleet";
import {
  AGREEMENT_VERSION,
  LICENCE_ON_FILE_MONTHS,
  MAX_DRIVERS,
  cleanImage,
  bookingSchedule,
  damageLimitFor,
  mileageFor,
  type BookingDocuments,
  type DriverDoc,
  type LicenceOnFile,
  type SignatureDoc,
  type StoredDocuments,
} from "./documents";
import { VEHICLE_RECORDS } from "./vehicleRecords";
import { FUEL_LEVELS, type GateItem, type VehicleJob } from "./vehicleJobs";
import type { CalendarBooking } from "./ics";
import { canOverrideWorkshop, canUseCalendarLink } from "./access";
import { fetchWorkshopStatus, plateKey as workshopPlateKey, type WorkshopJobCard } from "./workshopStatus";
import { contractEmailReady, sendContractEmail, siteUrl } from "./notify";
import {
  addDays,
  assessBooking,
  assessmentError,
  bookingMessage,
  dateProblem,
  dayNumber,
  exclusiveEnd,
  hireDays,
  HOURS,
  normaliseMpesa,
  outOfHours,
  PICKUP_LOCATIONS,
  rangesOverlap,
  todayNairobi,
  type AvailabilityResponse,
  type BookingInput,
  type PublicBookingResult,
  type PublicModelCard,
  type PaymentEntry,
  type DaysCharged,
  type StaffBooking,
  type VehicleCategory,
  ksh,
  deskDeliveryQuote,
  cleanInsurer,
  emptyInsurer,
  formatDayShort,
  type InsurerDetails,
  PROFORMA_START,
  type ExtraVehicle,
} from "./hire";
import { staffForcePasswordEnabled } from "./staffPassword";
import { sendStaffEmail, staffMailConfigured } from "./mail";

const SESSION_DAYS = 14;
const LOGIN_LIMIT = 8; // wrong passwords per username in 15 minutes before sign-in is paused
const RESET_LIMIT = 5; // reset emails per address in an hour
const RESET_HOURS = 1; // how long a reset link stays valid
const SETUP_MESSAGE =
  "Staff sign-in is not ready. In the Vercel project, add HIRE_STAFF_USERNAME and HIRE_STAFF_PASSWORD (at least 8 characters) for Production, Preview, and Development, then redeploy.";
const RESET_SENT_MESSAGE =
  "If that email belongs to a hire desk account, a reset link has been sent. Check your inbox (and spam). The link works for one hour.";

type Busy = { vehicleId: string; pickup: string; returnOn: string };

const globalForPg = globalThis as unknown as { hirePool?: Pool; hireReady?: Promise<void> };

function redact(error: unknown) {
  const message = error instanceof Error ? error.message : "Database error";
  return message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]");
}

function pool() {
  if (!process.env.DATABASE_URL) return null;
  if (!globalForPg.hirePool) {
    const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
    const next = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: local ? undefined : { rejectUnauthorized: false },
      max: 3,
      connectionTimeoutMillis: 8000,
      idleTimeoutMillis: 20000,
    });
    next.on("error", (error) => {
      console.error("hire db pool", redact(error));
    });
    globalForPg.hirePool = next;
  }
  return globalForPg.hirePool;
}

export function databaseConfigured() {
  return Boolean(process.env.DATABASE_URL);
}

export function setupMessage() {
  return SETUP_MESSAGE;
}

async function setup() {
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  await db.query(`
    CREATE TABLE IF NOT EXISTS vehicles (
      id text PRIMARY KEY,
      model text NOT NULL,
      plate text NOT NULL UNIQUE,
      category text NOT NULL,
      seats integer NOT NULL,
      daily_rate integer NOT NULL,
      addon integer NOT NULL,
      active boolean NOT NULL DEFAULT true
    );
    CREATE TABLE IF NOT EXISTS staff_users (
      id serial PRIMARY KEY,
      username text NOT NULL UNIQUE,
      password_hash text NOT NULL,
      salt text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS staff_sessions (
      token_hash text PRIMARY KEY,
      staff_id integer NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
      expires_at timestamptz NOT NULL
    );
    -- Failed desk sign-ins, to slow down password guessing (see loginStaff). Rows older than a day are removed.
    CREATE TABLE IF NOT EXISTS staff_login_failures (
      username text NOT NULL,
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS staff_login_failures_idx ON staff_login_failures (username, at);
    CREATE TABLE IF NOT EXISTS bookings (
      id uuid PRIMARY KEY,
      reference text NOT NULL UNIQUE,
      vehicle_id text REFERENCES vehicles(id),
      model_name text NOT NULL,
      customer_name text NOT NULL,
      email text NOT NULL,
      phone text NOT NULL,
      pickup_on date NOT NULL,
      return_on date NOT NULL,
      pickup_time text NOT NULL,
      return_time text NOT NULL,
      pickup_location text NOT NULL,
      delivery_mode text NOT NULL,
      delivery_summary text NOT NULL,
      delivery_detail text NOT NULL DEFAULT '',
      delivery_manual boolean NOT NULL DEFAULT false,
      days integer NOT NULL,
      daily_rate integer NOT NULL,
      hire_total integer NOT NULL,
      insurance_total integer NOT NULL,
      delivery_fee integer,
      total_due integer NOT NULL,
      ooh boolean NOT NULL DEFAULT false,
      ooh_note text NOT NULL DEFAULT '',
      mpesa_code text NOT NULL DEFAULT '',
      status text NOT NULL,
      staff_note text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      confirmed_at timestamptz,
      closed_at timestamptz,
      CONSTRAINT bookings_status_check CHECK (
        status IN ('quote', 'cancelled')
        OR (status IN ('pending', 'confirmed') AND vehicle_id IS NOT NULL)
      )
    );
    -- Part payments, entered by staff on the desk. Added after launch, so existing bookings start at 0.
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS amount_paid integer NOT NULL DEFAULT 0;
    -- Unpaid website holds are flagged on the desk after 24 hours (staff chase or release them by hand).
    -- source: 'website' or 'desk' (desk bookings aren't flagged). held_at: when the vehicle was first held
    -- (a quote is held later than it was made).
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'website';
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS held_at timestamptz;
    UPDATE bookings SET source = 'desk' WHERE source = 'website' AND staff_note LIKE 'Added on the desk by%';
    -- Discounts given by staff on the desk (Homer, Nov 2026). The customer books at the normal price; staff can
    -- then take a whole-shilling discount off. total_due is the price after the discount.
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS discount integer NOT NULL DEFAULT 0;
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS discount_note text NOT NULL DEFAULT '';
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS discount_by text NOT NULL DEFAULT '';
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS discount_at timestamptz;
    -- Overlapping bookings on one vehicle (Homer, Nov 2026): only staff on the desk can make one, by choosing the
    -- number plate and approving the overlap with a reason (for example a friend collecting the day another
    -- hire returns). Website bookings never overlap.
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS overlap_approved boolean NOT NULL DEFAULT false;
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS overlap_note text NOT NULL DEFAULT '';
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS overlap_by text NOT NULL DEFAULT '';
    -- Discount codes issued by staff (Homer, Nov 2026). Customers type one in at checkout. kind 'percent' takes
    -- value % off the hire charge, 'amount' takes value KSh off it (never below 0); the waiver and delivery are
    -- not discounted. max_uses null = no limit; expires_on null = no expiry (last day the code works).
    CREATE TABLE IF NOT EXISTS discount_codes (
      code text PRIMARY KEY,
      kind text NOT NULL CHECK (kind IN ('percent', 'amount')),
      value integer NOT NULL CHECK (value > 0),
      note text NOT NULL DEFAULT '',
      max_uses integer,
      uses integer NOT NULL DEFAULT 0,
      expires_on date,
      active boolean NOT NULL DEFAULT true,
      created_by text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now()
    );
    -- When each staff member last opened the new-bookings bell on the desk.
    CREATE TABLE IF NOT EXISTS staff_seen (
      username text PRIMARY KEY,
      bookings_seen_at timestamptz NOT NULL DEFAULT now()
    );
    -- Private calendar links (Google Calendar, Apple Calendar, Outlook): one secret key per staff member,
    -- removed with the staff member. Anyone with the link can read the bookings, so it can be reset.
    CREATE TABLE IF NOT EXISTS staff_calendar_links (
      staff_id integer PRIMARY KEY REFERENCES staff_users(id) ON DELETE CASCADE,
      token text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    -- Payments recorded on the desk (code, amount, who, when), used to spot a code used twice.
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_log jsonb NOT NULL DEFAULT '[]'::jsonb;
    -- Desk logins have a role (Homer, 2 Dec 2026): 'staff' (the whole hire desk) or 'askari' (the gate log only:
    -- mileage and fuel when hire cars go out and come back). Every desk feature refuses an askari login.
    ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'staff';
    -- Email for password-reset links (Homer, Dec 2026). Empty until set on Team; unique when present.
    ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS email text NOT NULL DEFAULT '';
    CREATE UNIQUE INDEX IF NOT EXISTS staff_users_email_unique ON staff_users (lower(email)) WHERE email <> '';
    CREATE TABLE IF NOT EXISTS staff_password_resets (
      token_hash text PRIMARY KEY,
      staff_id integer NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
      expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS staff_password_resets_staff_idx ON staff_password_resets (staff_id);
    -- Rate-limit forgot-password emails (see requestStaffPasswordReset).
    CREATE TABLE IF NOT EXISTS staff_reset_requests (
      email text NOT NULL,
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS staff_reset_requests_idx ON staff_reset_requests (email, at);
    -- Who set the price by hand on the desk (Edit → Price). '' means the standard price (days × daily rate).
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS price_set_by text NOT NULL DEFAULT '';
    -- Insurance company bookings and invoices (Homer, 8 Dec 2026). insurer: the company's details and who
    -- authorised the hire (lib/hire.ts InsurerDetails); null for an ordinary customer. invoice_number: given the
    -- first time the invoice is downloaded, counting up from the starting number in hire_settings.
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS insurer jsonb;
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS invoice_number integer;
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS invoice_date date;
    CREATE UNIQUE INDEX IF NOT EXISTS bookings_invoice_number_idx ON bookings (invoice_number) WHERE invoice_number IS NOT NULL;
    -- Pro-forma invoices (Homer, 10 Dec 2026): their own numbers from 1000, given when the vehicle is held, so the
    -- customer can download one when booking. The final invoice number is given when the car is collected.
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS proforma_number integer;
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS proforma_date date;
    CREATE UNIQUE INDEX IF NOT EXISTS bookings_proforma_number_idx ON bookings (proforma_number) WHERE proforma_number IS NOT NULL;
    -- Replacement and extra cars on a booking (Homer, 10 Dec 2026), e.g. a saloon for three days while the hired
    -- Prado is repaired. Each is a row in bookings with parent_id set to the main booking, so it holds that vehicle
    -- for those days (availability, calendar, gate log, Performance) like any hire. Its hire_total is its charge; its
    -- total_due is 0 because the main booking's total includes it, and it shows on the main booking's one invoice.
    -- It keeps the main booking's status (the trigger below), and is left out of the desk's booking lists.
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS parent_id uuid;
    -- A car added to a booking is a replacement (e.g. while the hired car is repaired; free unless charged) or an
    -- extra car (charged), kept apart so the desk can see the amounts (Homer, 14 Dec 2026). Null on main bookings.
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS extra_kind text;
    -- The hire contract (Homer, 14 Dec 2026): issued when a booking is made, signed on the desk screen, by a link
    -- sent to the customer, or at checkout on the website. When the cars on a signed booking change, the contract
    -- is amended (a new version of the same contract, to be signed), not issued again. cars: the cars it covers.
    CREATE TABLE IF NOT EXISTS booking_contracts (
      id serial PRIMARY KEY,
      booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      version integer NOT NULL,
      reason text NOT NULL DEFAULT '',
      cars text NOT NULL DEFAULT '',
      schedule jsonb NOT NULL,
      agreement_version text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      created_by text NOT NULL DEFAULT '',
      sign_token text UNIQUE,
      signature jsonb,
      signed_at timestamptz,
      signed_via text,
      UNIQUE (booking_id, version)
    );
    -- Contract links emailed to the customer (Homer, 14 Dec 2026): automatically when a version is issued, or
    -- from the desk. status: 'sent' or 'failed' (detail says why).
    CREATE TABLE IF NOT EXISTS contract_messages (
      id serial PRIMARY KEY,
      booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      version integer NOT NULL,
      channel text NOT NULL,
      recipient text NOT NULL DEFAULT '',
      status text NOT NULL,
      detail text NOT NULL DEFAULT '',
      sent_at timestamptz NOT NULL DEFAULT now(),
      sent_by text NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS contract_messages_booking_idx ON contract_messages (booking_id);
    CREATE INDEX IF NOT EXISTS bookings_parent_idx ON bookings (parent_id) WHERE parent_id IS NOT NULL;
    CREATE OR REPLACE FUNCTION bookings_sync_extra_status() RETURNS trigger AS $fn$
    BEGIN
      UPDATE bookings SET status = NEW.status,
             confirmed_at = CASE WHEN NEW.status = 'confirmed' THEN COALESCE(confirmed_at, now()) ELSE confirmed_at END
       WHERE parent_id = NEW.id AND status <> 'cancelled' AND status <> NEW.status;
      RETURN NEW;
    END;
    $fn$ LANGUAGE plpgsql;
    -- Made once (dropping and making it again on every server start briefly locked the bookings table). If the
    -- trigger's WHEN or timing ever changes, drop it here first; the function above is always brought up to date.
    DO $tg$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'bookings_sync_extra_status' AND tgrelid = 'bookings'::regclass) THEN
        CREATE TRIGGER bookings_sync_extra_status AFTER UPDATE OF status ON bookings
          FOR EACH ROW WHEN (NEW.parent_id IS NULL AND NEW.status IS DISTINCT FROM OLD.status)
          EXECUTE FUNCTION bookings_sync_extra_status();
      END IF;
    END
    $tg$;
    -- A company's KRA PIN on an ordinary (non-insurance) booking, printed on its invoice (Homer, 10 Dec 2026).
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS customer_pin text NOT NULL DEFAULT '';
    -- Regular customers and companies (Homer, 10 Dec 2026): uploaded from the company list spreadsheet and saved
    -- from desk bookings, so their details fill in when they book again. insurer: shown in the insurance company list.
    CREATE TABLE IF NOT EXISTS customer_directory (
      id serial PRIMARY KEY,
      name text NOT NULL,
      name_key text NOT NULL UNIQUE,
      insurer boolean NOT NULL DEFAULT false,
      kra_pin text NOT NULL DEFAULT '',
      address text NOT NULL DEFAULT '',
      contact_name text NOT NULL DEFAULT '',
      contact_phone text NOT NULL DEFAULT '',
      contact_email text NOT NULL DEFAULT '',
      phone text NOT NULL DEFAULT '',
      email text NOT NULL DEFAULT '',
      payment_days integer,
      source text NOT NULL DEFAULT 'booking',
      updated_at timestamptz NOT NULL DEFAULT now(),
      updated_by text NOT NULL DEFAULT ''
    );
    -- The accountant's corrections to the performance figures (Homer, 9 Dec 2026): one row per vehicle and day.
    -- status 'in' / 'out' / 'ws' (null = as booked) and income net of VAT (null = as booked). The bookings are never
    -- changed; the performance section and its report use these instead of the booked figures for that day.
    CREATE TABLE IF NOT EXISTS report_corrections (
      vehicle_id text NOT NULL,
      day date NOT NULL,
      status text,
      income numeric(12, 2),
      comment text NOT NULL DEFAULT '',
      changed_by text NOT NULL DEFAULT '',
      changed_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (vehicle_id, day)
    );
    -- Invoice versions (Homer, 8 Dec 2026): once a booking has an invoice number, an edit that changes what the
    -- invoice shows (dates, vehicle, driver, prices or the insurance details) keeps the number, adds one to the
    -- version and records what changed, by whom and when.
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS invoice_version integer NOT NULL DEFAULT 1;
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS invoice_revised_on date;
    CREATE TABLE IF NOT EXISTS invoice_revisions (
      booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      version integer NOT NULL,
      changed_at timestamptz NOT NULL DEFAULT now(),
      changed_by text NOT NULL DEFAULT '',
      changes text NOT NULL DEFAULT '',
      PRIMARY KEY (booking_id, version)
    );
    CREATE TABLE IF NOT EXISTS hire_settings (
      key text PRIMARY KEY,
      value text NOT NULL,
      updated_by text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    -- The insurance company's authorisation (a letter, email or LPO as a PDF or photo), one per booking.
    CREATE TABLE IF NOT EXISTS insurer_authorisations (
      booking_id uuid PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
      file bytea NOT NULL,
      mime text NOT NULL,
      file_name text NOT NULL DEFAULT '',
      uploaded_by text NOT NULL DEFAULT '',
      uploaded_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS bookings_vehicle_status_idx ON bookings (vehicle_id, status);
    CREATE INDEX IF NOT EXISTS bookings_created_idx ON bookings (created_at DESC);
    -- Licence photos, extra drivers and the signed hire agreement for a website booking (one row per booking).
    -- Personal data: only returned to signed-in staff. Removed with the booking.
    CREATE TABLE IF NOT EXISTS booking_documents (
      booking_id uuid PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
      drivers jsonb NOT NULL,
      signature jsonb NOT NULL,
      agreement_version text NOT NULL,
      signed_at timestamptz NOT NULL DEFAULT now()
    );
    -- Licences kept on file for returning customers, only when the customer ticked the consent box.
    -- One per email. Reused at checkout when the email and mobile number both match, for LICENCE_ON_FILE_MONTHS.
    -- The Booking Schedule the customer agreed to (revised hire agreement, clause 14.1). Older bookings have none.
    ALTER TABLE booking_documents ADD COLUMN IF NOT EXISTS schedule jsonb;
    -- Whether the first driver's licence was reused from file, kept beside the photos so the desk's bookings list
    -- doesn't read every licence photo to show its tag (Homer, 14 Dec 2026). Filled in once for older rows.
    ALTER TABLE booking_documents ADD COLUMN IF NOT EXISTS from_file boolean;
    -- Days charged (Homer, 21 Dec 2026): when the client, often an insurance company, pays for fewer days than the
    -- car was out. {days, fullHire, fullInsurance, note, by, at}: hire_total and insurance_total hold the reduced
    -- charges; fullHire/fullInsurance are the charges for every day, to go back to. NULL: every day is charged.
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS days_charged jsonb;
    UPDATE booking_documents SET from_file = COALESCE(drivers->0->>'fromFile' = 'true', false) WHERE from_file IS NULL;
    CREATE TABLE IF NOT EXISTS customer_licences (
      email text PRIMARY KEY,
      phone_key text NOT NULL,
      customer_name text NOT NULL,
      licence jsonb NOT NULL,
      booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL,
      reference text NOT NULL DEFAULT '',
      saved_at timestamptz NOT NULL DEFAULT now()
    );
    -- Customer reviews. One per booking; the token is the private key in the customer's review link.
    -- status: requested (link made), skipped, pending (waiting for staff), approved (shown on the website), hidden.
    CREATE TABLE IF NOT EXISTS reviews (
      booking_id uuid PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
      token text NOT NULL UNIQUE,
      status text NOT NULL DEFAULT 'requested',
      rating integer,
      comment text NOT NULL DEFAULT '',
      display_name text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      submitted_at timestamptz,
      decided_at timestamptz,
      decided_by text NOT NULL DEFAULT '',
      CONSTRAINT reviews_status_check CHECK (status IN ('requested', 'skipped', 'pending', 'approved', 'hidden')),
      CONSTRAINT reviews_rating_check CHECK (rating IS NULL OR rating BETWEEN 1 AND 5)
    );
    -- Private feedback (Homer, 3 Dec 2026): sent from /feedback, the link staff give a customer who has had a problem.
    -- Only seen on the hire desk; never published on the website and never sent to Google.
    CREATE TABLE IF NOT EXISTS customer_feedback (
      id uuid PRIMARY KEY,
      name text NOT NULL DEFAULT '',
      contact text NOT NULL DEFAULT '',
      reference text NOT NULL DEFAULT '',
      rating integer CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
      message text NOT NULL,
      sender_hash text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      handled_at timestamptz,
      handled_by text NOT NULL DEFAULT '',
      handled_note text NOT NULL DEFAULT ''
    );
    -- Vehicle records that staff keep up to date on the desk (odometer, year, condition notes).
    -- updated_at is also how the desk knows a vehicle has been checked since it last came back from a hire.
    CREATE TABLE IF NOT EXISTS vehicle_records (
      vehicle_id text PRIMARY KEY REFERENCES vehicles(id),
      year integer,
      odometer_km integer,
      notes text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now(),
      updated_by text NOT NULL DEFAULT ''
    );
    -- Past jobs on a vehicle (Vehicle records → Past jobs): fuel and odometer out and in, and notes, for each hire
    -- the vehicle went out on. One row per booking and vehicle (a booking moved to another plate keeps its log).
    CREATE TABLE IF NOT EXISTS vehicle_job_logs (
      booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      vehicle_id text NOT NULL REFERENCES vehicles(id),
      fuel_out text NOT NULL DEFAULT '',
      fuel_in text NOT NULL DEFAULT '',
      km_out integer,
      km_in integer,
      notes text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now(),
      updated_by text NOT NULL DEFAULT '',
      PRIMARY KEY (booking_id, vehicle_id)
    );
    CREATE INDEX IF NOT EXISTS vehicle_job_logs_vehicle_idx ON vehicle_job_logs (vehicle_id);
    -- From the workshop app (every few minutes): a hire car with a job card that is not completed is in the
    -- workshop and cannot be hired; odometer_* is the workshop's highest reading (test drives, check-in/out).
    CREATE TABLE IF NOT EXISTS workshop_status (
      vehicle_id text PRIMARY KEY REFERENCES vehicles(id),
      in_workshop boolean NOT NULL DEFAULT false,
      jobs jsonb NOT NULL DEFAULT '[]'::jsonb,
      odometer_km integer,
      odometer_at text,
      odometer_source text NOT NULL DEFAULT '',
      synced_at timestamptz NOT NULL DEFAULT now()
    );
    -- Vehicles added or removed on the desk (Vehicle records, Homer 8 Dec 2026). added = true: a vehicle bought
    -- since the fleet list in lib/fleet.ts. A vehicle is removed while removed_at is set; its past bookings are kept.
    CREATE TABLE IF NOT EXISTS fleet_changes (
      vehicle_id text PRIMARY KEY,
      added boolean NOT NULL DEFAULT false,
      make text NOT NULL DEFAULT '',
      model text NOT NULL DEFAULT '',
      plate text NOT NULL DEFAULT '',
      category text NOT NULL DEFAULT 'saloon',
      seats integer NOT NULL DEFAULT 5,
      daily_rate integer NOT NULL DEFAULT 0,
      addon integer NOT NULL DEFAULT 0,
      added_by text NOT NULL DEFAULT '',
      added_at timestamptz,
      removed_by text NOT NULL DEFAULT '',
      removed_at timestamptz
    );
  `);

  // The fleet in use: the list in lib/fleet.ts with the desk's additions and removals (before the vehicles sync).
  await loadFleetChanges(db);

  // Every vehicle in one query (one at a time was 31 trips to the database on every server start).
  {
    await db.query(
      `INSERT INTO vehicles (id, model, plate, category, seats, daily_rate, addon, active)
       SELECT id, model, plate, category, seats, daily_rate, addon, true
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::int[], $6::int[], $7::int[])
            AS v(id, model, plate, category, seats, daily_rate, addon)
       ON CONFLICT (id) DO UPDATE SET
         model = EXCLUDED.model,
         plate = EXCLUDED.plate,
         category = EXCLUDED.category,
         seats = EXCLUDED.seats,
         daily_rate = EXCLUDED.daily_rate,
         addon = EXCLUDED.addon,
         active = true`,
      [
        FLEET.map((v) => v.id),
        FLEET.map((v) => v.model),
        FLEET.map((v) => v.plate),
        FLEET.map((v) => v.category),
        FLEET.map((v) => v.seats),
        FLEET.map((v) => v.rate),
        FLEET.map((v) => v.addon),
      ],
    );
  }
  await db.query(`UPDATE vehicles SET active = false WHERE NOT (id = ANY($1::text[]))`, [FLEET.map((vehicle) => vehicle.id)]);
  // All saloons are booked as one model now (lib/fleet.ts). Bookings made before name the make (for example
  // "Toyota Axio"); point them at the shared model so they still match their vehicles when edited or moved.
  await db.query(`UPDATE bookings SET model_name = $1 WHERE model_name = ANY($2::text[])`, [SALOON_MODEL, SALOON_MAKES]);

  // First run only: start each vehicle record from the fleet list. Existing records are never overwritten.
  await db.query(
    `INSERT INTO vehicle_records (vehicle_id, year, odometer_km, updated_by)
     SELECT id, year, km, 'fleet list' FROM unnest($1::text[], $2::int[], $3::int[]) AS r(id, year, km)
     ON CONFLICT (vehicle_id) DO NOTHING`,
    [FLEET.map((v) => v.id), FLEET.map((v) => VEHICLE_RECORDS[v.id]?.year ?? null), FLEET.map((v) => VEHICLE_RECORDS[v.id]?.km ?? null)],
  );

  await applyStaffEnvCredentials(db);
}

// First desk login, or a one-shot password reset when everyone is locked out.
// HIRE_STAFF_FORCE_PASSWORD=1 updates (or creates) HIRE_STAFF_USERNAME with HIRE_STAFF_PASSWORD,
// clears that person's sessions, then you remove the force flag from Vercel and redeploy.
async function applyStaffEnvCredentials(db: Pool) {
  const username = String(process.env.HIRE_STAFF_USERNAME || "").trim().toLowerCase();
  const password = String(process.env.HIRE_STAFF_PASSWORD || "");
  const forceReset = staffForcePasswordEnabled(process.env.HIRE_STAFF_FORCE_PASSWORD);
  const count = await db.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM staff_users");
  const empty = count.rows[0].n === 0;

  if (!empty && !forceReset) return;

  if (!username || !password) {
    console.error(
      forceReset
        ? "Hire desk: HIRE_STAFF_FORCE_PASSWORD is set, but HIRE_STAFF_USERNAME and HIRE_STAFF_PASSWORD are missing."
        : "Hire desk: HIRE_STAFF_USERNAME and HIRE_STAFF_PASSWORD are not set.",
    );
    return;
  }
  if (password.length < 8 || !/^[a-z0-9._-]{3,40}$/.test(username)) {
    console.error("Hire desk: staff username or password does not meet the rules. Password needs at least 8 characters.");
    return;
  }

  const { salt, hash } = hashPassword(password);
  if (empty) {
    await db.query("INSERT INTO staff_users (username, password_hash, salt) VALUES ($1, $2, $3)", [username, hash, salt]);
    return;
  }

  const updated = await db.query<{ id: number }>(
    `UPDATE staff_users SET password_hash = $2, salt = $3 WHERE username = $1 RETURNING id`,
    [username, hash, salt],
  );
  let staffId = updated.rows[0]?.id;
  if (!staffId) {
    const created = await db.query<{ id: number }>(
      "INSERT INTO staff_users (username, password_hash, salt) VALUES ($1, $2, $3) RETURNING id",
      [username, hash, salt],
    );
    staffId = created.rows[0].id;
  }
  await db.query("DELETE FROM staff_sessions WHERE staff_id = $1", [staffId]);
  await db.query("DELETE FROM staff_login_failures WHERE username = $1", [username]);
  console.error(
    "Hire desk: password for " +
      username +
      " was reset from env. Remove HIRE_STAFF_FORCE_PASSWORD from Vercel and redeploy.",
  );
}


export async function ensureReady() {
  if (!globalForPg.hireReady) {
    globalForPg.hireReady = setup().catch((error) => {
      globalForPg.hireReady = undefined;
      throw error;
    });
  }
  await globalForPg.hireReady;
  // Another server may have added or removed a vehicle: check the desk's fleet changes at most every 15 seconds.
  if (Date.now() - fleetLoadedAt > 15_000) {
    const db = pool();
    if (db) await loadFleetChanges(db).catch(() => undefined);
  }
  // Which cars are in the workshop (waits only for the first check after a server starts).
  await refreshWorkshopStatus();
}

// ---------- Workshop link ----------

const WORKSHOP_SYNC_MS = 2 * 60 * 1000;
const workshopSync = globalThis as unknown as { workshopSyncedAt?: number; workshopSyncing?: Promise<void> };

// Pull the workshop's status for every hire car into workshop_status, and raise each car's odometer to the
// workshop's reading when that is higher. If the workshop cannot be reached, the last status is kept.
async function syncWorkshopStatus() {
  const db = pool();
  if (!db) return;
  // The hire site's own list is the master list: ask the workshop about these plates, whoever it has them under.
  const vehicles = await db.query<{ id: string; plate: string }>(`SELECT id, plate FROM vehicles`);
  const cars = await fetchWorkshopStatus(vehicles.rows.map((vehicle) => vehicle.plate));
  workshopSync.workshopSyncedAt = Date.now();
  if (!cars) return;
  for (const vehicle of vehicles.rows) {
    const car = cars.get(workshopPlateKey(vehicle.plate));
    await db.query(
      `INSERT INTO workshop_status (vehicle_id, in_workshop, jobs, odometer_km, odometer_at, odometer_source, synced_at)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6, now())
       ON CONFLICT (vehicle_id) DO UPDATE SET
         in_workshop = EXCLUDED.in_workshop, jobs = EXCLUDED.jobs, odometer_km = EXCLUDED.odometer_km,
         odometer_at = EXCLUDED.odometer_at, odometer_source = EXCLUDED.odometer_source, synced_at = now()`,
      [
        vehicle.id,
        Boolean(car?.inWorkshop),
        JSON.stringify(car?.jobs || []),
        car?.odometer?.km ?? null,
        car?.odometer?.at ?? null,
        car?.odometer ? car.odometer.source : "",
      ],
    );
    if (car?.odometer) {
      // Only ever upwards. updated_at is left alone: it is how the desk knows a car was checked after a hire.
      await db.query(
        `INSERT INTO vehicle_records (vehicle_id, odometer_km, updated_at, updated_by)
         VALUES ($1, $2, to_timestamp(0), 'Workshop')
         ON CONFLICT (vehicle_id) DO UPDATE SET odometer_km = EXCLUDED.odometer_km
         WHERE vehicle_records.odometer_km IS NULL OR vehicle_records.odometer_km < EXCLUDED.odometer_km`,
        [vehicle.id, car.odometer.km],
      );
    }
  }
}

// Fresh enough workshop status: wait for the first sync, then refresh in the background every 2 minutes.
export async function refreshWorkshopStatus(wait = false) {
  const stale = Date.now() - (workshopSync.workshopSyncedAt || 0) > WORKSHOP_SYNC_MS;
  if (stale && !workshopSync.workshopSyncing) {
    workshopSync.workshopSyncing = syncWorkshopStatus()
      .catch(() => console.error("workshop status sync failed"))
      .finally(() => {
        workshopSync.workshopSyncing = undefined;
      });
  }
  if ((wait || !workshopSync.workshopSyncedAt) && workshopSync.workshopSyncing) await workshopSync.workshopSyncing;
}

export type WorkshopStatusRow = {
  inWorkshop: boolean;
  jobs: WorkshopJobCard[];
  odometerKm: number | null;
  odometerAt: string | null;
  odometerSource: string;
  syncedAt: string;
};

// Staff desk: the workshop status of every car, by vehicle id.
export async function listWorkshopStatus(): Promise<Record<string, WorkshopStatusRow>> {
  await ensureReady();
  const db = pool();
  if (!db) return {};
  const result = await db.query<{
    vehicle_id: string;
    in_workshop: boolean;
    jobs: WorkshopJobCard[];
    odometer_km: number | null;
    odometer_at: string | null;
    odometer_source: string;
    synced_at: Date;
  }>(`SELECT vehicle_id, in_workshop, jobs, odometer_km, odometer_at, odometer_source, synced_at FROM workshop_status`);
  const out: Record<string, WorkshopStatusRow> = {};
  for (const row of result.rows) {
    out[row.vehicle_id] = {
      inWorkshop: Boolean(row.in_workshop),
      jobs: Array.isArray(row.jobs) ? row.jobs : [],
      odometerKm: row.odometer_km === null ? null : Number(row.odometer_km),
      odometerAt: row.odometer_at,
      odometerSource: row.odometer_source || "",
      syncedAt: new Date(row.synced_at).toISOString(),
    };
  }
  return out;
}

async function carsInWorkshop(client: Pool | PoolClient) {
  const result = await client.query<{ vehicle_id: string; jobs: WorkshopJobCard[] }>(
    `SELECT vehicle_id, jobs FROM workshop_status WHERE in_workshop`,
  );
  return new Map(result.rows.map((row) => [row.vehicle_id, Array.isArray(row.jobs) ? row.jobs : []]));
}

function workshopJobText(jobs: WorkshopJobCard[]) {
  const numbers = jobs.map((job) => job.jobNumber).filter(Boolean);
  return numbers.length ? " (job " + numbers.join(", ") + ")" : "";
}

let fleetLoadedAt = 0;

async function loadFleetChanges(db: Pool | PoolClient) {
  const result = await db.query(
    `SELECT vehicle_id, added, make, model, plate, category, seats, daily_rate, addon, removed_at FROM fleet_changes`,
  );
  const changes: FleetChange[] = result.rows.map((row) => ({
    vehicleId: String(row.vehicle_id),
    added: Boolean(row.added),
    make: String(row.make),
    model: String(row.model),
    plate: String(row.plate),
    category: (["saloon", "suv", "4x4"].includes(row.category) ? row.category : "saloon") as FleetChange["category"],
    seats: Number(row.seats),
    rate: Number(row.daily_rate),
    addon: Number(row.addon),
    removedAt: row.removed_at ? new Date(row.removed_at).toISOString() : null,
  }));
  applyFleetChanges(changes);
  fleetLoadedAt = Date.now();
}

// ---- Adding and removing vehicles on the desk (Vehicle records; Homer and James only, see lib/access.ts) ----

export type RemovedVehicle = { id: string; make: string; plate: string; category: string; removedBy: string; removedAt: string };

export async function listRemovedVehicles(): Promise<RemovedVehicle[]> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query(
    `SELECT vehicle_id, added, make, plate, category, removed_by, removed_at FROM fleet_changes
     WHERE removed_at IS NOT NULL ORDER BY removed_at DESC`,
  );
  return result.rows.map((row) => {
    const base = BASE_FLEET.find((v) => v.id === row.vehicle_id);
    return {
      id: String(row.vehicle_id),
      make: row.added ? String(row.make) : base?.make || "",
      plate: row.added ? String(row.plate) : base?.plate || "",
      category: row.added ? String(row.category) : base?.category || "",
      removedBy: String(row.removed_by),
      removedAt: new Date(row.removed_at).toISOString(),
    };
  });
}

function cleanPlate(value: unknown) {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9 ]/g, "").replace(/\s+/g, " ").trim();
}
const plateKey = (plate: string) => plate.replace(/\s/g, "");

// Add a vehicle that joins one of the models in the fleet list (its price, cover rate, seats and photo).
export async function addFleetVehicle(
  raw: { model?: unknown; make?: unknown; plate?: unknown; year?: unknown; km?: unknown },
  by: string,
) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const join = joinableModels().find((m) => m.model === String(raw.model ?? ""));
  if (!join) throw staffError("Choose which model the vehicle is booked as.", 400);
  const plate = cleanPlate(raw.plate);
  if (plate.length < 5 || plate.length > 12) throw staffError("Enter the number plate, for example KDA 123B.", 400);
  const make = join.category === "saloon" ? String(raw.make ?? "").replace(/\s+/g, " ").trim().slice(0, 60) : join.model;
  if (make.length < 3) throw staffError("Enter the make and model, for example Toyota Axio.", 400);
  const whole = (value: unknown) => {
    const text = String(value ?? "").trim().replace(/[,\s]/g, "");
    if (!text) return null;
    return /^\d+$/.test(text) ? Number(text) : NaN;
  };
  const year = whole(raw.year);
  const thisYear = Number(todayNairobi().slice(0, 4));
  if (year !== null && (Number.isNaN(year) || year < 1950 || year > thisYear + 1)) {
    throw staffError("Enter the year as four digits, for example 2015, or leave it blank.", 400);
  }
  const km = whole(raw.km);
  if (km !== null && (Number.isNaN(km) || km > 3_000_000)) throw staffError("Enter the odometer in whole kilometres, or leave it blank.", 400);

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE fleet_changes IN EXCLUSIVE MODE");
    const known = await client.query<{ id: string; plate: string; active: boolean }>(`SELECT id, plate, active FROM vehicles`);
    const same = known.rows.find((row) => plateKey(row.plate) === plateKey(plate));
    if (same) {
      throw staffError(
        same.active
          ? plate + " is already in the fleet."
          : plate + " was removed from the fleet. Find it under Removed vehicles and press Put back.",
        409,
      );
    }
    const numbers = known.rows.map((row) => Number(/^v(\d+)$/.exec(row.id)?.[1] || 0));
    const id = "v" + (Math.max(0, ...numbers) + 1);
    const model = join.category === "saloon" ? SALOON_MODEL : join.model;
    await client.query(
      `INSERT INTO fleet_changes (vehicle_id, added, make, model, plate, category, seats, daily_rate, addon, added_by, added_at)
       VALUES ($1, true, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
      [id, make, model, plate, join.category, join.seats, join.rate, join.addon, by],
    );
    await client.query(
      `INSERT INTO vehicles (id, model, plate, category, seats, daily_rate, addon, active) VALUES ($1, $2, $3, $4, $5, $6, $7, true)`,
      [id, model, plate, join.category, join.seats, join.rate, join.addon],
    );
    await client.query(
      `INSERT INTO vehicle_records (vehicle_id, year, odometer_km, updated_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (vehicle_id) DO UPDATE SET year = EXCLUDED.year, odometer_km = EXCLUDED.odometer_km, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [id, year, km, by],
    );
    await client.query("COMMIT");
    await loadFleetChanges(db);
    return { ok: true, id, plate, make };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// Remove a vehicle from the fleet: it no longer takes bookings or shows on the desk. Its past bookings, records and
// jobs are kept, and it can be put back. Refused while it is out or booked from today onwards.
export async function removeFleetVehicle(id: string, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const vehicle = FLEET.find((v) => v.id === id);
  if (!vehicle) throw staffError("That vehicle was not found.", 404);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT id FROM vehicles WHERE id = $1 FOR UPDATE", [id]);
    const booked = await client.query<{ reference: string; pickup_on: string }>(
      `SELECT reference, pickup_on::text FROM bookings
       WHERE vehicle_id = $1 AND status IN ('pending', 'confirmed') AND return_on >= $2::date
       ORDER BY pickup_on LIMIT 5`,
      [id, todayNairobi()],
    );
    if (booked.rows.length) {
      throw staffError(
        vehicle.plate + " still has bookings (" + booked.rows.map((r) => r.reference).join(", ") +
          "). Move them to another vehicle or cancel them first.",
        409,
      );
    }
    const isBase = BASE_FLEET.some((v) => v.id === id);
    if (isBase) {
      await client.query(
        `INSERT INTO fleet_changes (vehicle_id, added, removed_by, removed_at) VALUES ($1, false, $2, now())
         ON CONFLICT (vehicle_id) DO UPDATE SET removed_by = EXCLUDED.removed_by, removed_at = now()`,
        [id, by],
      );
    } else {
      await client.query(`UPDATE fleet_changes SET removed_by = $2, removed_at = now() WHERE vehicle_id = $1`, [id, by]);
    }
    await client.query(`UPDATE vehicles SET active = false WHERE id = $1`, [id]);
    await client.query("COMMIT");
    await loadFleetChanges(db);
    return { ok: true, plate: vehicle.plate };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// Put back a vehicle that was removed.
export async function restoreFleetVehicle(id: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const updated = await db.query(`UPDATE fleet_changes SET removed_at = NULL, removed_by = '' WHERE vehicle_id = $1 AND removed_at IS NOT NULL`, [id]);
  if (!updated.rowCount) throw staffError("That vehicle was not found.", 404);
  await db.query(`UPDATE vehicles SET active = true WHERE id = $1`, [id]);
  await loadFleetChanges(db);
  return { ok: true };
}

function hashPassword(password: string) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512").toString("hex");
  return { salt, hash };
}

function passwordMatches(password: string, salt: string, expected: string) {
  const actual = crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512");
  const stored = Buffer.from(expected, "hex");
  return stored.length === actual.length && crypto.timingSafeEqual(stored, actual);
}

function tokenHash(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function busyBookings(client: Pool | PoolClient, from: string, to: string) {
  const result = await client.query<{ vehicle_id: string; pickup_on: string; return_on: string }>(
    `SELECT vehicle_id, pickup_on::text AS pickup_on, return_on::text AS return_on
     FROM bookings
     WHERE status IN ('pending', 'confirmed')
       AND vehicle_id IS NOT NULL
       AND pickup_on < $2::date
       AND CASE WHEN return_on > pickup_on THEN return_on ELSE pickup_on + 1 END > $1::date`,
    [from, to],
  );
  return result.rows.map((row) => ({
    vehicleId: row.vehicle_id,
    pickup: row.pickup_on,
    returnOn: row.return_on,
  }));
}

function freeIds(vehicleIds: string[], pickup: string, returnOn: string, busy: Busy[]) {
  const taken = new Set(
    busy.filter((row) => rangesOverlap(pickup, returnOn, row.pickup, row.returnOn)).map((row) => row.vehicleId),
  );
  return vehicleIds.filter((id) => !taken.has(id));
}

export async function loadAvailability(pickup: string, returnOn: string, from: string | null): Promise<AvailabilityResponse> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const problem = dateProblem(pickup, returnOn);
  if (problem) {
    const error = new Error(problem);
    (error as Error & { status?: number }).status = 400;
    throw error;
  }
  const today = todayNairobi();
  const requestedFrom = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : addDays(pickup, -7);
  const calendarFrom = requestedFrom < today ? today : requestedFrom;
  const calendar = Array.from({ length: 21 }, (_, index) => addDays(calendarFrom, index));
  const horizon = addDays(today, 180);
  const busy = await busyBookings(db, today, horizon);
  // Cars in the workshop are not free on any date until their job card is completed.
  for (const vehicleId of Array.from((await carsInWorkshop(db)).keys())) busy.push({ vehicleId, pickup: today, returnOn: addDays(horizon, 1) });
  // How many days after the pick-up the return is (not the hire days), to keep the same length when suggesting dates.
  const span = Math.max(0, (dayNumber(returnOn) ?? 0) - (dayNumber(pickup) ?? 0));
  const returnForSpan = (start: string) => (span === 0 ? start : addDays(start, span));

  const models: PublicModelCard[] = fleetModels().map((model) => {
    const free = freeIds(model.vehicleIds, pickup, returnOn, busy);
    let nextFree: string | null = null;
    if (free.length === 0) {
      for (let offset = 0; offset <= 180; offset += 1) {
        const start = addDays(pickup, offset);
        if (start > horizon) break;
        if (freeIds(model.vehicleIds, start, returnForSpan(start), busy).length > 0) {
          nextFree = start;
          break;
        }
      }
    }
    return {
      id: model.id,
      name: model.name,
      group: model.group,
      category: model.category,
      tag: model.tag,
      seatsText: model.seatsText,
      gear: model.gear,
      fuel: model.fuel,
      mileage: model.mileage,
      similar: model.similar,
      count: model.vehicleIds.length,
      rate: model.rate,
      addon: model.addon,
      free: free.length,
      available: free.length > 0,
      hireTotal: hireDays(pickup, returnOn) * model.rate,
      dayFree: calendar.map((day) => freeIds(model.vehicleIds, day, day, busy).length),
      nextFree,
    };
  });

  return {
    pickup,
    returnOn,
    days: hireDays(pickup, returnOn),
    today,
    rangeLabel: formatRange(pickup, returnOn),
    calendar,
    models,
  };
}

function formatRange(pickup: string, returnOn: string) {
  const days = hireDays(pickup, returnOn);
  return days + " day" + (days === 1 ? "" : "s") + " · " + formatDay(pickup) + " to " + formatDay(returnOn);
}

function formatDay(iso: string) {
  const n = iso.split("-").map(Number);
  const date = new Date(Date.UTC(n[0], n[1] - 1, n[2]));
  return date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function referenceFor(manual: boolean) {
  const number = crypto.randomInt(0, 1000000).toString().padStart(6, "0");
  return (manual ? "CFQ-" : "CF-") + number;
}

// Where the vehicle is collected or returned, for the Booking Schedule.
function scheduleWhere(
  booking: { location: string; delivery: { mode: string; placeLabel: string; collectLabel?: string } },
  which: "collect" | "return",
) {
  const d = booking.delivery;
  if (d.mode === "none") return booking.location;
  if (which === "collect") return "Delivered to " + (d.placeLabel || "the delivery address");
  if (d.mode === "both") return "Collected from " + (d.collectLabel || d.placeLabel || "the delivery address");
  return booking.location;
}

function deliveryDetail(booking: {
  delivery: { kmText: string; breakdown: string; lat?: number; lng?: number; collectLat?: number; collectLng?: number };
  directions: string;
  note: string;
}) {
  const pin =
    typeof booking.delivery.lat === "number" && typeof booking.delivery.lng === "number"
      ? "Pin: " + booking.delivery.lat.toFixed(5) + ", " + booking.delivery.lng.toFixed(5)
      : "";
  const collectPin =
    typeof booking.delivery.collectLat === "number" && typeof booking.delivery.collectLng === "number"
      ? "Collection pin: " + booking.delivery.collectLat.toFixed(5) + ", " + booking.delivery.collectLng.toFixed(5)
      : "";
  return [pin, collectPin, booking.delivery.kmText, booking.delivery.breakdown, booking.directions ? "Directions: " + booking.directions : "", booking.note ? "Note: " + booking.note : ""]
    .filter(Boolean)
    .join("\n");
}

// Website bookings call this with no options. The staff desk passes options for bookings added by hand:
// confirmed (payment already received), a staff note, and an optional email address.
// ---------- Discount codes ----------

export type DiscountCode = {
  code: string;
  kind: "percent" | "amount";
  value: number;
  note: string;
  maxUses: number | null;
  uses: number;
  expiresOn: string;
  active: boolean;
  createdBy: string;
  createdAt: string;
};

export function normaliseDiscountCode(value: unknown) {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 24);
}

function discountCodeRow(row: Record<string, unknown>): DiscountCode {
  return {
    code: String(row.code),
    kind: row.kind === "amount" ? "amount" : "percent",
    value: Number(row.value),
    note: String(row.note || ""),
    maxUses: row.max_uses === null || row.max_uses === undefined ? null : Number(row.max_uses),
    uses: Number(row.uses || 0),
    expiresOn: row.expires_on ? String(row.expires_on).slice(0, 10) : "",
    active: Boolean(row.active),
    createdBy: String(row.created_by || ""),
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : "",
  };
}

// What a code takes off a hire charge, or why it can't be used. Whole shillings, never more than the hire charge.
function discountFromCode(code: DiscountCode | null, hireTotal: number): { amount: number; label: string } | { error: string } {
  if (!code || !code.active) return { error: "That discount code isn't valid. Check it and try again." };
  if (code.expiresOn && code.expiresOn < todayNairobi()) return { error: "That discount code has expired." };
  if (code.maxUses !== null && code.uses >= code.maxUses) return { error: "That discount code has already been used." };
  const amount = Math.min(hireTotal, code.kind === "percent" ? Math.round((hireTotal * Math.min(100, code.value)) / 100) : code.value);
  const label = code.kind === "percent" ? code.value + "% off the hire" : ksh(code.value) + " off the hire";
  return { amount, label };
}

// Checkout: what a code would take off this hire, before the customer books. The booking checks it again.
export async function previewDiscountCode(raw: {
  code?: unknown;
  modelId?: unknown;
  pickup?: unknown;
  returnOn?: unknown;
  pickTime?: unknown;
  retTime?: unknown;
}) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const code = normaliseDiscountCode(raw.code);
  if (code.length < 3) throw staffError("Enter your discount code.", 400);
  const model = modelById(String(raw.modelId ?? ""));
  const pickup = String(raw.pickup ?? "");
  const returnOn = String(raw.returnOn ?? "");
  if (!model || dayNumber(pickup) === null || dayNumber(returnOn) === null || returnOn < pickup) {
    throw staffError("Choose your vehicle and dates first.", 400);
  }
  const hireTotal = hireDays(pickup, returnOn, String(raw.pickTime ?? ""), String(raw.retTime ?? "")) * model.rate;
  const found = await db.query(`SELECT * FROM discount_codes WHERE code = $1`, [code]);
  const result = discountFromCode(found.rows[0] ? discountCodeRow(found.rows[0]) : null, hireTotal);
  if ("error" in result) throw staffError(result.error, 404);
  return { code, amount: result.amount, label: result.label };
}

// The active codes: made, not removed and not used yet. A used code drops off the list.
export async function listDiscountCodes(): Promise<DiscountCode[]> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query(
    `SELECT * FROM discount_codes
     WHERE active = true AND (max_uses IS NULL OR uses < max_uses)
       AND (expires_on IS NULL OR expires_on >= (now() AT TIME ZONE 'Africa/Nairobi')::date)
     ORDER BY created_at DESC LIMIT 200`,
  );
  return result.rows.map(discountCodeRow);
}

// Homer or James make a code on the desk. raw: { code, kind, value, note }. Every code works once (Homer, Nov 2026):
// after one booking uses it, it can't be used again. expiresOn is optional and not offered on the desk for now.
export async function createDiscountCode(
  raw: { code?: unknown; kind?: unknown; value?: unknown; note?: unknown; maxUses?: unknown; expiresOn?: unknown },
  by: string,
) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const code = normaliseDiscountCode(raw.code);
  if (code.length < 3) throw staffError("Use a code of at least 3 letters or numbers.", 400);
  const kind = raw.kind === "amount" ? "amount" : "percent";
  const value = wholeShillings(raw.value);
  if (!value || value <= 0) throw staffError(kind === "percent" ? "Enter the percentage off, for example 10." : "Enter the KSh off, for example 2000.", 400);
  if (kind === "percent" && value > 100) throw staffError("A percentage can't be more than 100.", 400);
  const note = String(raw.note ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const maxUses = 1;
  const expiresOn = String(raw.expiresOn ?? "").trim();
  if (expiresOn && dayNumber(expiresOn) === null) throw staffError("Choose a valid expiry date, or leave it blank.", 400);
  if (expiresOn && expiresOn < todayNairobi()) throw staffError("The expiry date is in the past.", 400);
  const saved = await db.query(
    `INSERT INTO discount_codes (code, kind, value, note, max_uses, expires_on, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (code) DO NOTHING
     RETURNING *`,
    [code, kind, value, note, maxUses, expiresOn || null, by.slice(0, 60)],
  );
  if (!saved.rows[0]) throw staffError("The code " + code + " already exists. Choose another.", 409);
  return discountCodeRow(saved.rows[0]);
}

// Turn a code off (it stops working at once) or back on.
export async function setDiscountCodeActive(codeRaw: unknown, active: boolean) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const code = normaliseDiscountCode(codeRaw);
  const saved = await db.query(`UPDATE discount_codes SET active = $2 WHERE code = $1 RETURNING *`, [code, active]);
  if (!saved.rows[0]) throw staffError("That code was not found.", 404);
  return discountCodeRow(saved.rows[0]);
}

// A number plate chosen on the desk: an active vehicle of the booking's model (+ Add booking) or of the same
// class, saloon, SUV or 4x4 (Change vehicle). Returns the references of held or paid bookings it already has on
// those dates (other than `ignoreId`); none means it is free.
async function pickVehicle(
  client: PoolClient,
  vehicleId: string,
  want: { model?: string; category?: string },
  pickup: string,
  returnOn: string,
  ignoreId: string,
  workshopOverride?: { by: string; note: string },
) {
  const vehicle = await client.query<{ id: string; model: string; plate: string; category: string; active: boolean }>(
    `SELECT id, model, plate, category, active FROM vehicles WHERE id = $1 FOR UPDATE`,
    [vehicleId.slice(0, 40)],
  );
  const chosen = vehicle.rows[0];
  if (!chosen || !chosen.active) throw staffError("Choose a vehicle from the list.", 400);
  const workshop = await client.query<{ jobs: WorkshopJobCard[] }>(
    `SELECT jobs FROM workshop_status WHERE vehicle_id = $1 AND in_workshop`,
    [chosen.id],
  );
  let inWorkshop = "";
  if (workshop.rows[0]) {
    inWorkshop = chosen.plate + " is in the workshop" + workshopJobText(workshop.rows[0].jobs || []);
    if (!workshopOverride || !canOverrideWorkshop(workshopOverride.by)) {
      throw staffError(
        inWorkshop + ". It can be hired once the workshop releases it" +
          (workshopOverride ? "; only Homer, James or Joyce can use it before then." : "."),
        409,
      );
    }
    if (workshopOverride.note.trim().length < 3) throw staffError("Add a short reason for using a car that's in the workshop.", 400);
  }
  if (want.model && chosen.model !== want.model) throw staffError(chosen.plate + " is a " + chosen.model + ". To change the model, use Edit.", 400);
  if (want.category && chosen.category !== want.category) {
    throw staffError(chosen.plate + " is not in the same class (" + want.category + "). Choose a vehicle in the same class.", 400);
  }
  const clashes = await client.query<{ id: string; reference: string }>(
    `SELECT id::text, reference FROM bookings
     WHERE vehicle_id = $1 AND id::text <> $2 AND status IN ('pending', 'confirmed')
       AND pickup_on < $4::date
       AND $3::date < CASE WHEN return_on > pickup_on THEN return_on ELSE pickup_on + 1 END
     ORDER BY pickup_on`,
    [chosen.id, ignoreId, pickup, exclusiveEnd(pickup, returnOn)],
  );
  return {
    id: chosen.id,
    plate: chosen.plate,
    model: chosen.model,
    category: chosen.category,
    clash: clashes.rows[0]?.reference || "",
    clashes: clashes.rows,
    inWorkshop,
  };
}

// Makes the booking, then issues its hire contract (signed already for a website booking, signed at checkout).
export async function createBooking(raw: Partial<BookingInput>, opts?: CreateOptions): Promise<PublicBookingResult> {
  const result = await createBookingInner(raw, opts);
  const db = pool();
  const made = db ? await db.query<{ id: string }>(`SELECT id::text FROM bookings WHERE reference = $1`, [result.reference]) : null;
  if (made?.rows[0]) await syncContract(made.rows[0].id, opts?.deskPlaces?.by || opts?.moreCars?.by || (opts?.emailOptional ? "desk" : "website"), true);
  return result;
}

type CreateOptions = {
    confirmed?: boolean;
    staffNote?: string;
    emailOptional?: boolean;
    documents?: BookingDocuments;
    amountPaid?: unknown;
    // Desk only: a chosen number plate, and an approved overlap (who and why) if that vehicle is already booked.
    vehicleId?: string;
    overlap?: { by: string; note: string };
    // Desk only (Add booking): pick-up and drop-off at the branch or an address, priced as on the website from the
    // map pins unless a charge is typed. The booking is created with these places and holds a vehicle straight away.
    deskPlaces?: { place: DeskPlaceInput; fee?: unknown; by: string };
    // Desk only (Add booking): a custom price per day instead of the usual rate, e.g. an insurance company's backup
    // car. The hire charge is days × this rate, and the booking shows who set the price (as an Edit price change does).
    customRate?: { rate: unknown; by: string };
    // Desk only: an ordinary booking's company KRA PIN, for the invoice.
    customerPin?: unknown;
    // Desk only: booked by an insurance company (details checked with cleanInsurer).
    insurer?: unknown;
    // Desk only (Homer, 14 Dec 2026): more cars on the same booking, made with it (all or nothing). Each is an
    // extra car on the booking's one invoice, charged at its daily rate unless a charge is entered.
    moreCars?: { cars: ExtraVehicleInput[]; by: string };
};

async function createBookingInner(raw: Partial<BookingInput>, opts?: CreateOptions): Promise<PublicBookingResult> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const model = raw.modelId ? modelById(String(raw.modelId)) : null;
  const assessed = assessBooking(model, raw, { emailOptional: opts?.emailOptional });
  const problem = assessmentError(assessed);
  if (problem || !assessed.ok) {
    const error = new Error(problem || "The booking could not be checked.");
    (error as Error & { status?: number }).status = 400;
    throw error;
  }
  const booking = assessed.booking;
  let insurer: InsurerDetails | null = null;
  if (opts?.insurer) {
    const cleaned = cleanInsurer(opts.insurer);
    if ("error" in cleaned) throw staffError(cleaned.error, 400);
    insurer = cleaned.insurer;
  }
  let priceSetBy = "";
  let dailyRate = booking.model.rate;
  if (opts?.customRate) {
    const rate = wholeShillings(opts.customRate.rate);
    if (rate === null || rate <= 0) throw staffError("Enter the custom price per day as a whole number of shillings.", 400);
    const hireTotal = booking.days * rate;
    booking.total += hireTotal - booking.hireTotal;
    booking.hireTotal = hireTotal;
    dailyRate = rate;
    priceSetBy = opts.customRate.by;
  }
  // Desk places: the delivery wording, details and charge, added to the price before it is saved.
  let desk: { mode: string; summary: string; detail: string; fee: number | null } | null = null;
  if (opts?.deskPlaces && model && !booking.manual) {
    const details = deskPlaceDetails(booking.location, model.category, opts.deskPlaces.place, opts.deskPlaces.by);
    let fee: number | null = null;
    if (details.mode !== "none") {
      const typed = opts.deskPlaces.fee;
      if (typed !== undefined && typed !== null && String(typed).trim() !== "") {
        fee = wholeShillings(typed);
        if (fee === null) throw staffError("Enter the delivery charge as a whole number of shillings.", 400);
      } else if (details.quote?.complete) {
        fee = details.quote.fee;
      } else {
        throw staffError("Find the address on the map to work out the delivery charge, or type the charge (0 if it's free).", 400);
      }
    }
    desk = { mode: details.mode, summary: details.summary, detail: details.detail, fee };
    booking.total += fee || 0;
  }
  let amountPaid = 0;
  if (opts?.confirmed && !booking.manual) {
    amountPaid = booking.total;
  } else if (opts?.amountPaid !== undefined && String(opts.amountPaid).trim() !== "") {
    const parsed = wholeShillings(opts.amountPaid);
    if (parsed === null) throw staffError("Enter the amount paid so far as a whole number of shillings.", 400);
    if (!booking.manual && parsed > booking.total && !opts?.moreCars?.cars.length) {
      throw staffError("The amount paid so far cannot be more than the total of " + ksh(booking.total) + ".", 400);
    }
    amountPaid = parsed;
  }
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    // A discount code typed in at checkout (website bookings only): checked and counted in this same step,
    // so a code with one use left can't be used twice at once. It comes off the hire charge.
    let discount = 0;
    let discountNote = "";
    const discountCode = opts?.emailOptional ? "" : normaliseDiscountCode(raw.discountCode);
    if (discountCode) {
      const found = await client.query(`SELECT * FROM discount_codes WHERE code = $1 FOR UPDATE`, [discountCode]);
      const result = discountFromCode(found.rows[0] ? discountCodeRow(found.rows[0]) : null, booking.hireTotal);
      if ("error" in result) throw staffError(result.error, 400);
      discount = result.amount;
      const note = found.rows[0].note ? " (" + String(found.rows[0].note) + ")" : "";
      discountNote = "Code " + discountCode + ": " + result.label + note;
      await client.query(`UPDATE discount_codes SET uses = uses + 1 WHERE code = $1`, [discountCode]);
    }
    const total = booking.total - discount;
    let vehicleId: string | null = null;
    let overlapping = false;
    if (!booking.manual && model && opts?.vehicleId) {
      const chosen = await pickVehicle(client, String(opts.vehicleId), { model: model.name }, booking.pickup, booking.returnOn, "");
      if (chosen.clash && !opts.overlap) {
        throw staffError(
          chosen.plate + " is already booked on " + chosen.clash + " for those dates. Approve the overlap to book it anyway.",
          409,
        );
      }
      vehicleId = chosen.id;
      overlapping = Boolean(chosen.clash);
    } else if (!booking.manual && model) {
      const end = exclusiveEnd(booking.pickup, booking.returnOn);
      const locked = await client.query<{ id: string }>(
        `SELECT v.id
         FROM vehicles v
         WHERE v.active = true
           AND v.model = $1
           AND NOT (v.id = ANY($4::text[]))
           AND NOT EXISTS (SELECT 1 FROM workshop_status w WHERE w.vehicle_id = v.id AND w.in_workshop)
           AND NOT EXISTS (
             SELECT 1 FROM bookings b
             WHERE b.vehicle_id = v.id
               AND b.status IN ('pending', 'confirmed')
               AND b.pickup_on < $3::date
               AND $2::date < CASE WHEN b.return_on > b.pickup_on THEN b.return_on ELSE b.pickup_on + 1 END
           )
         ORDER BY v.id
         FOR UPDATE OF v`,
        // Not one of the more cars chosen for this booking.
        [model.name, booking.pickup, end, (opts?.moreCars?.cars || []).map((car) => String(car.vehicleId ?? ""))],
      );
      vehicleId = locked.rows[0]?.id || null;
      if (!vehicleId) {
        const error = new Error(
          opts?.emailOptional
            ? "No " + model.name + " is free for those dates. To book it anyway, choose a number plate and approve the overlap."
            : "That vehicle is no longer free for those dates. Please choose another.",
        );
        (error as Error & { status?: number }).status = 409;
        throw error;
      }
    }

    let reference = "";
    let bookingId = "";
    let inserted = false;
    for (let attempt = 0; attempt < 5 && !inserted; attempt += 1) {
      reference = referenceFor(booking.manual);
      const id = crypto.randomUUID();
      bookingId = id;
      await client.query("SAVEPOINT booking_ref");
      try {
        await client.query(
          `INSERT INTO bookings (
             id, reference, vehicle_id, model_name, customer_name, email, phone,
             pickup_on, return_on, pickup_time, return_time, pickup_location,
             delivery_mode, delivery_summary, delivery_detail, delivery_manual,
             days, daily_rate, hire_total, insurance_total, delivery_fee, total_due,
             ooh, ooh_note, mpesa_code, status, staff_note, confirmed_at, amount_paid, source, held_at, price_set_by
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7,
             $8, $9, $10, $11, $12,
             $13, $14, $15, $16,
             $17, $18, $19, $20, $21, $22,
             $23, $24, $25, $26, $27, $28, $29, $30, $31, $32
           )`,
          [
            id,
            reference,
            vehicleId,
            booking.model.name,
            booking.customer.name,
            booking.customer.email,
            booking.customer.phone,
            booking.pickup,
            booking.returnOn,
            booking.pickTime,
            booking.retTime,
            booking.location,
            desk ? desk.mode : booking.delivery.mode,
            desk ? desk.summary : booking.delivery.summary,
            desk ? desk.detail : deliveryDetail(booking),
            booking.manual,
            booking.days,
            dailyRate,
            booking.hireTotal,
            booking.insuranceTotal,
            booking.manual ? null : desk ? desk.fee : booking.delivery.fee,
            total,
            booking.ooh.any,
            booking.oohNote,
            booking.mpesaCode,
            booking.manual ? "quote" : opts?.confirmed ? "confirmed" : "pending",
            (opts?.staffNote || "").slice(0, 500),
            !booking.manual && opts?.confirmed ? new Date().toISOString() : null,
            amountPaid,
            opts?.emailOptional ? "desk" : "website",
            booking.manual ? null : new Date().toISOString(),
            priceSetBy,
          ],
        );
        inserted = true;
      } catch (error) {
        await client.query("ROLLBACK TO SAVEPOINT booking_ref");
        const code = (error as { code?: string }).code;
        if (code !== "23505") throw error;
      }
    }
    if (!inserted) throw new Error("Could not save the booking. Please try again.");
    if (insurer) await client.query(`UPDATE bookings SET insurer = $2::jsonb WHERE id = $1`, [bookingId, JSON.stringify(insurer)]);
    const moreCars = opts?.moreCars?.cars || [];
    if (moreCars.length) {
      if (booking.manual) throw staffError("Choose where the car is collected and returned before adding more cars.", 400);
      if (moreCars.length > 20) throw staffError("Add up to 20 more cars on one booking.", 400);
      const chosenIds = new Set<string>();
      for (let index = 0; index < moreCars.length; index += 1) {
        const car = moreCars[index];
        const id = String(car.vehicleId ?? "");
        if (!id) throw staffError("Choose the car for car " + (index + 2) + ".", 400);
        if (chosenIds.has(id)) throw staffError("The same car is chosen twice. Choose a different car for car " + (index + 2) + ".", 400);
        chosenIds.add(id);
        await insertExtraVehicle(client, bookingId, { ...car, kind: "extra" }, opts!.moreCars!.by, { newBooking: true });
      }
      const after = await client.query<{ total_due: number }>(`SELECT total_due FROM bookings WHERE id = $1`, [bookingId]);
      const fullTotal = Number(after.rows[0].total_due);
      if (opts?.confirmed) await client.query(`UPDATE bookings SET amount_paid = $2 WHERE id = $1`, [bookingId, fullTotal]);
      else if (amountPaid > fullTotal) throw staffError("The amount paid so far cannot be more than the total of " + ksh(fullTotal) + ".", 400);
    }
    const customerPin = insurer ? "" : cleanPin(opts?.customerPin);
    if (customerPin) await client.query(`UPDATE bookings SET customer_pin = $2 WHERE id = $1`, [bookingId, customerPin]);
    // Desk bookings save the customer (or insurance company) for next time.
    if (opts?.emailOptional) {
      await rememberCustomer(client, insurer
        ? { insurer }
        : { name: booking.customer.name, phone: booking.customer.phone, email: booking.customer.email, kraPin: customerPin }, opts?.deskPlaces?.by || "desk");
    }
    // Website and back-end bookings get a pro-forma number as soon as the vehicle is held or paid. The final
    // invoice number is given when the car is collected (the gate log or Past jobs records it going out).
    const proforma = await assignProformaNumber(client, bookingId);
    if (opts?.documents) {
      await client.query(
        `INSERT INTO booking_documents (booking_id, drivers, signature, agreement_version, schedule, from_file)
         VALUES ($1, $2::jsonb, $3::jsonb, $4, $5::jsonb, COALESCE($2::jsonb->0->>'fromFile' = 'true', false))`,
        [
          bookingId,
          JSON.stringify(opts.documents.drivers),
          JSON.stringify(opts.documents.signature),
          opts.documents.agreementVersion,
          JSON.stringify(
            bookingSchedule({
              reference,
              hirer: { name: booking.customer.name, email: booking.customer.email, phone: booking.customer.phone },
              verification: opts.documents.drivers[0].fromFile
                ? "Licence photo on file from an earlier booking; licence and a valid ID or passport to be presented at handover"
                : "Licence photo uploaded for each driver; licence and a valid ID or passport to be presented at handover",
              drivers: opts.documents.drivers.map((driver) => driver.name),
              vehicle: booking.model.name,
              collect: scheduleWhere(booking, "collect") + ", " + formatDay(booking.pickup) + ", " + booking.pickTime + " EAT",
              ret: scheduleWhere(booking, "return") + ", " + formatDay(booking.returnOn) + ", " + booking.retTime + " EAT",
              price:
                "Hire " + ksh(booking.hireTotal) +
                (booking.insuranceTotal ? " + collision damage waiver " + ksh(booking.insuranceTotal) : "") +
                (booking.manual ? " + delivery (to be quoted)" : booking.delivery.fee ? " + delivery " + ksh(booking.delivery.fee) : "") +
                (discount ? " − discount " + ksh(discount) + " (code " + discountCode + ")" : "") +
                " = " + ksh(total) + " (VAT included)",
              damageLimit: damageLimitFor(booking.model.name, booking.model.category),
              category: booking.model.category,
              waiver: booking.insuranceTotal
                ? ksh(booking.insuranceTotal) + " for " + booking.days + (booking.days === 1 ? " day" : " days")
                : "",
              mileage: mileageFor(booking.model.category),
            }),
          ),
        ],
      );
      if (opts.documents.keepOnFile && booking.customer.email) {
        await client.query(
          `INSERT INTO customer_licences (email, phone_key, customer_name, licence, booking_id, reference, saved_at)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, now())
           ON CONFLICT (email) DO UPDATE SET
             phone_key = EXCLUDED.phone_key, customer_name = EXCLUDED.customer_name, licence = EXCLUDED.licence,
             booking_id = EXCLUDED.booking_id, reference = EXCLUDED.reference, saved_at = now()`,
          [
            booking.customer.email.toLowerCase(),
            phoneKey(booking.customer.phone),
            booking.customer.name,
            JSON.stringify(opts.documents.drivers[0].licence),
            bookingId,
            reference,
          ],
        );
      }
    }
    const reviewToken = newReviewToken();
    if (overlapping && opts?.overlap) {
      await client.query(
        `UPDATE bookings SET overlap_approved = true, overlap_note = $2, overlap_by = $3 WHERE id = $1`,
        [bookingId, opts.overlap.note.slice(0, 200), opts.overlap.by.slice(0, 60)],
      );
    }
    if (discount) {
      await client.query(
        `UPDATE bookings SET discount = $2, discount_note = $3, discount_by = 'discount code', discount_at = now() WHERE id = $1`,
        [bookingId, discount, discountNote.slice(0, 200)],
      );
    }
    await client.query(`INSERT INTO reviews (booking_id, token) VALUES ($1, $2)`, [bookingId, reviewToken]);
    await client.query("COMMIT");
    return {
      reviewToken,
      reference,
      customerName: booking.customer.name,
      proformaNumber: proforma,
      proformaDate: proforma ? todayNairobi() : "",
      status: booking.manual ? "quote" : opts?.confirmed ? "confirmed" : "pending",
      manual: booking.manual,
      model: booking.model.name,
      pickup: booking.pickup,
      returnOn: booking.returnOn,
      pickTime: booking.pickTime,
      retTime: booking.retTime,
      days: booking.days,
      location: booking.location,
      summary: desk ? desk.summary : booking.delivery.summary,
      hireTotal: booking.hireTotal,
      insuranceTotal: booking.insuranceTotal,
      deliveryFee: booking.manual ? null : desk ? desk.fee : booking.delivery.fee,
      total,
      discount,
      email: booking.customer.email,
      phone: booking.customer.phone,
      message: bookingMessage({
        manual: booking.manual,
        reference,
        total,
        model: booking.model.name,
      }),
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function attachPaymentCode(reference: string, email: string, mpesaCode: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const code = mpesaCode.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (code.length < 5 || code.length > 12) {
    const error = new Error("Enter the M-Pesa transaction code from the payment message.");
    (error as Error & { status?: number }).status = 400;
    throw error;
  }
  const result = await db.query(
    `UPDATE bookings
     SET mpesa_code = $1
     WHERE reference = $2 AND lower(email) = lower($3) AND status IN ('pending', 'quote')`,
    [code, reference.trim(), email.trim()],
  );
  if (result.rowCount !== 1) {
    const error = new Error("We could not match that booking. Check the reference and email.");
    (error as Error & { status?: number }).status = 404;
    throw error;
  }
  return { ok: true, mpesaCode: code };
}

// Fewer days charged than the car was out (Homer, 21 Dec 2026). null: every day is charged.
function mapDaysCharged(raw: unknown): DaysCharged | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const days = Number(v.days);
  if (!Number.isInteger(days) || days < 1) return null;
  return { days, note: String(v.note || ""), by: String(v.by || ""), at: String(v.at || ""), full: Number(v.fullHire || 0) + Number(v.fullInsurance || 0) };
}

function mapStaff(row: Record<string, unknown>): StaffBooking {
  const plate = row.vehicle_id ? vehicleById(String(row.vehicle_id))?.plate || null : null;
  return {
    id: String(row.id),
    reference: String(row.reference),
    status: row.status as StaffBooking["status"],
    createdAt: new Date(String(row.created_at)).toISOString(),
    model: String(row.model_name),
    vehicleId: row.vehicle_id ? String(row.vehicle_id) : null,
    plate,
    customerName: String(row.customer_name),
    email: String(row.email),
    phone: String(row.phone),
    pickup: String(row.pickup_on),
    returnOn: String(row.return_on),
    pickTime: String(row.pickup_time),
    retTime: String(row.return_time),
    days: Number(row.days),
    location: String(row.pickup_location),
    deliverySummary: String(row.delivery_summary),
    deliveryDetail: String(row.delivery_detail || ""),
    hasDocuments: Boolean(row.has_documents),
    source: row.source === "desk" ? "desk" : "website",
    heldAt: row.held_at ? new Date(String(row.held_at)).toISOString() : "",
    paymentLog: Array.isArray(row.payment_log) ? (row.payment_log as StaffBooking["paymentLog"]) : [],
    licenceOnFile: Boolean(row.licence_on_file),
    deliveryManual: Boolean(row.delivery_manual),
    deliveryMode: String(row.delivery_mode || "none"),
    priceSetBy: String(row.price_set_by || ""),
    hireTotal: Number(row.hire_total),
    insuranceTotal: Number(row.insurance_total),
    deliveryFee: row.delivery_fee === null || row.delivery_fee === undefined ? null : Number(row.delivery_fee),
    total: Number(row.total_due),
    discount: Number(row.discount || 0),
    overlapApproved: Boolean(row.overlap_approved),
    overlapNote: String(row.overlap_note || ""),
    overlapBy: String(row.overlap_by || ""),
    insurer: row.insurer && typeof row.insurer === "object" ? { ...emptyInsurer(), ...(row.insurer as object) } : null,
    daysCharged: mapDaysCharged(row.days_charged),
    hasAuthorisation: Boolean(row.has_authorisation),
    customerPin: String(row.customer_pin || ""),
    invoiceNumber: row.invoice_number === null || row.invoice_number === undefined ? null : Number(row.invoice_number),
    invoiceDate: row.invoice_date ? String(row.invoice_date).slice(0, 10) : "",
    proformaNumber: row.proforma_number === null || row.proforma_number === undefined ? null : Number(row.proforma_number),
    proformaDate: row.proforma_date ? String(row.proforma_date).slice(0, 10) : "",
    invoiceVersion: Number(row.invoice_version || 1),
    invoiceRevisedOn: row.invoice_revised_on ? String(row.invoice_revised_on).slice(0, 10) : "",
    invoiceRevisions: Array.isArray(row.invoice_revisions)
      ? (row.invoice_revisions as { version: number; at: string; by: string; changes: string }[]).map((r) => ({
          version: Number(r.version),
          at: String(r.at || ""),
          by: String(r.by || ""),
          changes: String(r.changes || ""),
        }))
      : [],
    discountNote: String(row.discount_note || ""),
    discountBy: String(row.discount_by || ""),
    discountAt: row.discount_at ? new Date(String(row.discount_at)).toISOString() : "",
    ooh: Boolean(row.ooh),
    oohNote: String(row.ooh_note || ""),
    mpesaCode: String(row.mpesa_code || ""),
    staffNote: String(row.staff_note || ""),
    // Bookings confirmed before part payments existed have 0 stored; confirmed means paid in full.
    amountPaid:
      row.status === "confirmed" && !Number(row.amount_paid) ? Number(row.total_due) : Number(row.amount_paid || 0),
  };
}

export async function listBookings() {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query(
    `SELECT id, reference, vehicle_id, model_name, customer_name, email, phone,
            pickup_on::text, return_on::text, pickup_time, return_time, pickup_location,
            delivery_mode, delivery_summary, delivery_detail, delivery_manual,
            days, daily_rate, hire_total, insurance_total, delivery_fee, total_due,
            ooh, ooh_note, mpesa_code, status, staff_note, created_at, amount_paid, payment_log, price_set_by,
            source, COALESCE(held_at, created_at) AS held_at, discount, discount_note, discount_by, discount_at,
            overlap_approved, overlap_note, overlap_by, insurer, days_charged, customer_pin, invoice_number, invoice_date::text, proforma_number, proforma_date::text,
            invoice_version, invoice_revised_on::text, ${INVOICE_REVISIONS_SQL},
            EXISTS (SELECT 1 FROM insurer_authorisations a WHERE a.booking_id = bookings.id) AS has_authorisation,
            EXISTS (SELECT 1 FROM booking_documents d WHERE d.booking_id = bookings.id) AS has_documents,
            -- from_file, not the photos: reading drivers here read every licence photo on each load.
            COALESCE((SELECT COALESCE(d.from_file, d.drivers->0->>'fromFile' = 'true') FROM booking_documents d WHERE d.booking_id = bookings.id), false)
              AS licence_on_file
     FROM bookings
     -- Every booking still current or upcoming (so one made months ahead never drops off the desk),
     -- plus the 300 most recently made for history.
     WHERE parent_id IS NULL
       AND (return_on >= (now() AT TIME ZONE 'Africa/Nairobi')::date - 60
            OR id IN (SELECT id FROM bookings WHERE parent_id IS NULL ORDER BY created_at DESC LIMIT 300))
     ORDER BY created_at DESC`,
  );
  return attachExtras(result.rows.map((row) => mapStaff(row)));
}

function staffError(message: string, status: number) {
  const error = new Error(message);
  (error as Error & { status?: number }).status = status;
  return error;
}

function wholeShillings(value: unknown) {
  const text = String(value ?? "").trim().replace(/,/g, "");
  if (!/^\d+$/.test(text)) return null;
  const amount = Number(text);
  if (amount > 500000) return null;
  return amount;
}

async function decideQuote(db: Pool, id: string, staffNote: string, nextStatus: "pending" | "confirmed", deliveryFeeInput: unknown) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{
      model_name: string;
      pickup_on: string;
      return_on: string;
      hire_total: number;
      insurance_total: number;
      delivery_fee: number | null;
      delivery_manual: boolean;
      status: string;
      discount: number;
    }>(
      `SELECT model_name, pickup_on::text, return_on::text, hire_total, insurance_total,
              delivery_fee, delivery_manual, status, discount
       FROM bookings
       WHERE id = $1
       FOR UPDATE`,
      [id],
    );
    const row = current.rows[0];
    if (!row || row.status !== "quote") throw staffError("That booking has already been updated.", 409);

    let fee = row.delivery_fee === null || row.delivery_fee === undefined ? null : Number(row.delivery_fee);
    if (row.delivery_manual || fee === null) {
      fee = wholeShillings(deliveryFeeInput);
      if (fee === null) {
        throw staffError("Enter the delivery charge as a whole number of shillings. Use 0 if there is no delivery charge.", 400);
      }
    }

    const end = exclusiveEnd(row.pickup_on, row.return_on);
    const locked = await client.query<{ id: string }>(
      `SELECT v.id
       FROM vehicles v
       WHERE v.active = true
         AND v.model = $1
         AND NOT EXISTS (SELECT 1 FROM workshop_status w WHERE w.vehicle_id = v.id AND w.in_workshop)
         AND NOT EXISTS (
           SELECT 1 FROM bookings b
           WHERE b.vehicle_id = v.id
             AND b.status IN ('pending', 'confirmed')
             AND b.pickup_on < $3::date
             AND $2::date < CASE WHEN b.return_on > b.pickup_on THEN b.return_on ELSE b.pickup_on + 1 END
         )
       ORDER BY v.id
       FOR UPDATE OF v`,
      [row.model_name, row.pickup_on, end],
    );
    const vehicleId = locked.rows[0]?.id;
    if (!vehicleId) throw staffError("No " + row.model_name + " is free for those dates.", 409);

    const total = Math.max(0, Number(row.hire_total) + Number(row.insurance_total) + fee - Number(row.discount || 0));
    const saved = await client.query(
      `UPDATE bookings
       SET status = $2,
           vehicle_id = $3,
           delivery_fee = $4,
           total_due = $5,
           delivery_manual = false,
           amount_paid = CASE WHEN $2 = 'confirmed' THEN GREATEST(amount_paid, $5) ELSE amount_paid END,
           staff_note = CASE WHEN $6 = '' THEN staff_note ELSE $6 END,
           confirmed_at = CASE WHEN $2 = 'confirmed' THEN now() ELSE confirmed_at END,
           held_at = now()
       WHERE id = $1 AND status = 'quote'`,
      [id, nextStatus, vehicleId, fee, total, staffNote],
    );
    if (saved.rowCount !== 1) throw staffError("That booking has already been updated.", 409);
    await assignProformaNumber(client, id);
    await client.query("COMMIT");
    return { ok: true };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export type BookingEdit = {
  // Insurance company booking: the details, or null to make it an ordinary booking. Missing: unchanged.
  insurer?: unknown;
  customerPin?: unknown; // an ordinary booking's company KRA PIN; missing: unchanged
  modelId: string;
  pickup: string;
  returnOn: string;
  pickTime: string;
  retTime: string;
  location: string;
  name: string;
  phone: string;
  email: string;
  insure: boolean;
  oohNote: string;
  mpesaCode: string;
  staffNote: string;
  deliveryFee?: unknown;
  amountPaid?: unknown;
  // Price set by hand (whole shillings). Blank or missing: the standard price for the dates and model.
  hireTotal?: unknown;
  insuranceTotal?: unknown;
  // Pick-up and drop-off changed on the desk. Missing: the booking keeps its current places (and any map pins).
  place?: {
    pickupMode?: unknown;
    pickupAddress?: unknown;
    pickupPin?: unknown;
    returnMode?: unknown;
    returnAddress?: unknown;
    returnPin?: unknown;
  };
};

// The pick-up and drop-off wording for a booking whose places were set on the desk.
// differentSpots: the two map pins are more than about 100 m apart, so it isn't "collected from there" even if the
// addresses read the same (for example two pins both named "Pinned location").
function deskPlaces(location: string, pickupAddress: string, returnAddress: string, differentSpots = false) {
  if (pickupAddress && returnAddress) {
    const same = !differentSpots && pickupAddress.toLowerCase() === returnAddress.toLowerCase();
    return {
      mode: "both",
      summary: "Delivered to " + pickupAddress + (same ? ", and collected from there" : ", and collected from " + returnAddress),
    };
  }
  if (pickupAddress) return { mode: "deliver", summary: "Delivered to " + pickupAddress + ". You return it to " + location };
  if (returnAddress) return { mode: "collect", summary: "Collect at " + location + ". Collected from " + returnAddress + " at the end of the hire" };
  return { mode: "none", summary: "Collect at " + location };
}

// True when both map pins are set and more than about 100 m apart.
function pinsApart(a: { lat: number; lng: number } | null, b: { lat: number; lng: number } | null) {
  if (!a || !b) return false;
  return Math.abs(a.lat - b.lat) > 0.001 || Math.abs(a.lng - b.lng) > 0.001;
}

type DeskPlaceInput = { pickupMode?: unknown; pickupAddress?: unknown; pickupPin?: unknown; returnMode?: unknown; returnAddress?: unknown; returnPin?: unknown };

// Pick-up and drop-off chosen on the desk (Add booking), priced as on the website from the map pins.
// The details are saved in the same format as the website and the desk's Edit ("Pin: …", "Collection pin: …").
function deskPlaceDetails(location: string, category: VehicleCategory, place: DeskPlaceInput, by: string) {
  const text = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const address = (mode: unknown, value: unknown, what: string) => {
    if (mode !== "address") return "";
    const value2 = text(value);
    if (value2.length < 3) throw staffError("Enter the " + what + " address.", 400);
    return value2;
  };
  const pinOf = (value: unknown) => {
    const v = (value || {}) as { lat?: unknown; lng?: unknown };
    const lat = Number(v.lat);
    const lng = Number(v.lng);
    return Number.isFinite(lat) && Number.isFinite(lng) && lat > -5.5 && lat < 5.5 && lng > 33 && lng < 42.5 ? { lat, lng } : null;
  };
  const pickupAddress = address(place.pickupMode, place.pickupAddress, "delivery");
  const returnAddress = address(place.returnMode, place.returnAddress, "collection");
  const pickupPin = pickupAddress ? pinOf(place.pickupPin) : null;
  const returnPin = returnAddress ? pinOf(place.returnPin) : null;
  const places = deskPlaces(location, pickupAddress, returnAddress, pinsApart(pickupPin, returnPin));
  const quote = places.mode === "none" ? null : deskDeliveryQuote(category, pickupAddress ? pickupPin : false, returnAddress ? returnPin : false);
  const pinText = (label: string, pin: { lat: number; lng: number } | null) =>
    pin ? "\n" + label + ": " + pin.lat.toFixed(5) + ", " + pin.lng.toFixed(5) : "";
  const detail =
    places.mode === "none"
      ? ""
      : "Set on the desk by " + by.slice(0, 60) + " on " + todayNairobi() + "." +
        (pickupAddress ? "\nDelivery to: " + pickupAddress : "") +
        pinText("Pin", pickupPin) +
        (returnAddress ? "\nCollection from: " + returnAddress : "") +
        pinText("Collection pin", returnPin) +
        (quote && quote.complete ? "\n" + quote.breakdown : "");
  return { mode: places.mode, summary: places.summary, detail, quote };
}

// Staff correct a booking on the desk. Dates, times, model, customer details, the collision damage waiver, the M-Pesa code,
// the note, the delivery charge, and (Homer, 1 Dec 2026) the price, the waiver amount and the pick-up and drop-off places
// can change. The status stays the same.
// If the model or dates change on a held or paid booking, a free vehicle is found again, keeping the
// current vehicle when it is still free. Totals use the model's daily rate unless staff set the price by hand.
export async function editBooking(id: string, raw: Partial<BookingEdit>, editedBy: string) {
  const result = await editBookingInner(id, raw, editedBy);
  if (/^[0-9a-f-]{36}$/i.test(id)) await syncContract(id, editedBy, true);
  return result;
}

async function editBookingInner(id: string, raw: Partial<BookingEdit>, editedBy: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const text = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

  const model = raw.modelId ? modelById(String(raw.modelId)) : null;
  if (!model) throw staffError("Choose a vehicle model.", 400);
  const pickup = text(raw.pickup, 10);
  const returnOn = text(raw.returnOn, 10);
  const pickTime = text(raw.pickTime, 5);
  const retTime = text(raw.retTime, 5);
  const location = text(raw.location, 40);
  const name = text(raw.name, 120);
  const phone = text(raw.phone, 40);
  const email = text(raw.email, 160);
  const oohNote = text(raw.oohNote, 500);
  const mpesaCode = normaliseMpesa(text(raw.mpesaCode, 40));
  // Insurance company booking (null = an ordinary booking; missing = unchanged).
  let insurerEdit: InsurerDetails | null = null;
  if (raw.insurer !== undefined && raw.insurer !== null) {
    const cleaned = cleanInsurer(raw.insurer);
    if ("error" in cleaned) throw staffError(cleaned.error, 400);
    insurerEdit = cleaned.insurer;
  }
  const note = text(raw.staffNote, 400);

  if (dayNumber(pickup) === null || dayNumber(returnOn) === null) throw staffError("Choose valid dates.", 400);
  if (returnOn < pickup) throw staffError("The return date must be on or after the pick-up date.", 400);
  if (hireDays(pickup, returnOn, pickTime, retTime) > 90) throw staffError("Hires longer than 90 days are arranged directly.", 400);
  if (!(HOURS as readonly string[]).includes(pickTime) || !(HOURS as readonly string[]).includes(retTime)) {
    throw staffError("Choose a pick-up time and a return time.", 400);
  }
  if (!(PICKUP_LOCATIONS as readonly string[]).includes(location)) throw staffError("Choose a pick-up location.", 400);
  if (name.length < 2) throw staffError("Enter the customer's name.", 400);
  const digits = phone.replace(/\D/g, "");
  if (phone && (digits.length < 9 || digits.length > 15)) throw staffError("Enter a mobile number with at least 9 digits, or leave it blank.", 400);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw staffError("Enter a valid email address, or leave it blank.", 400);
  if (mpesaCode && (mpesaCode.length < 5 || mpesaCode.length > 12)) throw staffError("Enter a valid M-Pesa code, or leave it blank.", 400);
  const ooh = outOfHours(pickup, returnOn, pickTime, retTime);
  if (ooh.any && oohNote.length < 3) throw staffError("Add a short note about the out-of-hours pick-up or return.", 400);

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{
      status: string;
      vehicle_id: string | null;
      model_name: string;
      pickup_on: string;
      delivery_mode: string;
      delivery_fee: number | null;
      delivery_manual: boolean;
      delivery_summary: string;
      delivery_detail: string;
      staff_note: string;
      discount: number;
      overlap_approved: boolean;
      return_on: string;
      days: number;
      hire_total: number;
      insurance_total: number;
      price_set_by: string;
      pickup_time: string;
      return_time: string;
    }>(
      `SELECT status, vehicle_id, model_name, pickup_on::text, delivery_mode, delivery_fee, delivery_manual, delivery_summary,
              delivery_detail, staff_note, discount, overlap_approved, return_on::text, days, hire_total, insurance_total, price_set_by,
              pickup_time, return_time
       FROM bookings WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const row = current.rows[0];
    if (!row) throw staffError("That booking was not found.", 404);
    if (row.status === "cancelled") throw staffError("Closed bookings cannot be edited.", 409);
    const today = todayNairobi();
    if (pickup < today && pickup !== row.pickup_on) throw staffError("The pick-up date cannot be moved into the past.", 400);

    // Pick-up and drop-off places changed on the desk (not on a delivery quote: hold it first).
    let pickupPinValue: { lat: number; lng: number } | null = null;
    let returnPinValue: { lat: number; lng: number } | null = null;
    let placeQuote: ReturnType<typeof deskDeliveryQuote> | null = null;
    let deliveryMode = row.delivery_mode;
    let deliverySummary = row.delivery_summary;
    let deliveryDetailText = row.delivery_detail || "";
    let deliveryManual = row.delivery_manual;
    if (raw.place) {
      if (row.status === "quote") throw staffError("Hold the delivery quote first, then change the pick-up or drop-off.", 409);
      const address = (mode: unknown, value: unknown, what: string) => {
        if (mode !== "address") return "";
        const textValue = text(value, 200);
        if (textValue.length < 3) throw staffError("Enter the " + what + " address.", 400);
        return textValue;
      };
      const pickupAddress = address(raw.place.pickupMode, raw.place.pickupAddress, "delivery");
      const returnAddress = address(raw.place.returnMode, raw.place.returnAddress, "collection");
      // Map pins (from the same address search and map as the website), inside Kenya's rough bounds.
      const pinOf = (value: unknown) => {
        const v = (value || {}) as { lat?: unknown; lng?: unknown };
        const lat = Number(v.lat);
        const lng = Number(v.lng);
        return Number.isFinite(lat) && Number.isFinite(lng) && lat > -5.5 && lat < 5.5 && lng > 33 && lng < 42.5 ? { lat, lng } : null;
      };
      pickupPinValue = pickupAddress ? pinOf(raw.place.pickupPin) : null;
      returnPinValue = returnAddress ? pinOf(raw.place.returnPin) : null;
      const places = deskPlaces(location, pickupAddress, returnAddress, pinsApart(pickupPinValue, returnPinValue));
      deliveryMode = places.mode;
      deliverySummary = places.summary;
      deliveryManual = false;
      placeQuote =
        places.mode === "none"
          ? null
          : deskDeliveryQuote(model.category, pickupAddress ? pickupPinValue : false, returnAddress ? returnPinValue : false);
      const pinText = (label: string, pin: { lat: number; lng: number } | null) =>
        pin ? "\n" + label + ": " + pin.lat.toFixed(5) + ", " + pin.lng.toFixed(5) : "";
      deliveryDetailText =
        places.mode === "none"
          ? ""
          : "Set on the desk by " + editedBy.slice(0, 60) + " on " + todayNairobi() + "." +
            (pickupAddress ? "\nDelivery to: " + pickupAddress : "") +
            pinText("Pin", pickupPinValue) +
            (returnAddress ? "\nCollection from: " + returnAddress : "") +
            pinText("Collection pin", returnPinValue) +
            (placeQuote && placeQuote.complete ? "\n" + placeQuote.breakdown : "");
    } else if (row.delivery_mode === "none") {
      deliverySummary = "Collect at " + location;
    } else if (row.delivery_mode === "deliver" && / You return it to /.test(row.delivery_summary)) {
      deliverySummary = row.delivery_summary.replace(/ You return it to .*$/, " You return it to " + location);
    } else if (row.delivery_mode === "collect") {
      deliverySummary = row.delivery_summary.replace(/^Collect at .*?\. Collected from /, "Collect at " + location + ". Collected from ");
    }

    // Delivery charge: staff can correct it on a priced delivery. Quotes keep using Hold the vehicle.
    let fee = row.delivery_fee === null || row.delivery_fee === undefined ? null : Number(row.delivery_fee);
    if (deliveryMode === "none") fee = null;
    else if (row.status !== "quote" && raw.deliveryFee !== undefined && raw.deliveryFee !== "") {
      const parsed = wholeShillings(raw.deliveryFee);
      if (parsed === null) throw staffError("Enter the delivery charge as a whole number of shillings.", 400);
      fee = parsed;
    }
    // No charge typed for new places with map pins: the website's price for them.
    if (raw.place && deliveryMode !== "none" && (raw.deliveryFee === undefined || raw.deliveryFee === "") && placeQuote?.complete) {
      fee = placeQuote.fee;
    }
    if (raw.place && deliveryMode !== "none" && fee === null) {
      throw staffError("Find the address on the map to work out the delivery charge, or type the charge (0 if it's free).", 400);
    }

    let vehicleId: string | null = row.vehicle_id;
    if (row.status === "pending" || row.status === "confirmed") {
      const end = exclusiveEnd(pickup, returnOn);
      const free = await client.query<{ id: string }>(
        `SELECT v.id
         FROM vehicles v
         WHERE v.active = true
           AND v.model = $1
           AND NOT EXISTS (SELECT 1 FROM workshop_status w WHERE w.vehicle_id = v.id AND w.in_workshop)
           AND NOT EXISTS (
             SELECT 1 FROM bookings b
             WHERE b.vehicle_id = v.id
               AND b.id <> $4
               AND b.status IN ('pending', 'confirmed')
               AND b.pickup_on < $3::date
               AND $2::date < CASE WHEN b.return_on > b.pickup_on THEN b.return_on ELSE b.pickup_on + 1 END
           )
         ORDER BY (v.id = $5) DESC, v.id
         FOR UPDATE OF v`,
        [model.name, pickup, end, id, row.vehicle_id || ""],
      );
      vehicleId = free.rows[0]?.id || null;
      // Both bookings in an approved overlap keep their shared vehicle when edited (same model), as long as every
      // booking it still clashes with is part of an approved overlap with this one.
      if (!vehicleId && row.vehicle_id && model.name === row.model_name) {
        const clashes = await client.query<{ overlap_approved: boolean }>(
          `SELECT overlap_approved FROM bookings
           WHERE vehicle_id = $1 AND id <> $2 AND status IN ('pending', 'confirmed')
             AND pickup_on < $4::date
             AND $3::date < CASE WHEN return_on > pickup_on THEN return_on ELSE pickup_on + 1 END`,
          [row.vehicle_id, id, pickup, end],
        );
        if (clashes.rows.every((clash) => clash.overlap_approved || row.overlap_approved)) vehicleId = row.vehicle_id;
      }
      if (!vehicleId) throw staffError("No " + model.name + " is free for those dates.", 409);
    }

    // A booking whose dates, times and model don't change keeps its stored days and price (so bookings made under
    // an earlier way of counting days don't change price when staff edit something else). Otherwise: the standard price.
    const unchanged =
      pickup === row.pickup_on &&
      returnOn === row.return_on &&
      pickTime === String(row.pickup_time).slice(0, 5) &&
      retTime === String(row.return_time).slice(0, 5) &&
      model.name === row.model_name;
    const days = unchanged ? Number(row.days) : hireDays(pickup, returnOn, pickTime, retTime);
    // The price: the standard price for the dates and model, unless staff typed their own (not on a quote).
    const standardHire = unchanged && !row.price_set_by ? Number(row.hire_total) : days * model.rate;
    const standardCover =
      raw.insure && model.addon > 0
        ? unchanged && !row.price_set_by && Number(row.insurance_total) > 0
          ? Number(row.insurance_total)
          : days * model.addon
        : 0;
    const typed = (value: unknown, what: string) => {
      if (value === undefined || value === null || String(value).trim() === "" || row.status === "quote") return null;
      const parsed = wholeShillings(value);
      if (parsed === null) throw staffError("Enter the " + what + " as a whole number of shillings.", 400);
      return parsed;
    };
    const hireTotal = typed(raw.hireTotal, "hire charge") ?? standardHire;
    const insuranceTotal = raw.insure ? typed(raw.insuranceTotal, "waiver charge") ?? standardCover : 0;
    const feeByHand = Boolean(placeQuote?.complete && fee !== null && fee !== placeQuote.fee);
    const priceSetBy = hireTotal !== standardHire || insuranceTotal !== standardCover || feeByHand ? editedBy.slice(0, 60) : "";
    const dailyRate = hireTotal === standardHire ? model.rate : Math.round(hireTotal / Math.max(1, days));
    const discount = Number(row.discount || 0);
    if (discount > hireTotal + insuranceTotal + (fee || 0)) {
      throw staffError(
        "The discount of " + ksh(discount) + " is more than the new price of " + ksh(hireTotal + insuranceTotal + (fee || 0)) +
          ". Lower or remove the discount first.",
        400,
      );
    }
    // Replacement and extra cars on the booking are charged on top (their charges are kept on their own rows).
    const total = hireTotal + insuranceTotal + (fee || 0) - discount + (await extrasCharge(client, id));
    let amountPaid: number | null = null; // null keeps what is stored
    if (raw.amountPaid !== undefined && String(raw.amountPaid).trim() !== "") {
      amountPaid = wholeShillings(raw.amountPaid);
      if (amountPaid === null) throw staffError("Enter the amount paid so far as a whole number of shillings.", 400);
      const priced = !(row.delivery_manual || (row.delivery_mode !== "none" && fee === null));
      if (priced && amountPaid > total) {
        throw staffError("The amount paid so far cannot be more than the total of " + ksh(total) + ".", 400);
      }
    }
    const stamp = "Edited by " + editedBy + " on " + today + ".";
    // Keep the "Added on the desk by …" line at the front (the bell and booking source rely on it).
    const added = /^Added on the desk by [a-z0-9._-]+?\.(\s|$)/i.exec(row.staff_note || "");
    const prefix = added ? added[0].trim() + " " : "";
    const body = note.replace(/^Added on the desk by [a-z0-9._-]+?\.(\s|$)\s*/i, "");
    const staffNote = (prefix + (body ? body + " · " + stamp : stamp)).slice(0, 500);
    const invoiceBefore = await invoiceSnapshot(client, id);

    await client.query(
      `UPDATE bookings
       SET vehicle_id = $2, model_name = $3, customer_name = $4, email = $5, phone = $6,
           pickup_on = $7, return_on = $8, pickup_time = $9, return_time = $10, pickup_location = $11,
           days = $12, daily_rate = $13, hire_total = $14, insurance_total = $15, delivery_fee = $16, total_due = $17,
           ooh = $18, ooh_note = $19, mpesa_code = $20, staff_note = $21,
           amount_paid = COALESCE($22::integer, amount_paid),
           delivery_mode = $23, delivery_summary = $24, delivery_detail = $25, delivery_manual = $26, price_set_by = $27,
           -- Days charged stay only while the dates, model and charges are the same (a new price starts afresh).
           days_charged = CASE WHEN $28::boolean THEN days_charged ELSE NULL END
       WHERE id = $1`,
      [
        id,
        vehicleId,
        model.name,
        name,
        email,
        phone,
        pickup,
        returnOn,
        pickTime,
        retTime,
        location,
        days,
        dailyRate,
        hireTotal,
        insuranceTotal,
        fee,
        total,
        ooh.any,
        oohNote,
        mpesaCode,
        staffNote,
        amountPaid,
        deliveryMode,
        deliverySummary,
        deliveryDetailText,
        deliveryManual,
        priceSetBy,
        unchanged && hireTotal === Number(row.hire_total) && insuranceTotal === Number(row.insurance_total),
      ],
    );
    if (raw.insurer !== undefined) {
      await client.query(`UPDATE bookings SET insurer = $2::jsonb WHERE id = $1`, [id, insurerEdit ? JSON.stringify(insurerEdit) : null]);
      if (insurerEdit) await rememberCustomer(client, { insurer: insurerEdit }, editedBy);
    }
    if (raw.customerPin !== undefined) {
      await client.query(`UPDATE bookings SET customer_pin = $2 WHERE id = $1`, [id, insurerEdit ? "" : cleanPin(raw.customerPin)]);
    }
    await recordInvoiceRevision(client, id, invoiceBefore, editedBy);
    await client.query("COMMIT");
    return { ok: true, total };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// Staff record a payment found on the M-Pesa or bank statement ("Match a payment" on the desk).
// Adds it to the amount paid, keeps it in the payment log, and confirms the booking once it is paid in full.
// A code already recorded on any booking is refused, so the same payment can't be counted twice.
export async function recordPayment(id: string, raw: { amount?: unknown; code?: unknown }, recordedBy: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const amount = wholeShillings(raw.amount);
  if (amount === null || amount <= 0) throw staffError("Enter the amount received in whole shillings.", 400);
  const code = String(raw.code ?? "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 30);
  if (code && code.length < 4) throw staffError("Enter the M-Pesa code or bank reference, or leave it blank.", 400);

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{ status: string; total_due: number; amount_paid: number; mpesa_code: string; payment_log: unknown[]; reference: string }>(
      `SELECT status, total_due, amount_paid, mpesa_code, payment_log, reference FROM bookings WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const row = current.rows[0];
    if (!row) throw staffError("That booking was not found.", 404);
    if (row.status !== "pending" && row.status !== "confirmed") {
      throw staffError("Payments can only be recorded on a held or paid booking.", 409);
    }
    if (code) {
      const clash = await client.query<{ reference: string }>(
        `SELECT reference FROM bookings
         WHERE id <> $1 AND (upper(mpesa_code) = $2 OR payment_log @> jsonb_build_array(jsonb_build_object('code', $2::text)))
         LIMIT 1`,
        [id, code],
      );
      if (clash.rows[0]) throw staffError("Code " + code + " is already recorded on " + clash.rows[0].reference + ".", 409);
      const log = Array.isArray(row.payment_log) ? (row.payment_log as { code?: string }[]) : [];
      if (log.some((entry) => entry.code === code)) throw staffError("Code " + code + " is already recorded on this booking.", 409);
    }
    const total = Number(row.total_due);
    const paidBefore = row.status === "confirmed" && !Number(row.amount_paid) ? total : Number(row.amount_paid);
    const balance = Math.max(0, total - paidBefore);
    if (balance === 0) throw staffError(row.reference + " is already paid in full.", 409);
    if (amount > balance) throw staffError("That is more than the balance of " + ksh(balance) + " on " + row.reference + ".", 400);
    const paid = paidBefore + amount;
    const entry = { code, amount, by: recordedBy.slice(0, 60), at: new Date().toISOString() };
    const updated = await client.query<{ status: string }>(
      `UPDATE bookings
       SET amount_paid = $2,
           payment_log = payment_log || jsonb_build_array($3::jsonb),
           mpesa_code = CASE WHEN mpesa_code = '' AND $4 ~ '^[A-Z0-9]{10}$' AND $4 ~ '[A-Z]' AND $4 ~ '[0-9]' THEN $4 ELSE mpesa_code END,
           status = CASE WHEN $2 >= total_due AND status = 'pending' THEN 'confirmed' ELSE status END,
           confirmed_at = CASE WHEN $2 >= total_due AND status = 'pending' THEN now() ELSE confirmed_at END
       WHERE id = $1
       RETURNING status`,
      [id, paid, JSON.stringify(entry), code],
    );
    await client.query("COMMIT");
    return { ok: true, status: updated.rows[0].status, balance: total - paid, reference: row.reference };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// Staff give (or change, or remove) a discount on a booking ("Discount" on the desk booking card).
// The amount is whole shillings off the booking's normal price (hire + waiver + delivery). A reason is required,
// and who gave it and when are kept. 0 removes the discount. The discount can't take the price below what has
// already been paid; a refund is arranged outside the website. A held booking that is now fully paid is confirmed.
export async function setDiscount(id: string, raw: { amount?: unknown; note?: unknown }, givenBy: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const amount = wholeShillings(raw.amount);
  if (amount === null) throw staffError("Enter the discount as a whole number of shillings (0 removes it).", 400);
  const note = String(raw.note ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (amount > 0 && note.length < 3) throw staffError("Add a short reason for the discount.", 400);

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{
      status: string;
      reference: string;
      hire_total: number;
      insurance_total: number;
      delivery_fee: number | null;
      delivery_manual: boolean;
      amount_paid: number;
      total_due: number;
    }>(
      `SELECT status, reference, hire_total, insurance_total, delivery_fee, delivery_manual, amount_paid, total_due
       FROM bookings WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const row = current.rows[0];
    if (!row) throw staffError("That booking was not found.", 404);
    if (row.status === "cancelled") throw staffError("Closed bookings can't be discounted.", 409);
    const normal = Number(row.hire_total) + Number(row.insurance_total) + Number(row.delivery_fee || 0) + (await extrasCharge(client, id));
    if (amount > normal) throw staffError("The discount can't be more than the normal price of " + ksh(normal) + ".", 400);
    // Bookings confirmed before part payments existed have 0 stored; confirmed means paid in full.
    const paid = row.status === "confirmed" && !Number(row.amount_paid) ? Number(row.total_due) : Number(row.amount_paid);
    const total = normal - amount;
    if (paid > total && !row.delivery_manual) {
      throw staffError(
        ksh(paid) + " has already been paid on " + row.reference + ", so the price can't go below that. " +
          "Arrange a refund with the customer and note it on the booking.",
        409,
      );
    }
    const updated = await client.query<{ status: string }>(
      `UPDATE bookings
       SET discount = $2, discount_note = $3, discount_by = $4, discount_at = CASE WHEN $2 > 0 THEN now() ELSE NULL END,
           total_due = $5,
           amount_paid = $6,
           status = CASE WHEN status = 'pending' AND $6 > 0 AND $6 >= $5 THEN 'confirmed' ELSE status END,
           confirmed_at = CASE WHEN status = 'pending' AND $6 > 0 AND $6 >= $5 THEN now() ELSE confirmed_at END
       WHERE id = $1
       RETURNING status`,
      [id, amount, amount > 0 ? note : "", amount > 0 ? givenBy.slice(0, 60) : "", total, paid],
    );
    await client.query("COMMIT");
    return { ok: true, reference: row.reference, total, discount: amount, status: updated.rows[0].status };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export type NewBookingNotice = {
  id: string;
  reference: string;
  customerName: string;
  model: string;
  pickup: string;
  returnOn: string;
  status: string;
  source: "website" | "desk";
  total: number;
  createdAt: string;
  addedBy: string; // the staff member, for desk bookings
  unseen: boolean;
};

// The bell on the desk: the 30 newest bookings (website and desk), except ones this staff member added
// themselves, with when each was made and whether it is newer than the last time they opened the bell.
export async function bookingNotices(username: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const seen = await db.query<{ bookings_seen_at: string }>(`SELECT bookings_seen_at FROM staff_seen WHERE username = $1`, [username]);
  // First time: count only today's bookings as new, so a new login doesn't start with a long list.
  const seenAt = seen.rows[0] ? new Date(String(seen.rows[0].bookings_seen_at)) : new Date(Date.now() - 24 * 36e5);
  const result = await db.query(
    `SELECT id, reference, customer_name, model_name, pickup_on::text, return_on::text, status, source, total_due, created_at, staff_note
     FROM bookings
     WHERE COALESCE(staff_note, '') NOT LIKE $1 AND parent_id IS NULL
     ORDER BY created_at DESC
     LIMIT 30`,
    ["Added on the desk by " + username.replace(/[\\%_]/g, "\\$&") + "%"],
  );
  const notices: NewBookingNotice[] = result.rows.map((row) => {
    const createdAt = new Date(String(row.created_at));
    const desk = /^Added on the desk by ([a-z0-9._-]+?)\.(\s|$)/i.exec(String(row.staff_note || ""));
    return {
      id: String(row.id),
      reference: String(row.reference),
      customerName: String(row.customer_name),
      model: String(row.model_name),
      pickup: String(row.pickup_on),
      returnOn: String(row.return_on),
      status: String(row.status),
      source: row.source === "desk" ? "desk" : "website",
      total: Number(row.total_due),
      createdAt: createdAt.toISOString(),
      addedBy: desk ? desk[1] : "",
      unseen: createdAt > seenAt,
    };
  });
  return { notices, unseen: notices.filter((notice) => notice.unseen).length, seenAt: seenAt.toISOString() };
}

// Opening the bell marks every booking made so far as seen, for this staff member only.
export async function markBookingsSeen(username: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  await db.query(
    `INSERT INTO staff_seen (username, bookings_seen_at) VALUES ($1, now())
     ON CONFLICT (username) DO UPDATE SET bookings_seen_at = now()`,
    [username],
  );
  return { ok: true };
}

// Staff choose which vehicle (by number plate) a held or paid booking uses ("Change vehicle" on the desk card).
// Any active vehicle in the same class (saloon, SUV or 4x4) can be chosen; the booking's model follows the
// vehicle and its price stays the same. A plate already booked for the dates needs either:
// - an approved overlap with a reason (both bookings then share the vehicle), or
// - a swap (`swapWith`): the one booking on that plate moves to this booking's current vehicle, if it is free
//   for that booking's dates. Both moves happen together.
export async function allocateVehicle(
  id: string,
  vehicleIdRaw: unknown,
  allocatedBy: string,
  overlapRaw?: { approve?: unknown; note?: unknown },
  swapWithRaw?: unknown,
  workshopRaw?: { approve?: unknown; note?: unknown },
) {
  const result = await allocateVehicleInner(id, vehicleIdRaw, allocatedBy, overlapRaw, swapWithRaw, workshopRaw);
  // The car changed: the contract is amended (and the swapped booking's too).
  const db = pool();
  if (db && /^[0-9a-f-]{36}$/i.test(id)) await syncContract(id, allocatedBy, true);
  if (db && result.swapped) {
    const other = await db.query<{ id: string }>(`SELECT id::text FROM bookings WHERE reference = $1`, [result.swapped.reference]);
    if (other.rows[0]) await syncContract(other.rows[0].id, allocatedBy, true);
  }
  return result;
}

async function allocateVehicleInner(
  id: string,
  vehicleIdRaw: unknown,
  allocatedBy: string,
  overlapRaw?: { approve?: unknown; note?: unknown },
  swapWithRaw?: unknown,
  workshopRaw?: { approve?: unknown; note?: unknown },
) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const vehicleId = String(vehicleIdRaw ?? "").trim().slice(0, 40);
  const overlapNote = String(overlapRaw?.note ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const approve = overlapRaw?.approve === true;
  const swapWith = String(swapWithRaw ?? "").trim().slice(0, 40);
  if (approve && overlapNote.length < 3) throw staffError("Add a short reason for the overlap.", 400);
  const by = allocatedBy.slice(0, 60);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    type Row = { id: string; status: string; reference: string; customer_name: string; model_name: string; pickup_on: string; return_on: string; vehicle_id: string | null };
    const load = async (bookingId: string) =>
      (
        await client.query<Row>(
          `SELECT id::text, status, reference, customer_name, model_name, pickup_on::text, return_on::text, vehicle_id
           FROM bookings WHERE id::text = $1 FOR UPDATE`,
          [bookingId],
        )
      ).rows[0];
    const row = await load(id);
    if (!row) throw staffError("That booking was not found.", 404);
    if (row.status !== "pending" && row.status !== "confirmed") {
      throw staffError("A vehicle can only be chosen for a held or paid booking.", 409);
    }
    const cls = await client.query<{ category: string }>(
      `SELECT category FROM vehicles WHERE id = $1 OR model = $2 ORDER BY (id = $1) DESC LIMIT 1`,
      [row.vehicle_id || "", row.model_name],
    );
    const category = cls.rows[0]?.category || "";
    // Homer, James or Joyce can use a car the workshop hasn't released yet, with a reason.
    const workshopNote = String(workshopRaw?.note ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    const workshopOverride = workshopRaw?.approve === true ? { by, note: workshopNote } : undefined;
    const chosen = await pickVehicle(client, vehicleId, { category }, row.pickup_on, row.return_on, id, workshopOverride);
    const note = (text: string) =>
      `staff_note = left(CASE WHEN staff_note = '' THEN ${text} ELSE staff_note || ' · ' || ${text} END, 500)`;

    if (swapWith) {
      // Swap plates with the one booking on the chosen vehicle.
      if (!row.vehicle_id) throw staffError("This booking has no vehicle to swap. Choose a free plate instead.", 409);
      const other = await load(swapWith);
      if (!other || (other.status !== "pending" && other.status !== "confirmed") || other.vehicle_id !== chosen.id) {
        throw staffError("That booking is no longer on " + chosen.plate + ". Refresh the desk and try again.", 409);
      }
      if (!chosen.clashes.some((c) => c.id === other.id)) {
        throw staffError(other.reference + " isn't on " + chosen.plate + " during these dates, so there's nothing to swap.", 409);
      }
      if (chosen.clashes.some((c) => c.id !== other.id)) {
        throw staffError(chosen.plate + " has more than one booking on these dates, so it can't be swapped.", 409);
      }
      const mine = await pickVehicle(client, row.vehicle_id, { category }, other.pickup_on, other.return_on, other.id);
      const blocking = mine.clashes.filter((c) => c.id !== id);
      if (blocking.length) {
        throw staffError(
          "Can't swap: " + mine.plate + " is booked on " + blocking.map((c) => c.reference).join(", ") + " during " + other.reference + "'s dates.",
          409,
        );
      }
      const today = todayNairobi();
      const mineBefore = await invoiceSnapshot(client, row.id);
      const otherBefore = await invoiceSnapshot(client, other.id);
      await client.query(
        `UPDATE bookings SET vehicle_id = $2, model_name = $3, ${note("$4")} WHERE id::text = $1`,
        [id, chosen.id, chosen.model, "Swapped plates with " + other.reference + ": now " + chosen.plate + ", by " + by + " on " + today + "."],
      );
      await client.query(
        `UPDATE bookings SET vehicle_id = $2, model_name = $3, ${note("$4")} WHERE id::text = $1`,
        [other.id, mine.id, mine.model, "Swapped plates with " + row.reference + ": now " + mine.plate + ", by " + by + " on " + today + "."],
      );
      await recordInvoiceRevision(client, row.id, mineBefore, by);
      await recordInvoiceRevision(client, other.id, otherBefore, by);
      await client.query("COMMIT");
      return { ok: true, reference: row.reference, plate: chosen.plate, overlap: "", swapped: { reference: other.reference, plate: mine.plate } };
    }

    if (chosen.clash && !approve) {
      throw staffError(chosen.plate + " is already booked on " + chosen.clash + " for those dates. Swap plates or approve the overlap.", 409);
    }
    if (chosen.id === row.vehicle_id && !chosen.clash && !chosen.inWorkshop) {
      await client.query("COMMIT");
      return { ok: true, reference: row.reference, plate: chosen.plate, overlap: "", swapped: null };
    }
    const stamp =
      chosen.plate + (chosen.model !== row.model_name ? " (" + chosen.model + ")" : "") + " allocated by " + by + " on " + todayNairobi() +
      (chosen.clash ? ", overlapping " + chosen.clash + " (approved)" : "") +
      (chosen.inWorkshop ? "; still in the workshop, used anyway: " + workshopNote : "") + ".";
    const invoiceBefore = await invoiceSnapshot(client, row.id);
    await client.query(
      `UPDATE bookings
       SET vehicle_id = $2, model_name = $7,
           overlap_approved = $4, overlap_note = $5, overlap_by = $6,
           ${note("$3")}
       WHERE id::text = $1`,
      [id, chosen.id, stamp, Boolean(chosen.clash), chosen.clash ? overlapNote : "", chosen.clash ? by : "", chosen.model],
    );
    await recordInvoiceRevision(client, row.id, invoiceBefore, by);
    await client.query("COMMIT");
    return { ok: true, reference: row.reference, plate: chosen.plate, overlap: chosen.clash, swapped: null };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// "Undo payment confirmed" on the desk, for a booking confirmed by mistake. It goes back to held (the vehicle
// stays held). The amount paid goes back to the payments recorded with "Match a payment"; if those alone
// cover the total, the latest one is taken off too, since that is the payment that confirmed it.
export async function reverseConfirmation(id: string, reversedBy: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{ status: string; reference: string; total_due: number; payment_log: unknown }>(
      `SELECT status, reference, total_due, payment_log FROM bookings WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const row = current.rows[0];
    if (!row) throw staffError("That booking was not found.", 404);
    if (row.status !== "confirmed") throw staffError("Only a paid booking can have its payment confirmation undone.", 409);
    const log = Array.isArray(row.payment_log) ? (row.payment_log as PaymentEntry[]) : [];
    let entries = log;
    let removed: PaymentEntry | null = null;
    const sum = (list: PaymentEntry[]) => list.reduce((total, entry) => total + (Number(entry.amount) || 0), 0);
    if (entries.length && sum(entries) >= Number(row.total_due)) {
      removed = entries[entries.length - 1];
      entries = entries.slice(0, -1);
    }
    const paid = Math.min(sum(entries), Number(row.total_due));
    const stamp =
      "Payment confirmation undone by " + reversedBy.slice(0, 60) + " on " + todayNairobi() +
      (removed ? " (removed " + ksh(Number(removed.amount) || 0) + (removed.code ? " " + removed.code : "") + ")" : "") + ".";
    await client.query(
      `UPDATE bookings
       SET status = 'pending',
           confirmed_at = NULL,
           amount_paid = $2,
           payment_log = $3::jsonb,
           mpesa_code = CASE WHEN $4 <> '' AND upper(mpesa_code) = $4 THEN '' ELSE mpesa_code END,
           staff_note = left(CASE WHEN staff_note = '' THEN $5 ELSE staff_note || ' · ' || $5 END, 500)
       WHERE id = $1`,
      [id, paid, JSON.stringify(entries), removed?.code ? String(removed.code).toUpperCase() : "", stamp],
    );
    await client.query("COMMIT");
    return { ok: true, reference: row.reference, paid, removed };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// ---------- Calendar link (staff subscribe from Google Calendar) ----------

// This staff member's private calendar key, made the first time it is asked for. reset makes a new one, so the
// old link stops working (for example if it was shared by mistake).
export async function calendarToken(username: string, reset = false) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const staff = await db.query<{ id: number }>(`SELECT id FROM staff_users WHERE username = $1`, [username]);
  const staffId = staff.rows[0]?.id;
  if (!staffId) throw staffError("Sign in to the hire desk.", 401);
  if (!reset) {
    const existing = await db.query<{ token: string }>(`SELECT token FROM staff_calendar_links WHERE staff_id = $1`, [staffId]);
    if (existing.rows[0]) return existing.rows[0].token;
  }
  const token = crypto.randomBytes(24).toString("base64url");
  await db.query(
    `INSERT INTO staff_calendar_links (staff_id, token) VALUES ($1, $2)
     ON CONFLICT (staff_id) DO UPDATE SET token = EXCLUDED.token, created_at = now()`,
    [staffId, token],
  );
  return token;
}

// The bookings for a calendar link: every held, paid and quoted booking returning from 60 days ago onwards.
// Returns null for an unknown key.
export async function calendarBookings(token: string): Promise<CalendarBooking[] | null> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const owner = await db.query<{ username: string }>(
    `SELECT u.username FROM staff_calendar_links l JOIN staff_users u ON u.id = l.staff_id WHERE l.token = $1`,
    [token],
  );
  // Only logins allowed a calendar link (lib/access.ts); a link stops working if that changes.
  if (!owner.rows[0] || !canUseCalendarLink(owner.rows[0].username)) return null;
  const result = await db.query(
    `SELECT b.id::text, b.reference, b.status, b.customer_name, b.phone, b.email, b.model_name, COALESCE(v.plate, '') AS plate,
            b.pickup_on::text, b.pickup_time, b.return_on::text, b.return_time, b.pickup_location, b.delivery_summary,
            b.total_due, b.amount_paid, b.overlap_approved, b.overlap_note, b.staff_note,
            GREATEST(b.created_at, COALESCE(b.confirmed_at, b.created_at), COALESCE(b.held_at, b.created_at),
                     COALESCE(b.discount_at, b.created_at)) AS updated_at
     FROM bookings b LEFT JOIN vehicles v ON v.id = b.vehicle_id
     WHERE b.status IN ('pending', 'confirmed', 'quote')
       AND b.return_on >= (now() AT TIME ZONE 'Africa/Nairobi')::date - 60
     ORDER BY b.pickup_on`,
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    reference: String(row.reference),
    status: String(row.status),
    customerName: String(row.customer_name),
    phone: String(row.phone || ""),
    email: String(row.email || ""),
    model: String(row.model_name),
    plate: String(row.plate || ""),
    pickup: String(row.pickup_on),
    pickTime: String(row.pickup_time),
    returnOn: String(row.return_on),
    retTime: String(row.return_time),
    location: String(row.pickup_location),
    deliverySummary: String(row.delivery_summary || ""),
    total: Number(row.total_due),
    // Bookings confirmed before part payments existed have 0 stored; confirmed means paid in full.
    amountPaid: row.status === "confirmed" && !Number(row.amount_paid) ? Number(row.total_due) : Number(row.amount_paid || 0),
    overlapApproved: Boolean(row.overlap_approved),
    overlapNote: String(row.overlap_note || ""),
    staffNote: String(row.staff_note || ""),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  }));
}

export async function updateBooking(id: string, action: string, note: string, deliveryFee?: unknown) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const staffNote = note.trim().slice(0, 500);
  if (action === "hold" || action === "settle") {
    return decideQuote(db, id, staffNote, action === "settle" ? "confirmed" : "pending", deliveryFee);
  }
  const expected =
    action === "confirm" ? "pending" : action === "release" ? "pending" : action === "cancel" ? "confirmed" : action === "dismiss" ? "quote" : "";
  if (!expected) {
    throw staffError("That action is not available.", 400);
  }
  const nextStatus = action === "confirm" ? "confirmed" : "cancelled";
  const result = await db.query(
    `UPDATE bookings
     SET status = $2,
         staff_note = CASE WHEN $3 = '' THEN staff_note ELSE $3 END,
         confirmed_at = CASE WHEN $2 = 'confirmed' THEN now() ELSE confirmed_at END,
         amount_paid = CASE WHEN $2 = 'confirmed' THEN GREATEST(amount_paid, total_due) ELSE amount_paid END,
         closed_at = CASE WHEN $2 = 'cancelled' THEN now() ELSE closed_at END
     WHERE id = $1 AND status = $4`,
    [id, nextStatus, staffNote, expected],
  );
  if (result.rowCount !== 1) {
    const error = new Error("That booking has already been updated.");
    (error as Error & { status?: number }).status = 409;
    throw error;
  }
  return { ok: true };
}

// ---------- Customer reviews ----------

function newReviewToken() {
  return crypto.randomBytes(18).toString("base64url");
}

function firstNameAndInitial(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  return parts.length > 1 ? parts[0] + " " + parts[parts.length - 1][0].toUpperCase() + "." : parts[0];
}

export type ReviewInfo = {
  reference: string;
  model: string;
  pickup: string;
  returnOn: string;
  suggestedName: string;
  status: "requested" | "skipped" | "pending" | "approved" | "hidden";
  started: boolean; // a review can be left once the hire has started
  rating: number | null;
  comment: string;
  displayName: string;
};

async function reviewRow(reference: string, token: string) {
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  const result = await db.query<{
    booking_id: string; reference: string; model_name: string; customer_name: string; pickup_on: string; return_on: string;
    status: ReviewInfo["status"]; rating: number | null; comment: string; display_name: string; booking_status: string;
  }>(
    `SELECT r.booking_id, b.reference, b.model_name, b.customer_name, b.pickup_on::text, b.return_on::text,
            r.status, r.rating, r.comment, r.display_name, b.status AS booking_status
     FROM reviews r JOIN bookings b ON b.id = r.booking_id
     WHERE r.token = $1 AND upper(b.reference) = upper($2)`,
    [token, reference.trim()],
  );
  return result.rows[0] || null;
}

// The customer's review page: only with the booking reference and its private token.
export async function reviewInfo(reference: string, token: string): Promise<ReviewInfo | null> {
  await ensureReady();
  const row = await reviewRow(reference, token);
  if (!row || row.booking_status === "cancelled") return null;
  return {
    reference: row.reference,
    model: row.model_name,
    pickup: row.pickup_on,
    returnOn: row.return_on,
    suggestedName: firstNameAndInitial(row.customer_name),
    status: row.status,
    started: row.pickup_on <= todayNairobi(),
    rating: row.rating,
    comment: row.status === "pending" || row.status === "approved" || row.status === "hidden" ? row.comment : "",
    displayName: row.display_name,
  };
}

export async function submitReview(
  reference: string,
  token: string,
  raw: { action?: unknown; rating?: unknown; comment?: unknown; displayName?: unknown },
) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const row = await reviewRow(reference, token);
  if (!row || row.booking_status === "cancelled") throw staffError("This review link is not valid. Please check it, or contact us.", 404);
  if (row.status === "approved" || row.status === "hidden") throw staffError("Thank you, your review has already been received.", 409);
  if (raw.action === "skip") {
    if (row.status === "requested") {
      await db.query(`UPDATE reviews SET status = 'skipped' WHERE booking_id = $1 AND status = 'requested'`, [row.booking_id]);
    }
    return { ok: true, status: row.status === "requested" ? "skipped" : row.status };
  }
  if (row.pickup_on > todayNairobi()) throw staffError("You can leave a review once your hire has started.", 400);
  const rating = Number(raw.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw staffError("Choose a star rating from 1 to 5.", 400);
  const comment = String(raw.comment ?? "").replace(/\r/g, "").trim().slice(0, 1000);
  const displayName = String(raw.displayName ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || firstNameAndInitial(row.customer_name);
  await db.query(
    `UPDATE reviews SET status = 'pending', rating = $2, comment = $3, display_name = $4, submitted_at = now()
     WHERE booking_id = $1`,
    [row.booking_id, rating, comment, displayName],
  );
  return { ok: true, status: "pending" };
}

export type StaffReview = {
  bookingId: string;
  reference: string;
  customerName: string;
  phone: string;
  model: string;
  pickup: string;
  returnOn: string;
  status: ReviewInfo["status"];
  rating: number | null;
  comment: string;
  displayName: string;
  submittedAt: string;
  decidedBy: string;
};

// Staff only: every review that has been written (pending, approved or hidden), newest first, and counts.
export async function listReviews() {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query<{
    booking_id: string; reference: string; customer_name: string; phone: string; model_name: string; pickup_on: string; return_on: string;
    status: ReviewInfo["status"]; rating: number | null; comment: string; display_name: string; submitted_at: Date | null; decided_by: string;
  }>(
    `SELECT r.booking_id, b.reference, b.customer_name, b.phone, b.model_name, b.pickup_on::text, b.return_on::text,
            r.status, r.rating, r.comment, r.display_name, r.submitted_at, r.decided_by
     FROM reviews r JOIN bookings b ON b.id = r.booking_id
     WHERE r.status IN ('pending', 'approved', 'hidden')
     ORDER BY r.submitted_at DESC NULLS LAST
     LIMIT 500`,
  );
  const counts = await db.query<{ status: string; n: number }>(`SELECT status, COUNT(*)::int AS n FROM reviews GROUP BY status`);
  const byStatus: Record<string, number> = {};
  for (const row of counts.rows) byStatus[row.status] = row.n;
  return {
    reviews: result.rows.map(
      (row): StaffReview => ({
        bookingId: row.booking_id,
        reference: row.reference,
        customerName: row.customer_name,
        phone: row.phone,
        model: row.model_name,
        pickup: row.pickup_on,
        returnOn: row.return_on,
        status: row.status,
        rating: row.rating,
        comment: row.comment,
        displayName: row.display_name,
        submittedAt: row.submitted_at ? new Date(row.submitted_at).toISOString() : "",
        decidedBy: row.decided_by,
      }),
    ),
    counts: byStatus,
  };
}

// Staff approve (shown on the website) or hide a review.
export async function decideReview(bookingId: string, action: string, decidedBy: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const status = action === "approve" ? "approved" : action === "hide" ? "hidden" : "";
  if (!status) throw staffError("That action is not available.", 400);
  const result = await db.query(
    `UPDATE reviews SET status = $2, decided_at = now(), decided_by = $3
     WHERE booking_id = $1 AND status IN ('pending', 'approved', 'hidden')`,
    [bookingId, status, decidedBy.slice(0, 60)],
  );
  if (result.rowCount !== 1) throw staffError("That review was not found.", 404);
  return { ok: true, status };
}

// Staff get a booking's review link (made now for older bookings that have none).
export async function reviewLinkFor(bookingId: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That booking was not found.", 404);
  await db.query(`INSERT INTO reviews (booking_id, token) VALUES ($1, $2) ON CONFLICT (booking_id) DO NOTHING`, [bookingId, newReviewToken()]);
  const result = await db.query<{ token: string; reference: string; status: string }>(
    `SELECT r.token, b.reference, r.status FROM reviews r JOIN bookings b ON b.id = r.booking_id WHERE r.booking_id = $1`,
    [bookingId],
  );
  const row = result.rows[0];
  if (!row) throw staffError("That booking was not found.", 404);
  return { path: "/review?ref=" + encodeURIComponent(row.reference) + "&t=" + encodeURIComponent(row.token), status: row.status };
}

// The gate log (Ken / front desk): the private review link for a hire in the gate list (collected by today, held or
// paid), so it can be sent to the customer. No prices or contact details are returned.
export async function gateReviewLink(bookingId: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That hire was not found.", 404);
  const found = await db.query(
    `SELECT 1 FROM bookings WHERE id = $1 AND status IN ('pending', 'confirmed') AND pickup_on <= $2::date`,
    [bookingId, todayNairobi()],
  );
  if (!found.rowCount) throw staffError("A review link can only be sent once the hire has started.", 404);
  return reviewLinkFor(bookingId);
}

// Public: approved reviews for the hire page (display name only, no booking details).
export async function publishedReviews() {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query<{ rating: number; comment: string; display_name: string; model_name: string; submitted_at: Date }>(
    `SELECT r.rating, r.comment, r.display_name, b.model_name, r.submitted_at
     FROM reviews r JOIN bookings b ON b.id = r.booking_id
     WHERE r.status = 'approved'
     ORDER BY r.submitted_at DESC
     LIMIT 12`,
  );
  const stats = await db.query<{ n: number; avg: string | null }>(
    `SELECT COUNT(*)::int AS n, AVG(rating)::numeric(3,2)::text AS avg FROM reviews WHERE status = 'approved'`,
  );
  return {
    count: stats.rows[0].n,
    average: stats.rows[0].avg ? Number(stats.rows[0].avg) : null,
    reviews: result.rows.map((row) => ({
      rating: row.rating,
      comment: row.comment,
      name: row.display_name,
      vehicle: row.model_name,
      month: new Date(row.submitted_at).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "Africa/Nairobi" }),
    })),
  };
}

// Mobile numbers are compared on their last 9 digits, so +254 7… and 07… match.
export function phoneKey(phone: string) {
  return phone.replace(/\D/g, "").slice(-9);
}

// The licence kept on file for a returning customer, if the email and mobile number both match and it is
// less than LICENCE_ON_FILE_MONTHS old. Server only: the image is never sent back to the public site.
export async function findLicenceOnFile(email: string, phone: string): Promise<LicenceOnFile | null> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const cleanEmail = email.trim().toLowerCase();
  const key = phoneKey(phone);
  if (!cleanEmail || key.length < 9) return null;
  const result = await db.query<{ licence: LicenceOnFile["licence"]; saved_at: Date; reference: string }>(
    `SELECT licence, saved_at, reference FROM customer_licences
     WHERE email = $1 AND phone_key = $2 AND saved_at > now() - ($3::int * interval '1 month')`,
    [cleanEmail, key, LICENCE_ON_FILE_MONTHS],
  );
  const row = result.rows[0];
  return row ? { licence: row.licence, savedAt: new Date(row.saved_at).toISOString(), reference: row.reference } : null;
}

export type LicenceOnFileSummary = { email: string; phoneKey: string; name: string; savedAt: string; reference: string; current: boolean };

// Staff only: who has a licence on file (no images).
export async function listLicencesOnFile(): Promise<LicenceOnFileSummary[]> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query<{ email: string; phone_key: string; customer_name: string; saved_at: Date; reference: string; current: boolean }>(
    `SELECT email, phone_key, customer_name, saved_at, reference,
            saved_at > now() - ($1::int * interval '1 month') AS current
     FROM customer_licences ORDER BY saved_at DESC`,
    [LICENCE_ON_FILE_MONTHS],
  );
  return result.rows.map((row) => ({
    email: row.email,
    phoneKey: row.phone_key,
    name: row.customer_name,
    savedAt: new Date(row.saved_at).toISOString(),
    reference: row.reference,
    current: Boolean(row.current),
  }));
}

// Staff remove a licence kept on file, for example when the customer asks. Bookings keep their own copy.
export async function removeLicenceOnFile(email: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query(`DELETE FROM customer_licences WHERE email = $1`, [email.trim().toLowerCase()]);
  if (result.rowCount !== 1) throw staffError("No licence on file for that email.", 404);
  return { ok: true };
}

// Performance analysis (owners only): hire days and income per vehicle per day for one year, built from held and
// paid bookings. Income is the hire and collision damage waiver charges spread evenly over the hire days, net of 16% VAT
// (the hire rates include VAT); delivery charges are left out. Days after today are not counted.
export type PerformanceYear = {
  year: number;
  today: string;
  vehicles: { id: string; plate: string; model: string; category: string; km: number | null }[];
  // days[vehicleId][dayOfYear-1] = income net of VAT that day, or null when the vehicle was not out
  days: Record<string, (number | null)[]>;
  // Hire days after today that are held or paid (paid or not yet), with their income net of VAT
  bookedAhead: { income: number; days: number; last: string | null };
  // The accountant's corrections in this year, already applied to days (except "ws", which the report adds).
  corrections: ReportCorrection[];
  // insurance[vehicleId] = the day indexes (as in days) the vehicle was out on an insurance company booking
  insurance: Record<string, number[]>;
  // For "Invoiced" and "Earned, not invoiced yet" (Homer, 10 Dec 2026): every held or paid hire that touches this
  // year, with its income per day (net of VAT, as in days) and its final invoice date (a replacement car has its
  // main booking's). invoicingStart is the first final invoice date; hires back before then are left out.
  ledger: LedgerRow[];
  invoicingStart: string | null;
};
export type LedgerRow = { id: string; from: string; to: string; perDay: number; amount: number; invoiceDate: string | null; insurance: boolean };

export type ReportCorrection = {
  vehicleId: string;
  day: string; // YYYY-MM-DD
  status: "in" | "out" | "ws" | null;
  income: number | null;
  comment: string;
  by: string;
  at: string;
  booked: { out: boolean; income: number | null }; // what the bookings said for that day
};

const CORRECTION_STATUSES = ["in", "out", "ws"] as const;

// Save (or clear) one correction. Clearing: status and income both empty and no comment.
export async function saveReportCorrection(raw: Record<string, unknown>, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const vehicleId = String(raw.vehicleId ?? "").trim().slice(0, 40);
  if (!vehicleById(vehicleId)) throw staffError("That vehicle was not found.", 400);
  const day = String(raw.day ?? "").trim();
  if (dayNumber(day) === null) throw staffError("Choose a valid day.", 400);
  if (day > todayNairobi()) throw staffError("Only days up to today can be corrected.", 400);
  const statusRaw = String(raw.status ?? "").trim().toLowerCase();
  const status = statusRaw ? ((CORRECTION_STATUSES as readonly string[]).includes(statusRaw) ? statusRaw : null) : null;
  if (statusRaw && !status) throw staffError("Choose in, out or ws.", 400);
  let income: number | null = null;
  const incomeRaw = String(raw.income ?? "").replace(/[,\s]|KSh/gi, "");
  if (incomeRaw !== "") {
    income = Number(incomeRaw);
    if (!Number.isFinite(income) || income < 0 || income > 10_000_000) throw staffError("Enter the income as a number of shillings.", 400);
    income = Math.round(income * 100) / 100;
  }
  if (income !== null && (status === "in" || status === "ws")) throw staffError("Income can only be entered for a day the car was out.", 400);
  const comment = String(raw.comment ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!status && income === null && !comment) {
    await db.query(`DELETE FROM report_corrections WHERE vehicle_id = $1 AND day = $2::date`, [vehicleId, day]);
    return { ok: true, cleared: true };
  }
  await db.query(
    `INSERT INTO report_corrections (vehicle_id, day, status, income, comment, changed_by, changed_at)
     VALUES ($1, $2::date, $3, $4, $5, $6, now())
     ON CONFLICT (vehicle_id, day) DO UPDATE SET status = EXCLUDED.status, income = EXCLUDED.income, comment = EXCLUDED.comment,
       changed_by = EXCLUDED.changed_by, changed_at = now()`,
    [vehicleId, day, status, income, comment, by.slice(0, 60)],
  );
  return { ok: true, cleared: false };
}

export async function performanceYear(year: number): Promise<PerformanceYear> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const first = year + "-01-01";
  const last = year + "-12-31";
  const today = todayNairobi();
  const result = await db.query<{ vehicle_id: string; pickup_on: string; return_on: string; days: number; hire_total: number; insurance_total: number; discount: number; insurance_job: boolean }>(
    `SELECT b.vehicle_id, b.pickup_on::text, b.return_on::text, b.days, b.hire_total, b.insurance_total, b.discount,
            (COALESCE(b.insurer, p.insurer) IS NOT NULL AND COALESCE(b.insurer, p.insurer) <> 'null'::jsonb) AS insurance_job
     FROM bookings b LEFT JOIN bookings p ON p.id = b.parent_id
     WHERE b.status IN ('pending', 'confirmed') AND b.vehicle_id IS NOT NULL
       AND b.pickup_on <= $2::date AND b.return_on >= $1::date`,
    [first, last],
  );
  const records = await listVehicleRecords();
  const length = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 864e5;
  const days: PerformanceYear["days"] = {};
  // The fleet now, plus any vehicle removed since that was hired in this year (so its income is kept).
  const yearFleet = [...FLEET];
  for (const row of result.rows) {
    if (yearFleet.some((v) => v.id === row.vehicle_id)) continue;
    const gone = vehicleById(row.vehicle_id);
    if (gone) yearFleet.push(gone);
  }
  for (const vehicle of yearFleet) days[vehicle.id] = Array.from({ length }, () => null);
  // Days each vehicle was out on an insurance company booking (Homer, 10 Dec 2026), highlighted in Performance.
  const insuranceDays: Record<string, Set<number>> = {};
  const start = Date.UTC(year, 0, 1);
  for (const row of result.rows) {
    const list = days[row.vehicle_id];
    if (!list) continue;
    const n = Math.max(1, Number(row.days));
    // Income after any desk discount (taken off the hire and waiver, never below 0).
    const perDay = Math.max(0, Number(row.hire_total) + Number(row.insurance_total) - Number(row.discount || 0)) / n / 1.16;
    const end = exclusiveEnd(row.pickup_on, row.return_on);
    for (let d = row.pickup_on; d < end; d = addDays(d, 1)) {
      if (d > today || d < first || d > last) continue;
      const index = Math.round((Date.parse(d + "T00:00:00Z") - start) / 864e5);
      list[index] = Math.round(((list[index] || 0) + perDay) * 100) / 100;
      if (row.insurance_job) (insuranceDays[row.vehicle_id] ||= new Set()).add(index);
    }
  }
  // The accountant's corrections (report_corrections), applied on top of the booked figures, up to today.
  const fixes = await db.query<{ vehicle_id: string; day: string; status: string | null; income: string | null; comment: string; changed_by: string; changed_at: Date }>(
    `SELECT vehicle_id, day::text, status, income, comment, changed_by, changed_at FROM report_corrections
     WHERE day BETWEEN $1::date AND $2::date ORDER BY day, vehicle_id`,
    [first, last],
  );
  const corrections: ReportCorrection[] = [];
  for (const row of fixes.rows) {
    const list = days[row.vehicle_id];
    if (!list || row.day > today) continue;
    const index = Math.round((Date.parse(row.day + "T00:00:00Z") - start) / 864e5);
    const booked = list[index];
    const income = row.income === null ? null : Number(row.income);
    const status = (CORRECTION_STATUSES as readonly string[]).includes(String(row.status)) ? (row.status as "in" | "out" | "ws") : null;
    if (status === "in" || status === "ws") list[index] = null;
    else if (status === "out") list[index] = income ?? booked ?? 0;
    else if (income !== null) list[index] = income;
    corrections.push({
      vehicleId: row.vehicle_id,
      day: row.day,
      status,
      income,
      comment: row.comment,
      by: row.changed_by,
      at: new Date(row.changed_at).toISOString(),
      booked: { out: booked !== null && booked !== undefined, income: booked ?? null },
    });
  }
  // Booked ahead: every held or paid hire day after today, whatever the year, counted the same way as the income.
  const future = await db.query<{ vehicle_id: string; pickup_on: string; return_on: string; days: number; hire_total: number; insurance_total: number; discount: number }>(
    `SELECT vehicle_id, pickup_on::text, return_on::text, days, hire_total, insurance_total, discount
     FROM bookings
     WHERE status IN ('pending', 'confirmed') AND vehicle_id IS NOT NULL AND return_on > $1::date`,
    [today],
  );
  const bookedAhead = { income: 0, days: 0, last: null as string | null };
  for (const row of future.rows) {
    if (!days[row.vehicle_id]) continue;
    const perDay = Math.max(0, Number(row.hire_total) + Number(row.insurance_total) - Number(row.discount || 0)) / Math.max(1, Number(row.days)) / 1.16;
    const end = exclusiveEnd(row.pickup_on, row.return_on);
    for (let d = row.pickup_on; d < end; d = addDays(d, 1)) {
      if (d <= today) continue;
      bookedAhead.income += perDay;
      bookedAhead.days += 1;
      if (!bookedAhead.last || d > bookedAhead.last) bookedAhead.last = d;
    }
  }
  bookedAhead.income = Math.round(bookedAhead.income);
  const startRow = await db.query<{ d: string | null }>(`SELECT MIN(invoice_date)::text AS d FROM bookings WHERE invoice_date IS NOT NULL`);
  const invoicingStart = startRow.rows[0]?.d || null;
  const ledgerRows = invoicingStart
    ? await db.query<{ id: string; pickup_on: string; return_on: string; days: number; hire_total: number; insurance_total: number; discount: number; invoice_date: string | null; insurance_job: boolean }>(
        `SELECT * FROM (
           SELECT b.id::text, b.pickup_on::text, b.return_on::text, b.days, b.hire_total, b.insurance_total, b.discount,
                  (CASE WHEN b.parent_id IS NULL THEN b.invoice_date ELSE p.invoice_date END)::text AS invoice_date,
                  (COALESCE(b.insurer, p.insurer) IS NOT NULL AND COALESCE(b.insurer, p.insurer) <> 'null'::jsonb) AS insurance_job
             FROM bookings b LEFT JOIN bookings p ON p.id = b.parent_id
            WHERE b.status IN ('pending', 'confirmed') AND b.vehicle_id IS NOT NULL
         ) r
         -- Hires back before final invoices were numbered, with no number, are left out (invoiced before the system).
         WHERE (r.invoice_date IS NOT NULL OR r.return_on::date >= $3::date) AND (
               r.invoice_date::date BETWEEN $1::date AND $2::date
            OR (r.pickup_on::date <= $2::date AND (r.invoice_date IS NULL OR r.invoice_date::date >= $1::date)))`,
        [first, last, invoicingStart],
      )
    : { rows: [] };
  const ledger: LedgerRow[] = ledgerRows.rows.map((row) => {
    const amount = Math.max(0, Number(row.hire_total) + Number(row.insurance_total) - Number(row.discount || 0)) / 1.16;
    return {
      id: row.id,
      from: row.pickup_on,
      to: exclusiveEnd(row.pickup_on, row.return_on),
      perDay: amount / Math.max(1, Number(row.days)),
      amount: Math.round(amount * 100) / 100,
      invoiceDate: row.invoice_date,
      insurance: row.insurance_job,
    };
  });
  return {
    year,
    today,
    bookedAhead,
    corrections,
    vehicles: yearFleet.map((vehicle) => ({
      id: vehicle.id,
      plate: vehicle.plate,
      model: vehicle.make,
      category: vehicle.category,
      km: records[vehicle.id]?.km ?? null,
    })),
    days,
    ledger,
    invoicingStart,
    // Only days still counted as out after the accountant's corrections.
    insurance: Object.fromEntries(
      Object.entries(insuranceDays).map(([id, set]) => [id, Array.from(set).filter((i) => days[id]?.[i] !== null && days[id]?.[i] !== undefined).sort((a, b) => a - b)]),
    ),
  };
}

export type VehicleRecord = {
  year: number | null;
  km: number | null;
  notes: string;
  updatedAt: string;
  updatedBy: string;
};

// Staff only: the saved record for every vehicle, by vehicle id.
export async function listVehicleRecords(): Promise<Record<string, VehicleRecord>> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query<{
    vehicle_id: string;
    year: number | null;
    odometer_km: number | null;
    notes: string;
    updated_at: Date;
    updated_by: string;
  }>(`SELECT vehicle_id, year, odometer_km, notes, updated_at, updated_by FROM vehicle_records`);
  const out: Record<string, VehicleRecord> = {};
  for (const row of result.rows) {
    out[row.vehicle_id] = {
      year: row.year === null ? null : Number(row.year),
      km: row.odometer_km === null ? null : Number(row.odometer_km),
      notes: row.notes || "",
      updatedAt: new Date(row.updated_at).toISOString(),
      updatedBy: row.updated_by || "",
    };
  }
  return out;
}

// Staff update a vehicle record on the desk. Saving also marks the vehicle as checked after its last return.
export async function updateVehicleRecord(id: string, raw: { year?: unknown; km?: unknown; notes?: unknown }, updatedBy: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!FLEET.some((vehicle) => vehicle.id === id)) throw staffError("That vehicle was not found.", 404);
  const whole = (value: unknown) => {
    const text = String(value ?? "").trim().replace(/[,\s]/g, "");
    if (!text) return null;
    return /^\d+$/.test(text) ? Number(text) : NaN;
  };
  const year = whole(raw.year);
  const thisYear = Number(todayNairobi().slice(0, 4));
  if (year !== null && (Number.isNaN(year) || year < 1950 || year > thisYear + 1)) {
    throw staffError("Enter the year as four digits, for example 2012, or leave it blank.", 400);
  }
  const km = whole(raw.km);
  if (km !== null && (Number.isNaN(km) || km > 3_000_000)) {
    throw staffError("Enter the odometer reading in whole kilometres, or leave it blank.", 400);
  }
  const notes = String(raw.notes ?? "").replace(/\r/g, "").trim().slice(0, 1000);
  await db.query(
    `INSERT INTO vehicle_records (vehicle_id, year, odometer_km, notes, updated_at, updated_by)
     VALUES ($1, $2, $3, $4, now(), $5)
     ON CONFLICT (vehicle_id) DO UPDATE SET
       year = EXCLUDED.year,
       odometer_km = EXCLUDED.odometer_km,
       notes = EXCLUDED.notes,
       updated_at = now(),
       updated_by = EXCLUDED.updated_by`,
    [id, year, km, notes, updatedBy.slice(0, 60)],
  );
  return { ok: true };
}

// ---------- Past jobs on a vehicle ----------

// Every hire the vehicle has been out on (held or paid, collected by today), newest first, with its log.
// Also lists jobs logged on this vehicle whose booking was later moved to another plate.
export async function listVehicleJobs(vehicleId: string): Promise<VehicleJob[]> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!FLEET.some((vehicle) => vehicle.id === vehicleId)) throw staffError("That vehicle was not found.", 404);
  const today = todayNairobi();
  const result = await db.query<{
    id: string; reference: string; status: string; customer_name: string; pickup_on: string; pickup_time: string;
    return_on: string; return_time: string; days: number; vehicle_id: string | null;
    fuel_out: string | null; fuel_in: string | null; km_out: number | null; km_in: number | null; notes: string | null;
    updated_at: Date | null; updated_by: string | null;
    hire_total: number; insurance_total: number; days_charged: unknown; is_extra: boolean; insurance_job: boolean;
  }>(
    `SELECT b.id::text, b.reference, b.status, b.customer_name, b.pickup_on::text, b.pickup_time, b.return_on::text,
            b.return_time, b.days, b.vehicle_id, l.fuel_out, l.fuel_in, l.km_out, l.km_in, l.notes, l.updated_at, l.updated_by,
            b.hire_total, b.insurance_total, b.days_charged, b.parent_id IS NOT NULL AS is_extra, b.insurer IS NOT NULL AS insurance_job
     FROM bookings b
     LEFT JOIN vehicle_job_logs l ON l.booking_id = b.id AND l.vehicle_id = $1
     WHERE (b.vehicle_id = $1 AND b.status IN ('pending', 'confirmed') AND b.pickup_on <= $2::date)
        OR l.booking_id IS NOT NULL
     ORDER BY b.pickup_on DESC, b.pickup_time DESC
     LIMIT 500`,
    [vehicleId, today],
  );
  return result.rows.map((row) => ({
    bookingId: row.id,
    reference: row.reference,
    status: row.status,
    customerName: row.customer_name,
    pickup: row.pickup_on,
    pickTime: row.pickup_time,
    returnOn: row.return_on,
    retTime: row.return_time,
    days: Number(row.days),
    onHireNow: row.vehicle_id === vehicleId && row.pickup_on <= today && row.return_on >= today && row.status !== "cancelled",
    movedAway: row.vehicle_id !== vehicleId,
    fuelOut: row.fuel_out || "",
    fuelIn: row.fuel_in || "",
    kmOut: row.km_out === null ? null : Number(row.km_out),
    kmIn: row.km_in === null ? null : Number(row.km_in),
    notes: row.notes || "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : "",
    updatedBy: row.updated_by || "",
    charge: Number(row.hire_total) + Number(row.insurance_total),
    fullCharge:
      row.days_charged && typeof row.days_charged === "object"
        ? Number((row.days_charged as Record<string, unknown>).fullHire || 0) + Number((row.days_charged as Record<string, unknown>).fullInsurance || 0)
        : Number(row.hire_total) + Number(row.insurance_total),
    daysCharged: mapDaysCharged(row.days_charged),
    isExtra: Boolean(row.is_extra),
    insuranceJob: Boolean(row.insurance_job),
  }));
}

// Past jobs → Days charged (Homer, 21 Dec 2026): the client, often an insurance company, pays for fewer days than
// the car was out. The hire and waiver charges go down in proportion (from the charges for every day), the booking's
// total follows, and an invoice that has a number gets a new version saying what changed. The hire dates stay as
// they are (the car was out). Setting it back to every day restores the full charges exactly.
export async function setDaysCharged(raw: { bookingId?: unknown; days?: unknown; note?: unknown }, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const bookingId = String(raw.bookingId ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That job was not found.", 404);
  const wanted = String(raw.days ?? "").trim();
  const note = String(raw.note ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query<{
      reference: string; parent_id: string | null; status: string; days: number; hire_total: number; insurance_total: number; days_charged: unknown;
    }>(`SELECT reference, parent_id::text, status, days, hire_total, insurance_total, days_charged FROM bookings WHERE id = $1 FOR UPDATE`, [bookingId]);
    const row = found.rows[0];
    if (!row) throw staffError("That job was not found.", 404);
    if (row.status !== "pending" && row.status !== "confirmed") throw staffError("Only held or paid hires can be changed.", 409);
    const out = Math.max(1, Number(row.days));
    if (!/^\d+$/.test(wanted) || Number(wanted) < 1) throw staffError("Enter the number of days to charge, as a whole number.", 400);
    const n = Number(wanted);
    const plural = (k: number) => (k === 1 ? "1 day" : k + " days");
    if (n > 366) throw staffError("Enter 366 days or fewer.", 400);
    const saved = (row.days_charged && typeof row.days_charged === "object" ? row.days_charged : null) as Record<string, unknown> | null;
    const fullHire = saved ? Number(saved.fullHire) : Number(row.hire_total);
    const fullInsurance = saved ? Number(saved.fullInsurance) : Number(row.insurance_total);
    const before = saved ? Number(saved.days) || out : out;
    if (n === before) {
      if (n === out) throw staffError("Every day is already charged.", 400);
      // Only the reason changes: no new charge, no new invoice version.
      await client.query(`UPDATE bookings SET days_charged = days_charged || jsonb_build_object('note', $2::text) WHERE id = $1`, [bookingId, note]);
      await client.query("COMMIT");
      return { ok: true, reference: row.reference, days: n, of: out, charge: Number(row.hire_total) + Number(row.insurance_total), total: null };
    }
    const hire = n === out ? fullHire : Math.round((fullHire * n) / out);
    const insurance = n === out ? fullInsurance : Math.round((fullInsurance * n) / out);
    const delta = hire + insurance - Number(row.hire_total) - Number(row.insurance_total);
    // The booking that carries the total and the invoice: this one, or the main booking for an extra car.
    const target = row.parent_id || bookingId;
    if (row.parent_id) await client.query(`SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE`, [target]);
    const main = await client.query<{ total_due: number; amount_paid: number; discount: number; delivery_fee: number | null }>(
      `SELECT total_due, amount_paid, discount, delivery_fee FROM bookings WHERE id = $1`,
      [target],
    );
    const m = main.rows[0];
    const newTotal = Number(m.total_due) + delta;
    if (!row.parent_id && Number(m.discount || 0) > hire + insurance + Number(m.delivery_fee || 0)) {
      throw staffError("The discount of " + ksh(Number(m.discount)) + " is more than the new price. Lower or remove the discount first.", 400);
    }
    if (Number(m.amount_paid) > newTotal) {
      throw staffError(ksh(Number(m.amount_paid)) + " has already been paid, more than the new total of " + ksh(newTotal) + ". Correct the payment first.", 400);
    }
    const snapshot = await invoiceSnapshot(client, target);
    const who = by.slice(0, 60);
    const today = todayNairobi();
    const charged = n === out ? null : { days: n, fullHire, fullInsurance, note, by: who, at: new Date().toISOString() };
    const what = n === out ? "every day charged again (" + plural(out) + ")" : plural(n) + " charged, car out " + out + (note ? " (" + note + ")" : "");
    await client.query(
      `UPDATE bookings SET hire_total = $2, insurance_total = $3, days_charged = $4::jsonb,
              staff_note = LEFT(staff_note || $5, 500)
       WHERE id = $1`,
      [bookingId, hire, insurance, charged ? JSON.stringify(charged) : null, (" · Days charged: " + what + ", by " + who + " on " + today + ".")],
    );
    await client.query(`UPDATE bookings SET total_due = total_due + $2 WHERE id = $1`, [target, delta]);
    await recordInvoiceRevision(client, target, snapshot, by, [
      (row.parent_id ? row.reference + " d" : "D") + "ays charged " + before + " → " + n + " (car out " + out + ")" + (n !== out && note ? " (" + note + ")" : ""),
    ]);
    await client.query("COMMIT");
    return { ok: true, reference: row.reference, days: n, of: out, charge: hire + insurance, total: newTotal };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// Move a job's dates from the job card (Homer, 21 Dec 2026): Past jobs or the booking selected on the calendar.
// The car stays the same. A clash with another booking on that car is flagged; moving onto it anyway needs a
// reason (an approved overlap, as when choosing a plate). Moving a main booking moves its replacement and extra
// cars by the same number of days. Same length: the charge stays; a different length: the charge changes per day
// (and a change to the days charged is cleared). check: work it out and report clashes without saving.
export type MoveClash = { reference: string; customerName: string; plate: string; pickup: string; returnOn: string; pickTime: string; retTime: string };
export async function moveJobDates(
  raw: { bookingId?: unknown; pickup?: unknown; returnOn?: unknown; pickTime?: unknown; retTime?: unknown; approve?: unknown; note?: unknown; check?: unknown },
  by: string,
) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const bookingId = String(raw.bookingId ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That job was not found.", 404);
  const pickup = String(raw.pickup ?? "").trim();
  const returnOn = String(raw.returnOn ?? "").trim();
  const pickTime = String(raw.pickTime ?? "").trim();
  const retTime = String(raw.retTime ?? "").trim();
  if (dayNumber(pickup) === null || dayNumber(returnOn) === null) throw staffError("Enter the pick-up and return dates.", 400);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(pickTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(retTime)) throw staffError("Enter the pick-up and return times.", 400);
  if (returnOn < pickup || (returnOn === pickup && retTime <= pickTime)) throw staffError("The return must be after the pick-up.", 400);
  const days = hireDays(pickup, returnOn, pickTime, retTime);
  if (days > 366) throw staffError("A hire can be 366 days at most.", 400);
  const check = raw.check === true;
  const approve = raw.approve === true;
  const note = String(raw.note ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    type Row = {
      id: string; reference: string; parent_id: string | null; status: string; vehicle_id: string | null; customer_name: string;
      pickup_on: string; return_on: string; pickup_time: string; return_time: string; days: number;
      hire_total: number; insurance_total: number; days_charged: unknown;
    };
    const cols = `id::text, reference, parent_id::text, status, vehicle_id, customer_name, pickup_on::text, return_on::text,
                  LEFT(pickup_time::text, 5) AS pickup_time, LEFT(return_time::text, 5) AS return_time, days, hire_total, insurance_total, days_charged`;
    const row = (await client.query<Row>(`SELECT ${cols} FROM bookings WHERE id = $1 FOR UPDATE`, [bookingId])).rows[0];
    if (!row) throw staffError("That job was not found.", 404);
    if (row.status !== "pending" && row.status !== "confirmed") throw staffError("Only held or paid hires can be moved.", 409);
    if (pickup === row.pickup_on && returnOn === row.return_on && pickTime === row.pickup_time && retTime === row.return_time) {
      throw staffError("Those are the dates it has already.", 400);
    }
    const shift = (dayNumber(pickup) as number) - (dayNumber(row.pickup_on) as number);
    // The rows that move: this one, and for a main booking its other cars (by the same number of days).
    const moves: { row: Row; pickup: string; returnOn: string; pickTime: string; retTime: string }[] = [{ row, pickup, returnOn, pickTime, retTime }];
    const short = (d: string) => formatDayShort(d);
    if (row.parent_id) {
      const parent = (await client.query<{ pickup_on: string; return_on: string }>(`SELECT pickup_on::text, return_on::text FROM bookings WHERE id = $1 FOR UPDATE`, [row.parent_id])).rows[0];
      if (parent && (pickup < parent.pickup_on || returnOn > parent.return_on)) {
        throw staffError("This car must be used within its booking's hire (" + short(parent.pickup_on) + " to " + short(parent.return_on) + "). Move the main booking's dates first.", 400);
      }
    } else {
      const others = await client.query<Row>(`SELECT ${cols} FROM bookings WHERE parent_id = $1 AND status <> 'cancelled' FOR UPDATE`, [bookingId]);
      for (const x of others.rows) {
        const xp = shift ? addDays(x.pickup_on, shift) : x.pickup_on;
        const xr = shift ? addDays(x.return_on, shift) : x.return_on;
        if (xp < pickup || xr > returnOn) {
          throw staffError(
            "The " + (x.reference || "other car") + " car (" + short(xp) + " to " + short(xr) + ") would be outside the new dates. Change or remove that car first.",
            400,
          );
        }
        if (shift) moves.push({ row: x, pickup: xp, returnOn: xr, pickTime: x.pickup_time, retTime: x.return_time });
      }
    }
    // Clashes: other held or paid bookings on the same car over the new dates (not this booking's own cars).
    const clashes: MoveClash[] = [];
    const clashedIds = new Set<string>();
    const moving = moves.map((m) => m.row.id);
    for (const m of moves) {
      if (!m.row.vehicle_id) continue;
      const found = await client.query<{ reference: string; customer_name: string; pickup_on: string; return_on: string; pickup_time: string; return_time: string }>(
        `SELECT reference, customer_name, pickup_on::text, return_on::text, LEFT(pickup_time::text, 5) AS pickup_time, LEFT(return_time::text, 5) AS return_time
         FROM bookings
         WHERE vehicle_id = $1 AND NOT (id = ANY($2::uuid[])) AND status IN ('pending', 'confirmed')
           AND pickup_on < $4::date
           AND $3::date < CASE WHEN return_on > pickup_on THEN return_on ELSE pickup_on + 1 END
         ORDER BY pickup_on`,
        [m.row.vehicle_id, moving, m.pickup, exclusiveEnd(m.pickup, m.returnOn)],
      );
      const plate = vehicleById(m.row.vehicle_id)?.plate || "";
      if (found.rows.length) clashedIds.add(m.row.id);
      for (const c of found.rows) {
        clashes.push({ reference: c.reference, customerName: c.customer_name, plate, pickup: c.pickup_on, returnOn: c.return_on, pickTime: c.pickup_time, retTime: c.return_time });
      }
    }
    // The charge for this car: the same for the same length; otherwise the same price per day.
    const out = Math.max(1, Number(row.days));
    const saved = (row.days_charged && typeof row.days_charged === "object" ? row.days_charged : null) as Record<string, unknown> | null;
    const sameLength = days === out;
    const fullHire = saved ? Number(saved.fullHire) : Number(row.hire_total);
    const fullInsurance = saved ? Number(saved.fullInsurance) : Number(row.insurance_total);
    const hire = sameLength ? Number(row.hire_total) : Math.round((fullHire * days) / out);
    const insurance = sameLength ? Number(row.insurance_total) : Math.round((fullInsurance * days) / out);
    const delta = hire + insurance - Number(row.hire_total) - Number(row.insurance_total);
    const result = {
      ok: true,
      reference: row.reference,
      days,
      was: out,
      charge: hire + insurance,
      chargeWas: Number(row.hire_total) + Number(row.insurance_total),
      clearsDaysCharged: Boolean(saved) && !sameLength,
      carsMoved: moves.length - 1,
      clashes,
      total: null as number | null,
    };
    if (check) {
      await client.query("ROLLBACK");
      return result;
    }
    if (clashes.length && !approve) {
      throw staffError("Those dates overlap " + clashes.map((c) => c.reference).join(", ") + ". Tick \"Move it anyway\" and give a reason to overlap.", 409);
    }
    if (clashes.length && note.length < 3) throw staffError("Add a short reason for the overlap.", 400);
    const target = row.parent_id || bookingId;
    const m = (await client.query<{ total_due: number; amount_paid: number; discount: number; delivery_fee: number | null }>(
      `SELECT total_due, amount_paid, discount, delivery_fee FROM bookings WHERE id = $1 FOR UPDATE`,
      [target],
    )).rows[0];
    const newTotal = Number(m.total_due) + delta;
    if (!row.parent_id && Number(m.discount || 0) > hire + insurance + Number(m.delivery_fee || 0)) {
      throw staffError("The discount of " + ksh(Number(m.discount)) + " is more than the new price. Lower or remove the discount first.", 400);
    }
    if (Number(m.amount_paid) > newTotal) {
      throw staffError(ksh(Number(m.amount_paid)) + " has already been paid, more than the new total of " + ksh(newTotal) + ". Correct the payment first.", 400);
    }
    const snapshot = await invoiceSnapshot(client, target);
    const who = by.slice(0, 60);
    const when = (p: string, pt: string, r: string, rt: string) => short(p) + " " + pt + " – " + short(r) + " " + rt;
    const before = when(row.pickup_on, row.pickup_time, row.return_on, row.return_time);
    const after = when(pickup, pickTime, returnOn, retTime);
    for (const mv of moves) {
      const mine = mv.row.id === bookingId;
      const mvDays = mine ? days : Number(mv.row.days);
      await client.query(
        `UPDATE bookings
         SET pickup_on = $2, return_on = $3, pickup_time = $4, return_time = $5, days = $6,
             hire_total = $7, insurance_total = $8, days_charged = CASE WHEN $9::boolean THEN days_charged ELSE NULL END,
             overlap_approved = CASE WHEN $10::boolean THEN true ELSE overlap_approved END,
             overlap_note = CASE WHEN $10::boolean THEN $11 ELSE overlap_note END,
             overlap_by = CASE WHEN $10::boolean THEN $12 ELSE overlap_by END,
             staff_note = LEFT(staff_note || $13, 500)
         WHERE id = $1`,
        [
          mv.row.id, mv.pickup, mv.returnOn, mv.pickTime, mv.retTime, mvDays,
          mine ? hire : Number(mv.row.hire_total), mine ? insurance : Number(mv.row.insurance_total),
          !mine || sameLength, clashedIds.has(mv.row.id), note, who,
          " · Dates moved from " + when(mv.row.pickup_on, mv.row.pickup_time, mv.row.return_on, mv.row.return_time) + " to " +
            when(mv.pickup, mv.pickTime, mv.returnOn, mv.retTime) + " by " + who + " on " + todayNairobi() +
            (clashedIds.has(mv.row.id) ? " (overlap approved: " + note + ")" : "") + ".",
        ],
      );
    }
    if (delta) await client.query(`UPDATE bookings SET total_due = total_due + $2 WHERE id = $1`, [target, delta]);
    await recordInvoiceRevision(client, target, snapshot, by, [
      (row.parent_id ? row.reference + " d" : "D") + "ates moved: " + before + " → " + after + (moves.length > 1 ? " (other cars moved with it)" : ""),
    ]);
    await client.query("COMMIT");
    result.total = newTotal;
    await syncContract(target, by, true);
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// Staff enter or correct a job's fuel and odometer readings and notes. A mileage-in reading higher than the
// vehicle's odometer updates the odometer (and counts as the record being updated after the hire).
export async function saveVehicleJob(
  raw: { bookingId?: unknown; vehicleId?: unknown; fuelOut?: unknown; fuelIn?: unknown; kmOut?: unknown; kmIn?: unknown; notes?: unknown },
  by: string,
) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const vehicleId = String(raw.vehicleId ?? "");
  const bookingId = String(raw.bookingId ?? "");
  if (!FLEET.some((vehicle) => vehicle.id === vehicleId)) throw staffError("That vehicle was not found.", 404);
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That job was not found.", 404);
  const fuel = (value: unknown, what: string) => {
    const text = String(value ?? "").trim();
    if (text && !(FUEL_LEVELS as readonly string[]).includes(text)) throw staffError("Choose the fuel " + what + " from the list.", 400);
    return text;
  };
  const km = (value: unknown, what: string) => {
    const text = String(value ?? "").trim().replace(/[,\s]/g, "");
    if (!text) return null;
    if (!/^\d+$/.test(text) || Number(text) > 3_000_000) throw staffError("Enter the mileage " + what + " in whole kilometres, or leave it blank.", 400);
    return Number(text);
  };
  const fuelOut = fuel(raw.fuelOut, "out");
  const fuelIn = fuel(raw.fuelIn, "in");
  const kmOut = km(raw.kmOut, "out");
  const kmIn = km(raw.kmIn, "in");
  if (kmOut !== null && kmIn !== null && kmIn < kmOut) throw staffError("The mileage in can't be lower than the mileage out.", 400);
  const notes = String(raw.notes ?? "").replace(/\r/g, "").trim().slice(0, 2000);
  const booking = await db.query<{ reference: string; vehicle_id: string | null; logged: boolean; old_km: number | null }>(
    `SELECT reference, vehicle_id,
            EXISTS (SELECT 1 FROM vehicle_job_logs l WHERE l.booking_id = b.id AND l.vehicle_id = $2) AS logged,
            (SELECT GREATEST(l.km_in, l.km_out) FROM vehicle_job_logs l WHERE l.booking_id = b.id AND l.vehicle_id = $2) AS old_km
     FROM bookings b WHERE b.id = $1`,
    [bookingId, vehicleId],
  );
  const row = booking.rows[0];
  if (!row || (row.vehicle_id !== vehicleId && !row.logged)) throw staffError("That job was not found on this vehicle.", 404);
  const who = by.slice(0, 60);
  await db.query(
    `INSERT INTO vehicle_job_logs (booking_id, vehicle_id, fuel_out, fuel_in, km_out, km_in, notes, updated_at, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8)
     ON CONFLICT (booking_id, vehicle_id) DO UPDATE SET
       fuel_out = EXCLUDED.fuel_out, fuel_in = EXCLUDED.fuel_in, km_out = EXCLUDED.km_out, km_in = EXCLUDED.km_in,
       notes = EXCLUDED.notes, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [bookingId, vehicleId, fuelOut, fuelIn, kmOut, kmIn, notes, who],
  );
  // The odometer follows the highest reading. If this job set the odometer and its reading is now corrected
  // (a typing mistake), the odometer is corrected with it.
  let odometer = false;
  const newest = Math.max(kmIn ?? -1, kmOut ?? -1);
  if (newest >= 0) {
    const fromThisJob = "% (job " + row.reference + ")";
    const updated = await db.query(
      `INSERT INTO vehicle_records (vehicle_id, odometer_km, updated_at, updated_by)
       VALUES ($1, $2, now(), $3)
       ON CONFLICT (vehicle_id) DO UPDATE SET odometer_km = EXCLUDED.odometer_km, updated_at = now(), updated_by = EXCLUDED.updated_by
       WHERE vehicle_records.odometer_km IS NULL
          OR vehicle_records.odometer_km < EXCLUDED.odometer_km
          OR (vehicle_records.odometer_km = $4 AND vehicle_records.updated_by LIKE $5 AND vehicle_records.odometer_km <> EXCLUDED.odometer_km)`,
      [vehicleId, newest, who + " (job " + row.reference + ")", row.old_km, fromThisJob],
    );
    odometer = (updated.rowCount || 0) > 0;
  }
  // The final invoice number: when the car is collected, or for an insurance company booking when the cars come
  // back (Homer, 10 Dec 2026: insurers are invoiced on return).
  if (kmOut !== null || kmIn !== null) await issueFinalWhenDue(bookingId, kmIn !== null);
  return { ok: true, reference: row.reference, odometer: odometer ? newest : null };
}

// ---------- The Askari's gate log ----------

// Hire cars going out or coming back from 3 days ago to tomorrow, and those out now, with what's been logged.
export async function gateList(): Promise<{ today: string; items: GateItem[] }> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const today = todayNairobi();
  const result = await db.query<{
    id: string; reference: string; vehicle_id: string; customer_name: string; pickup_on: string; pickup_time: string;
    return_on: string; return_time: string; pickup_location: string; delivery_mode: string;
    fuel_out: string | null; km_out: number | null; fuel_in: string | null; km_in: number | null; notes: string | null;
    updated_by: string | null; odometer_km: number | null;
  }>(
    `SELECT b.id::text, b.reference, b.vehicle_id, b.customer_name, b.pickup_on::text, b.pickup_time, b.return_on::text,
            b.return_time, b.pickup_location, b.delivery_mode,
            l.fuel_out, l.km_out, l.fuel_in, l.km_in, l.notes, l.updated_by, r.odometer_km
     FROM bookings b
     LEFT JOIN vehicle_job_logs l ON l.booking_id = b.id AND l.vehicle_id = b.vehicle_id
     LEFT JOIN vehicle_records r ON r.vehicle_id = b.vehicle_id
     WHERE b.status IN ('pending', 'confirmed') AND b.vehicle_id IS NOT NULL
       AND (b.pickup_on BETWEEN $1::date - 3 AND $1::date + 1
            OR b.return_on BETWEEN $1::date - 3 AND $1::date + 1
            OR (b.pickup_on < $1::date AND b.return_on > $1::date))
     ORDER BY b.pickup_on, b.pickup_time`,
    [today],
  );
  return {
    today,
    items: result.rows.map((row) => {
      const vehicle = vehicleById(row.vehicle_id);
      return {
        bookingId: row.id,
        reference: row.reference,
        vehicleId: row.vehicle_id,
        plate: vehicle?.plate || "",
        vehicle: vehicle ? vehicle.model : "",
        customer: firstNameAndInitial(row.customer_name),
        pickup: row.pickup_on,
        pickTime: row.pickup_time,
        returnOn: row.return_on,
        retTime: row.return_time,
        branch: row.pickup_location,
        delivered: row.delivery_mode === "deliver" || row.delivery_mode === "both",
        collected: row.delivery_mode === "both" || row.delivery_mode === "collect",
        fuelOut: row.fuel_out || "",
        kmOut: row.km_out === null ? null : Number(row.km_out),
        fuelIn: row.fuel_in || "",
        kmIn: row.km_in === null ? null : Number(row.km_in),
        notes: row.notes || "",
        updatedBy: row.updated_by || "",
        odometer: row.odometer_km === null ? null : Number(row.odometer_km),
      };
    }),
  };
}

// The Askari logs a car going out ("out") or coming back ("in"): mileage and fuel, and an optional note, which is
// added to the job's notes with a label. Saved into the vehicle's Past jobs, so the desk sees it straight away.
export async function saveGateLog(raw: { bookingId?: unknown; stage?: unknown; km?: unknown; fuel?: unknown; note?: unknown }, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const bookingId = String(raw.bookingId ?? "");
  const stage = raw.stage === "in" ? "in" : raw.stage === "out" ? "out" : "";
  if (!stage) throw staffError("Choose going out or coming back.", 400);
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That hire was not found.", 404);
  if (!String(raw.km ?? "").trim()) throw staffError("Enter the mileage on the dashboard.", 400);
  if (!String(raw.fuel ?? "").trim()) throw staffError("Choose the fuel level.", 400);
  const current = await db.query<{
    vehicle_id: string | null; status: string; fuel_out: string | null; km_out: number | null; fuel_in: string | null;
    km_in: number | null; notes: string | null;
  }>(
    `SELECT b.vehicle_id, b.status, l.fuel_out, l.km_out, l.fuel_in, l.km_in, l.notes
     FROM bookings b LEFT JOIN vehicle_job_logs l ON l.booking_id = b.id AND l.vehicle_id = b.vehicle_id
     WHERE b.id = $1`,
    [bookingId],
  );
  const row = current.rows[0];
  if (!row || !row.vehicle_id || (row.status !== "pending" && row.status !== "confirmed")) throw staffError("That hire was not found.", 404);
  const note = String(raw.note ?? "").replace(/\r/g, "").trim().slice(0, 500);
  const notes = [row.notes || "", note ? "Gate (" + (stage === "out" ? "going out" : "coming back") + ", " + by.slice(0, 60) + "): " + note : ""]
    .filter(Boolean)
    .join("\n");
  return saveVehicleJob(
    {
      bookingId,
      vehicleId: row.vehicle_id,
      fuelOut: stage === "out" ? raw.fuel : row.fuel_out || "",
      kmOut: stage === "out" ? raw.km : row.km_out ?? "",
      fuelIn: stage === "in" ? raw.fuel : row.fuel_in || "",
      kmIn: stage === "in" ? raw.km : row.km_in ?? "",
      notes,
    },
    by,
  );
}

// ---------- Private feedback (/feedback) ----------

export type CustomerFeedback = {
  id: string;
  name: string;
  contact: string;
  reference: string;
  rating: number | null;
  message: string;
  createdAt: string;
  handledAt: string;
  handledBy: string;
  handledNote: string;
};

// A customer sends private feedback. senderKey is a hash of their connection, used only to stop floods
// (at most 5 messages an hour from one connection); nothing else about them is kept.
export async function saveCustomerFeedback(
  raw: { name?: unknown; contact?: unknown; reference?: unknown; rating?: unknown; message?: unknown },
  senderKey: string,
) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const text = (value: unknown, max: number) => String(value ?? "").replace(/\r/g, "").trim().slice(0, max);
  const message = text(raw.message, 3000);
  if (message.length < 3) throw staffError("Please tell us what happened.", 400);
  const ratingNumber = Number(raw.rating);
  const rating = Number.isInteger(ratingNumber) && ratingNumber >= 1 && ratingNumber <= 5 ? ratingNumber : null;
  const reference = text(raw.reference, 20).toUpperCase().replace(/[^A-Z0-9-]/g, "");
  const recent = await db.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM customer_feedback WHERE sender_hash = $1 AND created_at > now() - interval '1 hour'`,
    [senderKey],
  );
  if (recent.rows[0].n >= 5) throw staffError("Thank you, we've received your messages. Please call us if it's urgent.", 429);
  await db.query(
    `INSERT INTO customer_feedback (id, name, contact, reference, rating, message, sender_hash) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [crypto.randomUUID(), text(raw.name, 120).replace(/\s+/g, " "), text(raw.contact, 160).replace(/\s+/g, " "), reference, rating, message, senderKey],
  );
  return { ok: true };
}

export async function listCustomerFeedback(): Promise<CustomerFeedback[]> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query<{
    id: string; name: string; contact: string; reference: string; rating: number | null; message: string;
    created_at: Date; handled_at: Date | null; handled_by: string; handled_note: string;
  }>(
    `SELECT id::text, name, contact, reference, rating, message, created_at, handled_at, handled_by, handled_note
     FROM customer_feedback ORDER BY (handled_at IS NULL) DESC, created_at DESC LIMIT 300`,
  );
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    contact: row.contact,
    reference: row.reference,
    rating: row.rating === null ? null : Number(row.rating),
    message: row.message,
    createdAt: new Date(row.created_at).toISOString(),
    handledAt: row.handled_at ? new Date(row.handled_at).toISOString() : "",
    handledBy: row.handled_by,
    handledNote: row.handled_note,
  }));
}

// Staff mark feedback as dealt with (with an optional note of what was done), or open it again.
export async function markCustomerFeedback(id: string, handled: boolean, note: unknown, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw staffError("That message was not found.", 404);
  const result = await db.query(
    `UPDATE customer_feedback
     SET handled_at = CASE WHEN $2 THEN now() ELSE NULL END,
         handled_by = CASE WHEN $2 THEN $3 ELSE '' END,
         handled_note = CASE WHEN $2 THEN $4 ELSE '' END
     WHERE id = $1`,
    [id, handled, by.slice(0, 60), String(note ?? "").replace(/\s+/g, " ").trim().slice(0, 500)],
  );
  if (result.rowCount !== 1) throw staffError("That message was not found.", 404);
  return { ok: true };
}

// Staff only: the licence photos, drivers and signature saved with a booking.
// Staff add or change drivers and licence photos on the desk ("Drivers and licences" in Edit).
// raw.drivers: up to MAX_DRIVERS of { name, phone, photo?: DocImage, keep?: index of a driver already saved
// whose photo stays }. Every driver needs a photo. drivers[0] is the main driver. A booking with no documents
// yet (made on the desk) gets a record marked "not signed online".
export async function saveDeskDrivers(id: string, raw: { drivers?: unknown }, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw staffError("That booking was not found.", 404);
  const list = Array.isArray(raw.drivers) ? raw.drivers : [];
  if (!list.length) throw staffError("Keep at least the main driver.", 400);
  if (list.length > MAX_DRIVERS) throw staffError("A booking can have up to " + MAX_DRIVERS + " drivers.", 400);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const booking = await client.query<{ status: string; reference: string }>(
      `SELECT status, reference FROM bookings WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!booking.rows[0]) throw staffError("That booking was not found.", 404);
    if (booking.rows[0].status === "cancelled") throw staffError("Closed bookings can't be changed.", 409);
    const existing = await client.query<{ drivers: DriverDoc[] }>(`SELECT drivers FROM booking_documents WHERE booking_id = $1`, [id]);
    const saved: DriverDoc[] = existing.rows[0]?.drivers || [];
    const now = new Date().toISOString();
    const drivers: DriverDoc[] = list.map((item, index) => {
      const entry = (item || {}) as { name?: unknown; phone?: unknown; photo?: unknown; keep?: unknown };
      const label = index === 0 ? "the main driver" : "driver " + (index + 1);
      const name = String(entry.name ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
      const phone = String(entry.phone ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
      if (name.length < 2) throw staffError("Enter the name of " + label + ".", 400);
      if (phone && phone.replace(/\D/g, "").length < 9) throw staffError("Enter a mobile number with at least 9 digits for " + label + ", or leave it blank.", 400);
      if (entry.photo) {
        const image = cleanImage(entry.photo, label + "'s licence");
        if (typeof image === "string") throw staffError(image, 400);
        return { name, phone, licence: image, addedBy: by.slice(0, 60), addedAt: now };
      }
      const keep = Number(entry.keep);
      const old = Number.isInteger(keep) ? saved[keep] : undefined;
      if (!old) throw staffError("Add a licence photo for " + label + ".", 400);
      return { ...old, name, phone };
    });
    if (existing.rows[0]) {
      await client.query(`UPDATE booking_documents SET drivers = $2::jsonb, from_file = COALESCE($2::jsonb->0->>'fromFile' = 'true', false) WHERE booking_id = $1`, [id, JSON.stringify(drivers)]);
    } else {
      await client.query(
        `INSERT INTO booking_documents (booking_id, drivers, signature, agreement_version, schedule, from_file)
         VALUES ($1, $2::jsonb, $3::jsonb, '', NULL, COALESCE($2::jsonb->0->>'fromFile' = 'true', false))`,
        [id, JSON.stringify(drivers), JSON.stringify({ kind: "none", name: by.slice(0, 60) })],
      );
    }
    await client.query("COMMIT");
    return { ok: true, reference: booking.rows[0].reference, drivers: drivers.length };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function loadDocuments(id: string): Promise<StoredDocuments | null> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const result = await db.query<{
    drivers: StoredDocuments["drivers"];
    signature: StoredDocuments["signature"];
    agreement_version: string;
    signed_at: Date;
    schedule: StoredDocuments["schedule"];
  }>(
    `SELECT drivers, signature, agreement_version, signed_at, schedule FROM booking_documents WHERE booking_id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    drivers: row.drivers,
    signature: row.signature,
    agreementVersion: row.agreement_version,
    signedAt: new Date(row.signed_at).toISOString(),
    schedule: row.schedule || null,
  };
}

export async function staffReady() {
  await ensureReady();
  const db = pool();
  if (!db) return false;
  const count = await db.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM staff_users");
  return count.rows[0].n > 0;
}

function checkedStaffCredentials(username: string, password: string) {
  const name = username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(name)) {
    const error = new Error("Use 3 to 40 characters: letters, numbers, dots, underscores, or hyphens.");
    (error as Error & { status?: number }).status = 400;
    throw error;
  }
  if (password.length < 8 || password.length > 200) {
    const error = new Error("Use a password of 8 to 200 characters.");
    (error as Error & { status?: number }).status = 400;
    throw error;
  }
  return name;
}

function checkedStaffEmail(emailRaw: unknown) {
  const email = String(emailRaw || "")
    .trim()
    .toLowerCase();
  if (!email || email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw staffError("Enter a valid email address for password recovery.", 400);
  }
  return email;
}

export async function listStaff() {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query<{ username: string; role: string; email: string }>(
    "SELECT username, role, email FROM staff_users ORDER BY username",
  );
  return result.rows.map((row) => ({
    username: row.username,
    role: row.role === "askari" ? "askari" : "staff",
    email: String(row.email || ""),
  }));
}

export async function createStaff(username: string, password: string, roleRaw: unknown = "staff", emailRaw: unknown = "") {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const name = checkedStaffCredentials(username, password);
  const email = checkedStaffEmail(emailRaw);
  const role = roleRaw === "askari" ? "askari" : "staff";
  const { salt, hash } = hashPassword(password);
  try {
    await db.query("INSERT INTO staff_users (username, password_hash, salt, role, email) VALUES ($1, $2, $3, $4, $5)", [
      name,
      hash,
      salt,
      role,
      email,
    ]);
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      const detail = String((error as { detail?: string }).detail || "");
      const taken = new Error(detail.toLowerCase().includes("email") ? "That email is already on another account." : "That username is already in use.");
      (taken as Error & { status?: number }).status = 409;
      throw taken;
    }
    throw error;
  }
  return { username: name, email };
}

// Desk staff set a new password for an existing username (themselves or a teammate).
// keepToken leaves the caller's current session open when they change their own password.
export async function setStaffPassword(username: string, password: string, keepToken?: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const name = checkedStaffCredentials(username, password);
  const { salt, hash } = hashPassword(password);
  const updated = await db.query<{ id: number }>(
    `UPDATE staff_users SET password_hash = $2, salt = $3 WHERE username = $1 RETURNING id`,
    [name, hash, salt],
  );
  if (!updated.rows[0]) throw staffError("That username was not found.", 404);
  const staffId = updated.rows[0].id;
  if (keepToken) {
    await db.query("DELETE FROM staff_sessions WHERE staff_id = $1 AND token_hash <> $2", [staffId, tokenHash(keepToken)]);
  } else {
    await db.query("DELETE FROM staff_sessions WHERE staff_id = $1", [staffId]);
  }
  await db.query("DELETE FROM staff_login_failures WHERE username = $1", [name]);
  await db.query("DELETE FROM staff_password_resets WHERE staff_id = $1", [staffId]);
  return { username: name };
}

export async function setStaffEmail(username: string, emailRaw: unknown) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const name = username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(name)) throw staffError("That username was not found.", 404);
  const email = checkedStaffEmail(emailRaw);
  try {
    const updated = await db.query<{ username: string }>(
      `UPDATE staff_users SET email = $2 WHERE username = $1 RETURNING username`,
      [name, email],
    );
    if (!updated.rows[0]) throw staffError("That username was not found.", 404);
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw staffError("That email is already on another account.", 409);
    }
    throw error;
  }
  return { username: name, email };
}

// Forgot password: email a one-hour link. Always the same reply when mail is configured, so addresses can't be probed.
export async function requestStaffPasswordReset(emailRaw: unknown, origin: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!staffMailConfigured() && process.env.NODE_ENV === "production") {
    throw staffError(
      "Email recovery is not set up yet. Add RESEND_API_KEY in Vercel, or ask a desk user to set a new password under Team.",
      503,
    );
  }
  const email = String(emailRaw || "")
    .trim()
    .toLowerCase()
    .slice(0, 160);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw staffError("Enter the email address on your hire desk account.", 400);
  }
  if (!origin) {
    throw staffError("The reset link could not be built. Try again from the hire desk sign-in page.", 400);
  }

  await db.query(`DELETE FROM staff_reset_requests WHERE at < now() - interval '1 day'`);
  const recent = await db.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM staff_reset_requests WHERE email = $1 AND at > now() - interval '1 hour'`,
    [email],
  );
  if (recent.rows[0].n >= RESET_LIMIT) {
    throw staffError("Too many reset emails. Please wait an hour and try again.", 429);
  }
  await db.query(`INSERT INTO staff_reset_requests (email) VALUES ($1)`, [email]);

  const found = await db.query<{ id: number; username: string }>(
    `SELECT id, username FROM staff_users WHERE lower(email) = $1`,
    [email],
  );
  const row = found.rows[0];
  if (!row) {
    return { message: RESET_SENT_MESSAGE };
  }

  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + RESET_HOURS * 3600000);
  await db.query(`DELETE FROM staff_password_resets WHERE staff_id = $1 OR expires_at < now()`, [row.id]);
  await db.query(`INSERT INTO staff_password_resets (token_hash, staff_id, expires_at) VALUES ($1, $2, $3)`, [
    tokenHash(token),
    row.id,
    expires.toISOString(),
  ]);

  const link = origin.replace(/\/$/, "") + "/manage/reset?token=" + token;
  const mail = await sendStaffEmail({
    to: email,
    subject: "Reset your Chequered Flag hire desk password",
    text:
      "Hello " +
      row.username +
      ",\n\n" +
      "Use this link to choose a new hire desk password. It works for one hour and only once:\n\n" +
      link +
      "\n\n" +
      "If you did not ask for this, you can ignore this email.\n\n" +
      "The Chequered Flag hire desk",
  });

  return {
    message: RESET_SENT_MESSAGE,
    // Local/dev only: when Resend is not configured the link is logged and returned so we can test the page.
    ...(mail.logged && process.env.NODE_ENV !== "production" ? { devLink: link } : {}),
  };
}

export async function passwordResetTokenOk(token: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const raw = String(token || "").trim();
  if (!/^[a-f0-9]{64}$/i.test(raw)) return false;
  const found = await db.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM staff_password_resets WHERE token_hash = $1 AND expires_at > now()`,
    [tokenHash(raw)],
  );
  return found.rows[0].n > 0;
}

export async function resetStaffPasswordWithToken(tokenRaw: unknown, password: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const token = String(tokenRaw || "").trim();
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    throw staffError("That reset link is not valid. Request a new one from the sign-in page.", 400);
  }
  if (password.length < 8 || password.length > 200) {
    throw staffError("Use a password of 8 to 200 characters.", 400);
  }
  const { salt, hash } = hashPassword(password);
  const found = await db.query<{ staff_id: number; username: string }>(
    `SELECT r.staff_id, u.username
     FROM staff_password_resets r
     JOIN staff_users u ON u.id = r.staff_id
     WHERE r.token_hash = $1 AND r.expires_at > now()`,
    [tokenHash(token)],
  );
  const row = found.rows[0];
  if (!row) {
    throw staffError("That reset link has expired or was already used. Request a new one from the sign-in page.", 400);
  }
  await db.query(`UPDATE staff_users SET password_hash = $2, salt = $3 WHERE id = $1`, [row.staff_id, hash, salt]);
  await db.query(`DELETE FROM staff_password_resets WHERE staff_id = $1`, [row.staff_id]);
  await db.query(`DELETE FROM staff_sessions WHERE staff_id = $1`, [row.staff_id]);
  await db.query(`DELETE FROM staff_login_failures WHERE username = $1`, [row.username]);
  return { username: row.username };
}

export async function loginStaff(username: string, password: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const ready = await staffReady();
  if (!ready) {
    const error = new Error(SETUP_MESSAGE);
    (error as Error & { status?: number }).status = 503;
    throw error;
  }
  const name = username.trim().toLowerCase().slice(0, 60);
  // After LOGIN_LIMIT wrong attempts on a username within 15 minutes, refuse further tries for a while.
  const recent = await db.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM staff_login_failures WHERE username = $1 AND at > now() - interval '15 minutes'`,
    [name],
  );
  if (recent.rows[0].n >= LOGIN_LIMIT) {
    const error = new Error("Too many attempts. Please wait 15 minutes and try again.");
    (error as Error & { status?: number }).status = 429;
    throw error;
  }
  const found = await db.query<{ id: number; password_hash: string; salt: string; role: string }>(
    "SELECT id, password_hash, salt, role FROM staff_users WHERE username = $1",
    [name],
  );
  const row = found.rows[0];
  const matches = row ? passwordMatches(password, row.salt, row.password_hash) : passwordMatches(password, "00".repeat(16), crypto.pbkdf2Sync("dummy-password", "00".repeat(16), 100000, 64, "sha512").toString("hex"));
  if (!row || !matches) {
    await db.query(`INSERT INTO staff_login_failures (username) VALUES ($1)`, [name]);
    const error = new Error("Those details were not recognised.");
    (error as Error & { status?: number }).status = 401;
    throw error;
  }
  // Tidy up: this user's failed attempts, old failures, and expired sessions.
  await db.query(`DELETE FROM staff_login_failures WHERE username = $1 OR at < now() - interval '1 day'`, [name]);
  await db.query(`DELETE FROM staff_sessions WHERE expires_at < now()`);
  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000);
  await db.query("INSERT INTO staff_sessions (token_hash, staff_id, expires_at) VALUES ($1, $2, $3)", [
    tokenHash(token),
    row.id,
    expires.toISOString(),
  ]);
  return { token, username: name, role: row.role === "askari" ? "askari" : "staff", maxAge: SESSION_DAYS * 86400 };
}

// Who is signed in, with their role ('staff' or 'askari'). Only the session check and the gate log use this.
export async function deskUserFromToken(token: string | undefined): Promise<{ username: string; role: "staff" | "askari" } | null> {
  if (!token) return null;
  await ensureReady();
  const db = pool();
  if (!db) return null;
  const result = await db.query<{ username: string; role: string }>(
    `SELECT u.username, u.role
     FROM staff_sessions s
     JOIN staff_users u ON u.id = s.staff_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [tokenHash(token)],
  );
  const row = result.rows[0];
  return row ? { username: row.username, role: row.role === "askari" ? "askari" : "staff" } : null;
}

// A signed-in desk staff member. An askari login gets null here, so every desk feature (bookings, payments,
// customers, prices, vehicle records, the team…) refuses it; the askari only has the gate log.
export async function staffFromToken(token: string | undefined) {
  const user = await deskUserFromToken(token);
  return user && user.role === "staff" ? { username: user.username } : null;
}

export async function logoutStaff(token: string | undefined) {
  if (!token || !pool()) return;
  await ensureReady();
  await pool()!.query("DELETE FROM staff_sessions WHERE token_hash = $1", [tokenHash(token)]);
}

export function httpStatus(error: unknown) {
  const status = (error as { status?: number }).status;
  return status && status >= 400 && status < 600 ? status : 500;
}

export function publicError(error: unknown) {
  const status = httpStatus(error);
  if (status === 500) {
    console.error("hire db", redact(error));
    return "The booking desk could not be reached. Please call or WhatsApp us.";
  }
  return error instanceof Error ? error.message : "Something went wrong.";
}

// ---- Invoices (Customer log, Homer 8 Dec 2026) ----
// Invoice numbers count up from a starting number set on the desk by Homer or James (to follow the company's own
// invoice numbers). A booking gets its number the first time its invoice is downloaded, and keeps it.

export async function invoiceSettings() {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const found = await db.query(`SELECT value, updated_by, updated_at FROM hire_settings WHERE key = 'next_invoice_number'`);
  const last = await db.query<{ n: number | null }>(`SELECT MAX(invoice_number) AS n FROM bookings`);
  const row = found.rows[0];
  return {
    next: row ? Number(row.value) : null,
    setBy: row ? String(row.updated_by) : "",
    setAt: row ? new Date(row.updated_at).toISOString() : "",
    lastIssued: last.rows[0]?.n === null || last.rows[0]?.n === undefined ? null : Number(last.rows[0].n),
  };
}

export async function setNextInvoiceNumber(value: unknown, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const text = String(value ?? "").replace(/[,\s#]/g, "").replace(/^INV-?/i, "");
  if (!/^\d{1,9}$/.test(text) || Number(text) < 1) throw staffError("Enter the next invoice number as a whole number, for example 23151.", 400);
  const next = Number(text);
  const last = await db.query<{ n: number | null }>(`SELECT MAX(invoice_number) AS n FROM bookings`);
  const max = last.rows[0]?.n === null || last.rows[0]?.n === undefined ? 0 : Number(last.rows[0].n);
  if (next <= max) throw staffError("Invoice #" + max + " has already been given out. The next number must be higher.", 400);
  await db.query(
    `INSERT INTO hire_settings (key, value, updated_by, updated_at) VALUES ('next_invoice_number', $1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [String(next), by],
  );
  return invoiceSettings();
}

// Gives a booking its invoice number (if it has none yet) and returns the booking for the invoice PDF.
// Gives a held or paid booking the next invoice number (inside the caller's transaction). Does nothing until the
// starting number is set (Customer log → Invoice numbers), or if the booking already has a number. A number already
// used (e.g. typed in by hand) is skipped. Returns the booking's number, or null.
async function assignInvoiceNumber(client: PoolClient, bookingId: string): Promise<number | null> {
  const counter = await client.query(`SELECT value FROM hire_settings WHERE key = 'next_invoice_number' FOR UPDATE`);
  const found = await client.query(`SELECT status, invoice_number FROM bookings WHERE id = $1`, [bookingId]);
  const row = found.rows[0];
  if (!row) return null;
  if (row.invoice_number !== null) return Number(row.invoice_number);
  if (!counter.rows[0] || (row.status !== "pending" && row.status !== "confirmed")) return null;
  let number = Number(counter.rows[0].value);
  for (let i = 0; i < 1000; i += 1) {
    const taken = await client.query(`SELECT 1 FROM bookings WHERE invoice_number = $1`, [number]);
    if (!taken.rows.length) break;
    number += 1;
  }
  await client.query(`UPDATE bookings SET invoice_number = $2, invoice_date = $3::date WHERE id = $1`, [bookingId, number, todayNairobi()]);
  await client.query(`UPDATE hire_settings SET value = $1 WHERE key = 'next_invoice_number'`, [String(number + 1)]);
  return number;
}

// Gives a held or paid booking the next pro-forma number (inside the caller's transaction): 1000 for the first,
// then one more than the highest given. Returns the booking's number, or null (a quote or closed booking).
async function assignProformaNumber(client: PoolClient, bookingId: string): Promise<number | null> {
  await client.query(`SELECT pg_advisory_xact_lock(726001)`);
  const found = await client.query(`SELECT status, proforma_number FROM bookings WHERE id = $1`, [bookingId]);
  const row = found.rows[0];
  if (!row) return null;
  if (row.proforma_number !== null) return Number(row.proforma_number);
  if (row.status !== "pending" && row.status !== "confirmed") return null;
  const max = await client.query<{ n: number | null }>(`SELECT MAX(proforma_number) AS n FROM bookings`);
  const number = Math.max(PROFORMA_START, max.rows[0]?.n === null || max.rows[0]?.n === undefined ? 0 : Number(max.rows[0].n) + 1);
  await client.query(`UPDATE bookings SET proforma_number = $2, proforma_date = $3::date WHERE id = $1`, [bookingId, number, todayNairobi()]);
  return number;
}

// A car on the booking was logged at the gate or in Past jobs. The booking gets its final invoice number (if the
// starting number is set and it has none yet):
// - a normal booking: when its car is collected (mileage out);
// - an insurance company booking: when its cars are back (mileage in, and no car on the booking still out).
async function issueFinalWhenDue(bookingId: string, returned: boolean) {
  const db = pool();
  if (!db) return;
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    // A replacement car belongs to its main booking, which has the invoice.
    const main = await client.query<{ id: string }>(`SELECT COALESCE(parent_id, id)::text AS id FROM bookings WHERE id = $1`, [bookingId]);
    const id = main.rows[0]?.id || bookingId;
    const locked = await client.query<{ insurance: boolean }>(
      `SELECT (insurer IS NOT NULL AND insurer <> 'null'::jsonb) AS insurance FROM bookings WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (locked.rows[0]?.insurance) {
      const stillOut = await client.query(
        `SELECT 1 FROM vehicle_job_logs l JOIN bookings b ON b.id = l.booking_id
          WHERE (b.id = $1 OR b.parent_id = $1) AND b.status <> 'cancelled' AND l.km_out IS NOT NULL AND l.km_in IS NULL
          LIMIT 1`,
        [id],
      );
      if (!returned || stillOut.rows.length) {
        await client.query("COMMIT");
        return;
      }
    }
    await assignInvoiceNumber(client, id);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Final invoice number failed", error);
  } finally {
    client.release();
  }
}

// kind "proforma" (the default before collection): makes sure the booking has its pro-forma number. kind "final":
// the desk issues the final invoice (the car has been collected), giving it the next invoice number.
export async function issueInvoice(bookingId: string, kind: "proforma" | "final" = "final") {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That booking was not found.", 404);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(`SELECT status, invoice_number FROM bookings WHERE id = $1 FOR UPDATE`, [bookingId]);
    const row = found.rows[0];
    if (!row) throw staffError("That booking was not found.", 404);
    // Only a held or paid booking gets a number. Without one (no starting number set yet, or a quote or closed
    // booking) the invoice downloads as a DRAFT so it can be looked at.
    if (kind === "proforma") await assignProformaNumber(client, bookingId);
    else if (row.invoice_number === null) await assignInvoiceNumber(client, bookingId);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  const booking = (await listBookingById(bookingId))!;
  const vehicle = booking.vehicleId ? vehicleById(booking.vehicleId) : null;
  return { booking, vehicleMake: vehicle?.make || booking.model };
}

// Homer or James change (or give) a booking's invoice number by hand, e.g. to match an invoice already sent.
// The counter for new invoices is not changed; it already skips numbers that are taken.
export async function setInvoiceNumber(bookingId: string, raw: unknown, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That booking was not found.", 404);
  const text = String(raw ?? "").trim().replace(/^#/, "");
  if (!/^\d{1,9}$/.test(text) || Number(text) < 1) throw staffError("Enter the invoice number as a whole number, e.g. 23150.", 400);
  const number = Number(text);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const before = await invoiceSnapshot(client, bookingId);
    if (!before) throw staffError("That booking was not found.", 404);
    if (before.invoice_number !== number) {
      const taken = await client.query<{ reference: string }>(
        `SELECT reference FROM bookings WHERE invoice_number = $1 AND id <> $2`,
        [number, bookingId],
      );
      if (taken.rows[0]) throw staffError("Invoice #" + number + " is already used by " + taken.rows[0].reference + ".", 400);
      await client.query(`UPDATE bookings SET invoice_number = $2, invoice_date = COALESCE(invoice_date, $3::date) WHERE id = $1`, [
        bookingId,
        number,
        todayNairobi(),
      ]);
      await recordInvoiceRevision(client, bookingId, before, by);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((error as { code?: string }).code === "23505") throw staffError("Invoice #" + number + " is already used by another booking.", 400);
    throw error;
  } finally {
    client.release();
  }
  const booking = (await listBookingById(bookingId))!;
  const vehicle = booking.vehicleId ? vehicleById(booking.vehicleId) : null;
  return { booking, vehicleMake: vehicle?.make || booking.model };
}

// How bookings were made (Homer, 10 Dec 2026): on the website or on the back end. Just a count to look at.
// Counts bookings by the day they were made (Nairobi time); cancelled bookings and quote requests are left out.
export type SourceStat = { period: "month" | "lastMonth" | "year" | "all"; website: number; desk: number };
export async function bookingSourceStats(): Promise<SourceStat[]> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query<{ period: SourceStat["period"]; website: string; desk: string }>(
    `WITH b AS (
       SELECT (created_at AT TIME ZONE 'Africa/Nairobi')::date AS made, source = 'desk' AS desk
         FROM bookings WHERE parent_id IS NULL AND status IN ('pending', 'confirmed')
     ), t AS (SELECT (now() AT TIME ZONE 'Africa/Nairobi')::date AS today)
     SELECT p.period,
            count(*) FILTER (WHERE NOT b.desk AND p.since <= b.made AND b.made < p.until) AS website,
            count(*) FILTER (WHERE b.desk AND p.since <= b.made AND b.made < p.until) AS desk
       FROM t CROSS JOIN LATERAL (VALUES
              ('month', date_trunc('month', t.today)::date, (date_trunc('month', t.today) + interval '1 month')::date),
              ('lastMonth', (date_trunc('month', t.today) - interval '1 month')::date, date_trunc('month', t.today)::date),
              ('year', date_trunc('year', t.today)::date, (date_trunc('year', t.today) + interval '1 year')::date),
              ('all', '1900-01-01'::date, '2999-01-01'::date)
            ) AS p(period, since, until)
       LEFT JOIN b ON true
      GROUP BY p.period`,
  );
  const order: SourceStat["period"][] = ["month", "lastMonth", "year", "all"];
  return order.map((period) => {
    const row = result.rows.find((r) => r.period === period);
    return { period, website: Number(row?.website || 0), desk: Number(row?.desk || 0) };
  });
}

// Homer, James or Joyce correct a booking's pro-forma number (Homer, 10 Dec 2026: in case the system gets one
// wrong). Pro-forma numbers stay unique; new ones carry on from the highest.
export async function setProformaNumber(bookingId: string, raw: unknown, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That booking was not found.", 404);
  const text = String(raw ?? "").trim().replace(/^(pf|pro-?\s?forma)?[\s#-]*/i, "");
  if (!/^\d{1,9}$/.test(text) || Number(text) < 1) throw staffError("Enter the pro-forma number as a whole number, e.g. 1005.", 400);
  const number = Number(text);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(726001)`);
    const found = await client.query<{ proforma_number: number | null }>(`SELECT proforma_number FROM bookings WHERE id = $1 AND parent_id IS NULL FOR UPDATE`, [bookingId]);
    if (!found.rows[0]) throw staffError("That booking was not found.", 404);
    if (found.rows[0].proforma_number !== number) {
      const taken = await client.query<{ reference: string }>(`SELECT reference FROM bookings WHERE proforma_number = $1 AND id <> $2`, [number, bookingId]);
      if (taken.rows[0]) throw staffError("Pro-forma #" + number + " is already used by " + taken.rows[0].reference + ".", 400);
      await client.query(
        `UPDATE bookings SET proforma_number = $2, proforma_date = COALESCE(proforma_date, $3::date),
                staff_note = TRIM(BOTH ' ' FROM COALESCE(staff_note, '') || $4) WHERE id = $1`,
        [bookingId, number, todayNairobi(), " Pro-forma number " + (found.rows[0].proforma_number ?? "none") + " → " + number + " by " + by.slice(0, 60) + "."],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((error as { code?: string }).code === "23505") throw staffError("Pro-forma #" + number + " is already used by another booking.", 400);
    throw error;
  } finally {
    client.release();
  }
  const booking = (await listBookingById(bookingId))!;
  const vehicle = booking.vehicleId ? vehicleById(booking.vehicleId) : null;
  return { booking, vehicleMake: vehicle?.make || booking.model };
}

const INVOICE_REVISIONS_SQL = `(SELECT json_agg(json_build_object('version', r.version, 'at', r.changed_at, 'by', r.changed_by, 'changes', r.changes) ORDER BY r.version)
              FROM invoice_revisions r WHERE r.booking_id = bookings.id) AS invoice_revisions`;

// ---------- Invoice versions ----------
// What an invoice shows, read inside the edit's transaction before and after the change.
type InvoiceSnapshot = {
  invoice_number: number | null;
  vehicle_id: string | null;
  customer_name: string;
  pickup_on: string;
  return_on: string;
  pickup_time: string;
  return_time: string;
  hire_total: number;
  insurance_total: number;
  delivery_fee: number | null;
  discount: number;
  total_due: number;
  insurer: Record<string, unknown> | null;
};

async function invoiceSnapshot(client: PoolClient, id: string): Promise<InvoiceSnapshot | null> {
  const found = await client.query<InvoiceSnapshot>(
    `SELECT invoice_number, vehicle_id, customer_name, pickup_on::text, return_on::text, pickup_time, return_time,
            hire_total, insurance_total, delivery_fee, discount, total_due, insurer
     FROM bookings WHERE id = $1`,
    [id],
  );
  return found.rows[0] || null;
}

const INSURER_LABELS: Record<string, string> = {
  company: "Company",
  kraPin: "KRA PIN",
  address: "Company address",
  contactName: "Contact",
  contactPhone: "Contact phone",
  contactEmail: "Contact email",
  claimRef: "Claim / LPO ref",
  authorisedBy: "Authorised by",
  authorisedOn: "Authorised on",
  authorisedHow: "How authorised",
  authorisationRef: "Authorisation ref",
  paymentDays: "Payment days",
  claimVehicleReg: "Insured vehicle",
  claimVehicleMake: "Insured vehicle make",
};

// The changes in plain words, e.g. "Return 12 Dec → 19 Dec; Total KSh 30,000 → KSh 45,000".
export function invoiceChanges(before: InvoiceSnapshot, after: InvoiceSnapshot): string[] {
  const changes: string[] = [];
  const when = (day: string, time: string) => formatDayShort(day) + (time ? " " + time : "");
  if (before.pickup_on !== after.pickup_on || before.pickup_time !== after.pickup_time) {
    changes.push("Pick-up " + when(before.pickup_on, before.pickup_time) + " → " + when(after.pickup_on, after.pickup_time));
  }
  if (before.return_on !== after.return_on || before.return_time !== after.return_time) {
    changes.push("Return " + when(before.return_on, before.return_time) + " → " + when(after.return_on, after.return_time));
  }
  if (before.vehicle_id !== after.vehicle_id) {
    const plate = (vid: string | null) => (vid ? vehicleById(vid)?.plate || vid : "none");
    changes.push("Vehicle " + plate(before.vehicle_id) + " → " + plate(after.vehicle_id));
  }
  if (before.invoice_number !== null && after.invoice_number !== null && before.invoice_number !== after.invoice_number) {
    changes.push("Invoice number #" + before.invoice_number + " → #" + after.invoice_number);
  }
  if (before.customer_name !== after.customer_name) changes.push("Driver " + before.customer_name + " → " + after.customer_name);
  const money: [keyof InvoiceSnapshot, string][] = [
    ["hire_total", "Car rental"],
    ["insurance_total", "Damage waiver"],
    ["delivery_fee", "Delivery"],
    ["discount", "Discount"],
    ["total_due", "Total"],
  ];
  for (const [key, label] of money) {
    const a = Number(before[key] || 0);
    const b = Number(after[key] || 0);
    if (a !== b) changes.push(label + " " + ksh(a) + " → " + ksh(b));
  }
  const ins = (snap: InvoiceSnapshot) => (snap.insurer && typeof snap.insurer === "object" ? snap.insurer : null);
  const bi = ins(before);
  const ai = ins(after);
  if (!bi && ai) changes.push("Now billed to " + String(ai.company || "an insurance company"));
  else if (bi && !ai) changes.push("No longer billed to " + String(bi.company || "the insurance company"));
  else if (bi && ai) {
    for (const [key, label] of Object.entries(INSURER_LABELS)) {
      const a = String(bi[key] ?? "").trim();
      const b = String(ai[key] ?? "").trim();
      if (a !== b) changes.push(label + " " + (a || "–") + " → " + (b || "–"));
    }
  }
  return changes;
}

// Called inside the edit's transaction. Only bookings that already have an invoice number get a new version.
async function recordInvoiceRevision(client: PoolClient, id: string, before: InvoiceSnapshot | null, by: string, also: string[] = []) {
  if (!before || before.invoice_number === null) return;
  const after = await invoiceSnapshot(client, id);
  if (!after) return;
  const changes = [...also, ...invoiceChanges(before, after)];
  if (!changes.length) return;
  const bumped = await client.query<{ invoice_version: number }>(
    `UPDATE bookings SET invoice_version = invoice_version + 1, invoice_revised_on = $2::date WHERE id = $1 RETURNING invoice_version`,
    [id, todayNairobi()],
  );
  await client.query(
    `INSERT INTO invoice_revisions (booking_id, version, changed_by, changes) VALUES ($1, $2, $3, $4)
     ON CONFLICT (booking_id, version) DO UPDATE SET changed_at = now(), changed_by = EXCLUDED.changed_by, changes = EXCLUDED.changes`,
    [id, bumped.rows[0].invoice_version, by.slice(0, 60), changes.join("; ").slice(0, 2000)],
  );
}

// Bookings with an invoice number, for the invoice folder and the invoice search (any age).
async function invoicedBookings(where: string, params: unknown[], withProforma = false): Promise<StaffBooking[]> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query(
    `SELECT id, reference, vehicle_id, model_name, customer_name, email, phone,
            pickup_on::text, return_on::text, pickup_time, return_time, pickup_location,
            delivery_mode, delivery_summary, delivery_detail, delivery_manual,
            days, daily_rate, hire_total, insurance_total, delivery_fee, total_due,
            ooh, ooh_note, mpesa_code, status, staff_note, created_at, amount_paid, payment_log, price_set_by,
            source, COALESCE(held_at, created_at) AS held_at, discount, discount_note, discount_by, discount_at,
            overlap_approved, overlap_note, overlap_by, insurer, days_charged, customer_pin, invoice_number, invoice_date::text, proforma_number, proforma_date::text,
            invoice_version, invoice_revised_on::text, ${INVOICE_REVISIONS_SQL},
            EXISTS (SELECT 1 FROM insurer_authorisations a WHERE a.booking_id = bookings.id) AS has_authorisation
     FROM bookings WHERE ${withProforma ? "(invoice_number IS NOT NULL OR proforma_number IS NOT NULL)" : "invoice_number IS NOT NULL"} AND ${where}
     ORDER BY invoice_date DESC NULLS LAST, invoice_number DESC
     LIMIT 500`,
    params,
  );
  return attachExtras(result.rows.map((row) => mapStaff(row)));
}

// Customer log → All bookings (Homer, 9 Dec 2026): every booking ever made, newest pick-up first, 50 at a time,
// with a search across name, phone, email, reference, number plate, invoice number and insurance company.
export async function bookingHistory(rawQuery: unknown, rawOffset: unknown) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const query = String(rawQuery ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const offset = Math.max(0, Math.min(100000, Math.floor(Number(rawOffset) || 0)));
  const like = "%" + query.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
  const digits = query.replace(/^(inv)?[\s#-]*/i, "");
  const plain = query.replace(/\s/g, "");
  const result = await db.query(
    `SELECT b.id, b.reference, b.vehicle_id, b.model_name, b.customer_name, b.email, b.phone,
            b.pickup_on::text, b.return_on::text, b.pickup_time, b.return_time, b.pickup_location,
            b.delivery_mode, b.delivery_summary, b.delivery_detail, b.delivery_manual,
            b.days, b.daily_rate, b.hire_total, b.insurance_total, b.delivery_fee, b.total_due,
            b.ooh, b.ooh_note, b.mpesa_code, b.status, b.staff_note, b.created_at, b.amount_paid, b.payment_log, b.price_set_by,
            b.source, COALESCE(b.held_at, b.created_at) AS held_at, b.discount, b.discount_note, b.discount_by, b.discount_at,
            b.overlap_approved, b.overlap_note, b.overlap_by, b.insurer, b.customer_pin, b.invoice_number, b.invoice_date::text, b.proforma_number, b.proforma_date::text,
            b.invoice_version, b.invoice_revised_on::text,
            (SELECT json_agg(json_build_object('version', r.version, 'at', r.changed_at, 'by', r.changed_by, 'changes', r.changes) ORDER BY r.version)
              FROM invoice_revisions r WHERE r.booking_id = b.id) AS invoice_revisions,
            EXISTS (SELECT 1 FROM insurer_authorisations a WHERE a.booking_id = b.id) AS has_authorisation,
            COUNT(*) OVER () AS total_count
     FROM bookings b LEFT JOIN vehicles v ON v.id = b.vehicle_id
     WHERE b.parent_id IS NULL AND ($1 = ''
        OR b.customer_name ILIKE $2 OR b.email ILIKE $2 OR b.reference ILIKE $2 OR b.model_name ILIKE $2
        OR regexp_replace(b.phone, '\\D', '', 'g') LIKE '%' || NULLIF(regexp_replace($1, '\\D', '', 'g'), '') || '%'
        OR replace(v.plate, ' ', '') ILIKE '%' || $3 || '%'
        OR COALESCE(b.insurer->>'company', '') ILIKE $2
        OR b.invoice_number::text = $4 OR b.proforma_number::text = $4)
     ORDER BY b.pickup_on DESC, b.created_at DESC
     LIMIT 50 OFFSET $5`,
    [query, like, plain, digits, offset],
  );
  return {
    total: result.rows.length ? Number(result.rows[0].total_count) : 0,
    bookings: await attachExtras(result.rows.map((row) => mapStaff(row))),
  };
}

// Every invoice made for one vehicle, newest first (Vehicle records → Invoices folder).
export function invoicesForVehicle(vehicleId: string) {
  return invoicedBookings("vehicle_id = $1", [vehicleId]);
}

// Customer log → Find an invoice: the booking with that invoice number, however old.
export async function findInvoice(raw: unknown) {
  // "23151", "#23151", "INV-23151", or a pro-forma number ("1001", "PF-1001", "pro-forma 1001").
  const number = Number(String(raw ?? "").replace(/^\s*(inv|pf|pro-?\s?forma)?[\s#-]*/i, "").trim());
  if (!Number.isInteger(number) || number < 1 || number > 2_000_000_000) return [];
  return invoicedBookings("(invoice_number = $1 OR proforma_number = $1)", [number], true);
}

async function listBookingById(id: string): Promise<StaffBooking | null> {
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const result = await db.query(
    `SELECT id, reference, vehicle_id, model_name, customer_name, email, phone,
            pickup_on::text, return_on::text, pickup_time, return_time, pickup_location,
            delivery_mode, delivery_summary, delivery_detail, delivery_manual,
            days, daily_rate, hire_total, insurance_total, delivery_fee, total_due,
            ooh, ooh_note, mpesa_code, status, staff_note, created_at, amount_paid, payment_log, price_set_by,
            source, COALESCE(held_at, created_at) AS held_at, discount, discount_note, discount_by, discount_at,
            overlap_approved, overlap_note, overlap_by, insurer, days_charged, customer_pin, invoice_number, invoice_date::text, proforma_number, proforma_date::text,
            invoice_version, invoice_revised_on::text, ${INVOICE_REVISIONS_SQL},
            EXISTS (SELECT 1 FROM insurer_authorisations a WHERE a.booking_id = bookings.id) AS has_authorisation
     FROM bookings WHERE id = $1`,
    [id],
  );
  return result.rows[0] ? (await attachExtras([mapStaff(result.rows[0])]))[0] : null;
}

// The insurance company's authorisation file (PDF or photo), at most 4 MB.
export const AUTHORISATION_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

export async function saveInsurerAuthorisation(bookingId: string, file: { bytes: Buffer; mime: string; name: string }, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!AUTHORISATION_TYPES.includes(file.mime)) throw staffError("Attach a PDF or a photo (JPG, PNG, WebP or HEIC).", 400);
  if (!file.bytes.length || file.bytes.length > 4 * 1024 * 1024) throw staffError("The file must be smaller than 4 MB.", 400);
  const found = await db.query(`SELECT insurer FROM bookings WHERE id = $1`, [bookingId]);
  if (!found.rows[0]) throw staffError("That booking was not found.", 404);
  if (!found.rows[0].insurer) throw staffError("Tick Insurance company booking first, in Edit.", 400);
  await db.query(
    `INSERT INTO insurer_authorisations (booking_id, file, mime, file_name, uploaded_by) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (booking_id) DO UPDATE SET file = EXCLUDED.file, mime = EXCLUDED.mime, file_name = EXCLUDED.file_name,
       uploaded_by = EXCLUDED.uploaded_by, uploaded_at = now()`,
    [bookingId, file.bytes, file.mime, file.name.slice(0, 120), by],
  );
  return { ok: true };
}

export async function readInsurerAuthorisation(bookingId: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That file was not found.", 404);
  const found = await db.query(`SELECT file, mime, file_name FROM insurer_authorisations WHERE booking_id = $1`, [bookingId]);
  if (!found.rows[0]) throw staffError("That file was not found.", 404);
  return { bytes: found.rows[0].file as Buffer, mime: String(found.rows[0].mime), name: String(found.rows[0].file_name || "authorisation") };
}

// ---------- The hire contract (Homer, 14 Dec 2026) ----------

export type ContractVersion = {
  version: number;
  reason: string;
  schedule: [string, string][];
  agreementVersion: string;
  createdAt: string;
  createdBy: string;
  signed: boolean;
  signedAt: string | null;
  signedVia: "desk" | "link" | "website" | null;
  signature: SignatureDoc | null;
  token: string | null;
};

type ContractCar = { key: string; label: string };

// The cars a booking covers, as the contract lists them (plates when known).
function contractCars(b: StaffBooking): ContractCar[] {
  const main = vehicleById(String(b.vehicleId || ""));
  const cars: ContractCar[] = [
    { key: "main:" + (b.vehicleId || b.model), label: (main?.make || b.model) + (b.plate ? " " + b.plate : "") },
  ];
  for (const x of b.extraVehicles || []) {
    cars.push({
      key: x.kind + ":" + x.vehicleId + ":" + x.pickup + ":" + x.returnOn,
      label:
        (x.kind === "replacement" ? "Replacement car " : "Extra car ") + x.make + (x.plate ? " " + x.plate : "") +
        " (" + formatDay(x.pickup) + " " + x.pickTime + " to " + formatDay(x.returnOn) + " " + x.retTime + ")",
    });
  }
  return cars;
}

function contractSchedule(b: StaffBooking, drivers: string[], version: number, reason: string, previous: { version: number; signedAt: string | null } | null): [string, string][] {
  const vehicle = vehicleById(String(b.vehicleId || ""));
  const category = vehicle?.category || (fleetModels().find((m) => m.name === b.model)?.category ?? "saloon");
  const cars = contractCars(b);
  const where = b.deliverySummary && !/^collect/i.test(b.deliverySummary) ? b.deliverySummary : b.location;
  const rows = bookingSchedule({
    reference: b.reference,
    hirer: b.insurer
      ? { name: b.insurer.company + " (driver: " + b.customerName + ")", email: b.insurer.contactEmail || b.email, phone: b.insurer.contactPhone || b.phone }
      : { name: b.customerName, email: b.email, phone: b.phone },
    verification: "Licence and a valid ID or passport presented and checked at handover",
    drivers: drivers.length ? drivers : [b.customerName],
    vehicle: cars.map((c) => c.label).join("; "),
    collect: where + ", " + formatDay(b.pickup) + ", " + b.pickTime + " EAT",
    ret: where + ", " + formatDay(b.returnOn) + ", " + b.retTime + " EAT",
    price:
      "Hire " + ksh(b.hireTotal) +
      ((b.extraVehicles || []).length ? " + other cars " + ksh((b.extraVehicles || []).reduce((sum, x) => sum + x.charge, 0)) : "") +
      (b.insuranceTotal ? " + collision damage waiver " + ksh(b.insuranceTotal) : "") +
      (b.deliveryFee ? " + delivery " + ksh(b.deliveryFee) : "") +
      (b.discount ? " − discount " + ksh(b.discount) : "") +
      " = " + ksh(b.total) + " (VAT included)",
    damageLimit: damageLimitFor(vehicle?.model || b.model, category),
    category,
    waiver: b.insuranceTotal ? ksh(b.insuranceTotal) + " for " + b.days + (b.days === 1 ? " day" : " days") : "",
    mileage: mileageFor(category),
  });
  // The schedule names the vehicles, so "registration given at handover" only when there's no plate yet.
  const fixed = rows.map(([label, value]): [string, string] =>
    label === "Vehicle" && b.plate ? [label, value.replace(/ \| registration given at handover$/, "")] : [label, value],
  );
  if (version > 1 && previous) {
    fixed.splice(1, 0, [
      "Amendment",
      "Amendment " + (version - 1) + " (contract version " + version + "): " + reason +
        ". This replaces the Booking Schedule of version " + previous.version +
        (previous.signedAt ? ", signed " + formatDay(previous.signedAt.slice(0, 10)) : "") +
        ". All other terms of the hire agreement are unchanged.",
    ]);
  }
  return fixed;
}

// "Car changed from Toyota Prado KBP 406F to Toyota Prado KCB 722E; replacement car Toyota Axio KCH 310S added".
function describeChange(before: string, after: ContractCar[]) {
  const old = before.split("\n").filter(Boolean).map((line) => ({ key: line.split("=")[0], label: line.split("=").slice(1).join("=") }));
  const short = (label: string) => label.split(" (")[0];
  const parts: string[] = [];
  const mainBefore = old.find((c) => c.key.startsWith("main:"));
  const mainNow = after.find((c) => c.key.startsWith("main:"));
  if (mainBefore && mainNow && mainBefore.label !== mainNow.label) parts.push("car changed from " + mainBefore.label + " to " + mainNow.label);
  const oldOthers = old.filter((c) => !c.key.startsWith("main:"));
  const newOthers = after.filter((c) => !c.key.startsWith("main:"));
  for (const c of newOthers) if (!oldOthers.some((o) => o.key === c.key)) parts.push(short(c.label).replace(/^R/, "r").replace(/^E/, "e") + " added");
  for (const o of oldOthers) if (!newOthers.some((c) => c.key === o.key)) parts.push(short(o.label).replace(/^R/, "r").replace(/^E/, "e") + " taken off");
  const text = parts.join("; ") || "cars changed";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function mapContract(row: Record<string, unknown>): ContractVersion {
  return {
    version: Number(row.version),
    reason: String(row.reason || ""),
    schedule: (row.schedule as [string, string][]) || [],
    agreementVersion: String(row.agreement_version),
    createdAt: new Date(row.created_at as string).toISOString(),
    createdBy: String(row.created_by || ""),
    signed: row.signed_at !== null && row.signed_at !== undefined,
    signedAt: row.signed_at ? new Date(row.signed_at as string).toISOString() : null,
    signedVia: (row.signed_via as ContractVersion["signedVia"]) || null,
    signature: (row.signature as SignatureDoc) || null,
    token: row.sign_token ? String(row.sign_token) : null,
  };
}

// Issues the contract for a held or paid booking, or amends it when its cars changed. A version that is not
// signed yet is brought up to date in place; a signed one gets an amendment (the next version) to sign.
// send: email the customer the link when this makes a new version to sign (booking changes only, not just
// opening the booking, so older bookings aren't emailed when their contract is first issued on the desk).
export async function syncContract(bookingId: string, by: string, send = false) {
  const db = pool();
  if (!db) return;
  let issued = 0;
  try {
    const b = await listBookingById(bookingId);
    if (!b || (b.status !== "pending" && b.status !== "confirmed")) return;
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE`, [bookingId]);
      const latest = await client.query(`SELECT * FROM booking_contracts WHERE booking_id = $1 ORDER BY version DESC LIMIT 1`, [bookingId]);
      const docs = await client.query<{ drivers: DriverDoc[]; signature: SignatureDoc; agreement_version: string; signed_at: Date; schedule: [string, string][] | null }>(
        `SELECT drivers, signature, agreement_version, signed_at, schedule FROM booking_documents WHERE booking_id = $1`,
        [bookingId],
      );
      const drivers = (docs.rows[0]?.drivers || []).map((d) => d.name).filter(Boolean);
      const cars = contractCars(b);
      const carsText = cars.map((c) => c.key + "=" + c.label).join("\n");
      const row = latest.rows[0];
      if (!row) {
        // The first version. A website booking was signed at checkout: that signature is the contract's.
        const web = docs.rows[0] && docs.rows[0].signature?.kind !== "none" ? docs.rows[0] : null;
        await client.query(
          `INSERT INTO booking_contracts (booking_id, version, reason, cars, schedule, agreement_version, created_by, signature, signed_at, signed_via)
           VALUES ($1, 1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8, $9)`,
          [
            bookingId,
            "Issued when the booking was made",
            carsText,
            JSON.stringify(web?.schedule || contractSchedule(b, drivers, 1, "", null)),
            web ? web.agreement_version : AGREEMENT_VERSION,
            by.slice(0, 60),
            web ? JSON.stringify(web.signature) : null,
            web ? web.signed_at : null,
            web ? "website" : null,
          ],
        );
        if (!web) issued = 1;
      } else if (!row.signed_at || String(row.cars) !== carsText) {
        const version = Number(row.version);
        if (!row.signed_at) {
          // Not signed yet: the same version, brought up to date (the link stays the same).
          const previous = version > 1 ? (await client.query(`SELECT version, signed_at, cars FROM booking_contracts WHERE booking_id = $1 AND version = $2`, [bookingId, version - 1])).rows[0] : null;
          // An amendment not signed yet describes every change since the last signed version.
          const reason = previous ? describeChange(String(previous.cars), cars) : String(row.reason);
          await client.query(`UPDATE booking_contracts SET cars = $3, schedule = $4::jsonb, agreement_version = $5, reason = $6 WHERE booking_id = $1 AND version = $2`, [
            bookingId,
            version,
            carsText,
            JSON.stringify(contractSchedule(b, drivers, version, reason, previous ? { version: Number(previous.version), signedAt: previous.signed_at ? new Date(previous.signed_at).toISOString() : null } : null)),
            AGREEMENT_VERSION,
            reason,
          ]);
        } else {
          const reason = describeChange(String(row.cars), cars);
          await client.query(
            `INSERT INTO booking_contracts (booking_id, version, reason, cars, schedule, agreement_version, created_by)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
            [
              bookingId,
              version + 1,
              reason,
              carsText,
              JSON.stringify(contractSchedule(b, drivers, version + 1, reason, { version, signedAt: new Date(row.signed_at).toISOString() })),
              AGREEMENT_VERSION,
              by.slice(0, 60),
            ],
          );
          issued = version + 1;
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    // The booking change has been saved; the contract catches up next time it is opened.
    console.error("Contract update failed", error);
    return;
  }
  if (send && issued) await emailContract(bookingId, issued, by, { auto: true });
}

// The signing token for a version, made the first time it is needed.
async function versionToken(bookingId: string, version: number) {
  const db = pool()!;
  const found = await db.query(`SELECT sign_token FROM booking_contracts WHERE booking_id = $1 AND version = $2`, [bookingId, version]);
  if (found.rows[0]?.sign_token) return String(found.rows[0].sign_token);
  const token = crypto.randomBytes(24).toString("base64url");
  const set = await db.query(`UPDATE booking_contracts SET sign_token = COALESCE(sign_token, $3) WHERE booking_id = $1 AND version = $2 RETURNING sign_token`, [bookingId, version, token]);
  return String(set.rows[0].sign_token);
}

export type ContractMessage = { version: number; channel: string; recipient: string; status: "sent" | "failed" | "skipped"; detail: string; sentAt: string; sentBy: string };

// Emails the customer the link to sign this version, and records it. Never throws. auto: sent once per version
// and only when email is set up; from the desk it is sent again on request.
async function emailContract(bookingId: string, version: number, by: string, opts: { auto?: boolean; origin?: string }): Promise<ContractMessage> {
  const db = pool()!;
  const now = new Date().toISOString();
  const result = (status: ContractMessage["status"], detail: string, recipient = ""): ContractMessage => ({ version, channel: "email", recipient, status, detail, sentAt: now, sentBy: by });
  try {
    if (!contractEmailReady()) return result("skipped", "Email sending isn't set up.");
    const b = await db.query(`SELECT reference, customer_name, email, status FROM bookings WHERE id = $1`, [bookingId]);
    const booking = b.rows[0];
    const to = String(booking?.email || "").trim();
    if (!booking || (booking.status !== "pending" && booking.status !== "confirmed")) return result("skipped", "The booking isn't active.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return result("skipped", "The booking has no email address.");
    const v = await db.query(`SELECT reason, signed_at FROM booking_contracts WHERE booking_id = $1 AND version = $2`, [bookingId, version]);
    if (!v.rows[0] || v.rows[0].signed_at) return result("skipped", "That version is already signed.", to);
    if (opts.auto) {
      const before = await db.query(`SELECT 1 FROM contract_messages WHERE booking_id = $1 AND version = $2 AND channel = 'email' AND status = 'sent' LIMIT 1`, [bookingId, version]);
      if (before.rows[0]) return result("skipped", "Already emailed.", to);
    }
    const link = siteUrl(opts.origin) + "/contract?t=" + (await versionToken(bookingId, version));
    const sent = await sendContractEmail({ to, name: String(booking.customer_name), reference: String(booking.reference), link, version, reason: String(v.rows[0].reason) });
    const status = sent.ok ? "sent" : "failed";
    const detail = sent.ok ? (opts.auto ? "Sent automatically" : "Sent from the desk") : sent.error || "The email could not be sent.";
    await db.query(`INSERT INTO contract_messages (booking_id, version, channel, recipient, status, detail, sent_by) VALUES ($1, $2, 'email', $3, $4, $5, $6)`, [
      bookingId,
      version,
      to,
      status,
      detail,
      by.slice(0, 60),
    ]);
    if (!sent.ok) console.error("Contract email failed:", sent.error);
    return result(status, detail, to);
  } catch (error) {
    console.error("Contract email failed", error);
    return result("failed", "The email could not be sent.");
  }
}

// From the desk: email the customer the link to sign the latest version (again).
export async function emailContractNow(bookingId: string, by: string, origin: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That booking was not found.", 404);
  if (!contractEmailReady()) throw staffError("Email sending isn't set up yet.", 409);
  await syncContract(bookingId, by);
  const latest = await db.query(`SELECT version, signed_at FROM booking_contracts WHERE booking_id = $1 ORDER BY version DESC LIMIT 1`, [bookingId]);
  const row = latest.rows[0];
  if (!row) throw staffError("This booking has no contract (it isn't held or paid).", 409);
  if (row.signed_at) throw staffError("The latest version is already signed.", 409);
  const sent = await emailContract(bookingId, Number(row.version), by, { origin });
  if (sent.status !== "sent") throw staffError(sent.detail, sent.status === "skipped" ? 409 : 502);
  return sent;
}

export async function contractMessages(bookingId: string): Promise<ContractMessage[]> {
  const db = pool();
  if (!db || !/^[0-9a-f-]{36}$/i.test(bookingId)) return [];
  const rows = await db.query(`SELECT * FROM contract_messages WHERE booking_id = $1 ORDER BY sent_at DESC, id DESC LIMIT 20`, [bookingId]);
  return rows.rows.map((r) => ({
    version: Number(r.version),
    channel: String(r.channel),
    recipient: String(r.recipient),
    status: r.status === "sent" ? "sent" : "failed",
    detail: String(r.detail),
    sentAt: new Date(r.sent_at).toISOString(),
    sentBy: String(r.sent_by),
  }));
}

// The booking's contract, every version (staff). Issues it first if the booking has none yet.
export async function bookingContracts(bookingId: string, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That booking was not found.", 404);
  await syncContract(bookingId, by);
  const rows = await db.query(`SELECT * FROM booking_contracts WHERE booking_id = $1 ORDER BY version`, [bookingId]);
  return rows.rows.map(mapContract);
}

function cleanSignature(raw: unknown, fallbackName: string): SignatureDoc {
  const sig = (raw || {}) as Record<string, unknown>;
  const name = String(sig.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (sig.kind === "typed") {
    if (name.length < 2) throw staffError("Type the full name to sign.", 400);
    return { kind: "typed", name };
  }
  if (sig.kind === "drawn") {
    const image = cleanImage(sig.image, "the signature");
    if (typeof image === "string") throw staffError("Draw the signature in the box to sign.", 400);
    return { kind: "drawn", name: name || fallbackName, image };
  }
  throw staffError("Sign the contract first.", 400);
}

async function signVersion(where: string, params: unknown[], raw: unknown, via: "desk" | "link") {
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const found = await db.query(
    `SELECT c.booking_id::text, c.version, c.signed_at, b.customer_name, b.status,
            (SELECT MAX(version) FROM booking_contracts x WHERE x.booking_id = c.booking_id) AS latest
     FROM booking_contracts c JOIN bookings b ON b.id = c.booking_id WHERE ${where}`,
    params,
  );
  const row = found.rows[0];
  if (!row) throw staffError("That contract was not found.", 404);
  if (row.signed_at) throw staffError("This contract has already been signed.", 409);
  if (Number(row.latest) !== Number(row.version)) throw staffError("This version has been replaced. Open the latest one to sign.", 409);
  if (row.status !== "pending" && row.status !== "confirmed") throw staffError("This booking is no longer active.", 409);
  const signature = cleanSignature(raw, String(row.customer_name));
  await db.query(
    `UPDATE booking_contracts SET signature = $3::jsonb, signed_at = now(), signed_via = $4 WHERE booking_id = $1 AND version = $2 AND signed_at IS NULL`,
    [row.booking_id, row.version, JSON.stringify(signature), via],
  );
  return { ok: true, version: Number(row.version), bookingId: String(row.booking_id) };
}

// Signed on the desk screen, with the customer there.
export async function signContractAtDesk(bookingId: string, version: unknown, raw: unknown) {
  await ensureReady();
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That booking was not found.", 404);
  return signVersion("c.booking_id = $1 AND c.version = $2", [bookingId, Number(version) || 0], raw, "desk");
}

// A link for the customer to sign the latest version on their own phone (staff send it by WhatsApp or email).
export async function contractLink(bookingId: string, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw staffError("That booking was not found.", 404);
  await syncContract(bookingId, by);
  const latest = await db.query(`SELECT version, signed_at, sign_token FROM booking_contracts WHERE booking_id = $1 ORDER BY version DESC LIMIT 1`, [bookingId]);
  const row = latest.rows[0];
  if (!row) throw staffError("This booking has no contract (it isn't held or paid).", 409);
  if (row.signed_at) throw staffError("The latest version is already signed.", 409);
  if (row.sign_token) return { token: String(row.sign_token), version: Number(row.version) };
  const token = crypto.randomBytes(24).toString("base64url");
  await db.query(`UPDATE booking_contracts SET sign_token = $3 WHERE booking_id = $1 AND version = $2`, [bookingId, row.version, token]);
  return { token, version: Number(row.version) };
}

// The customer's signing page: only what they need to read and sign (no licences, no staff notes).
export async function contractByToken(tokenRaw: unknown) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const token = String(tokenRaw ?? "");
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw staffError("This link is not valid.", 404);
  const found = await db.query(
    `SELECT c.*, b.reference, b.customer_name, b.status,
            (SELECT MAX(version) FROM booking_contracts x WHERE x.booking_id = c.booking_id) AS latest
     FROM booking_contracts c JOIN bookings b ON b.id = c.booking_id WHERE c.sign_token = $1`,
    [token],
  );
  const row = found.rows[0];
  if (!row) throw staffError("This link is not valid.", 404);
  const contract = mapContract(row);
  return {
    reference: String(row.reference),
    customerName: String(row.customer_name),
    version: contract.version,
    reason: contract.version > 1 ? contract.reason : "",
    schedule: contract.schedule,
    agreementVersion: contract.agreementVersion,
    signed: contract.signed,
    signedAt: contract.signedAt,
    replaced: Number(row.latest) !== contract.version,
    active: row.status === "pending" || row.status === "confirmed",
  };
}

export async function signContractByToken(tokenRaw: unknown, raw: unknown) {
  await ensureReady();
  const token = String(tokenRaw ?? "");
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw staffError("This link is not valid.", 404);
  return signVersion("c.sign_token = $1", [token], raw, "link");
}

// ---------- Regular customers and companies (Homer, 10 Dec 2026) ----------

export type DirectoryEntry = {
  id: number;
  name: string;
  insurer: boolean;
  kraPin: string;
  address: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  phone: string;
  email: string;
  paymentDays: number | null;
  source: string;
};

const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function cleanPin(raw: unknown) {
  const pin = String(raw ?? "").toUpperCase().replace(/\s/g, "").slice(0, 20);
  if (!pin) return "";
  if (!/^[A-Z]\d{9}[A-Z]$/.test(pin)) throw staffError("Enter the KRA PIN as a letter, 9 digits and a letter (e.g. P051234567C), or leave it blank.", 400);
  return pin;
}

function mapDirectory(row: Record<string, unknown>): DirectoryEntry {
  return {
    id: Number(row.id),
    name: String(row.name),
    insurer: Boolean(row.insurer),
    kraPin: String(row.kra_pin || ""),
    address: String(row.address || ""),
    contactName: String(row.contact_name || ""),
    contactPhone: String(row.contact_phone || ""),
    contactEmail: String(row.contact_email || ""),
    phone: String(row.phone || ""),
    email: String(row.email || ""),
    paymentDays: row.payment_days === null || row.payment_days === undefined ? null : Number(row.payment_days),
    source: String(row.source || ""),
  };
}

// Saves a desk booking's customer, or its insurance company, for next time (inside the booking's transaction).
// Blank details never overwrite saved ones.
async function rememberCustomer(
  client: PoolClient,
  who: { insurer: InsurerDetails } | { name: string; phone: string; email: string; kraPin: string },
  by: string,
) {
  const entry =
    "insurer" in who
      ? {
          name: who.insurer.company,
          insurer: true,
          kraPin: who.insurer.kraPin,
          address: who.insurer.address,
          contactName: who.insurer.contactName,
          contactPhone: who.insurer.contactPhone,
          contactEmail: who.insurer.contactEmail,
          phone: "",
          email: "",
          paymentDays: who.insurer.paymentDays || null,
        }
      : { name: who.name, insurer: false, kraPin: who.kraPin, address: "", contactName: "", contactPhone: "", contactEmail: "", phone: who.phone, email: who.email, paymentDays: null };
  const key = nameKey(entry.name);
  if (key.length < 2) return;
  // Same company under a slightly different name: matched by its KRA PIN.
  const byPin = entry.kraPin
    ? await client.query<{ id: number }>(`SELECT id FROM customer_directory WHERE kra_pin = $1 ORDER BY id LIMIT 1`, [entry.kraPin])
    : { rows: [] as { id: number }[] };
  const sets = `insurer = customer_directory.insurer OR $3,
       kra_pin = COALESCE(NULLIF($4, ''), customer_directory.kra_pin),
       address = COALESCE(NULLIF($5, ''), customer_directory.address),
       contact_name = COALESCE(NULLIF($6, ''), customer_directory.contact_name),
       contact_phone = COALESCE(NULLIF($7, ''), customer_directory.contact_phone),
       contact_email = COALESCE(NULLIF($8, ''), customer_directory.contact_email),
       phone = COALESCE(NULLIF($9, ''), customer_directory.phone),
       email = COALESCE(NULLIF($10, ''), customer_directory.email),
       payment_days = COALESCE($11, customer_directory.payment_days),
       updated_at = now(), updated_by = $12`;
  const values = [entry.insurer, entry.kraPin, entry.address, entry.contactName, entry.contactPhone, entry.contactEmail, entry.phone, entry.email, entry.paymentDays, by.slice(0, 60)];
  if (byPin.rows[0]) {
    await client.query(`UPDATE customer_directory SET ${sets} WHERE id = $1 AND $2::text IS NOT NULL`, [byPin.rows[0].id, key, ...values]);
    return;
  }
  await client.query(
    `INSERT INTO customer_directory (name, name_key, insurer, kra_pin, address, contact_name, contact_phone, contact_email, phone, email, payment_days, updated_by, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'booking')
     ON CONFLICT (name_key) DO UPDATE SET ${sets.replace(/\$(\d+)/g, (_, n) => "EXCLUDED." + ["", "name", "name_key", "insurer", "kra_pin", "address", "contact_name", "contact_phone", "contact_email", "phone", "email", "payment_days", "updated_by"][Number(n)])}`,
    [entry.name.slice(0, 120), key, ...values],
  );
}

// Search: kind "insurer" lists insurance companies (all of them when nothing is typed); kind "customer" finds
// regular customers and companies once at least 2 letters are typed.
export async function searchDirectory(rawQuery: unknown, kind: "insurer" | "customer" | "all"): Promise<DirectoryEntry[]> {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const q = String(rawQuery ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (kind === "customer" && q.length < 2) return [];
  const words = nameKey(q).split(" ").filter(Boolean);
  const params: unknown[] = [];
  const where: string[] = [];
  if (kind === "insurer") where.push("insurer");
  if (kind === "customer") where.push("NOT insurer");
  for (const word of words) {
    params.push("%" + word + "%");
    const n = params.length;
    where.push(`(name_key LIKE $${n} OR lower(contact_name) LIKE $${n} OR lower(kra_pin) LIKE $${n} OR regexp_replace(phone, '\\D', '', 'g') LIKE $${n})`);
  }
  params.push(kind === "all" ? 1000 : kind === "insurer" ? 200 : 12);
  const result = await db.query(
    `SELECT * FROM customer_directory ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY (name_key LIKE $${params.length + 1}) DESC, name ASC LIMIT $${params.length}`,
    [...params, (words[0] || "") + "%"],
  );
  return result.rows.map(mapDirectory);
}

// Upload the company list spreadsheet (.xlsx): every company with a KRA PIN is added, or updated if it's there
// already (matched by its PIN, then its name). Insurance companies are picked out by name.
export async function importDirectory(bytes: Buffer, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const { readXlsx, companiesFromSheets, looksLikeInsurer } = await import("./xlsxRead");
  let found: ReturnType<typeof companiesFromSheets>;
  try {
    found = companiesFromSheets(readXlsx(bytes));
  } catch {
    throw staffError("That file could not be read. Upload the company list as an Excel (.xlsx) file.", 400);
  }
  if (!found.length) throw staffError("No companies with a KRA PIN were found in that file (a name next to its PIN).", 400);
  const client = await db.connect();
  let added = 0;
  let updated = 0;
  try {
    await client.query("BEGIN");
    const seen = new Set<string>();
    const counted = new Set<string>();
    for (const company of found) {
      const key = company.kraPin + "|" + nameKey(company.name);
      if (seen.has(key)) continue;
      seen.add(key);
      const before = await client.query<{ id: number; insurer: boolean }>(
        `SELECT id, insurer FROM customer_directory WHERE kra_pin = $1 OR name_key = $2 ORDER BY id LIMIT 1`,
        [company.kraPin, nameKey(company.name)],
      );
      await rememberCustomer(
        client,
        looksLikeInsurer(company.name)
          ? { insurer: { ...emptyInsurer(), company: company.name, kraPin: company.kraPin, contactName: company.contactName, paymentDays: 0 } }
          : { name: company.name, phone: "", email: "", kraPin: company.kraPin },
        by,
      );
      if (!looksLikeInsurer(company.name) && company.contactName) {
        await client.query(`UPDATE customer_directory SET contact_name = $2 WHERE kra_pin = $1 AND contact_name = ''`, [company.kraPin, company.contactName]);
      }
      // A company already on the list keeps its place in or out of the insurance company list (it may have been
      // moved by hand).
      if (before.rows[0]) {
        await client.query(`UPDATE customer_directory SET insurer = $2 WHERE id = $1`, [before.rows[0].id, before.rows[0].insurer]);
      }
      if (counted.has(company.kraPin)) continue;
      counted.add(company.kraPin);
      if (before.rows.length) updated += 1;
      else added += 1;
    }
    await client.query(`UPDATE customer_directory SET source = 'list' WHERE source = 'booking' AND updated_by = $1 AND updated_at > now() - interval '1 minute'`, [by.slice(0, 60)]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  const insurers = await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM customer_directory WHERE insurer`);
  const total = await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM customer_directory`);
  return { added, updated, insurers: insurers.rows[0].n, total: total.rows[0].n };
}

// Add a company by hand (Homer, 10 Dec 2026), in Customer log → Companies. A company already on the list (same
// name or KRA PIN) is not added twice.
export async function addDirectoryEntry(raw: Record<string, unknown>, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const text = (key: string, max = 120) => String(raw[key] ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const name = text("name");
  const key = nameKey(name);
  if (key.length < 2) throw staffError("Enter the company name.", 400);
  const insurer = raw.insurer === true;
  const kraPin = cleanPin(raw.kraPin);
  const email = text("email");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw staffError("Check the email address.", 400);
  const phone = text("phone", 40);
  const days = text("paymentDays", 4);
  if (days && !/^\d{1,3}$/.test(days)) throw staffError("Enter the days to pay as a number, e.g. 30, or leave it blank.", 400);
  const same = await db.query<{ name: string }>(
    `SELECT name FROM customer_directory WHERE name_key = $1 OR ($2 <> '' AND kra_pin = $2) ORDER BY id LIMIT 1`,
    [key, kraPin],
  );
  if (same.rows[0]) throw staffError(same.rows[0].name + " is already on the list. Search for it below.", 400);
  const saved = await db.query(
    `INSERT INTO customer_directory (name, name_key, insurer, kra_pin, address, contact_name, contact_phone, contact_email, phone, email, payment_days, updated_by, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'manual') RETURNING *`,
    [
      name,
      key,
      insurer,
      kraPin,
      text("address", 200),
      text("contactName"),
      insurer ? phone : "",
      insurer ? email : "",
      insurer ? "" : phone,
      insurer ? "" : email,
      days ? Number(days) : null,
      by.slice(0, 60),
    ],
  );
  return mapDirectory(saved.rows[0]);
}

// Move a company into or out of the insurance company list.
export async function setDirectoryInsurer(id: unknown, insurer: boolean, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  const saved = await db.query(`UPDATE customer_directory SET insurer = $2, updated_at = now(), updated_by = $3 WHERE id = $1 RETURNING *`, [
    Number(id) || 0,
    insurer,
    by.slice(0, 60),
  ]);
  if (!saved.rows[0]) throw staffError("That company was not found.", 404);
  return mapDirectory(saved.rows[0]);
}

// ---------- Replacement and extra cars on a booking (Homer, 10 Dec 2026) ----------

// The charges of a booking's replacement and extra cars (already in its total_due).
async function extrasCharge(client: PoolClient, id: string) {
  const sum = await client.query<{ n: string | null }>(
    `SELECT SUM(hire_total) AS n FROM bookings WHERE parent_id = $1 AND status <> 'cancelled'`,
    [id],
  );
  return Number(sum.rows[0]?.n || 0);
}

// Adds each booking's replacement and extra cars (its rows with parent_id), for the desk and the invoice.
async function attachExtras(bookings: StaffBooking[]): Promise<StaffBooking[]> {
  const db = pool();
  if (!db || !bookings.length) return bookings;
  const result = await db.query(
    `SELECT id::text, parent_id::text, vehicle_id, model_name, pickup_on::text, return_on::text, pickup_time, return_time,
            days, hire_total, staff_note, extra_kind, days_charged
     FROM bookings
     WHERE parent_id = ANY($1::uuid[]) AND status <> 'cancelled'
     ORDER BY pickup_on, pickup_time`,
    [bookings.map((b) => b.id)],
  );
  const byParent = new Map<string, ExtraVehicle[]>();
  for (const row of result.rows) {
    const vehicle = row.vehicle_id ? vehicleById(String(row.vehicle_id)) : null;
    const list = byParent.get(String(row.parent_id)) || [];
    list.push({
      id: String(row.id),
      vehicleId: String(row.vehicle_id || ""),
      plate: vehicle?.plate || "",
      make: vehicle?.make || String(row.model_name),
      model: String(row.model_name),
      pickup: String(row.pickup_on),
      returnOn: String(row.return_on),
      pickTime: String(row.pickup_time),
      retTime: String(row.return_time),
      days: Number(row.days),
      charge: Number(row.hire_total),
      daysCharged: mapDaysCharged(row.days_charged),
      note: String(row.staff_note || ""),
      // Cars added before 14 Dec 2026 have no kind: free ones were replacements.
      kind: row.extra_kind === "replacement" || (!row.extra_kind && Number(row.hire_total) === 0) ? "replacement" : "extra",
    });
    byParent.set(String(row.parent_id), list);
  }
  // The hire contract's latest version (Homer, 14 Dec 2026), for the "contract signed?" check on the desk.
  const contracts = await db.query<{ booking_id: string; version: number; signed: boolean }>(
    `SELECT DISTINCT ON (booking_id) booking_id::text, version, signed_at IS NOT NULL AS signed
     FROM booking_contracts WHERE booking_id = ANY($1::uuid[]) ORDER BY booking_id, version DESC`,
    [bookings.map((b) => b.id)],
  );
  const contractOf = new Map(contracts.rows.map((r) => [r.booking_id, { version: Number(r.version), signed: r.signed }]));
  return bookings.map((b) => ({
    ...b,
    ...(byParent.has(b.id) ? { extraVehicles: byParent.get(b.id) } : {}),
    ...(contractOf.has(b.id) ? { contract: contractOf.get(b.id) } : {}),
  }));
}

// Adds a replacement or extra car to a held or paid booking, for days within its hire. The car must be free on
// those days. Its charge is added to the booking's total (so the invoice gets a new version if it has a number).
export type ExtraVehicleInput = {
  kind?: unknown;
  vehicleId?: unknown;
  pickup?: unknown;
  returnOn?: unknown;
  pickTime?: unknown;
  retTime?: unknown;
  charge?: unknown;
  note?: unknown;
};

export async function addExtraVehicle(parentId: string, raw: ExtraVehicleInput, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(parentId)) throw staffError("That booking was not found.", 404);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await insertExtraVehicle(client, parentId, raw, by);
    await client.query("COMMIT");
    await syncContract(parentId, by, true);
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// Adds the car inside the caller's transaction (also used when a booking is made with several cars). kind
// "replacement": free unless a charge is entered; "extra": charged at the car's daily rate unless one is entered.
async function insertExtraVehicle(client: PoolClient, parentId: string, raw: ExtraVehicleInput, by: string, opts: { newBooking?: boolean } = {}) {
  const kind = raw.kind === "replacement" ? "replacement" : raw.kind === "extra" ? "extra" : null;
  if (!kind) throw staffError("Choose whether the car is a replacement or an extra car.", 400);
  const vehicleId = String(raw.vehicleId ?? "");
  const vehicle = FLEET.find((v) => v.id === vehicleId);
  if (!vehicle) throw staffError("Choose the car to add.", 400);
  const pickup = String(raw.pickup ?? "");
  const returnOn = String(raw.returnOn ?? "");
  const pickTime = String(raw.pickTime ?? "");
  const retTime = String(raw.retTime ?? "");
  if (dayNumber(pickup) === null || dayNumber(returnOn) === null) throw staffError("Choose the days the car is used.", 400);
  if (returnOn < pickup) throw staffError("The car's return date must be on or after the day it goes out.", 400);
  if (!(HOURS as readonly string[]).includes(pickTime) || !(HOURS as readonly string[]).includes(retTime)) throw staffError("Choose the times.", 400);
  const days = hireDays(pickup, returnOn, pickTime, retTime);
  const blank = String(raw.charge ?? "").trim() === "";
  const charge = blank ? (kind === "replacement" ? 0 : days * vehicle.rate) : wholeShillings(raw.charge);
  if (charge === null || charge > 10_000_000) throw staffError("Enter the charge for this car in whole shillings (0 if it's free).", 400);
  const note = String(raw.note ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  {
    const found = await client.query<{ status: string; reference: string; vehicle_id: string | null; pickup_on: string; return_on: string; parent_id: string | null }>(
      `SELECT status, reference, vehicle_id, pickup_on::text, return_on::text, parent_id::text FROM bookings WHERE id = $1 FOR UPDATE`,
      [parentId],
    );
    const parent = found.rows[0];
    if (!parent || parent.parent_id) throw staffError("That booking was not found.", 404);
    if (parent.status !== "pending" && parent.status !== "confirmed") throw staffError("Only a held or paid booking can have another car added.", 409);
    if (pickup < parent.pickup_on || returnOn > parent.return_on) {
      throw staffError("The car must be used within the hire (" + formatDayShort(parent.pickup_on) + " to " + formatDayShort(parent.return_on) + "). Change the booking's dates first if the hire is longer.", 400);
    }
    if (vehicleId === parent.vehicle_id) throw staffError(vehicle.plate + " is already the main car on this booking.", 400);
    await client.query("SELECT id FROM vehicles WHERE id = $1 FOR UPDATE", [vehicleId]);
    const clash = await client.query<{ reference: string }>(
      `SELECT COALESCE(p.reference, b.reference) AS reference FROM bookings b LEFT JOIN bookings p ON p.id = b.parent_id
       WHERE b.vehicle_id = $1 AND b.status IN ('pending', 'confirmed')
         AND b.pickup_on < $3::date AND $2::date < CASE WHEN b.return_on > b.pickup_on THEN b.return_on ELSE b.pickup_on + 1 END
       LIMIT 1`,
      [vehicleId, pickup, exclusiveEnd(pickup, returnOn)],
    );
    if (clash.rows[0]) throw staffError(vehicle.plate + " is booked on those days (" + clash.rows[0].reference + "). Choose another car.", 409);
    const before = opts.newBooking ? null : await invoiceSnapshot(client, parentId);
    const count = await client.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM bookings WHERE parent_id = $1`, [parentId]);
    const reference = parent.reference + "-" + (count.rows[0].n + 2);
    await client.query(
      `INSERT INTO bookings (id, reference, vehicle_id, model_name, customer_name, email, phone, pickup_on, return_on,
                             pickup_time, return_time, pickup_location, delivery_mode, delivery_summary, days, daily_rate,
                             hire_total, insurance_total, total_due, status, source, staff_note, parent_id, amount_paid, extra_kind)
       SELECT $2, $3, $4, $5, customer_name, email, phone, $6::date, $7::date, $8, $9, pickup_location, 'none',
              $14 || reference, $10, $11, $12, 0, 0, status, 'desk', $13, id, 0, $15
       FROM bookings WHERE id = $1`,
      [
        parentId,
        crypto.randomUUID(),
        reference,
        vehicleId,
        vehicle.model,
        pickup,
        returnOn,
        pickTime,
        retTime,
        days,
        days ? Math.round(charge / days) : 0,
        charge,
        (note ? note + " · " : "") + "Added by " + by.slice(0, 60),
        kind === "replacement" ? "Replacement car on " : "Extra car on ",
        kind,
      ],
    );
    await client.query(`UPDATE bookings SET total_due = total_due + $2 WHERE id = $1`, [parentId, charge]);
    if (before) await recordInvoiceRevision(client, parentId, before, by);
    return { ok: true, reference, kind, charge, plate: vehicle.plate };
  }
}

// Takes a replacement or extra car off a booking: the car is free again and its charge comes off the total.
export async function removeExtraVehicle(extraId: string, by: string) {
  await ensureReady();
  const db = pool();
  if (!db) throw new Error("DATABASE_URL is not set");
  if (!/^[0-9a-f-]{36}$/i.test(extraId)) throw staffError("That car was not found on the booking.", 404);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query<{ parent_id: string | null; hire_total: number; status: string }>(
      `SELECT parent_id::text, hire_total, status FROM bookings WHERE id = $1 FOR UPDATE`,
      [extraId],
    );
    const row = found.rows[0];
    if (!row || !row.parent_id || row.status === "cancelled") throw staffError("That car was not found on the booking.", 404);
    await client.query(`SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE`, [row.parent_id]);
    const before = await invoiceSnapshot(client, row.parent_id);
    await client.query(`UPDATE bookings SET status = 'cancelled', staff_note = staff_note || $2 WHERE id = $1`, [extraId, " · Removed by " + by.slice(0, 60)]);
    await client.query(`UPDATE bookings SET total_due = GREATEST(0, total_due - $2) WHERE id = $1`, [row.parent_id, Number(row.hire_total)]);
    await recordInvoiceRevision(client, row.parent_id, before, by);
    await client.query("COMMIT");
    await syncContract(row.parent_id, by, true);
    return { ok: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
