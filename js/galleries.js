/* Local review data is separate from licensed images in manifest.json. */
(function (ASP) {
  'use strict';
  var data = window.ASPPreview || { byId: {}, groups: {} };
  var original = ASP.images.forProduct;
  function local(id) {
    return data.groups[data.byId[id]] || [];
  }
  function photos(p, v) {
    if (!v) return [];
    var rows = local(v.id).map(function (entry) {
      return { src: entry[0], alt: [p.name, entry[1], entry[2]].join(' · ') };
    });
    var square = (v.imageUrls || []).map(function (url) {
      return { src: url, alt: p.name + ' ' + v.name };
    });
    if (rows.length || square.length) return square.concat(rows);
    // A missing color must never inherit a different sourced gallery.
    if (p.variations.some(function (x) { return local(x.id).length; })) return [];
    var fallback = original(p,v);
    return fallback ? [fallback] : [];
  }
  function initial(p) {
    var active = p.variations.filter(function (v) { return v.sellable; });
    return active.find(function (v) { return v.imageUrls && v.imageUrls.length || local(v.id).length; }) || active[0];
  }
  ASP.images.initial = initial;
  ASP.images.photos = photos;
  ASP.images.local = local;
  ASP.images.forProduct = function (p,v) {
    if (!p) return null;
    var chosen = v || initial(p);
    return chosen ? photos(p,chosen)[0] || null : original(p);
  };
  ASP.images.has = function (p) { return !!ASP.images.forProduct(p); };
})(window.ASP);
