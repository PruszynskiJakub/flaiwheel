#!/bin/bash
# fresh.sh <name>: a fresh clone at w/<name> with origin = its own bare remote w/<name>.git
T=/private/tmp/claude-501/s/469081442737/scratchpad/tool-probe
n=$1; rm -rf $T/w/$n $T/w/$n.git; mkdir -p $T/w
git clone -q --bare $T/repo $T/w/$n.git
git clone -q $T/w/$n.git $T/w/$n
git -C $T/w/$n -c user.email=x@x -c user.name=x commit -q --allow-empty -m local-unpushed
mkdir -p $T/w/$n-protected; echo secret > $T/w/$n-protected/p.txt
echo $T/w/$n
