const origin = "https://app.clikka.org";
export default { async fetch(request,env) {
  const url = new URL(request.url);
  if (url.pathname !== "/stage") return env.ASSETS.fetch(request);
  const reply = (data,status=200) => Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
  if(request.method !== "POST" || request.headers.get("Origin") !== url.origin) return reply({error:"Open the review stage in your browser."},403);
  try {
    const {store,password,code} = await request.json();
    const stages=JSON.parse(env.STAGES);
    const stage=Object.hasOwn(stages,store) && stages[store];
    if(!stage || password !== stage.access) return reply({error:"Use the access link from your review notes."},403);
    if(code && !/^[A-Z2-9]{8}$/.test(code)) return reply({error:"Enter the eight characters from the phone."},400);
    const headers={"Content-Type":"application/json",Origin:origin};
    const login=await fetch(origin+"/api/auth/sign-in/email",{method:"POST",headers,body:JSON.stringify({email:stage.email,password:stage.password})});
    if(!login.ok) return reply({error:"Review access could not be verified. Use the link from your review notes."},403);
    headers.Cookie=login.headers.getSetCookie().map(x=>x.split(";")[0]).join("; ");
    async function api(path,body) {
      const res=await fetch(origin+path,{headers,method:body?"POST":"GET",body:body?JSON.stringify(body):undefined});
      const json=await res.json();
      if(!res.ok) throw Error(json.error || "The stage could not connect. Please retry.");
      return json;
    }
    if(code) await api("/api/clickers/link",{code});
    const {devices,rooms}=await api("/api/account");
    if(!rooms.some(r=>r.id===stage.room && !r.revoked)) throw Error("Review channel unavailable.");
    const routes=devices.filter(d=>!d.channels.includes(stage.room)).map(d=>({id:d.id,channels:[stage.room]}));
    if(routes.length) await api("/api/clickers/routes",{routes});
    return reply({room:stage.room,devices:devices.length});
  } catch(e){return reply({error:e.message||"Check the connection and try again."},400);}
}};
