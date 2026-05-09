#!/bin/bash

# <xbar.title>cockpit</xbar.title>
# <xbar.version>v1.0</xbar.version>
# <xbar.author>cockpit</xbar.author>
# <xbar.author.github>technik</xbar.author.github>
# <xbar.desc>Live unread count + quick links from your local cockpit dashboard.</xbar.desc>
# <xbar.dependencies>node,curl</xbar.dependencies>

# Find the running cockpit (pick the most-recent session file)
SESSION_DIR="$HOME/.cockpit/sessions"
URL=""
if [ -d "$SESSION_DIR" ]; then
  for f in "$SESSION_DIR"/*.json; do
    [ -f "$f" ] || continue
    pid=$(/usr/bin/python3 -c "import json,sys;print(json.load(open(sys.argv[1])).get('pid',''))" "$f" 2>/dev/null)
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      URL=$(/usr/bin/python3 -c "import json,sys;print(json.load(open(sys.argv[1])).get('url',''))" "$f" 2>/dev/null)
      break
    fi
  done
fi

if [ -z "$URL" ]; then
  echo "○ cockpit"
  echo "---"
  echo "cockpit is not running"
  echo "Start it | shell=/Users/$USER/.local/bin/cockpit param1=open terminal=false"
  exit 0
fi

# Fetch notifications + status (timeout 3s)
NOTIFS=$(curl -fsS --max-time 3 "$URL/api/notifications" 2>/dev/null || echo "[]")
STATUS=$(curl -fsS --max-time 3 "$URL/api/status" 2>/dev/null || echo "{}")

# Parse via Node — small & robust JSON handling
SUMMARY=$(/usr/bin/env node -e "
  const notifs = JSON.parse(process.argv[1] || '[]');
  const status = JSON.parse(process.argv[2] || '{}');
  const url = process.argv[3];
  const unread = notifs.filter(n => !n.readAt);
  const totalUnread = unread.length;
  const bySource = {};
  for (const n of unread) {
    bySource[n.source] = (bySource[n.source] || 0) + 1;
  }
  // Title icon
  const icon = totalUnread > 0 ? '⚡ ' + totalUnread : '✓';
  console.log(icon);
  console.log('---');
  if (totalUnread > 0) {
    console.log(totalUnread + ' unread • ' + Object.entries(bySource).map(([k,v]) => v + ' ' + k).join(' · ') + ' | href=' + url);
    console.log('---');
    for (const n of unread.slice(0, 12)) {
      const t = n.title.replace(/\\|/g, '\\\\|').slice(0, 80);
      console.log(t + (n.url ? ' | href=' + n.url : ''));
      if (n.detail) console.log('-- ' + n.detail.slice(0, 100).replace(/\\|/g, '\\\\|') + ' | size=10 color=#888');
    }
    if (unread.length > 12) console.log('… and ' + (unread.length - 12) + ' more');
    console.log('---');
  } else {
    console.log('All caught up ✨ | color=#3fb950');
    console.log('---');
  }
  // Source statuses
  const s = status;
  const cfg = (k) => s[k] && s[k].configured;
  const err = (k) => s[k] && s[k].lastError;
  const line = (label, k) => {
    if (!cfg(k)) return label + ': not connected | color=#888';
    if (err(k)) return label + ': error | color=#ff6369 tooltip=' + (err(k) || '').slice(0,80);
    return label + ': connected | color=#3fb950';
  };
  console.log(line('Jira', 'jira'));
  console.log(line('GitLab', 'gitlab'));
  console.log(line('Slack', 'slack'));
  console.log(line('Mail', 'mail'));
  console.log('---');
  console.log('Open cockpit | href=' + url);
  console.log('Refresh now | shell=/usr/bin/curl param1=-X param2=POST param3=' + url + '/api/refresh terminal=false refresh=true');
" "$NOTIFS" "$STATUS" "$URL")

echo "$SUMMARY"
