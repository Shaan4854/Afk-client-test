#!/usr/bin/env bash
# Start (or restart) the local test stack: Paper backend on 25565 and Velocity on 25577 (offline, no forwarding). Dirs: $S/paper, $S/vel. Java: J21 for Paper, J25 for Velocity.
S=${S:-/tmp/stack}; J21=${J21:-java}; J25=${J25:-java}
pkill -f "$S/paper" 2>/dev/null; pkill -f "velocity.jar" 2>/dev/null; sleep 1
if [ -d $S/paper ] && [ "$NO_PAPER" != 1 ]; then cd $S/paper && rm -f world/session.lock; (setsid nohup $J21 -Xmx${PAPER_MEM:-600M} -jar paper.jar --nogui > log.txt 2>&1 < /dev/null &); fi
if [ -d $S/vel ]; then cd $S/vel && (setsid nohup $J25 -Xmx${VEL_MEM:-400M} -jar velocity.jar > log.txt 2>&1 < /dev/null &); fi
for i in $(seq 100); do
  p=1; [ -d $S/paper ] && [ "$NO_PAPER" != 1 ] && ! grep -q "Done (" $S/paper/log.txt 2>/dev/null && p=0
  v=1; [ -d $S/vel ] && ! grep -q "Done (" $S/vel/log.txt 2>/dev/null && v=0
  [ $p = 1 ] && [ $v = 1 ] && { echo "stack up"; exit 0; }; sleep 3
done
echo "stack did not start"; tail -5 $S/paper/log.txt $S/vel/log.txt; exit 1
