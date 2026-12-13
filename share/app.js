// SplitRide live ride viewer. Opens from a link like https://…/#<token>.
// Reads the ride through one public function, live_view(token), which only
// returns a location while the rider's ride is active. Optional meet-up:
// the viewer may share their own location (live_viewer_ping) while it lasts.
(function () {
  'use strict';
  var cfg = window.SPLITRIDE_LIVE || {};
  var token = (location.hash || '').replace(/^#/, '').trim();
  var $ = function (id) { return document.getElementById(id); };
  var map, line, bikeMarker, destMarker, viewerMarker, follow = true, fitted = false;
  var last = null, me = null, watchId = null, pingTimer = null, pollTimer = null, ended = false;
  var shown = null, angle = null;

  function rpc(fn, args) {
    return fetch(cfg.url + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }

  function hav(a, b) {
    var R = 6371008.8, r = Math.PI / 180;
    var dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function clock(t) { return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
  function dur(ms) { var m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; }
  function km(m) { return m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(1) + ' km'; }
  function show(id) { ['live', 'ended', 'idle', 'gone'].forEach(function (x) { $(x).hidden = x !== id; }); }
  function status(text, on) { $('statusText').textContent = text; $('status').classList.toggle('on', !!on); }

  function initMap() {
    map = L.map('map', { zoomControl: false, attributionControl: true }).setView([22.5, 78.9], 5);
    // OpenStreetMap needs to know which site asks for tiles (only the site name is sent, never the link).
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors', referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(map);
    line = L.polyline([], { color: '#1F7A4D', weight: 5, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }).addTo(map);
    headLine = L.polyline([], { color: '#1F7A4D', weight: 5, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }).addTo(map);
    map.on('dragstart', function () { follow = false; $('follow').hidden = false; });
    $('follow').hidden = true;
    $('follow').onclick = function () { follow = true; $('follow').hidden = true; if (last) map.panTo(last); };
  }

  function icon(cls, w, h, ay) { return L.divIcon({ className: '', html: '<div class="' + cls + '"></div>', iconSize: [w, h], iconAnchor: [w / 2, ay == null ? h / 2 : ay] }); }

  // ---- Smooth playback (like a food-delivery map). The phone sends fixes in
  // small batches every few seconds, so drawing each batch as it arrives makes
  // the bike stop and jump. Instead the page plays the route back a few seconds
  // behind real time, moving along the actual GPS points at the rider's pace,
  // and speeds up or slows down a little to stay that far behind.
  var track = [], trackKey = null, playT = null, lags = [], raf = 0, prevFrame = 0, shownIdx = -1, headLine = null, lastFace = 0, lastStats = 0;
  var BEHIND_MARGIN = 1500, MAX_TRACK = 1500;

  function resetTrack() { track = []; playT = null; lags = []; shownIdx = -1; cancelAnimationFrame(raf); raf = 0; if (headLine) headLine.setLatLngs([]); }

  function addPoints(pts, key) {
    if (key !== trackKey) { resetTrack(); trackKey = key; }
    var newest = track.length ? track[track.length - 1][3] : -Infinity, added = false;
    pts.forEach(function (p) { if (p[3] > newest) { track.push(p); newest = p[3]; added = true; } });
    if (track.length > MAX_TRACK) { var cut = track.length - MAX_TRACK; track.splice(0, cut); shownIdx = Math.max(-1, shownIdx - cut); }
    if (track.length) { lags.push(Date.now() - track[track.length - 1][3]); if (lags.length > 8) lags.shift(); }
    if (added && !raf) { prevFrame = performance.now(); raf = requestAnimationFrame(frame); }
  }

  // How far behind to play: the longest recent wait for fresh fixes (it covers
  // the phone's upload rhythm and any clock difference) plus a small margin.
  function targetT() { return Date.now() - (Math.max.apply(null, lags.length ? lags : [0]) + BEHIND_MARGIN); }

  function posAt(t) {
    var n = track.length;
    if (t <= track[0][3]) return { i: 0, p: [track[0][0], track[0][1]] };
    if (t >= track[n - 1][3]) return { i: n - 1, p: [track[n - 1][0], track[n - 1][1]] };
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (track[mid][3] <= t) lo = mid; else hi = mid; }
    var a = track[lo], b = track[hi], span = b[3] - a[3];
    // A long hole in the data (tunnel, no signal): no fake straight-line drive across it.
    if (span > 30000) return { i: lo, p: [a[0], a[1]] };
    var u = (t - a[3]) / span;
    return { i: lo, p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u] };
  }

  function frame(now) {
    raf = 0;
    if (!track.length || shown !== 'live' || !bikeMarker) return;
    var dt = Math.min(250, now - prevFrame); prevFrame = now;
    var goal = targetT(), newest = track[track.length - 1][3];
    if (playT === null || goal - playT > 60000) playT = Math.max(track[0][3], Math.min(goal, newest));
    var rate = Math.max(0.6, Math.min(2.5, 1 + (goal - playT) / 8000));
    playT = Math.min(newest, playT + dt * rate);
    var at = posAt(playT);
    if (at.i !== shownIdx) { shownIdx = at.i; line.setLatLngs(track.slice(0, at.i + 1).map(function (q) { return [q[0], q[1]]; })); }
    headLine.setLatLngs([[track[at.i][0], track[at.i][1]], at.p]);
    bikeMarker.setLatLng(at.p);
    last = at.p;
    if (follow && fitted) map.panTo(at.p, { animate: false });
    if (now - lastFace > 400) { lastFace = now; face(track.slice(Math.max(0, at.i - 40), at.i + 1).concat([[at.p[0], at.p[1], 0, playT]])); }
    if (now - lastStats > 500) { lastStats = now; showStats(at.i); }
    raf = requestAnimationFrame(frame);
  }

  function showStats(i) {
    var p = track[i], recent = [];
    for (var k = i; k >= 0 && p[3] - track[k][3] <= 60000; k--) recent.unshift(track[k]);
    var meters = 0;
    for (var j = 1; j < recent.length; j++) meters += hav(recent[j - 1], recent[j]);
    var avg = recent.length > 1 ? meters / ((recent[recent.length - 1][3] - recent[0][3]) / 1000) * 3.6 : 0;
    var fresh = Date.now() - track[track.length - 1][3] < 30000;
    var sp = p[2] * 3.6;
    $('speed').innerHTML = Math.round(fresh ? (sp > 0.5 ? sp : avg) : 0) + '<small>km/h</small>';
  }

  // Face along the road: the direction over the last ~30 m, on screen. A side-view
  // bike would be upside down going left, so it flips instead and tilts the other way.
  function face(pts) {
    var el = bikeMarker && bikeMarker.getElement() && bikeMarker.getElement().firstChild;
    if (!el || pts.length < 2) return;
    var end = pts[pts.length - 1], k = pts.length - 2;
    while (k > 0 && hav(pts[k], end) < 30) k--;
    if (hav(pts[k], end) < 8) return; // standing still: keep the last heading
    var a = map.latLngToLayerPoint([pts[k][0], pts[k][1]]), b = map.latLngToLayerPoint([end[0], end[1]]);
    var deg = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
    var flip = Math.abs(deg) > 90, tilt = flip ? deg - 180 * (deg > 0 ? 1 : -1) : deg;
    if (angle !== null) { while (tilt - angle > 180) tilt -= 360; while (tilt - angle < -180) tilt += 360; }
    angle = tilt;
    el.style.transform = 'rotate(' + tilt.toFixed(1) + 'deg)' + (flip ? ' scaleX(-1)' : '');
  }

  function render(v) {
    shown = v.status;
    if (v.status === 'gone') { stopMeet(); show('gone'); status('Not available', false); return; }
    if (v.status === 'idle') {
      stopMeet();
      show('idle');
      var who = v.name || 'The rider';
      status(v.paused ? 'Paused' : 'Not riding', false);
      $('idleKicker').textContent = 'Live link from ' + who;
      $('idleTitle').textContent = v.paused ? who + ' paused sharing' : who + ' isn\u2019t riding right now';
      $('idleNote').textContent = v.paused ? 'Nothing is shared while it\u2019s paused.' : 'Keep this page. It shows the ride live, on its own, as soon as the next ride starts.';
      var lastEl = $('idleLast');
      if (v.last) {
        lastEl.hidden = false;
        lastEl.innerHTML = v.last.reached ? '<b>\u2713 Reached ' + esc(v.last.reached) + '</b> at ' + clock(v.last.ended_at) : 'Last ride ended at <b>' + clock(v.last.ended_at) + '</b>';
      } else lastEl.hidden = true;
      $('idleTip').hidden = !/iPhone|iPad/.test(navigator.userAgent) || navigator.standalone;
      document.title = who + ' · SplitRide';
      if (bikeMarker) { map.removeLayer(bikeMarker); bikeMarker = null; }
      if (destMarker) { map.removeLayer(destMarker); destMarker = null; }
      line.setLatLngs([]);
      resetTrack(); trackKey = null;
      fitted = false; ended = false; angle = null;
      return;
    }
    if (v.status === 'ended') {
      ended = true;
      stopMeet();
      show('ended');
      status('Ride ended', false);
      var name = v.name || 'The rider';
      if (v.reached) {
        $('endIcon').textContent = '✓';
        $('endTitle').textContent = name + ' reached ' + v.reached;
        $('endNote').textContent = 'At ' + clock(v.reached_at || v.ended_at) + '. Live location has stopped.';
        document.title = '✓ Reached ' + v.reached + ' · SplitRide';
      } else {
        $('endIcon').textContent = '■';
        $('endTitle').textContent = name + '’s ride ended';
        $('endNote').textContent = (v.ended_at ? 'At ' + clock(v.ended_at) + '. ' : '') + 'Live location has stopped.';
      }
      if (bikeMarker) { map.removeLayer(bikeMarker); bikeMarker = null; }
      line.setLatLngs([]);
      resetTrack(); trackKey = null;
      return;
    }

    show('live');
    var pts = (v.points || []).map(function (p) { return [p[0], p[1], p[2], p[3]]; });
    var name = v.name || 'Rider';
    $('kicker').textContent = (v.bike ? v.bike + ' · ' : '') + 'Live';
    $('headline').textContent = name + ' is riding' + (v.dest && v.dest.name ? ' to ' + v.dest.name : '');

    if (pts.length) {
      var p = pts[pts.length - 1];
      var age = Date.now() - p[3];
      status(age < 90000 ? 'Live · updated ' + Math.max(1, Math.round(age / 1000)) + ' s ago' : 'Last seen ' + clock(p[3]), age < 90000);
      var firstFix = !bikeMarker;
      if (firstFix) bikeMarker = L.marker([pts[0][0], pts[0][1]], { icon: icon('bike', 54, 36, 33), interactive: false, zIndexOffset: 1000 }).addTo(map);
      addPoints(pts, v.started_at || 'ride');
      if (firstFix) { last = [p[0], p[1]]; line.setLatLngs(pts.map(function (q) { return [q[0], q[1]]; })); }
      document.title = '● ' + name + ' is riding · SplitRide';
      var total = 0;
      for (var j = 1; j < pts.length; j++) total += hav(pts[j - 1], pts[j]);
      $('dist').textContent = km(total);
      if (!fitted) { fitted = true; map.setView(last, 15); }
      if (age >= 30000) $('speed').innerHTML = '0<small>km/h</small>';
    } else {
      status('Waiting for GPS', false);
    }
    $('elapsed').textContent = v.started_at ? dur(Date.now() - Date.parse(v.started_at)) : '—';

    if (v.dest && v.dest.lat != null) {
      var d = [v.dest.lat, v.dest.lng];
      if (!destMarker) destMarker = L.marker(d, { icon: icon('pin dest', 18, 18), interactive: false }).addTo(map).bindTooltip(v.dest.name || 'Destination', { permanent: true, direction: 'top', offset: [0, -10] });
    }
    if (me) {
      if (!viewerMarker) viewerMarker = L.marker(me, { icon: icon('pin viewer', 18, 18), interactive: false }).addTo(map);
      else viewerMarker.setLatLng(me);
    }

    // How long until they get there / reach you.
    var target = me || (v.dest && v.dest.lat != null ? [v.dest.lat, v.dest.lng] : null);
    if (last && target) {
      var gap = hav(last, target);
      var speedKmh = Math.max(18, avgSince(track.length ? track : pts, 5 * 60000));
      var mins = Math.max(1, Math.round((gap * 1.3) / 1000 / speedKmh * 60));
      $('eta').hidden = false;
      $('eta').innerHTML = me
        ? (gap < 150 ? '<b>' + esc(name) + ' is right here</b>' : esc(name) + ' is <b>' + km(gap) + '</b> from you · about <b>' + mins + ' min</b>')
        : (gap < 250 ? 'Almost at <b>' + esc(v.dest.name || 'the destination') + '</b>' : '<b>' + km(gap) + '</b> to ' + esc(v.dest.name || 'the destination') + ' · about <b>' + mins + ' min</b> (arrives ~' + clock(Date.now() + mins * 60000) + ')');
    } else {
      $('eta').hidden = true;
    }
  }

  function avgSince(pts, ms) {
    if (pts.length < 2) return 0;
    var end = pts[pts.length - 1][3], m = 0, first = null;
    for (var i = 1; i < pts.length; i++) {
      if (end - pts[i][3] > ms) continue;
      if (first === null) first = pts[i - 1][3];
      m += hav(pts[i - 1], pts[i]);
    }
    return first === null ? 0 : m / ((end - first) / 1000) * 3.6;
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // Live: every 3 s. A saved link waiting for the next ride: every 10 s. Finished: every minute.
  function poll() {
    clearTimeout(pollTimer);
    rpc('live_view', { p_token: token }).then(function (v) {
      render(v);
      pollTimer = setTimeout(poll, v.status === 'live' ? 3000 : v.status === 'idle' ? 10000 : 60000);
    }).catch(function () { status('Reconnecting…', false); pollTimer = setTimeout(poll, 8000); });
  }

  // ---- meet-up: share where I am, only while the ride is live
  function ping() {
    if (!me || ended) return;
    rpc('live_viewer_ping', { p_token: token, p_lat: me[0], p_lng: me[1], p_name: ($('name').value || '').trim() || null }).catch(function () {});
  }
  function startMeet() {
    if (!navigator.geolocation) { $('meetNote').textContent = 'This browser can’t share location.'; return; }
    $('nameRow').hidden = false;
    $('meetBtn').textContent = 'Getting your location…';
    watchId = navigator.geolocation.watchPosition(function (pos) {
      var first = !me;
      me = [pos.coords.latitude, pos.coords.longitude];
      $('meetBtn').textContent = 'Stop sharing my location';
      $('meetBtn').classList.add('on');
      $('meetNote').textContent = 'Sharing while this ride is live. It’s deleted when the ride ends.';
      if (first) { ping(); if (last) map.fitBounds([last, me], { padding: [60, 60] }); }
    }, function (err) {
      stopMeet();
      $('meetNote').textContent = err.code === 1 ? 'Location is blocked for this site. Allow it in Settings → Safari → Location, then try again.' : 'Couldn’t get your location. Try again outside or with Wi-Fi on.';
    }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 });
    pingTimer = setInterval(ping, 15000);
  }
  function stopMeet() {
    if (watchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    clearInterval(pingTimer);
    if (me && !ended) rpc('live_viewer_ping', { p_token: token, p_lat: null, p_lng: null }).catch(function () {});
    me = null;
    if (viewerMarker) { map.removeLayer(viewerMarker); viewerMarker = null; }
    $('meetBtn').textContent = 'Share my location to meet';
    $('meetBtn').classList.remove('on');
  }

  initMap();
  if (!cfg.url || !cfg.key || token.length !== 64) { show('gone'); status('Not available', false); return; }
  $('meetBtn').onclick = function () { if (watchId !== null) stopMeet(); else startMeet(); };
  $('name').addEventListener('change', ping);
  poll();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) poll(); });
  map.on('zoomend', function () { if (shown === 'live') poll(); });
})();
