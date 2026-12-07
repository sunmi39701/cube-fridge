/* 이유식 냉장고 — 실시간 배지 · 웹 푸시
 * ------------------------------------------------------------------
 * - iOS 16.4+ 홈 화면 앱에서 알림 허용 → 구독 정보를 Supabase
 *   `cube_push_subscriptions` 에 저장합니다.
 * - 앱을 열 때마다 품절 + 14일 경과 큐브 수를 세어 상단 배너의 빨간
 *   숫자와 홈 화면 아이콘 배지(navigator.setAppBadge)를 맞춥니다.
 * - 비공개 VAPID 키는 여기 없습니다(서버·비서 쪽 cube-push/notify.py 에만).
 * 개인정보는 저장하지 않습니다. 큐브 이름·개수만 다룹니다.
 */
(function () {
  'use strict';

  var SB_URL = 'https://zmxbmyapzquqqnquoypk.supabase.co';
  var SB_KEY = 'sb_publishable_wN82hV7R8YlYukhieM42XQ_gfwHWV05';
  var SUBS_URL = SB_URL + '/rest/v1/cube_push_subscriptions';
  var VAPID_PUBLIC = 'BCAEHF4SqJcVFKWOcROq2pm81xePs-TfOJAayFQWr_1V6CZYiWSxRClp-4HTnZ7EQdaYMltxKuqhH51JFIG1w9I';

  var STORE_KEY = 'cube-fridge-v2';        /* 앱이 쓰는 로컬 캐시(읽기 전용) */
  var LS_ENDPOINT = 'cube-fridge-push-endpoint';
  var LS_BADGE = 'cube-fridge-badge-last';
  var WARN_DAYS = 14;

  var state = {
    supported: false,
    standalone: false,
    perm: 'default',
    subscribed: false,
    count: 0,
    out: [],
    old: [],
    busy: false
  };

  /* ---------- helpers ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function daysSince(s) {
    var p = String(s || '').split('-');
    if (p.length !== 3) return 0;
    var a = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    var b = new Date();
    b.setHours(0, 0, 0, 0);
    a.setHours(0, 0, 0, 0);
    var d = Math.round((b - a) / 86400000);
    return d > 0 ? d : 0;
  }

  function urlB64ToUint8(b64) {
    var s = String(b64).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var raw = atob(s);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function bufToHex(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
    return s;
  }

  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }

  function isIOS() {
    return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function deviceLabel() {
    if (isIOS()) return 'iPhone 앱';
    if (/Android/.test(navigator.userAgent)) return 'Android';
    return 'PC 브라우저';
  }

  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('on'); }, 2200);
  }

  /* ---------- 알림 개수 계산 ---------- */
  function cachedItems() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      var p = JSON.parse(raw);
      return (p && Array.isArray(p.items) && p.items.length) ? p.items : null;
    } catch (e) { return null; }
  }

  function alertInfo() {
    var items = cachedItems();
    var out = [], old = [];
    if (items) {
      items.forEach(function (it) {
        var c = Number(it.count) || 0;
        if (c === 0) out.push(it.name);
        else if (daysSince(it.frozen) >= WARN_DAYS) old.push(it.name);
      });
    } else {
      /* 캐시가 비었으면 화면에 이미 계산된 숫자를 씁니다 */
      var so = document.getElementById('sumOut');
      var sd = document.getElementById('sumOld');
      var n = so ? parseInt(so.textContent, 10) || 0 : 0;
      var m = sd ? parseInt(sd.textContent, 10) || 0 : 0;
      for (var i = 0; i < n; i++) out.push('');
      for (var j = 0; j < m; j++) old.push('');
    }
    return { count: out.length + old.length, out: out, old: old };
  }

  /* ---------- 아이콘 배지 ---------- */
  function applyBadge(count) {
    var last = localStorage.getItem(LS_BADGE);
    if (last !== null && String(count) === last) return;
    try { localStorage.setItem(LS_BADGE, String(count)); } catch (e) { /* ignore */ }
    try {
      if ('setAppBadge' in navigator) {
        if (count > 0) navigator.setAppBadge(count).catch(function () {});
        else if ('clearAppBadge' in navigator) navigator.clearAppBadge().catch(function () {});
      } else if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'set-badge', count: count });
      }
    } catch (e) { /* 지원하지 않는 브라우저 */ }
  }

  /* ---------- 배너 ---------- */
  var css = [
    '#pushBar{margin-top:12px;border-radius:16px;padding:11px 12px;border:1px solid #d9efe7;',
    'background:linear-gradient(160deg,#eafaf3 0%,#ffffff 88%);box-shadow:0 2px 10px rgba(63,110,94,.06);',
    'display:flex;align-items:center;gap:10px;font-family:inherit;}',
    '#pushBar.hide{display:none}',
    '#pushBar .pb-ico{width:30px;height:30px;border-radius:11px;background:#fff;display:flex;align-items:center;',
    'justify-content:center;font-size:16px;box-shadow:0 1px 4px rgba(63,110,94,.12);flex:0 0 auto}',
    '#pushBar .pb-txt{flex:1;min-width:0}',
    '#pushBar .pb-t{font-size:12.5px;font-weight:800;color:#2c7a6c;letter-spacing:-.2px;display:flex;',
    'align-items:center;gap:6px;flex-wrap:wrap}',
    '#pushBar .pb-s{font-size:11px;color:#7f918a;margin-top:2px;letter-spacing:-.2px;line-height:1.35}',
    '#pushBar .pb-badge{background:#e2593f;color:#fff;border-radius:999px;min-width:19px;height:19px;',
    'padding:0 5px;font-size:11.5px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;',
    'box-shadow:0 2px 6px rgba(226,89,63,.35);line-height:1}',
    '#pushBar .pb-btn{border:0;border-radius:12px;padding:9px 13px;font-size:12.5px;font-weight:800;',
    'font-family:inherit;cursor:pointer;white-space:nowrap;color:#fff;',
    'background:linear-gradient(150deg,#3e9d8a,#2c7a6c);box-shadow:0 3px 10px rgba(44,122,108,.24)}',
    '#pushBar .pb-btn:active{transform:scale(.97)}',
    '#pushBar .pb-btn[disabled]{opacity:.6}',
    '#pushBar .pb-off{border:0;background:transparent;color:#a8b4ae;font-size:11px;font-family:inherit;',
    'cursor:pointer;padding:4px 2px;text-decoration:underline}',
    '#pushBar.on{background:linear-gradient(160deg,#f2fbf7 0%,#ffffff 88%)}',
    '#pushBar.warn{border-color:#f6ddc2;background:linear-gradient(160deg,#fff4e8 0%,#ffffff 88%)}',
    '#pushBar.warn .pb-t{color:#a55f16}'
  ].join('');

  function mount() {
    if (document.getElementById('pushBar')) return document.getElementById('pushBar');
    var style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);

    var bar = document.createElement('div');
    bar.id = 'pushBar';
    bar.className = 'hide';
    bar.setAttribute('role', 'status');
    bar.setAttribute('aria-live', 'polite');

    var brand = $('.brand');
    if (brand && brand.parentNode) brand.parentNode.insertBefore(bar, brand.nextSibling);
    else document.body.insertBefore(bar, document.body.firstChild);

    bar.addEventListener('click', function (e) {
      var t = e.target;
      if (!t) return;
      if (t.hasAttribute && t.hasAttribute('data-pb-enable')) { enable(); return; }
      if (t.hasAttribute && t.hasAttribute('data-pb-off')) { disable(); return; }
      if (t.hasAttribute && t.hasAttribute('data-pb-sync')) { refresh(true); return; }
    });
    return bar;
  }

  function setBar(kind, title, sub, action) {
    var bar = mount();
    bar.className = (kind === 'hide') ? 'hide' : '';
    if (kind === 'warn') bar.classList.add('warn');
    if (kind === 'on') bar.classList.add('on');
    bar.setAttribute('data-state', kind + (state.subscribed ? ':sub' : ':unsub'));
    var icon = kind === 'warn' ? '⚠️' : (state.subscribed ? '🔔' : '🔕');
    bar.innerHTML =
      '<span class="pb-ico" aria-hidden="true">' + icon + '</span>' +
      '<div class="pb-txt"><div class="pb-t">' + title + '</div>' +
      (sub ? '<div class="pb-s">' + sub + '</div>' : '') + '</div>' + (action || '');
  }

  function alertLine() {
    if (!state.count) return '지금은 알림 없음';
    var bits = [];
    if (state.out.length) bits.push('품절 ' + state.out.length + '종');
    if (state.old.length) bits.push('14일 지난 큐브 ' + state.old.length + '종');
    return bits.join(' · ');
  }

  function render() {
    if (!state.supported) {
      if (!isIOS() && !isStandalone()) { setBar('hide'); return; }
      setBar('warn', '이 화면에서는 알림을 켤 수 없어요',
        isIOS() ? '사파리 공유 → <b>홈 화면에 추가</b> 후 홈 화면 아이콘으로 열어 주세요.' : '홈 화면에 추가한 앱에서 열어 주세요.');
      return;
    }

    if (state.perm === 'denied') {
      setBar('warn', '알림이 꺼져 있어요', '아이폰 설정 › 알림 › 이유식 냉장고 에서 허용해 주세요.', '');
      return;
    }

    if (!state.standalone && isIOS()) {
      setBar('warn', '홈 화면에 추가하면 알림을 켤 수 있어요',
        '사파리 공유 → <b>홈 화면에 추가</b> → 홈 화면 아이콘으로 열기');
      return;
    }

    if (state.subscribed) {
      var count = state.count
        ? '<span class="pb-badge">' + state.count + '</span>'
        : '<span class="pb-badge" style="background:#c2cec8;box-shadow:none">0</span>';
      setBar('on', '실시간 배지 켜짐 ' + count, alertLine() + ' · 탭하면 다시 맞춰요',
        '<button class="pb-off" type="button" data-pb-off>끄기</button>');
      return;
    }

    setBar('plain', '실시간 배지 켜기', '품절·14일 지난 큐브를 홈 화면 배지와 알림으로 알려드려요',
      '<button class="pb-btn" type="button" data-pb-enable>🔔 켜기</button>');
  }

  /* ---------- 서버 저장 ---------- */
  function api(path, opts) {
    opts = opts || {};
    var h = { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' };
    if (opts.headers) for (var k in opts.headers) h[k] = opts.headers[k];
    opts.headers = h;
    opts.cache = 'no-store';
    return fetch(SUBS_URL + path, opts).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (r.status === 204) return null;
      return r.text().then(function (t) { return t ? JSON.parse(t) : null; });
    });
  }

  function subParts(sub) {
    var j = {};
    try { j = sub.toJSON ? sub.toJSON() : {}; } catch (e) { j = {}; }
    var keys = j.keys || {};
    return { endpoint: sub.endpoint, p256dh: keys.p256dh || '', auth: keys.auth || '' };
  }

  function saveSubscription(sub) {
    var s = subParts(sub);
    if (!s.endpoint) return Promise.resolve();
    var idp = crypto.subtle && crypto.subtle.digest
      ? crypto.subtle.digest('SHA-256', new TextEncoder().encode(s.endpoint)).then(bufToHex)
      : Promise.resolve('sub' + s.endpoint.length);
    return idp.then(function (hash) {
      var row = {
        id: hash.slice(0, 16),
        endpoint: s.endpoint,
        p256dh: s.p256dh,
        auth: s.auth,
        device: deviceLabel(),
        enabled: true,
        updated_at: new Date().toISOString()
      };
      return api('?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify([row])
      }).then(function () {
        try { localStorage.setItem(LS_ENDPOINT, s.endpoint); } catch (e) { /* ignore */ }
      });
    });
  }

  function deleteSubscription(endpoint) {
    return api('?endpoint=eq.' + encodeURIComponent(endpoint), { method: 'DELETE' });
  }

  /* ---------- 켜기 / 끄기 ---------- */
  function readyOrFail() {
    return Promise.race([
      navigator.serviceWorker.ready,
      new Promise(function (_, fail) {
        setTimeout(function () { fail(new Error('service worker 준비 시간 초과')); }, 8000);
      })
    ]);
  }

  function enable() {
    if (state.busy) return;
    if (!state.supported) {
      toast(isIOS() ? '홈 화면에 추가한 앱에서 열어 주세요' : '이 브라우저는 알림을 지원하지 않아요');
      return;
    }
    state.busy = true;
    var btn = $('[data-pb-enable]');
    if (btn) { btn.disabled = true; btn.textContent = '켜는 중…'; }

    var step = Notification.permission === 'granted'
      ? Promise.resolve('granted')
      : Notification.requestPermission();

    step.then(function (perm) {
      state.perm = perm || Notification.permission;
      if (state.perm !== 'granted') {
        state.busy = false;
        render();
        return null;
      }
      return readyOrFail().then(function (reg) {
        return reg.pushManager.getSubscription().then(function (sub) {
          if (sub) return sub;
          return reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlB64ToUint8Array(VAPID_PUBLIC)
          });
        });
      }).then(function (sub) {
        return saveSubscription(sub).then(function () {
          state.subscribed = true;
          state.busy = false;
          refresh(true);
          toast('🔔 실시간 배지·알림을 켰어요');
          return null;
        });
      });
    }).catch(function () {
      state.busy = false;
      state.subscribed = false;
      render();
      toast('알림을 켜지 못했어요 · 잠시 뒤 다시 눌러 주세요');
    });
  }

  function disable() {
    if (state.busy) return;
    state.busy = true;
    navigator.serviceWorker.ready.then(function (reg) {
      return reg.pushManager.getSubscription();
    }).then(function (sub) {
      if (!sub) return null;
      var endpoint = sub.endpoint;
      return sub.unsubscribe().then(function () {
        return deleteSubscription(endpoint).catch(function () {});
      });
    }).then(function () {
      try { localStorage.removeItem(LS_ENDPOINT); } catch (e) { /* ignore */ }
      state.subscribed = false;
      state.busy = false;
      render();
      toast('실시간 배지를 껐어요');
    }).catch(function () {
      state.busy = false;
      render();
    });
  }

  /* ---------- 숫자 맞추기 ---------- */
  function refresh(force) {
    var info = alertInfo();
    state.count = info.count;
    state.out = info.out;
    state.old = info.old;

    if (state.subscribed) applyBadge(state.count);
    else if (state.perm === 'granted' && force) applyBadge(state.count);

    render();
  }

  /* ---------- 시작 ---------- */
  function init() {
    state.standalone = isStandalone();
    state.supported = ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
    state.perm = ('Notification' in window) ? Notification.permission : 'denied';

    mount();
    refresh(false);

    if (state.supported) {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).then(function (reg) {
        return reg.pushManager.getSubscription();
      }).then(function (sub) {
        if (!sub) { state.subscribed = false; render(); return null; }
        state.subscribed = true;
        render();
        /* 서버 기록이 지워졌을 수 있으니 앱을 열 때 한 번 다시 맞춥니다 */
        return saveSubscription(sub).catch(function () {});
      }).catch(function () {
        state.subscribed = false;
        render();
      });
    }

    /* 앱이 숫자를 다시 그리면 배너·배지도 따라 갱신 */
    var summary = $('.summary');
    if (summary && window.MutationObserver) {
      var mo = new MutationObserver(function () { refresh(false); });
      mo.observe(summary, { subtree: true, childList: true, characterData: true });
    }

    setInterval(function () { if (!document.hidden) refresh(false); }, 20000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(false); });
    window.addEventListener('focus', function () { refresh(false); });

    /* 서비스워커가 구독 갱신을 알려 오면 서버에 다시 저장 */
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', function (e) {
        var d = e.data || {};
        if (d.type === 'resubscribed' && d.endpoint) {
          state.subscribed = true;
          render();
        }
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  /* 다른 화면에서 디버깅할 때: window.cubePush.refresh() */
  window.cubePush = { refresh: refresh, enable: enable, disable: disable, state: state };
})();
