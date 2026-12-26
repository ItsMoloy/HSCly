-- Freemium access tracking + manual bKash/Nagad payment submissions.
-- Safe to run on an existing database.

create table if not exists user_access (
  device_id text primary key,
  free_questions_used integer not null default 0 check (free_questions_used >= 0),
  payment_status text not null default 'none',
  plan text,
  sender_number text,
  trx_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists user_access_payment_status_idx
  on user_access (payment_status);

-- RLS is enabled with NO public policies. Only the server-side service role
-- key (which bypasses RLS) can read/write this table.
alter table user_access enable row level security;

-- To approve a payment manually after verifying the TrxID in bKash/Nagad:
-- update user_access
--   set payment_status = 'approved', updated_at = now()
--   where device_id = 'YOUR_DEVICE_ID';
