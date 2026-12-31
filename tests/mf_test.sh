mkdir -p /tmp/mfout
python collector/run.py --moneyflow-only
cp site/data/moneyflow.json cache/moneyflow_log.json cache/fii_sector.json /tmp/mfout/
