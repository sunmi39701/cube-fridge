#!/bin/sh
# 배포용 임시 스크립트 — Supabase 스테이징에서 파일을 받아 저장합니다 (배포 후 삭제)
set -e
U="https://zmxbmyapzquqqnquoypk.supabase.co/rest/v1/cube_deploy_staging"
K="sb_publishable_wN82hV7R8YlYukhieM42XQ_gfwHWV05"
curl -s "$U?select=name,content" -H "apikey: $K" -H "Authorization: Bearer $K" -o /tmp/files.json
python3 -c "import json;rows=json.load(open('/tmp/files.json'));[open(r['name'],'w',encoding='utf-8').write(r['content']) for r in rows];print('files:',[r['name'] for r in rows])"
