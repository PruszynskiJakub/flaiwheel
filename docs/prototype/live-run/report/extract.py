import json, os, glob, collections
SP='/private/tmp/claude-501/-Users-jakubpruszynski-Projects-flaiwheel/d85ecddb-5bc1-4273-a7a9-cb7679c62264/scratchpad'
H=SP+'/live/home'
PROJ=os.path.expanduser('~/.claude/projects')
def find_session(sid):
    for f in glob.glob(f'{PROJ}/*/{sid}.jsonl'): return f
def short(inp, name):
    if name=='Bash': return inp.get('command','')
    if name in('Read','Write','Edit','NotebookEdit'): return inp.get('file_path','')
    if name in('Glob','Grep'): return (inp.get('pattern','')+'  '+inp.get('path','')).strip()
    if name=='Skill': return inp.get('skill','')+(' '+inp.get('args','') if inp.get('args') else '')
    if name in('Agent','Task'): return inp.get('description','')
    if name=='ToolSearch': return inp.get('query','')
    return json.dumps(inp)[:200]
runs=[]
for d in sorted(os.listdir(H+'/runs')):
    o=json.load(open(f'{H}/runs/{d}/output.json'))
    sess=find_session(o['session_id'])
    tools=[]; texts=[]; skills=[]; denials=o.get('permission_denials',[])
    if sess:
        for l in open(sess):
            try: e=json.loads(l)
            except: continue
            if e.get('type')!='assistant': continue
            for c in e.get('message',{}).get('content',[]) or []:
                if c.get('type')=='tool_use':
                    s=short(c.get('input',{}),c['name'])
                    tools.append({'tool':c['name'],'input':s[:600]})
                    if c['name']=='Skill': skills.append(s)
                elif c.get('type')=='text' and c.get('text','').strip():
                    texts.append(c['text'].strip()[:1200])
    subj='-'.join(d.split('-')[:2])
    role=None
    for l in open(f'{H}/journals/{subj}.jsonl'):
        e=json.loads(l)
        if e['kind']=='run.started' and e['data']['run']==d: role=e['data']['role']
    runs.append({'run':d,'subject':subj,'role':role,'turns':o.get('num_turns'),'secs':round(o.get('duration_ms',0)/1000),
      'cost':round(o.get('total_cost_usd',0),2),'out_tokens':o.get('usage',{}).get('output_tokens'),
      'result':o.get('result',''),'brief':open(f'{H}/runs/{d}/brief.md').read(),'tools':tools,'texts':texts,
      'skills':skills,'denials':denials,'subagents':o.get('subagent_stats',{}).get('spawned',0),'session':bool(sess),
      'tool_counts':dict(collections.Counter(t['tool'] for t in tools))})
journals={}
for f in sorted(glob.glob(H+'/journals/*.jsonl')):
    journals[os.path.basename(f)[:-6]]=[json.loads(l) for l in open(f)]
specs={s:open(f'{H}/subjects/{s}/spec.md').read() for s in ['is-1','is-3','is-4'] if os.path.exists(f'{H}/subjects/{s}/spec.md')}
handoffs={os.path.basename(f)[:-3]:open(f).read() for f in glob.glob(H+'/subjects/*/handoffs/*.md')}
issues={os.path.basename(f)[:-3]:open(f).read() for f in glob.glob(SP+'/live/todo/issues/*.md')}
json.dump({'runs':runs,'journals':journals,'specs':specs,'handoffs':handoffs,'issues':issues},open(SP+'/report/data.json','w'))
for r in runs: print(r['run'],r['role'],r['turns'],r['secs'],r['cost'],'session' if r['session'] else 'NO-SESSION',r['tool_counts'],'skills:',r['skills'],'denials:',len(r['denials']))
