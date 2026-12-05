import json,sys
for f in sys.argv[1:]:
    print("==",f)
    for l in open(f):
        try: e=json.loads(l)
        except: print("RAW",l[:200]); continue
        t=e.get("type")
        if t=="system" and e.get("subtype")=="init":
            print(" tools(non-mcp):",[x for x in e.get("tools") if not x.startswith("mcp__")]); print(" codeword skills:",[s for s in e.get("skills",[]) if "flaiwheel" in s or "review" in s], "nskills",len(e.get("skills",[]))); print(" slash:",[s for s in e.get("slash_commands",[]) if "code" in s])
        elif t=="assistant":
            for c in e["message"]["content"]:
                if c["type"]=="tool_use": print(" TOOL_USE",c["name"],json.dumps(c["input"])[:200])
                elif c["type"]=="text": print(" TEXT",c["text"][:300])
        elif t=="user":
            for c in e["message"].get("content",[]) if isinstance(e["message"].get("content"),list) else []:
                if c.get("type")=="tool_result": print(" RESULT",str(c.get("content"))[:200])
        elif t=="result": print(" RESULT_FINAL",e.get("subtype"),e.get("is_error"),repr(e.get("result"))[:300],"turns",e.get("num_turns"),"cost",e.get("total_cost_usd"))
        elif t=="system": print(" SYS",e.get("subtype"),json.dumps(e)[:250])
