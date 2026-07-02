const { createClient } = require('@supabase/supabase-js');

/**
 * Initialize Supabase Admin client for backend operations.
 * This client has full access to the database.
 */
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function createNoopClient() {
  const makeChain = () => ({
    select: async () => ({ data: [], error: null }),
    insert: async () => ({ data: null, error: null }),
    update: async () => ({ data: null, error: null }),
    delete: async () => ({ data: null, error: null }),
    upsert: async () => ({ data: null, error: null }),
    eq: async () => ({ data: [], error: null }),
    order: async () => ({ data: [], error: null }),
    limit: async () => ({ data: [], error: null }),
    single: async () => ({ data: null, error: null }),
  });

  return {
    from: () => makeChain(),
    auth: {
      getUser: async () => ({ data: { user: null }, error: null }),
    },
    rpc: async () => ({ data: null, error: null }),
    functions: {
      invoke: async () => ({ data: null, error: null }),
    },
  };
}

let supabase;

if (!supabaseUrl || !supabaseServiceRoleKey) {
  console.warn('[Supabase] Missing environment variables; using a no-op client so the backend can start.');
  supabase = createNoopClient();
} else {
  supabase = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
}

module.exports = supabase;
