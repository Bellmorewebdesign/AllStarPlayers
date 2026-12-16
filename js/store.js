/* ==========================================================================
   All Star Players / the shop page
   --------------------------------------------------------------------------
   Draws the catalog that comes back from AWS, runs the search and the
   category filters over it, and links to each product page to choose a
   size and colour.

   Nothing here is hardcoded. If the API is unreachable the page says so and
   offers to try again; it never falls back to a stored copy of the catalog,
   because a stored copy would be a price and a stock level that nobody has
   checked.
   ========================================================================== */
(function () {
  'use strict';

  var ASP = window.ASP || (window.ASP = {});
  var grid = document.querySelector('[data-shop-grid]');
  if (!grid) return;

  var money = ASP.money;
  var state = {
    products: [], categories: [], tree: [], q: '',
    /* Where the shopper is: a department and, if they went in, one shelf
       inside it. 'all' is the whole shop. */
    group: 'all', sub: null,
    sort: 'featured', loaded: false, meta: null, shown: 60, loadedAt: 0
  };

  var els = {
    count: document.querySelector('[data-count]'),
    groupNav: document.querySelector('[data-group-nav]'),
    subNav: document.querySelector('[data-sub-nav]'),
    search: document.getElementById('shop-search'),
    searchClear: document.querySelector('[data-search-clear]'),
    sort: document.getElementById('shop-sort'),
    noResults: document.querySelector('[data-no-results]'),
    noResultsTitle: document.querySelector('[data-no-results-title]'),
    noResultsBody: document.querySelector('[data-no-results-body]'),
    status: document.querySelector('[data-catalog-status]'),
    more: document.querySelector('[data-load-more]'),
    activeFilters: document.querySelector('[data-active-filters]'),
    clearButtons: document.querySelectorAll('[data-clear-filters]'),
    ordering: document.querySelector('[data-ordering-notice]')
  };

  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  /* --------------------------------------------- what the shop can do */

  /* Checkout is only as open as the API says it is. Both fulfillment methods
     are off in production today, so there is no way to complete an order
     online — and the page says that plainly rather than leading somebody
     through a form that cannot finish. The day pickup or shipping is
     switched on in AWS, /config starts saying so and this all turns itself
     back on with no change here. */
  function applyConfig(config) {
    var f = (config && config.fulfillment) || {};
    var open = !!((f.pickup && f.pickup.available) || (f.shipping && f.shipping.available));
    ASP.ordering = { open: open, phone: (config && config.storePhone) || null };

    if (!els.ordering) return;
    els.ordering.innerHTML = '';
    els.ordering.hidden = open;
    if (open) return;

    els.ordering.appendChild(h('span', null, 'In-store purchases only. Adding items to your cart doesn’t reserve them.'));
    if (ASP.ordering.phone) {
      var a = document.createElement('a');
      a.className = 'btn btn--ghost btn--sm';
      a.href = 'tel:' + ASP.ordering.phone.replace(/[^+\d]/g, '');
      a.textContent = 'Call ' + ASP.ordering.phone;
      els.ordering.appendChild(a);
    }
  }

  /* ----------------------------------------------------------- loading */

  function setStatus(kind, headline, detail, onRetry) {
    if (!els.status) return;
    els.status.innerHTML = '';
    els.status.hidden = false;
    els.status.className = 'catalog-status catalog-status--' + kind;
    if (headline) els.status.appendChild(h('b', null, headline));
    if (detail) els.status.appendChild(h('span', null, detail));
    if (onRetry) {
      var btn = h('button', 'btn btn--ghost btn--sm', 'Try Again');
      btn.type = 'button';
      btn.addEventListener('click', onRetry);
      els.status.appendChild(btn);
    }
  }
  function clearStatus() {
    if (!els.status) return;
    els.status.hidden = true;
    /* Drop the state class too: a hidden element still carrying
       --warm or --error is a lie waiting to be read. */
    els.status.className = 'catalog-status';
    els.status.innerHTML = '';
  }

  function skeleton(n) {
    grid.innerHTML = '';
    for (var i = 0; i < n; i++) {
      var card = h('article', 'card card--skeleton');
      card.appendChild(h('div', 'card__media'));
      var body = h('div', 'card__body');
      body.appendChild(h('span', 'skel skel--line'));
      body.appendChild(h('span', 'skel skel--short'));
      card.appendChild(body);
      grid.appendChild(card);
    }
  }

  /* The catalog is rebuilt in the background, not during a request. Right
     after a deploy — or if a rebuild is running for the very first time —
     there may be no snapshot yet, and the API says so with a 503 and a
     suggested wait. That is a "nearly ready", not a failure, so the page
     waits and tries again by itself. */
  var warmAttempts = 0;
  var warmTimer = null;

  function stopWarming() {
    if (warmTimer) { clearTimeout(warmTimer); warmTimer = null; }
  }

  function showWarming(err) {
    var wait = err.retryAfterSeconds || 15;
    warmAttempts++;
    grid.innerHTML = '';
    skeleton(8);
    if (els.count) els.count.textContent = '';

    var keepTrying = warmAttempts <= 10;
    setStatus('warm', 'Loading products',
      err.code === 'CATALOG_UNAVAILABLE'
        ? 'The shop is updating. This usually takes a minute or two.'
        : 'The shop is updating. This usually takes a minute or two.' +
          (keepTrying ? ' This page will refresh automatically.' : ''),
      keepTrying ? null : load);

    if (keepTrying) {
      stopWarming();
      warmTimer = setTimeout(load, wait * 1000);
    }
  }

  /* Square's names carry whatever whitespace somebody typed into the point
     of sale. Trimming here keeps the cards and the A-to-Z sort tidy without
     pretending the catalog says something it does not. */
  function tidy(products) {
    products.forEach(function (p) {
      if (typeof p.name === 'string') p.name = p.name.trim();
      if (typeof p.description === 'string') p.description = p.description.trim();
    });
    return products;
  }

  function adopt(result) {
    state.products = tidy(result.products);
    state.meta = result.meta;
    state.loadedAt = Date.now();
    if (result.meta && result.meta.categories && result.meta.categories.length) {
      state.categories = result.meta.categories;
    }
    /* Counts are recounted from whatever just arrived, never carried over. */
    rebuildTree();
  }

  function staleNote(meta) {
    setStatus('warn', 'Last updated ' + describeAge(meta.ageSeconds),
      ASP.ordering && ASP.ordering.open
        ? 'Prices and availability are confirmed at checkout.'
        : 'Prices and availability are refreshed every few minutes.',
      load);
  }

  function load() {
    stopWarming();
    clearStatus();
    skeleton(8);
    if (els.count) els.count.textContent = 'Loading products…';

    /* Asked for alongside the catalog rather than after it, so the page never
       shows a buyable-looking shop for a moment before admitting it is not.
       A failure here is not fatal: the catalog still draws, and the picker
       treats an unknown state as closed. */
    /* Sourced photographs, if there are any. Cheap, local, and a failure
       just means fewer pictures — so the grid never waits for it. */
    if (ASP.images) {
      ASP.images.load().then(function () { if (state.loaded) render(); });
    }

    ASP.api.configOnce().then(applyConfig, function (err) {
      if (window.console) console.warn('[shop] could not read /config', err && err.message);
      ASP.ordering = { open: false, phone: null };
    });

    ASP.api.catalog(function (progress) {
      /* The product list was rebuilt while we were paging through it, so the
         client starts again from the first page. Clear what we drew rather
         than leaving half of the old catalog on screen beside the new one. */
      if (progress.restarted) {
        state.products = [];
        state.meta = null;
        state.loaded = false;
        skeleton(8);
        if (els.count) els.count.textContent = 'Updating products…';
        return;
      }
      state.products = tidy(progress.products);
      state.meta = progress.meta;
      if (!state.loaded) {
        state.loaded = true;
        state.categories = progress.meta.categories;
        rebuildTree();
        applyDeepLink();
      }
      rebuildTree();
      render();
      if (!progress.done && els.count) {
        els.count.textContent = 'Showing ' + state.products.length + ' of ' + progress.meta.total + ' products…';
      }
    }).then(function (result) {
      warmAttempts = 0;
      adopt(result);
      render();
      if (returning) {
        var savedY = returning.y;
        returning = null;
        Promise.all([document.fonts.ready, ASP.images.load()]).then(function () {
          window.scrollTo({top:savedY, behavior:'instant'});
        });
      }
      if (result.meta.stale) {
        /* Not an error. The product list is rebuilt on a schedule, so it can
           be a little behind. */
        staleNote(result.meta);
      }
    }).catch(function (err) {
      if (err.code === 'CATALOG_WARMING' || err.code === 'CATALOG_UNAVAILABLE') {
        showWarming(err);
        return;
      }
      stopWarming();
      grid.innerHTML = '';
      if (els.count) els.count.textContent = '';
      setStatus('error', 'The shop could not be loaded', err.message, load);
    });
  }

  /* ------------------------------------------- coming back to the tab */

  /* The catalog is rebuilt on a schedule, so a tab left open for an hour is
     showing an hour-old shop. Coming back to it fetches the list again in
     the background: no skeleton, no scroll jump, and the filters, the search
     and the cart are left exactly as they were — the cart lives in
     localStorage and nothing here writes to it. */
  var REVISIT_AFTER_MS = 60000;
  var refreshing = false;

  function refreshQuietly() {
    if (refreshing || !state.loaded) return;
    if (Date.now() - state.loadedAt < REVISIT_AFTER_MS) return;
    /* Not while somebody is choosing a size: replacing the catalog under an
       open picker would move the ground beneath them. */
    if (document.querySelector('.pick:not([hidden])')) return;

    refreshing = true;
    var wasBuild = state.meta && state.meta.buildId;

    ASP.api.catalog(null).then(function (result) {
      refreshing = false;
      var changed = !wasBuild || (result.meta && result.meta.buildId !== wasBuild);
      adopt(result);
      /* Redraw either way — stock moves within a build's lifetime too — but
         only mention it when the shop really is a different list. */
      render();
      if (result.meta.stale) staleNote(result.meta);
      else if (changed) clearStatus();
    }).catch(function (err) {
      refreshing = false;
      /* Whatever is on screen was true a few minutes ago, which beats
         replacing a working shop with an error because a background refresh
         did not land. The next visit tries again. */
      if (window.console) console.warn('[shop] background refresh failed', err && err.message);
    });
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') refreshQuietly();
  });
  /* Coming back with the browser's Back button, where the page is restored
     from cache and visibilitychange never fires. */
  window.addEventListener('pageshow', function (e) { if (e.persisted) refreshQuietly(); });

  /* ------------------------------------------------------- deep links */

  var slug = function (text) {
    return String(text || '').toLowerCase().replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  };

  /* The home page tiles link to shop.html?category=hats. Categories come from
     Square and the shop renames them whenever it likes, so the link is
     matched against the live names rather than a list kept in here. A link
     that matches nothing becomes a search, which is a better answer than
     silently showing all 844 products. */
  var returning = history.state && history.state.shopReturn;
  function applyDeepLink() {
    if (returning) {
      state.group = returning.group;
      state.sub = returning.sub;
      state.q = els.search.value = returning.q;
      state.sort = els.sort.value = returning.sort;
      state.shown = returning.shown;
      return;
    }
    var params;
    try { params = new URLSearchParams(window.location.search); } catch (e) { return; }
    var wanted = params.get('category');
    var query = params.get('q');

    if (wanted) {
      /* A link may name a department, a shelf, or a Square category — all
         three resolve through the same map, so the home page tiles keep
         working if the shop renames a category. */
      var hit = ASP.groups.findBySlug(state.tree, state.categories, wanted);
      if (hit) {
        state.group = hit.group.id;
        state.sub = hit.sub ? hit.sub.id : null;
      } else if (!query) {
        query = wanted.replace(/-/g, ' ');
      }
    }
    if (query) {
      state.q = query;
      if (els.search) els.search.value = query;
    }
  }

  /* ------------------------------------------------------------- filters */

  function describeAge(seconds) {
    if (!seconds && seconds !== 0) return 'recently';
    if (seconds < 120) return 'a moment ago';
    if (seconds < 5400) return Math.round(seconds / 60) + ' minutes ago';
    var hours = Math.round(seconds / 3600);
    if (hours < 36) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
    return Math.round(hours / 24) + ' days ago';
  }

  /* ---------------------------------------------------------- browsing */

  /* Five departments, built from the live catalog by js/catalog-groups.js.
     Every count on screen is counted from the products the API sent. */
  function rebuildTree() {
    state.tree = ASP.groups.build(state.categories, state.products);
  }

  function currentGroup() {
    if (state.group === 'all') return null;
    return state.tree.find(function (g) { return g.id === state.group; }) || null;
  }

  function currentSub() {
    var g = currentGroup();
    if (!g || !state.sub) return null;
    return g.subs.find(function (sub) { return sub.id === state.sub; }) || null;
  }

  function navButton(label, count, selected, onClick) {
    var b = h('button', 'shop-nav__btn');
    b.type = 'button';
    b.setAttribute('aria-pressed', selected ? 'true' : 'false');
    b.appendChild(h('span', null, label));
    if (count != null) b.appendChild(h('span', 'shop-nav__count', String(count)));
    b.addEventListener('click', onClick);
    return b;
  }

  function drawNav() {
    if (!els.groupNav) return;

    els.groupNav.innerHTML = '';
    els.groupNav.appendChild(navButton('All Products', state.products.length, state.group === 'all', function () {
      select('all', null);
    }));
    state.tree.forEach(function (g) {
      if (!g.count) return;   /* a department with nothing in it is not a choice */
      els.groupNav.appendChild(navButton(g.label, g.count, state.group === g.id, function () {
        /* Tapping the department you are already in closes it again. */
        select(state.group === g.id ? 'all' : g.id, null);
      }));
    });

    if (!els.subNav) return;
    var g = currentGroup();
    els.subNav.innerHTML = '';
    els.subNav.hidden = !g;
    if (!g) return;

    els.subNav.appendChild(navButton('All ' + g.label, g.count, !state.sub, function () {
      select(g.id, null);
    }));
    g.subs.forEach(function (sub) {
      if (!sub.count) return;
      els.subNav.appendChild(navButton(sub.label, sub.count, state.sub === sub.id, function () {
        select(g.id, state.sub === sub.id ? null : sub.id);
      }));
    });
  }

  function select(groupId, subId) {
    state.group = groupId;
    state.sub = subId;
    state.shown = 60;
    render();
    /* Changing department scrolls back to the first product rather than
       leaving somebody half way down a list they have not seen. */
    if (grid && grid.getBoundingClientRect().top < 0) {
      grid.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }

  /* A product is shown when it is in the chosen department (and shelf, if
     one is chosen) AND matches the search. The two always apply together. */
  function inSelection(p) {
    if (state.group === 'all') return true;
    var g = currentGroup();
    if (!g) return true;
    var sub = currentSub();
    return sub ? ASP.groups.matches(p, sub, state.tree) : ASP.groups.inGroup(p, g, state.tree);
  }

  function matchesQuery(p) {
    if (!state.q) return true;
    var hay = (p.name + ' ' + p.description + ' ' +
      p.variations.map(function (v) { return (v.name || '') + ' ' + (v.sku || ''); }).join(' ')).toLowerCase();
    return state.q.toLowerCase().split(/\s+/).every(function (t) { return hay.indexOf(t) > -1; });
  }

  function matches(p) { return inSelection(p) && matchesQuery(p); }

  var SORTS = {
    featured: function (a,b) {
      return Number(ASP.images.has(b)) - Number(ASP.images.has(a)) || SORTS['name-asc'](a,b);
    },
    'name-asc': function (a, b) { return a.name.localeCompare(b.name, 'en'); },
    'price-asc': function (a, b) { return a.priceRange.min - b.priceRange.min; },
    'price-desc': function (a, b) { return b.priceRange.max - a.priceRange.max; }
  };

  /* --------------------------------------------------------------- cards */

  function stockLabel(product) {
    var sellable = product.variations.filter(function (v) { return v.sellable; });
    var known = sellable.filter(function (v) { return v.inventory.state === 'IN_STOCK'; });
    if (known.length) return { text: 'In stock', cls: 'in' };
    if (sellable.length) return { text: 'Availability unknown', cls: 'unknown' };
    return { text: 'Out of stock', cls: 'out' };
  }

  function priceLabel(p) {
    if (p.priceRange.min === p.priceRange.max) return money(p.priceRange.min, p.priceRange.currency);
    return money(p.priceRange.min, p.priceRange.currency) + ' – ' + money(p.priceRange.max, p.priceRange.currency);
  }

  function card(p) {
    var el = h('a', 'card card--buyable');
    el.href = 'product.html?id=' + encodeURIComponent(p.id);
    el.setAttribute('aria-label', 'View ' + p.name);
    el.setAttribute('data-product-id', p.id);

    var media = h('div', 'card__media');
    var pic = ASP.images ? ASP.images.forProduct(p) : null;
    if (pic) {
      var img = new Image();
      img.className = 'card__img';
      img.src = pic.src;
      img.alt = pic.alt || p.name;
      img.loading = 'lazy';
      img.decoding = 'async';
      /* A photograph that will not load — Square's or ours — falls back to
         the honest placeholder rather than a broken image icon. */
      img.addEventListener('error', function () {
        img.remove();
        media.classList.add('card__media--empty');
        media.appendChild(placeholder());
        var old = el.querySelector('.card__credit');
        if (old) old.remove();
      });
      media.appendChild(img);
    } else {
      media.classList.add('card__media--empty');
      media.appendChild(placeholder());
    }
    /* In stock is the normal case and goes unsaid. Only an exception to it
       is flagged on the photograph. */
    var stock = stockLabel(p);
    if (stock.cls !== 'in') {
      media.appendChild(h('span', 'stock-pill stock-pill--' + stock.cls, stock.text));
    }
    el.appendChild(media);

    var body = h('div', 'card__body');
    body.appendChild(h('h3', 'card__name', p.name));
    body.appendChild(h('p', 'card__price', priceLabel(p)));
    if (p.hasUnpriceableVariations) {
      body.appendChild(h('p', 'card__note', 'Some options are priced in store.'));
    }
    /* A sourced photograph carries its credit with it, which is the
       condition most open licences are given under. Square's own
       photographs are the shop's and need none. */
    if (pic && pic.credit) {
      body.appendChild(h('p', 'card__credit', 'Photo: ' + pic.credit +
        (pic.license ? ' (' + pic.license + ')' : '')));
    }
    body.appendChild(h('span', 'card__cta', 'View Product'));
    el.appendChild(body);
    return el;
  }

  /* Said plainly: there is no photograph, rather than a stock image standing
     in for one. */
  function placeholder() {
    var box = h('div', 'card__placeholder');
    box.appendChild(h('span', null, 'No photo'));
    return box;
  }

  /* --------------------------------------------------------------- render */

  function render() {
    var list = state.products.filter(matches).sort(SORTS[state.sort] || SORTS['name-asc']);
    var page = list.slice(0, state.shown);

    grid.innerHTML = '';
    var frag = document.createDocumentFragment();
    page.forEach(function (p) { frag.appendChild(card(p)); });
    grid.appendChild(frag);

    if (els.more) {
      els.more.hidden = list.length <= state.shown;
      els.more.textContent = 'Show More (' + (list.length - state.shown) + ' remaining)';
    }
    if (els.noResults) {
      els.noResults.hidden = list.length > 0;
      /* An empty shop is not a failed search. Telling somebody to clear
         filters they never set, when there is genuinely nothing in stock,
         just sends them round in a circle. */
      var emptyShop = state.products.length === 0;
      if (els.noResultsTitle) {
        els.noResultsTitle.textContent = emptyShop
          ? 'Nothing is available online right now'
          : 'No products found';
      }
      if (els.noResultsBody) {
        els.noResultsBody.textContent = emptyShop
          ? 'Check back soon, or call the store.'
          : 'Try a different search or category.';
      }
    }
    if (els.count && state.loaded) {
      var sub = currentSub(), group = currentGroup();
      var where = sub ? sub.label : (group ? group.label : null);
      els.count.innerHTML = list.length
        ? 'Showing <b>' + page.length + '</b> of ' + list.length +
          (where ? ' in ' + escapeText(where) : ' products')
        : 'No products found';
    }

    drawNav();

    if (els.activeFilters) {
      els.activeFilters.innerHTML = '';
      var g = currentGroup();
      var sub = currentSub();
      if (g) {
        els.activeFilters.appendChild(pill(sub ? g.label + ' · ' + sub.label : g.label, function () {
          select('all', null);
        }));
      }
      if (state.q) {
        els.activeFilters.appendChild(pill('\u201C' + state.q + '\u201D', function () {
          state.q = ''; if (els.search) els.search.value = ''; render();
        }));
      }
    }
    var pristine = state.group === 'all' && !state.q;
    Array.prototype.forEach.call(els.clearButtons, function (b) {
      b.hidden = pristine || state.products.length === 0;
    });
    if (els.searchClear) els.searchClear.classList.toggle('is-visible', !!state.q);
  }

  /* The only place this file writes HTML with a value in it. */
  function escapeText(text) {
    return String(text).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function pill(label, onRemove) {
    var el = h('span', 'pill');
    el.appendChild(h('span', null, label));
    var b = h('button');
    b.type = 'button';
    b.setAttribute('aria-label', 'Remove filter: ' + label);
    b.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M1 1l10 10M11 1L1 11" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>';
    b.addEventListener('click', onRemove);
    el.appendChild(b);
    return el;
  }

  // Save this history entry only. Shared product URLs never carry shop state.
  grid.addEventListener('click', function (e) {
    if (!e.target.closest('[data-product-id]') || e.ctrlKey || e.metaKey || e.shiftKey) return;
    history.replaceState({shopReturn: {group:state.group, sub:state.sub, q:state.q,
      shown:state.shown, sort:state.sort, y:window.scrollY}}, '');
  });

  /* -------------------------------------------------------------- wiring */

  if (els.search) {
    var t;
    els.search.addEventListener('input', function () {
      clearTimeout(t);
      t = setTimeout(function () { state.q = els.search.value.trim(); state.shown = 60; render(); }, 180);
    });
  }
  if (els.searchClear) {
    els.searchClear.addEventListener('click', function () {
      state.q = ''; if (els.search) { els.search.value = ''; els.search.focus(); } render();
    });
  }
  if (els.sort) {
    els.sort.addEventListener('change', function () { state.sort = els.sort.value; render(); });
  }
  if (els.more) {
    els.more.addEventListener('click', function () { state.shown += 60; render(); });
  }
  Array.prototype.forEach.call(els.clearButtons, function (b) {
    b.addEventListener('click', function () {
      state.q = '';
      if (els.search) els.search.value = '';
      select('all', null);
    });
  });

  ASP.shop = { reload: load, state: state };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load);
  else load();
})();
