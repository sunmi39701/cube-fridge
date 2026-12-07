# 🍼 이유식 냉장고

이유식·고기 큐브 재고를 폰에서 바로 관리하는 웹앱입니다.
정적 HTML 한 장이라 GitHub Pages에 그대로 올려 쓸 수 있습니다.
파스텔 톤 아이콘(`icon.png`·`icon-192.png`)과 `manifest.webmanifest`로 홈 화면에 앱처럼 설치됩니다.

- 카테고리(단백질 / 채소 / 과일·기타)별 큐브 재고와 1개 중량(g)
- 냉동일 기준 `D+N일` 표시, 14일 이상은 주황색 주의 표시
- `−` / `+` 로 개수 조정, **리필**은 오늘 날짜로 기본 개수만큼 다시 채웁니다
- **오늘 이유식 만들기**: 여러 큐브를 1~2개씩 골라 한 번에 차감
- 새 큐브 추가·수정·삭제, 이름 검색, 품절 필터
- 재고는 **Supabase `cube_inventory` 테이블**에 저장되어 다른 기기·비서와 실시간으로 맞춰집니다
  (15초마다 + 화면 복귀 시 자동 새로고침, 끊기면 폰에 저장했다가 다시 올립니다)

## Supabase 연동

| 항목 | 값 |
| --- | --- |
| 프로젝트 | `pickle-office` (`https://zmxbmyapzquqqnquoypk.supabase.co`) |
| 테이블 | `public.cube_inventory` |
| 컬럼 | `id`(text PK) · `name` · `category` · `grams` · `qty` · `refill_qty` · `frozen_date` · `memo` · `sort_order` · `updated_at` |
| 권한 | anon(publishable) 키로 읽기·쓰기 (RLS 정책 `cube all`) |

### 비서가 원격으로 수량을 바꿀 때 (REST)

```bash
K='sb_publishable_wN82hV7R8YlYukhieM42XQ_gfwHWV05'
U='https://zmxbmyapzquqqnquoypk.supabase.co/rest/v1/cube_inventory'

# 1) 전체 재고 보기
curl -s "$U?select=name,qty,refill_qty,frozen_date&order=sort_order.asc" \
  -H "apikey: $K" -H "Authorization: Bearer $K"

# 2) 이름으로 수량 차감 (예: 한우 안심 2개 → 현재 8개이면 6으로)
curl -s -X PATCH "$U?name=eq.$(python3 -c 'import urllib.parse;print(urllib.parse.quote("한우 안심"))')" \
  -H "apikey: $K" -H "Authorization: Bearer $K" -H 'Content-Type: application/json' \
  -H 'Prefer: return=representation' \
  -d '{"qty":6,"updated_at":"'"$(date -u +%FT%TZ)"'"}'
```

재고는 앱을 열어 둔 화면에 15초 안에, 또는 화면을 다시 켜면 즉시 반영됩니다.

## 🔔 실시간 배지 · 알림 (웹 푸시)

홈 화면에 추가한 아이폰 앱에서 **홈 화면 아이콘 빨간 숫자**와 **알림**을 받습니다.
(iOS 16.4 이상 · 사파리 탭에서는 동작하지 않고 홈 화면 앱에서만 됩니다.)

| 파일 | 역할 |
| --- | --- |
| `sw.js` | 서비스 워커 — `push` 수신 → 알림 표시 + `navigator.setAppBadge(개수)` |
| `push.js` | 상단 `🔔 실시간 배지 켜기` 버튼, 알림 권한·구독, 앱이 열릴 때 배지 숫자 동기화 |
| `manifest.webmanifest` | `display: standalone` · 홈 화면 앱 메타데이터 |

- 배지 숫자 = **품절 종수 + 14일 경과 종수** (앱 상단 요약과 같은 기준)
- 구독 정보는 `public.cube_push_subscriptions`(endpoint·p256dh·auth)에 저장됩니다
- **비공개 VAPID 키는 이 저장소에 없습니다.** 발송은 워크스페이스 `cube-push/notify.py`(비밀키 `cube-push/vapid_private.pem`)가 맡습니다
- `cube-push/notify.py` 또는 `cube-stock/stock.py`로 재고를 바꾸면 자동으로 푸시가 갑니다
- 앱 안에서 직접 숫자를 바꾸는 경우에는 그 자리에서 배지·배너만 갱신됩니다(서버 발송 없음)

### 폰에서 켜는 순서
1. 사파리에서 `https://sunmi39701.github.io/cube-fridge/` 열기
2. 공유 → **홈 화면에 추가**
3. 홈 화면 아이콘으로 앱 열기
4. 상단 **🔔 실시간 배지 켜기** 탭 → 알림 **허용**

