// ---------------------------------------------------------------
//  Supabase connection
//  Find these in Supabase → Project Settings → API
//
//  The ANON (public) key is safe to put in the browser — Row Level
//  Security in schema.sql limits what it can do.
//  NEVER put the service_role key here.
//
//  Leave both empty to run in DEMO MODE: the art comes from
//  data/catalogue.json and every database write is printed to the
//  browser console instead of being sent.
// ---------------------------------------------------------------
window.APP_CONFIG = {
  SUPABASE_URL: 'https://aouelmdnbxteuiryxupu.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_ldXYnDZpoL0hqvddr3zUhg_pf62R6KH',
};
