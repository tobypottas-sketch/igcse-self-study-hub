import { getSupabaseConfig } from './config.js';

let clientPromise;
let pilotClientPromise;

// Browsers may retain a rejected module import for its URL for the current document.
// Try one fresh same-origin URL, without invoking auth initialisation twice.
export function createFactoryLoader({ load, reload, wait = ms => new Promise(resolve=>setTimeout(resolve,ms)) }) {
  let promise, nonce=0;
  return function getFactory() {
    if (!promise) promise = (async()=>{
      let module;
      try { module=await load(); }
      catch {
        await wait(400);
        try { module=await reload(++nonce); }
        catch { throw Object.assign(new Error('The connection library could not load.'),{code:'HUB-START-01-DEPENDENCY'}); }
      }
      if(typeof module?.createClient!=='function') throw Object.assign(new Error('The connection library is incompatible with this release.'),{code:'HUB-START-01-EXPORT'});
      return module.createClient;
    })().catch(error=>{promise=undefined;throw error;});
    return promise;
  };
}

const getFactory=createFactoryLoader({
  load:()=>import('./vendor/supabase-2.117.3.js'),
  reload:nonce=>import('./vendor/supabase-2.117.3.js?hub-retry='+nonce)
});

async function createHubClient(flowType, detectSessionInUrl) {
  const createClient=await getFactory();
  const { url, publishableKey } = getSupabaseConfig();
  try {
    return createClient(url, publishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl, flowType }
    });
  } catch { throw Object.assign(new Error('The connection service could not initialise.'),{code:'HUB-START-01-INIT'}); }
}

export async function getSupabaseClient() {
  clientPromise ??= createHubClient('implicit', true).catch(error => {
    clientPromise = undefined;
    throw error;
  });
  return clientPromise;
}

export function getMicrosoftPilotSupabaseClient() {
  pilotClientPromise ??= createHubClient('pkce', false).catch(error => {
    pilotClientPromise = undefined;
    throw error;
  });
  return pilotClientPromise;
}
