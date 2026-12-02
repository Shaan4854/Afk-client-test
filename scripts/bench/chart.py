import json, os
rows=[json.loads(l) for l in open('bench-out/b2.jsonl')] if os.path.exists('bench-out/b2.jsonl') else []
b3=json.load(open('bench-out/b3.json')) if os.path.exists('bench-out/b3.json') else None
b4=json.load(open('bench-out/b4.json')) if os.path.exists('bench-out/b4.json') else None
md=['## Node track bench (ubuntu-latest, Paper 1.21.4)','','| bots | joined | RSS total MB | RSS/bot MB | CPU % of one core |','|---|---|---|---|---|']
for r in rows: md.append(f"| {r['bots']} | {r['joined']} | {r['rss_total_mb']} | {r['rss_per_bot_mb']} | {r['cpu_pct_of_one_core']} |")
if b3: md.append(f"\nB3 reconnect: {json.dumps(b3)}")
if b4: md.append(f"\nB4 anti-AFK: {json.dumps(b4)}")
open('bench-out/summary.md','w').write('\n'.join(md)+'\n')
try:
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as p
    n=[r['bots'] for r in rows]; f,(a,c)=p.subplots(1,2,figsize=(9,4))
    a.plot(n,[r['rss_total_mb'] for r in rows],'o-'); a.set_title('Node: RSS total (MB)'); a.set_xlabel('bots')
    c.plot(n,[r['cpu_pct_of_one_core'] for r in rows],'o-'); c.set_title('CPU % of one core'); c.set_xlabel('bots')
    f.suptitle('Node track, GitHub runner, identical B2 protocol'); f.savefig('bench-out/b2-chart.png',dpi=110)
except Exception as e: print('chart skipped',e)
