/* Inlined by the immutable Pages builder: must work even if the module graph is retired. */
(function () {
  'use strict';
  const meta = document.querySelector('meta[name="hub-release"]');
  const loaded = meta && meta.content;
  const valid = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
  if (!valid(loaded)) return;
  let pending = null;
  let lastCheck = 0;
  let latest = null;
  const manifestUrl = new URL('release.json', window.location.href);
  async function check(force = false) {
    if (pending) return pending;
    if (navigator.onLine === false) return null;
    if (!force && Date.now() - lastCheck < 30000) return latest;
    lastCheck = Date.now();
    pending = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      try {
        const url = new URL(manifestUrl);
        url.searchParams.set('check', String(Date.now()));
        const response = await fetch(url.href, {
          cache: 'no-store', credentials: 'same-origin',
          referrerPolicy: 'no-referrer', signal: controller.signal
        });
        if (!response.ok) { latest = null; return null; }
        const result = await response.json();
        if (!valid(result.version) || !Array.isArray(result.retained) || !result.retained.every(valid)) { latest = null; return null; }
        latest = {version: result.version, retired: result.version !== loaded && !result.retained.includes(loaded)};
        return latest;
      } catch (_) { latest = null; return null; }
      finally { clearTimeout(timer); }
    })();
    try { return await pending; }
    finally { pending = null; }
  }
  window.HubReleaseAwareness = Object.freeze({loaded, check});
  // Never reload a running page: missions, writing drafts, pending submissions,
  // session callbacks and XP settlement may all be in flight on any entry page.
  async function advise(event) {
    if (document.visibilityState === 'hidden') return;
    const status = await check(event?.type === 'online' || event?.type === 'pageshow');
    if (!status) return;
    let notice = document.getElementById('hub-release-notice');
    if (status.version === loaded) {
      if (notice) notice.remove();
      return;
    }
    if (!notice) {
      notice = document.createElement('aside');
      notice.id = 'hub-release-notice';
      notice.setAttribute('role', 'status');
      notice.style.cssText = 'padding:8px 14px;background:#eef6fa;color:#244664;text-align:center;font:14px/1.5 system-ui,sans-serif';
      document.body.prepend(notice);
    }
    notice.textContent = status.retired
      ? 'This Hub tab is from an older release. Finish and save your current work before refreshing this tab.'
      : 'A Hub update is available. You can keep working; refresh after finishing and saving your work.';
  }
  function start() {
    void advise();
    window.addEventListener('pageshow', advise);
    window.addEventListener('focus', advise);
    window.addEventListener('online', advise);
    document.addEventListener('visibilitychange', advise);
    window.setInterval(advise, 60000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once:true});
  else start();
})();
