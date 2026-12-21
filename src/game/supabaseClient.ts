import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseStatus {
  client: SupabaseClient | null;
  isConfigured: boolean;
  missingVars: string[];
}

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const supabaseAnonKey =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

function looksLikePlaceholder(value: string): boolean {
  return (
    !value ||
    value.includes('YOUR_PROJECT') ||
    value.includes('YOUR_SUPABASE_ANON_KEY')
  );
}

const missingVars: string[] = [];
if (looksLikePlaceholder(supabaseUrl)) {
  missingVars.push('VITE_SUPABASE_URL');
}
if (looksLikePlaceholder(supabaseAnonKey)) {
  missingVars.push('VITE_SUPABASE_ANON_KEY');
}

let cachedClient: SupabaseClient | null = null;

export function getSupabaseStatus(): SupabaseStatus {
  if (missingVars.length > 0) {
    return {
      client: null,
      isConfigured: false,
      missingVars,
    };
  }

  if (!cachedClient) {
    cachedClient = createClient(supabaseUrl, supabaseAnonKey, {
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
  }

  return {
    client: cachedClient,
    isConfigured: true,
    missingVars: [],
  };
}
