// DEP-02: applies validated same-origin tenant branding and selects its generated PWA manifest.
// It reads only /tenants-public/<this host>.json, so a visitor is never sent the list of customers.
// Branding only, never authorisation. Any problem leaves the standard app as it is.
(function () {
  // olib-brand/2 adds logo and attribution. /1 (name and colour only) is still accepted.
  var FIELDS = { 'olib-brand/1': 'color,host,name,schema', 'olib-brand/2': 'attribution,color,host,logo,name,schema' };
  var LOGO = /^$|^assets\/([A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(png|webp|svg)$/;
  var HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

  function valid(b, host) {
    return !!b && typeof b === 'object' && Object.prototype.hasOwnProperty.call(FIELDS, b.schema) &&
      Object.keys(b).sort().join() === FIELDS[b.schema] && b.host === host &&
      (b.schema === 'olib-brand/1' || (typeof b.logo === 'string' && b.logo.length <= 200 && LOGO.test(b.logo) && typeof b.attribution === 'boolean')) &&
      typeof b.name === 'string' && b.name.trim() !== '' && Array.from(b.name).length <= 80 &&
      typeof b.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.color);
  }

  function luminance(rgb) {
    var l = rgb.map(function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  }

  // The app's accent is one colour for buttons with white text and for outlines on light and dark pages.
  // Too light: mixed towards black until white text is readable (4.5:1). Too dark: mixed towards white
  // until it stands out on the dark card colour (3:1). Otherwise unchanged.
  function accent(color) {
    var rgb = [1, 3, 5].map(function (i) { return parseInt(color.slice(i, i + 2), 16); });
    var lum = luminance(rgb);
    var end = lum > 0.1833 ? 0 : lum < 0.145 ? 255 : null;
    var out = rgb;
    for (var i = 1; end !== null && i <= 100; i++) {
      out = rgb.map(function (v) { return Math.round(v + (end - v) * i / 100); });
      lum = luminance(out);
      if (end === 0 ? lum <= 0.1833 : lum >= 0.145) break;
    }
    return '#' + out.map(function (v) { return (v < 16 ? '0' : '') + v.toString(16); }).join('');
  }

  function apply(doc, b) {
    doc.title = b.name;
    doc.querySelectorAll('[data-brand-name]').forEach(function (e) { e.textContent = b.name; });
    doc.querySelectorAll('meta[name="theme-color"]').forEach(function (e) { e.setAttribute('content', b.color); });
    doc.querySelectorAll('link[rel="manifest"]').forEach(function (e) { e.setAttribute('href', '/tenants-public/' + b.host + '.webmanifest'); });
    // The app's own blue keeps its separate light and dark shades.
    if (doc.documentElement && b.color.toLowerCase() !== '#1f5fbf') doc.documentElement.style.setProperty('--ac', accent(b.color));
    // Elements marked for a logo stay hidden without one. The path is always on this same site.
    doc.querySelectorAll('[data-brand-logo]').forEach(function (e) {
      if (b.logo) { e.setAttribute('src', '/' + b.logo); e.setAttribute('alt', b.name); e.hidden = false; }
      else e.hidden = true;
    });
    doc.querySelectorAll('[data-brand-attribution]').forEach(function (e) { e.hidden = b.attribution === false; });
  }

  function resetManifest(doc) {
    doc.querySelectorAll('link[rel="manifest"]').forEach(function (e) { e.setAttribute('href', '/manifest.webmanifest'); });
  }

  // The saved copy keeps the name and manifest when offline. A 404 or a bad file removes both on next load.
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
      resetManifest(env.document);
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
  globalThis.olibTenantBrand = { start: start, accent: accent };
})();
