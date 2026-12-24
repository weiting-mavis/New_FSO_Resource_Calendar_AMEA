import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = supabaseUrl && supabaseAnonKey
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

export type Hub = {
  id: string;
  name: string;
  region: string;
  sort_order: number;
};

export type Engineer = {
  id: number; // int8 / bigint in your Supabase table
  hub_id: string | null;
  hub?: string | null;
  name: string;
  title?: string | null;
  email?: string | null;
  sort_order?: number | null;
};

export type AvailabilityEntry = {
  id?: string;
  engineer_id: number;
  date_iso: string; // YYYY-MM-DD
  code: string;
  note: string | null;
  updated_at?: string;
};

export type EmergencyEvent = {
  id: string;
  title: string;
  start_iso: string;
  end_iso: string;
  country: string | null;
  impact: string | null;
  services: string | null;
  owner: string | null;
  prep_update: string | null;
  results: string | null;
  crew: string | null;
  event_type: '!EMG' | '!PLN' | '!KCE' | string;
};

export async function getCurrentSession() {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}

export async function signInWithEmail(email: string, password: string) {
  if (!supabase) throw new Error('Supabase client is not configured.');
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.session;
}

export async function signOut() {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}