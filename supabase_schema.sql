-- Supabase schema for Inverter Monitor
-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Table: inverter_snapshots
CREATE TABLE public.inverter_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    inverter_id TEXT NOT NULL,
    inverter_name TEXT NOT NULL,
    payload JSONB NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(user_id, inverter_id)
);

-- Table: daily_yield_logs
CREATE TABLE public.daily_yield_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    inverter_id TEXT NOT NULL,
    log_date DATE NOT NULL,
    yield_kwh NUMERIC(10, 2) NOT NULL DEFAULT 0,
    peak_solar_w INTEGER NOT NULL DEFAULT 0,
    peak_load_w INTEGER NOT NULL DEFAULT 0,
    total_yield_kwh NUMERIC(12, 2),
    source TEXT NOT NULL DEFAULT 'live',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(user_id, inverter_id, log_date)
);

-- Enable Row Level Security
ALTER TABLE public.inverter_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_yield_logs ENABLE ROW LEVEL SECURITY;

-- RLS Policies for inverter_snapshots
CREATE POLICY "inverter_snapshots_select" ON public.inverter_snapshots
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "inverter_snapshots_insert" ON public.inverter_snapshots
    FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "inverter_snapshots_update" ON public.inverter_snapshots
    FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "inverter_snapshots_delete" ON public.inverter_snapshots
    FOR DELETE USING (auth.uid() = user_id);

-- RLS Policies for daily_yield_logs
CREATE POLICY "daily_yield_logs_select" ON public.daily_yield_logs
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "daily_yield_logs_insert" ON public.daily_yield_logs
    FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "daily_yield_logs_update" ON public.daily_yield_logs
    FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "daily_yield_logs_delete" ON public.daily_yield_logs
    FOR DELETE USING (auth.uid() = user_id);