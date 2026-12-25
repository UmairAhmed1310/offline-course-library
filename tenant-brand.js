// DEP-02b: shows a hosted tenant's name and browser colour. NOT HOOKED UP: no page loads this file yet (docs/HOSTED-TENANT.md).
// It reads only /tenants-public/<this host>.json, so a visitor is never sent the list of customers.
// Branding only, never authorisation. Any problem leaves the standard app as it is.
(function () {
  var SCHEMA = 'olib-brand/1';
  var HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

  function valid(b, host) {
    return !!b && typeof b === 'object' && Object.keys(b).sort().join() === 'color,host,name,schema' &&
      b.schema === SCHEMA && b.host === host &&
      typeof b.name === 'string' && b.name.trim() !== '' && Array.from(b.name).length <= 80 &&
      typeof b.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.color);
  }

  function apply(doc, b) {
    doc.title = b.name;
    doc.querySelectorAll('[data-brand-name]').forEach(function (e) { e.textContent = b.name; });
    doc.querySelectorAll('meta[name="theme-color"]').forEach(function (e) { e.setAttribute('content', b.color); });
  }

  // The saved copy keeps the name when offline. A 404 or a bad file removes it; a network or server error does not.
  async function start(env) {
    var host = String(env.hostname).toLowerCase().replace(/\.$/, '');
    if (!HOST.test(host)) return 'none';
    var key = 'olib-brand:' + host, saved = null;
    try { saved = JSON.parse(env.storage.getItem(key)); } catch (e) { saved = null; }
    if (valid(saved, host)) apply(env.document, saved); else saved = null;
    var fresh;
    try {
      var res = await env.fetch('/tenants-public/' + host + '.json', { cache: 'no-cache' });
      if (!res.ok && res.status !== 404) return saved ? 'saved' : 'none';
      fresh = res.ok ? await res.json().catch(function () { return null; }) : null;
    } catch (e) { return saved ? 'saved' : 'none'; }
    if (!valid(fresh, host)) {
      try { env.storage.removeItem(key); } catch (e) { /* storage blocked */ }
      return 'none'; // a name already shown goes away on the next load
    }
    apply(env.document, fresh);
    try { env.storage.setItem(key, JSON.stringify(fresh)); } catch (e) { /* storage blocked */ }
    return 'fresh';
  }

  if (typeof document !== 'undefined') {
    var storage = null;
    try { storage = window.localStorage; } catch (e) { /* blocked */ }
    start({ hostname: location.hostname, document: document, storage: storage, fetch: window.fetch.bind(window) });
  }
  globalThis.olibTenantBrand = { start: start };
})();
