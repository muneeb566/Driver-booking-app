CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('customer', 'driver', 'admin')),
  name TEXT,
  email TEXT,
  google_sub TEXT,
  phone TEXT,
  phone_verified_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX users_google_role ON users (google_sub, role) WHERE google_sub IS NOT NULL;
CREATE UNIQUE INDEX users_phone_role ON users (phone, role) WHERE phone_verified_at IS NOT NULL;

CREATE TABLE drivers (
  user_id INTEGER PRIMARY KEY REFERENCES users (id),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'suspended')),
  license_number TEXT,
  license_expiry TEXT,
  drives_manual INTEGER NOT NULL DEFAULT 1,
  drives_automatic INTEGER NOT NULL DEFAULT 0,
  submitted_at INTEGER,
  reviewed_at INTEGER,
  review_note TEXT,
  is_online INTEGER NOT NULL DEFAULT 0,
  lat REAL,
  lng REAL,
  location_at INTEGER,
  rating_sum INTEGER NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE driver_documents (
  id INTEGER PRIMARY KEY,
  driver_id INTEGER NOT NULL REFERENCES drivers (user_id),
  doc_type TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  uploaded_at INTEGER NOT NULL,
  UNIQUE (driver_id, doc_type)
);

CREATE TABLE cars (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id),
  make TEXT NOT NULL,
  model TEXT NOT NULL,
  reg_number TEXT NOT NULL,
  transmission TEXT NOT NULL CHECK (transmission IN ('manual', 'automatic')),
  car_type TEXT NOT NULL CHECK (car_type IN ('hatchback', 'sedan', 'suv', 'luxury')),
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE payouts (
  id INTEGER PRIMARY KEY,
  driver_id INTEGER NOT NULL REFERENCES users (id),
  amount_paise INTEGER NOT NULL,
  booking_count INTEGER NOT NULL,
  reference TEXT,
  created_by INTEGER REFERENCES users (id),
  created_at INTEGER NOT NULL
);

CREATE TABLE bookings (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES users (id),
  car_id INTEGER NOT NULL REFERENCES cars (id),
  driver_id INTEGER REFERENCES users (id),
  status TEXT NOT NULL,
  pickup_address TEXT NOT NULL,
  pickup_lat REAL NOT NULL,
  pickup_lng REAL NOT NULL,
  pickup_notes TEXT,
  estimated_hours REAL NOT NULL,
  estimate_paise INTEGER NOT NULL,
  pricing_json TEXT NOT NULL,
  start_otp TEXT NOT NULL,
  end_otp TEXT NOT NULL,
  fare_json TEXT,
  total_paise INTEGER,
  commission_paise INTEGER,
  driver_earning_paise INTEGER,
  created_at INTEGER NOT NULL,
  assigned_at INTEGER,
  arrived_at INTEGER,
  started_at INTEGER,
  ended_at INTEGER,
  paid_at INTEGER,
  cancelled_at INTEGER,
  cancelled_by TEXT,
  cancel_reason TEXT,
  rating INTEGER,
  feedback TEXT,
  payout_id INTEGER REFERENCES payouts (id)
);
CREATE INDEX bookings_status ON bookings (status);
CREATE INDEX bookings_customer ON bookings (customer_id);
CREATE INDEX bookings_driver ON bookings (driver_id);

CREATE TABLE booking_events (
  id INTEGER PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES bookings (id),
  status TEXT NOT NULL,
  actor_id INTEGER,
  actor_role TEXT,
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX booking_events_booking ON booking_events (booking_id);

CREATE TABLE booking_offers (
  booking_id INTEGER NOT NULL REFERENCES bookings (id),
  driver_id INTEGER NOT NULL REFERENCES users (id),
  created_at INTEGER NOT NULL,
  response TEXT NOT NULL DEFAULT 'pending' CHECK (response IN ('pending', 'accepted', 'declined', 'withdrawn')),
  responded_at INTEGER,
  PRIMARY KEY (booking_id, driver_id)
);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES bookings (id),
  razorpay_order_id TEXT NOT NULL UNIQUE,
  razorpay_payment_id TEXT,
  amount_paise INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('created', 'captured', 'failed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX payments_booking ON payments (booking_id);

CREATE TABLE otp_codes (
  key TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
