/* 이유식 냉장고 — Service Worker
 * 홈 화면 PWA 웹 푸시 수신 + 아이콘 배지(Badging API) 갱신
 * 개인정보는 담지 않습니다. payload 는 {title, body, badge, tag, url} 뿐입니다.
 */
'use strict';

var DEFAULT_ICON = './icon-192.png';

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

function badgeJobs(count) {
  var jobs = [];
  try {
    var nav = self.navigator || {};
    if ('setAppBadge' in nav) {
      if (typeof count === 'number' && count > 0) {
        jobs.push(Promise.resolve(nav.setAppBadge(count)).catch(function () {}));
      } else if ('clearAppBadge' in nav) {
        jobs.push(Promise.resolve(nav.clearAppBadge()).catch(function () {}));
      } else if (typeof count === 'number') {
        jobs.push(Promise.resolve(nav.setAppBadge(0)).catch(function () {}));
      }
    }
  } catch (e) { /* Badging API 없음 */ }
  return jobs;
}

self.addEventListener('push', function (event) {
  var data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : '' };
  }

  var count = (typeof data.badge === 'number') ? data.badge : null;
  var title = data.title || '🍼 이유식 냉장고';
  var body = data.body || '냉동실 큐브 상태를 확인해 주세요';

  var jobs = badgeJobs(count);
  jobs.push(
    self.registration.showNotification(title, {
      body: body,
      icon: data.icon || DEFAULT_ICON,
      badge: DEFAULT_ICON,
      tag: data.tag || 'cube-fridge',
      renotify: true,
      data: { url: data.url || './index.html' }
    })
  );

  event.waitUntil(Promise.all(jobs));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || './index.html';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.url.indexOf(self.registration.scope) === 0 && 'focus' in c) {
          return c.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});

/* 앱 화면에서 배지 숫자를 직접 맞추고 싶을 때 (예: 앱이 막 열렸을 때) */
self.addEventListener('message', function (event) {
  var msg = event.data || {};
  if (msg.type === 'set-badge' && typeof msg.count === 'number') {
    event.waitUntil(Promise.all(badgeJobs(msg.count)));
  }
});

/* 구독이 브라우저에서 갱신되면 다음 앱 실행 때 다시 등록됩니다 */
self.addEventListener('pushsubscriptionchange', function (event) {
  event.waitUntil(
    self.registration.pushManager.getSubscription().then(function (sub) {
      if (!sub) return null;
      var j = sub.toJSON ? sub.toJSON() : {};
      return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
        list.forEach(function (c) {
          c.postMessage({ type: 'resubscribed', endpoint: sub.endpoint, keys: j.keys || {} });
        });
      });
    }).catch(function () {})
  );
});
