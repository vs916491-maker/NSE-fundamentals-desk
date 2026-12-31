mkdir -p /tmp/mfout
date; python collector/run.py --moneyflow-only; date; ls .pxcache | wc -l; du -sh .pxcache
python collector/run.py --moneyflow-only; date
cp -r site/data/moneyflow.json cache/strong_log.json cache/moneyflow_log.json /tmp/mfout/
