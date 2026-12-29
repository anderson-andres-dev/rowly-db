import json,glob,os,sys
P=os.environ.get('ROWLY_PERF',os.path.expanduser('~/.cache/rowly-perf'))+'/out/'
for lab in sys.argv[2:]:
    fs=sorted(glob.glob(P+lab+'-'+sys.argv[1]+'-*.json'),key=os.path.getmtime)
    if not fs: print(lab,'sin datos'); continue
    d=json.load(open(fs[-1])); print('==',lab,{k:v for k,v in d.items() if k in('boot','queryToRows','start')})
    for k,v in d.get(sys.argv[1],{}).items(): isinstance(v,dict) and v.pop('trace',None); print('  ',k,json.dumps(v,ensure_ascii=False))
