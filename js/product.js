/* Full product page. Square IDs keep links stable when names change. */
(function () {
  'use strict';

  var ASP = window.ASP || (window.ASP = {});
  var money = ASP.money;

  var panel, product, selection, quantity;

  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function mount() {
    panel = document.getElementById('product');
    panel.innerHTML =
      '<div class="pick__panel">' +
        '<div class="pick__media" data-pick-media></div>' +
        '<div class="pick__body">' +
          '<h1 id="pick-title" data-pick-name></h1>' +
          '<p class="pick__price" data-pick-price></p>' +
          '<p class="pick__desc" data-pick-desc></p>' +
          '<div data-pick-options></div>' +
          '<p class="pick__stock" data-pick-stock aria-live="polite"></p>' +
          '<div class="pick__qty">' +
            '<span id="pick-qty-label">Quantity</span>' +
            '<div class="qty" role="group" aria-labelledby="pick-qty-label">' +
              '<button type="button" data-qty-down aria-label="One fewer">−</button>' +
              '<output data-qty-value>1</output>' +
              '<button type="button" data-qty-up aria-label="One more">+</button>' +
            '</div>' +
          '</div>' +
          '<div class="pick__actions">' +
            '<button class="btn btn--gold" type="button" data-pick-add>Add to Cart</button>' +
            '<button class="btn btn--ghost" type="button" data-pick-buy>Buy Now</button>' +
          '</div>' +
          '<p class="pick__msg" data-pick-msg role="status"></p>' +
          '<p class="pick__fine" data-pick-fine></p>' +
        '</div>' +
      '</div>';
    panel.querySelector('[data-qty-down]').addEventListener('click', function () { bump(-1); });
    panel.querySelector('[data-qty-up]').addEventListener('click', function () { bump(1); });
    panel.querySelector('[data-pick-add]').addEventListener('click', function () { commit('add'); });
    panel.querySelector('[data-pick-buy]').addEventListener('click', function () { commit('buy'); });
  }

  /* ------------------------------------------------------- combinations */

  function valueOf(variation, optionId) {
    for (var i = 0; i < variation.options.length; i++) {
      if (variation.options[i].optionId === optionId) return variation.options[i].valueId;
    }
    return null;
  }

  /* Variations that agree with every axis except the one being asked about. */
  function candidates(exceptOptionId) {
    return product.variations.filter(function (v) {
      return product.optionAxes.every(function (axis) {
        if (axis.optionId === exceptOptionId) return true;
        var chosen = selection[axis.optionId];
        if (!chosen) return true;
        return valueOf(v, axis.optionId) === chosen;
      });
    });
  }

  function currentVariation() {
    if (!product.optionAxes.length) {
      return product.variations.find(function (v) { return v.id === selection.__single; }) || null;
    }
    var all = product.optionAxes.every(function (a) { return selection[a.optionId]; });
    if (!all) return null;
    return product.variations.find(function (v) {
      return product.optionAxes.every(function (a) { return valueOf(v, a.optionId) === selection[a.optionId]; });
    }) || null;
  }

  /* --------------------------------------------------------------- draw */

  function drawOptions() {
    var box = panel.querySelector('[data-pick-options]');
    box.innerHTML = '';

    if (!product.optionAxes.length) {
      /* No Square item options on this item: one plain list of variations. */
      if (product.variations.length === 1) {
        selection.__single = product.variations[0].id;
        return;
      }
      var group = h('div', 'pick__axis');
      group.appendChild(h('span', 'pick__axis-name', 'Option'));
      var row = h('div', 'pick__values');
      product.variations.forEach(function (v) {
        row.appendChild(valueButton(v.name || 'Option', v.id, v.sellable, labelFor(v), function () {
          selection.__single = v.id; draw();
        }, selection.__single === v.id));
      });
      group.appendChild(row);
      box.appendChild(group);
      return;
    }

    product.optionAxes.forEach(function (axis) {
      var group = h('div', 'pick__axis');
      group.appendChild(h('span', 'pick__axis-name', axis.name));
      var row = h('div', 'pick__values');
      var pool = candidates(axis.optionId);

      axis.values.forEach(function (value) {
        var forThisValue = pool.filter(function (v) { return valueOf(v, axis.optionId) === value.valueId; });
        var sellable = forThisValue.some(function (v) { return v.sellable; });
        var exists = forThisValue.length > 0;
        var note = !exists ? 'not available'
          : !sellable ? 'sold out'
          : null;
        row.appendChild(valueButton(
          value.name, value.valueId, exists && sellable, note,
          function () { selection[axis.optionId] = value.valueId; draw(); },
          selection[axis.optionId] === value.valueId
        ));
      });
      group.appendChild(row);
      box.appendChild(group);
    });
  }

  function labelFor(v) {
    if (!v.sellable) {
      return v.unsellableReason === 'VARIABLE_PRICE' ? 'priced in store' : 'sold out';
    }
    return null;
  }

  function valueButton(label, id, enabled, note, onClick, selected) {
    var b = h('button', 'pick__value' + (selected ? ' is-selected' : '') + (enabled ? '' : ' is-unavailable'));
    b.type = 'button';
    b.disabled = !enabled;
    b.setAttribute('aria-pressed', selected ? 'true' : 'false');
    b.appendChild(h('span', null, label));
    if (note) {
      b.appendChild(h('small', null, note));
      b.setAttribute('aria-label', label + ', ' + note);
    }
    if (enabled) b.addEventListener('click', onClick);
    return b;
  }

  function maxQuantity(v) {
    if (!v) return 1;
    var cap = ASP.cart.MAX_QTY;
    if (v.inventory.state === 'IN_STOCK' && v.inventory.quantity != null) {
      return Math.max(1, Math.min(v.inventory.quantity, cap));
    }
    return cap;
  }

  function bump(by) {
    var v = currentVariation();
    quantity = Math.max(1, Math.min(quantity + by, maxQuantity(v)));
    draw();
  }

  /* What the shop can do right now, as the API reported it on page load.
     An unknown answer is treated as closed: offering a checkout that cannot
     finish is worse than not offering one. */
  function ordering() {
    var o = ASP.ordering;
    return { open: !!(o && o.open), phone: (o && o.phone) || null };
  }

  /* "Buy Now" goes straight to a checkout, so it only exists when a checkout
     exists. "Add to Cart" stays either way: with ordering closed the cart is
     a list to bring into the store, which the fine print says plainly. */
  function drawOrdering() {
    var o = ordering();
    var buy = panel.querySelector('[data-pick-buy]');
    var fine = panel.querySelector('[data-pick-fine]');
    buy.hidden = !o.open;
    fine.textContent = o.open
      ? 'Tax and shipping are calculated at checkout.'
      : 'Online ordering is not available yet. Your cart is saved as a list, and items ' +
        'are not held until you buy them in store.';
  }

  function drawMedia() {
    var media = panel.querySelector('[data-pick-media]');
    var v = currentVariation();
    var pics = ASP.images.photos(product,v);
    var key = JSON.stringify([product.id,pics.map(function (pic) { return pic.src; })]);
    if (media.dataset.shows === key) return;
    media.dataset.shows = key;
    media.replaceChildren();
    if (!pics.length) { media.appendChild(noPhoto()); return; }
    var stage = h('div','gallery-stage');
    var strip = h('div','gallery-strip');
    var status = h('span','gallery-status');
    status.setAttribute('aria-live','polite');
    media.appendChild(stage);
    var index = 0;
    function show(i) {
      index = (i + pics.length) % pics.length;
      var pic = pics[index];
      var img = new Image();
      img.alt = pic.alt;
      img.onerror = function () {
        if (stage.contains(img)) stage.replaceChildren(noPhoto());
      };
      img.src = pic.src;
      stage.replaceChildren(img);
      status.textContent = (index+1) + ' / ' + pics.length;
      Array.from(strip.children).forEach(function (button,j) {
        button.setAttribute('aria-pressed',String(j === index));
      });
    }
    if (pics.length > 1) {
      pics.forEach(function (pic,i) {
        var button = h('button','gallery-thumb');
        button.type = 'button';
        button.setAttribute('aria-label','Photo '+(i+1)+': '+pic.alt);
        var thumb = new Image();
        thumb.alt = '';
        thumb.src = pic.src;
        button.appendChild(thumb);
        button.onclick = function () { show(i); };
        button.onkeydown = function (e) {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          show(index + (e.key === 'ArrowLeft' ? -1 : 1));
          strip.children[index].focus();
        };
        strip.appendChild(button);
      });
      media.append(strip,status);
      var start;
      stage.ontouchstart = function (e) { start = e.touches.length === 1 ? e.touches[0] : null; };
      stage.ontouchend = function (e) {
        if (!start) return;
        var end = e.changedTouches[0], dx = end.clientX - start.clientX;
        if (Math.abs(dx)>40 && Math.abs(dx)>Math.abs(end.clientY-start.clientY)) show(index+(dx<0?1:-1));
        start = null;
      };
    }
    show(0);
    if (pics[0].credit) media.appendChild(h('p','pick__credit','Photo: '+pics[0].credit+(pics[0].license?' ('+pics[0].license+')':'')));
  }

  function draw() {
    drawOrdering();
    drawOptions();
    drawMedia();
    var v = currentVariation();
    var add = panel.querySelector('[data-pick-add]');
    var buy = panel.querySelector('[data-pick-buy]');
    var stock = panel.querySelector('[data-pick-stock]');
    var price = panel.querySelector('[data-pick-price]');

    if (v && v.sellable) {
      quantity = Math.min(quantity, maxQuantity(v));
      price.textContent = money(v.price.amount, v.price.currency);
      if (v.inventory.state === 'IN_STOCK') {
        stock.textContent = v.inventory.quantity != null && v.inventory.quantity <= 5
          ? 'In stock: ' + v.inventory.quantity + ' left'
          : 'In stock';
        stock.className = 'pick__stock pick__stock--in';
      } else {
        /* Square is not counting this one. Said as it is. */
        stock.textContent = 'Availability to be confirmed';
        stock.className = 'pick__stock pick__stock--unknown';
      }
      add.disabled = false; buy.disabled = false;
    } else {
      price.textContent = v ? '' : priceRange();
      stock.textContent = v ? 'This combination is not available.' : 'Select an option to see the price.';
      stock.className = 'pick__stock' + (v ? ' pick__stock--out' : '');
      add.disabled = true; buy.disabled = true;
    }

    panel.querySelector('[data-qty-value]').textContent = String(quantity);
    panel.querySelector('[data-qty-down]').disabled = quantity <= 1;
    panel.querySelector('[data-qty-up]').disabled = quantity >= maxQuantity(v);
  }

  function priceRange() {
    var r = product.priceRange;
    return r.min === r.max ? money(r.min, r.currency)
      : money(r.min, r.currency) + ' – ' + money(r.max, r.currency);
  }

  /* -------------------------------------------------------------- actions */

  function message(text, kind) {
    var el = panel.querySelector('[data-pick-msg]');
    el.textContent = text || '';
    el.className = 'pick__msg' + (kind ? ' pick__msg--' + kind : '');
  }

  function commit(mode) {
    var v = currentVariation();
    if (!v || !v.sellable) return;
    /* Belt and braces: the button is hidden, and this refuses anyway. */
    if (mode === 'buy' && !ordering().open) return;

    var add = panel.querySelector('[data-pick-add]');
    var buy = panel.querySelector('[data-pick-buy]');
    add.disabled = true; buy.disabled = true;

    if (mode === 'buy') {
      /* Buy now does not touch the saved cart. */
      ASP.cart.setBuyNow(v.id, quantity);
      ASP.cart.newAttempt();
      window.location.href = 'cart.html?buynow=1';
      return;
    }

    var result = ASP.cart.add(v.id, quantity);
    if (!result.ok) {
      message('Your cart is full. Remove an item to add more.', 'error');
      add.disabled = false; buy.disabled = false;
      return;
    }
    message('Added to cart. ' + result.quantity + ' in your cart.', 'ok');
    add.disabled = false; buy.disabled = false;
  }

  /* ---------------------------------------------------------- open/close */

  function open(p) {
    mount();
    product = p;
    selection = {};
    quantity = 1;


    /* Start on the first combination that can actually be bought, so the
       common case is one tap. */
    var firstSellable = ASP.images.initial(p);
    if (firstSellable) {
      if (p.optionAxes.length) {
        p.optionAxes.forEach(function (axis) {
          selection[axis.optionId] = valueOf(firstSellable, axis.optionId);
        });
      } else {
        selection.__single = firstSellable.id;
      }
    }

    panel.querySelector('[data-pick-name]').textContent = p.name;
    var desc = panel.querySelector('[data-pick-desc]');
    desc.textContent = p.description || '';
    desc.hidden = !p.description;

    drawMedia();

    message('');
    draw();
    panel.hidden = false;
  }

  function noPhoto() {
    var box = h('div', 'pick__placeholder');
    box.appendChild(h('span', null, 'No photo'));
    return box;
  }


  var id = new URLSearchParams(location.search).get('id');
  var status = document.getElementById('load-item');
  var back = document.getElementById('return-shop');
  var label = document.getElementById('item-name');
  if (document.referrer && new URL(document.referrer).origin === location.origin &&
      new URL(document.referrer).pathname === new URL(back.href).pathname && history.length > 1) {
    back.onclick = function (e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      history.back();
    };
  }
  function unavailable() {
    status.textContent = 'This item is no longer listed. Browse the shop for current availability.';
    label.textContent = 'Item unavailable';
  }
  if (!id) { unavailable(); return; }
  ASP.api.configOnce().then(function (config) {
    var f = config.fulfillment || {};
    ASP.ordering = {open:!!(f.pickup?.available || f.shipping?.available)};
    if (product) drawOrdering();
  }).catch(function () { ASP.ordering = {open:false}; });

  // Render on the first matching catalog page, including for later pages.
  ASP.images.load().then(function () {
    return ASP.api.catalog(function (page) {
      if (page.restarted) {
        product = null;
        document.getElementById('product').hidden = true;
        status.hidden = false;
        return;
      }
      if (product) return;
      var item = page.products.find(function (p) { return p.id === id; });
      if (!item) { if (page.done) unavailable(); return; }
      item.name = item.name.trim();
      document.title = item.name + ' | All Star Players';
      label.textContent = item.name;
      open(item);
      status.hidden = true;
    });
  }).catch(function () {
    if (status.hidden) return;
    status.textContent = 'We couldn’t load this product.';
    document.getElementById('try-item').hidden = false;
  });
})();
