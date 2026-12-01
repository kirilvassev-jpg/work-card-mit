import { createMonthlyReportHandler } from './handler.mjs';

// The existing Power Automate sync credential is kept in server-side secrets.
// This function authenticates the credential itself and does not allow browser CORS.
Deno.serve(createMonthlyReportHandler({
  supabaseUrl: Deno.env.get('SUPABASE_URL') || '',
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',
  syncToken: Deno.env.get('WORKCARD_SYNC_TOKEN') || ''
}));
