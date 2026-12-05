import json,html
R='/private/tmp/claude-501/-Users-jakubpruszynski-Projects-flaiwheel/d85ecddb-5bc1-4273-a7a9-cb7679c62264/scratchpad/report'
OVERVIEW='https://claude.ai/artifact/HSc1rhvnA1dnrUL7akG62n'
links=json.load(open(R+'/links.json')) if __import__('os').path.exists(R+'/links.json') else {}
E=html.escape
for n in (1,2,3):
    m=json.load(open(f'{R}/iter{n}/meta.json'))
    nav=' · '.join((f'<a href="{E(links[str(k)])}">Iteration {k}</a>' if str(k) in links else f'Iteration {k}') if k!=n else f'<b>Iteration {k}</b>' for k in (1,2,3))
    shots=''.join(f'<figure><img src="img/{s}.jpg" alt="{E(c)}" loading="lazy" width="1400" height="940"><figcaption>{E(c)}</figcaption></figure>' for s,c in m['shots'])
    learn=''.join(f'<li>{E(x)}</li>' for x in m['learn'])
    page=f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{E(m['title'])}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Spectral:wght@500;600&display=swap">
<style>{m['css']}
.crumbs{{font-size:14px;color:var(--mute);margin-top:28px}}
ul.learn li{{margin:6px 0;max-width:72ch}}
</style>
<script>new MutationObserver(()=>{{for(const c of document.querySelectorAll('.stack td:not([data-l])')){{let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;c.dataset.l=c.closest('table').rows[0].cells[i]?.textContent||''}}}}).observe(document,{{childList:true,subtree:true}})</script>
</head>
<body>
<div class="wrap">
<header>
<p class="crumbs"><a href="{OVERVIEW}">flaiwheel live runs: overview</a> · {nav}</p>
<h1>{E(m['h1'])}</h1>
<p class="lede">{E(m['lede'])}</p>
<div class="figs" id="figs"><div><b>…</b><span>loading run data</span></div></div>
</header>
<nav class="scroll" aria-label="Sections"><a href="#runs">Runs</a><a href="#app">The app</a><a href="#learned">What it taught us</a><a href="#explorer">Briefs and tool calls</a><a href="#journals">Journals</a><a href="#documents">Issues, specs, handoffs</a></nav>
<section id="runs">
<h2>The runs, at their real duration</h2>
<div class="legend"><span><i style="background:var(--plan)"></i>planner</span><span><i style="background:var(--impl)"></i>implementer</span><span><i style="background:var(--rev)"></i>reviewer</span><span><i style="background:var(--tri)"></i>triager</span><span class="mute">strip: Bash, Read, Write, Grep</span></div>
<div class="chart" id="chart"></div>
<div class="scroll"><table class="stack"><thead><tr><th>Run</th><th>Role</th><th class="num">Turns</th><th class="num">Time</th><th class="num">Cost</th><th class="num">Tool calls</th><th class="num">Skills</th><th>Final reply, first line</th></tr></thead><tbody id="rt"></tbody></table></div>
<p class="note">Cost is what Claude Code reported at list price; the runs used a subscription. No run invoked a skill or a subagent: the harness's allowed tools leave out Skill and Agent.</p>
</section>
<section id="app">
<h2>The app the agents built, driven in headless Chrome</h2>
<div class="shots">{shots}</div>
</section>
<section id="learned">
<h2>What this iteration taught us</h2>
<ul class="learn">{learn}</ul>
</section>
<section id="explorer">
<h2>The brief each agent received, every tool call, and what it said</h2>
<div class="picks" id="picks" role="group" aria-label="Choose a run"></div>
<div id="run"></div>
</section>
<section id="journals">
<h2>Journals</h2>
<p>The append-only record each decision was made from: runtime receipts, agent intents and results, owner gate decisions, world events.</p>
<div class="picks" id="jsub" role="group" aria-label="Choose a subject"></div>
<div class="picks" id="jauth" role="group" aria-label="Filter by author"></div>
<div class="scroll"><table class="jt stack"><thead><tr><th>Seq</th><th>Author</th><th>Kind</th><th>Data</th></tr></thead><tbody id="jrows"></tbody></table></div>
</section>
<section id="documents">
<h2>Issues, specs and handoffs</h2>
<div id="docs"></div>
</section>
<footer>Paths are shortened: $SANDBOX is the sandbox folder, ~ the home folder. Everything here comes from the runs' journals, briefs, outputs and session transcripts; nothing is sample data.</footer>
</div>
<script>
{{
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}}[c]));
const RC={{planner:'var(--plan)',implementer:'var(--impl)',reviewer:'var(--rev)',triager:'var(--tri)'}};
const TC={{Bash:'var(--impl)',Read:'var(--plan)',Write:'var(--rev)',Grep:'var(--tri)'}};
let RUNS=[],J=[],DOCS=[],cur=null,jsub='',jauth='all';
const figs=()=>{{const sec=RUNS.reduce((a,r)=>a+r.secs,0),cost=RUNS.reduce((a,r)=>a+r.cost,0),turns=RUNS.reduce((a,r)=>a+r.turns,0),calls=RUNS.reduce((a,r)=>a+r.tools.length,0);
 const closed=J.filter(e=>e.kind==='subject.closed').map(e=>e.subject+' '+e.data.reason);
 document.getElementById('figs').innerHTML=[[RUNS.length,'agent runs'],[Math.round(sec/60*10)/10+' min','agent time'],[turns,'turns'],[calls,'tool calls'],['$'+cost.toFixed(2),'reported cost'],[J.filter(e=>e.kind==='refused').length,'refusals'],[closed.length,'closed: '+closed.join(', ')]].map(([b,s])=>`<div><b>${{esc(b)}}</b><span>${{esc(s)}}</span></div>`).join('')}};
const chart=()=>{{const max=427;document.getElementById('chart').innerHTML=RUNS.map(r=>{{const tot=r.tools.length||1;const mix=['Bash','Read','Write','Grep'].map(t=>`<span style="width:${{(r.tool_counts[t]||0)/tot*100}}%;background:${{TC[t]}}"></span>`).join('');
 return `<div class="row"><div class="lab"><b>${{esc(r.run)}}</b> ${{esc(r.role)}}</div><div class="bar"><div class="d" style="width:${{r.secs/max*100}}%;background:${{RC[r.role]}}">${{r.secs/max>.12?esc(r.turns+' turns'):''}}</div><div class="mix">${{mix}}</div></div><div class="num t">${{esc(r.secs)}} s</div><div class="num c">$${{esc(r.cost.toFixed(2))}}</div></div>`}}).join('');
 document.getElementById('rt').innerHTML=RUNS.map(r=>`<tr><td>${{esc(r.run)}}</td><td>${{esc(r.role)}}</td><td class="num">${{esc(r.turns)}}</td><td class="num">${{esc(r.secs)}} s</td><td class="num">$${{esc(r.cost.toFixed(2))}}</td><td class="num">${{esc(r.tools.length)}}</td><td class="num">${{esc(r.skills.length)}}</td><td class="small">${{esc((r.result.split('\\n').find(l=>l.trim())||'').slice(0,220))}}</td></tr>`).join('')}};
const showRun=id=>{{cur=RUNS.find(r=>r.run===id);for(const b of document.querySelectorAll('#picks button'))b.setAttribute('aria-pressed',b.dataset.run===id);const r=cur;
 const tl=r.tools.map((t,i)=>`<tr><td>${{i+1}}</td><td>${{esc(t.tool)}}</td><td><code>${{esc(t.input)}}</code></td></tr>`).join('');
 document.getElementById('run').innerHTML=`<h3>${{esc(r.run)}}: ${{esc(r.role)}} for ${{esc(r.subject)}}</h3>
 <div class="stats"><span><b>${{esc(r.turns)}}</b> turns</span><span><b>${{esc(r.secs)}} s</b></span><span><b>$${{esc(r.cost.toFixed(2))}}</b></span><span><b>${{esc(r.out_tokens)}}</b> output tokens</span><span><b>${{esc(r.tools.length)}}</b> tool calls</span><span>skills invoked: <b>${{r.skills.length?esc(r.skills.join(', ')):'none'}}</b></span><span>subagents: <b>${{esc(r.subagents)}}</b></span></div>
 <details open><summary>Brief received (${{esc(new Blob([r.brief]).size)}} bytes)</summary><div class="bhead"><span></span><button type="button" data-copy="1">Copy brief</button></div><pre>${{esc(r.brief)}}</pre></details>
 <details><summary>Tool calls, in order (${{esc(r.tools.length)}})</summary><div class="scroll"><table class="tl"><tbody>${{tl}}</tbody></table></div></details>
 <details><summary>What the agent said along the way (${{esc(r.texts.length)}})</summary>${{r.texts.map(t=>`<div class="msg">${{esc(t)}}</div>`).join('')||'<p class="mute">Nothing between tool calls.</p>'}}</details>
 <details><summary>Final reply</summary><div class="msg">${{esc(r.result)}}</div></details>`}};
const jrows=()=>{{for(const b of document.querySelectorAll('#jsub button'))b.setAttribute('aria-pressed',b.dataset.s===jsub);for(const b of document.querySelectorAll('#jauth button'))b.setAttribute('aria-pressed',b.dataset.a===jauth);
 const rows=J.filter(e=>e.subject===jsub&&(jauth==='all'||e.author.split(':')[0]===jauth));
 document.getElementById('jrows').innerHTML=rows.map(e=>`<tr><td>${{esc(e.seq)}}</td><td>${{esc(e.author)}}</td><td>${{esc(e.kind)}}</td><td><code>${{esc(JSON.stringify(e.data))}}</code>${{e.note?`<div class="small mute">note: ${{esc(e.note)}}</div>`:''}}</td></tr>`).join('')||'<tr><td colspan="4" class="mute">No entries for this filter.</td></tr>'}};
const docs=()=>{{const k={{issue:'Issues',spec:'Specs',handoff:'Handoffs'}};document.getElementById('docs').innerHTML=['issue','spec','handoff'].map(kind=>{{const ds=DOCS.filter(d=>d.kind===kind);return `<h3>${{k[kind]}}</h3>`+(ds.map(d=>`<details><summary>${{esc(kind==='issue'?'Issue '+d.name:d.name)}}</summary><pre>${{esc(d.text)}}</pre></details>`).join('')||'<p class="mute">None in this iteration.</p>')}}).join('')}};
document.addEventListener('click',e=>{{const b=e.target.closest('button');if(!b)return;
 if(b.dataset.run)showRun(b.dataset.run);if(b.dataset.s){{jsub=b.dataset.s;jrows()}}if(b.dataset.a){{jauth=b.dataset.a;jrows()}}
 if(b.dataset.copy){{navigator.clipboard.writeText(cur.brief).then(()=>{{b.textContent='Copied'}},()=>{{b.textContent='Copy failed'}});setTimeout(()=>{{b.textContent='Copy brief'}},1600)}}}});
Promise.all(['runs.json','journal.json','docs.json'].map(f=>fetch(f).then(r=>r.json()))).then(([r,j,d])=>{{RUNS=r;J=j;DOCS=d;
 figs();chart();docs();
 document.getElementById('picks').innerHTML=RUNS.map(x=>`<button type="button" data-run="${{esc(x.run)}}" aria-pressed="false"><i style="background:${{RC[x.role]}}"></i>${{esc(x.run)}} ${{esc(x.role)}}</button>`).join('');
 const subs=[...new Set(J.map(e=>e.subject))];jsub=subs.find(s=>RUNS.some(x=>x.subject===s&&x.role!=='triager'))||subs[0];
 document.getElementById('jsub').innerHTML=subs.map(s=>`<button type="button" data-s="${{esc(s)}}">${{esc(s)}}</button>`).join('');
 document.getElementById('jauth').innerHTML=['all','runtime','agent','owner','world'].map(a=>`<button type="button" data-a="${{a}}">${{a==='all'?'All authors':a}}</button>`).join('');
 showRun((RUNS.find(x=>x.role==='reviewer')||RUNS[0]).run);jrows();
}}).catch(err=>{{document.getElementById('figs').innerHTML=`<div><b>!</b><span>Could not load the run data: ${{esc(err.message)}}</span></div>`}});
}}
</script>
</body>
</html>
'''
    open(f'{R}/iter{n}/index.html','w').write(page)
print('ok')
