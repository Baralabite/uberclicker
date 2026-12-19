import {ManualClient} from './manual-client.js';
const $=s=>document.querySelector(s);
const slides=[
 ['Opening slide','Advance from the phone to bring the next slide on screen.'],
 ['The live cue','This slide appeared when the receiver accepted a Next cue.'],
 ['Closing slide','Tap Previous on the phone to return to the live cue slide.']
];
let index=0,room='',timer;
const access=new URLSearchParams(location.search);
let key=new URLSearchParams(location.hash.slice(1)).get('key')||'';
const client=new ManualClient((ok,text)=>{
 $('#status').textContent=text;
 clearTimeout(timer);
 if(!ok && room && document.visibilityState==='visible') timer=setTimeout(connect,3000);
},direction=>{
 index=(index+(direction==='next'?1:-1)+slides.length)%slides.length;
 $('#sequence').textContent='SLIDE '+(index+1)+' / 3';
 [$('#title').textContent,$('#caption').textContent]=slides[index];
 return true;
});
function connect(){client.connect('wss://api.clikka.org/v1/rooms/'+room+'/manual');}
async function stage(code){
 const res=await fetch('/stage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({store:access.get('stage'),password:key,code})});
 const data=await res.json(); if(!res.ok)throw Error(data.error);
 $('#access').hidden=true;$('#pair').hidden=false;
 if(!room){room=data.room; connect();}
}
$('#link').onsubmit=async e=>{e.preventDefault();$('#link button').disabled=true;$('#error').textContent='';try{
 await stage($('#code').value.toUpperCase().replace(/[\s-]/g,''));$('#code').value='';$('#error').textContent='Phone linked. Try the Next arrow.';
}catch(e){$('#error').textContent=e.message;}finally{$('#link button').disabled=false}};
document.addEventListener('visibilitychange',()=>{if(!room)return;if(document.visibilityState==='hidden')client.disconnect();else connect()});
async function unlock(){try{await stage()}catch(e){$('#pair').hidden=true;$('#access').hidden=false;$('#status').textContent=e.message;}}
$('#unlock').onsubmit=async e=>{e.preventDefault();key=$('#access-key').value;await unlock()};
if(key)void unlock();else{$('#access').hidden=false;$('#pair').hidden=true;$('#status').textContent='Enter your review access code.';}
