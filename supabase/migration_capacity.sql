-- =====================================================================
-- Migration: hub capacity, driver capacity, parcel units, flood capacity factor
-- Run once in Supabase SQL Editor on an existing database, THEN re-run seed.sql
-- (seed.sql sets the real capacity values; it also resets deliveries to the initial state).
-- =====================================================================
alter table public.hubs           add column if not exists capacity_parcels integer not null default 20 check (capacity_parcels > 0);
alter table public.vehicles       add column if not exists capacity_parcels integer not null default 6  check (capacity_parcels > 0);
alter table public.deliveries     add column if not exists parcel_units     integer not null default 1  check (parcel_units > 0);
alter table public.incident_types add column if not exists capacity_factor  numeric(3,2) check (capacity_factor > 0 and capacity_factor <= 1);
