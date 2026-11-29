# E1 integrity note (26 Nov 2026)

A resume script meant to run only if the first loop had died started a second loop (loop2.txt, xp2.jsonl) at 08:34:59Z while the first loop was still running; it was killed at about 14:25 IST. Flagsmith's results.txt (n 58/65) therefore includes the second loop's few finished runs, and 5 first-loop runs shared a checkpoint workspace with it. Local Welch check (e1check.mjs; drops agent errors as SPEC section 8 says):

```
all loop1 fixed fresh-control {"na":48,"nb":57,"ma":0.375,"mb":0.368,"diff":0.007,"lo":-0.181,"hi":0.194} tokens {"na":48,"nb":57,"ma":33103.458,"mb":23113.649,"diff":9989.809,"lo":5962.665,"hi":14016.954}
clean (drop overlaps) fixed fresh-control {"na":45,"nb":55,"ma":0.378,"mb":0.382,"diff":-0.004,"lo":-0.197,"hi":0.189} tokens {"na":45,"nb":55,"ma":31969.556,"mb":23482.891,"diff":8486.665,"lo":4489.956,"hi":12483.374}
before loop2 only fixed fresh-control {"na":44,"nb":52,"ma":0.386,"mb":0.365,"diff":0.021,"lo":-0.176,"hi":0.218} tokens {"na":44,"nb":52,"ma":31915.136,"mb":23456.615,"diff":8458.521,"lo":4328.151,"hi":12588.891}
```

Every slice gives the same pre-registered decision: fixed has no measurable difference (CI spans 0), tokens favour resume (fresh +36-43%, CI excludes 0). Winner: resume (control), shipped with xp ship xp_fork control.
