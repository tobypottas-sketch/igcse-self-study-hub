import { getSupabaseClient } from '../supabase.js';
import { mountBattleArena } from './battles-app.js?v=shared-arena-v1-acceptance-v1';

let client;
const service = {
  async profile() {
    client = await getSupabaseClient();
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user) throw new Error('Sign in to the Hub to enter the Battle Arena.');
    const { data: profile, error: profileError } = await client.from('profiles')
      .select('id,display_name,role,active').eq('id', user.id).single();
    if (profileError || !profile?.active || !['student','admin'].includes(profile.role)) {
      throw new Error('Battles are for active student accounts.');
    }
    return profile;
  },
  invoke(payload, signal) {
    return client.functions.invoke('vocabulary-battles', { body: payload, signal });
  }
};

const root = document.getElementById('battlesApp');
if (root) mountBattleArena(root, { service });
