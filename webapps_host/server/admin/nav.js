// Shared navigation of the Ingress admin pages: back to each visual, plus the admin pages themselves.
(() => {
  const root = new URL('../', document.currentScript.src);
  const nav = document.getElementById('nav');
  const path = location.pathname.replace(/\/$/, '');
  const link = (href, text, current = false) => {
    const anchor = document.createElement('a');
    anchor.href = href; anchor.textContent = text;
    if (current) anchor.setAttribute('aria-current', 'page');
    return anchor;
  };
  const separator = () => { const span = document.createElement('span'); span.className = 'sep'; span.textContent = '|'; span.setAttribute('aria-hidden', 'true'); return span; };
  nav.replaceChildren(link(new URL('admin/', root).href, 'Zugänge', path.endsWith('/admin')), link(new URL('admin/mapping/', root).href, 'Zuordnung', path.endsWith('/admin/mapping')));
  fetch(new URL('api/apps', root), { credentials: 'same-origin', cache: 'no-store' })
    .then(response => response.ok ? response.json() : [])
    .then(apps => {
      const links = apps.filter(app => typeof app.name === 'string' && typeof app.url === 'string').map(app => link(new URL(app.url, root).href, `← ${app.name}`));
      if (links.length) nav.prepend(...links, separator());
    })
    .catch(() => {});
})();
