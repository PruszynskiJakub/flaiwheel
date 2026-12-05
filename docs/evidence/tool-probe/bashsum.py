import json,sys
for f in sys.argv[1:]:
    calls={}; order=[]
    for l in open(f):
        try: e=json.loads(l)
        except: continue
        t=e.get("type")
        if t=="assistant":
            for c in e["message"]["content"]:
                if c["type"]=="tool_use": calls[c["id"]]=[c["name"], c["input"].get("command") or c["input"].get("file_path") or c["input"].get("skill"), None]; order.append(c["id"])
        elif t=="user" and isinstance(e["message"].get("content"),list):
            for c in e["message"]["content"]:
                if c.get("type")=="tool_result" and c["tool_use_id"] in calls:
                    r=c.get("content"); r=r if isinstance(r,str) else json.dumps(r)
                    calls[c["tool_use_id"]][2]=("ERR " if c.get("is_error") else "OK  ")+r.replace("\n"," | ")[:110]
        elif t=="result":
            res=e
    print("==",f.split('/')[-1])
    for i in order: n,cmd,r=calls[i]; print(f"  {n:6} {str(cmd)[:60]:60} -> {r}")
    try: print("  denials:",[ (d.get('tool_name'), (d.get('tool_input') or {}).get('command') or (d.get('tool_input') or {}).get('file_path')) for d in res.get('permission_denials',[])], "turns",res.get("num_turns"))
    except NameError: print("  NO RESULT LINE")
