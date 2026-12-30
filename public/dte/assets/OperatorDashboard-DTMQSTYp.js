import{r as e}from"./rolldown-runtime-hePW80VL.js";import{p as t}from"./vendor-charts-dxeebtVX.js";import{B as n,F as r,I as i,L as a,M as o,P as s,_ as c,a as l,b as u,d,g as f,h as p,n as m,o as ee,p as te,r as h,t as ne,v as g}from"./vendor-react-MqRQ735V.js";import{a as _,i as v,n as re,r as y,t as b}from"./index-Baf72nh7.js?v=2";import{n as ie,t as ae}from"./dateUtils-D1qHMfS7.js";var x=e(t(),1),S=class{constructor(e=0,t=`Network Error`){this.status=e,this.text=t}},C={origin:`https://api.emailjs.com`,blockHeadless:!1,storageProvider:(()=>{if(typeof localStorage<`u`)return{get:e=>Promise.resolve(localStorage.getItem(e)),set:(e,t)=>Promise.resolve(localStorage.setItem(e,t)),remove:e=>Promise.resolve(localStorage.removeItem(e))}})()},w=e=>e?typeof e==`string`?{publicKey:e}:e.toString()===`[object Object]`?e:{}:{},T=(e,t=`https://api.emailjs.com`)=>{if(!e)return;let n=w(e);C.publicKey=n.publicKey,C.blockHeadless=n.blockHeadless,C.storageProvider=n.storageProvider,C.blockList=n.blockList,C.limitRate=n.limitRate,C.origin=n.origin||t},E=async(e,t,n={})=>{let r=await fetch(C.origin+e,{method:`POST`,headers:n,body:t}),i=await r.text(),a=new S(r.status,i);if(r.ok)return a;throw a},D=(e,t,n)=>{if(!e||typeof e!=`string`)throw`The public key is required. Visit https://dashboard.emailjs.com/admin/account`;if(!t||typeof t!=`string`)throw`The service ID is required. Visit https://dashboard.emailjs.com/admin`;if(!n||typeof n!=`string`)throw`The template ID is required. Visit https://dashboard.emailjs.com/admin/templates`},O=e=>{if(e&&e.toString()!==`[object Object]`)throw`The template params have to be the object. Visit https://www.emailjs.com/docs/sdk/send/`},k=e=>e.webdriver||!e.languages||e.languages.length===0,A=()=>new S(451,`Unavailable For Headless Browser`),j=(e,t)=>{if(!Array.isArray(e))throw`The BlockList list has to be an array`;if(typeof t!=`string`)throw`The BlockList watchVariable has to be a string`},M=e=>!e.list?.length||!e.watchVariable,N=(e,t)=>e instanceof FormData?e.get(t):e[t],P=(e,t)=>{if(M(e))return!1;j(e.list,e.watchVariable);let n=N(t,e.watchVariable);return typeof n==`string`&&e.list.includes(n)},F=()=>new S(403,`Forbidden`),oe=(e,t)=>{if(typeof e!=`number`||e<0)throw`The LimitRate throttle has to be a positive number`;if(t&&typeof t!=`string`)throw`The LimitRate ID has to be a non-empty string`},se=async(e,t,n)=>{let r=Number(await n.get(e)||0);return t-Date.now()+r},I=async(e,t,n)=>{if(!t.throttle||!n)return!1;oe(t.throttle,t.id);let r=t.id||e;return await se(r,t.throttle,n)>0||(await n.set(r,Date.now().toString()),!1)},L=()=>new S(429,`Too Many Requests`),R=async(e,t,n,r)=>{let i=w(r),a=i.publicKey||C.publicKey,o=i.blockHeadless||C.blockHeadless,s=i.storageProvider||C.storageProvider,c={...C.blockList,...i.blockList},l={...C.limitRate,...i.limitRate};return o&&k(navigator)?Promise.reject(A()):(D(a,e,t),O(n),n&&P(c,n)?Promise.reject(F()):await I(location.pathname,l,s)?Promise.reject(L()):E(`/api/v1.0/email/send`,JSON.stringify({lib_version:`4.4.1`,user_id:a,service_id:e,template_id:t,template_params:n}),{"Content-type":`application/json`}))},z=e=>{if(!e||e.nodeName!==`FORM`)throw`The 3rd parameter is expected to be the HTML form element or the style selector of the form`},B=e=>typeof e==`string`?document.querySelector(e):e,V={init:T,send:R,sendForm:async(e,t,n,r)=>{let i=w(r),a=i.publicKey||C.publicKey,o=i.blockHeadless||C.blockHeadless,s=C.storageProvider||i.storageProvider,c={...C.blockList,...i.blockList},l={...C.limitRate,...i.limitRate};if(o&&k(navigator))return Promise.reject(A());let u=B(n);D(a,e,t),z(u);let d=new FormData(u);return P(c,d)?Promise.reject(F()):await I(location.pathname,l,s)?Promise.reject(L()):(d.append(`lib_version`,`4.4.1`),d.append(`service_id`,e),d.append(`template_id`,t),d.append(`user_id`,a),E(`/api/v1.0/email/send-form`,d))},EmailJSResponseStatus:S},ce=async({docNumber:e,operatorName:t,machine:n,regu:r,items:i=[],orderTime:a=new Date().toLocaleString(`id-ID`),onBehalfOf:o=null})=>{let{serviceId:s,templateId:c,publicKey:l,targetEmail:u}=y;if(!l)return console.warn(`[EmailJS] Public Key belum diatur. Set VITE_EMAILJS_PUBLIC_KEY di .env atau isi di config.js`),{success:!1,reason:`unconfigured_keys`};let d=i.map((e,t)=>`${t+1}. ${e.name} (${e.qty} ${(e.name||``).includes(`SARUNG`)?`Pasang`:`Pcs`})`).join(`
`),f=o?` (Atas Nama: ${o})`:``,p=i.map((e,t)=>`<li style="margin-bottom: 6px;"><strong>${e.name}</strong> &mdash; <span style="color: #1d4ed8; font-weight: 700;">${e.qty} ${(e.name||``).includes(`SARUNG`)?`Pasang`:`Pcs`}</span></li>`).join(``),m={to_email:u,to_name:`Ferry Fernando`,name:(t||`Operator DTE`)+f,time:a,doc_number:e,operator_name:t||`Operator DTE`,on_behalf_of:o||`-`,machine:n||`Tidak ditentukan`,regu:r||`Group A`,items_list:d,items_html:p,total_items:i.length,order_time:a,admin_url:`https://larry-drew-compounds-subscribers.trycloudflare.com`,message:`Notifikasi Order Baru DTE PT Gajah Tunggal Tbk:\n\nNo Dokumen: ${e}\nNama Operator: ${t}${f}\nMesin: ${n}\nRegu Kerja: ${r}\n\nDaftar Permintaan Barang:\n${d}\n\nWaktu Order: ${a}\n\nSilakan buka panel admin untuk memproses pengantaran.`};try{let e=await V.send(s,c,m,l);return console.log(`[EmailJS] Berhasil mengirim email notifikasi ke`,u,e.status,e.text),{success:!0,response:e}}catch(e){return console.error(`[EmailJS] Gagal mengirim email notifikasi:`,e),{success:!1,error:e}}},H=m(),U=()=>{let[e,t]=(0,x.useState)([]),[m,y]=(0,x.useState)({}),[S,C]=(0,x.useState)(!1),[w,T]=(0,x.useState)(null),[E,D]=(0,x.useState)(``),[O,k]=(0,x.useState)(``),[A,j]=(0,x.useState)(!1),[M,N]=(0,x.useState)(``),P=(0,x.useRef)({}),F=(0,x.useRef)(null),[oe,se]=(0,x.useState)(360),[I,L]=(0,x.useState)(()=>{try{return JSON.parse(localStorage.getItem(`user`)||`{}`).shift_group||`Group A`}catch{return`Group A`}}),[R,z]=(0,x.useState)(!1),[B,V]=(0,x.useState)(``),[U,le]=(0,x.useState)(!1),[W,G]=(0,x.useState)({type:``,text:``}),[ue,K]=(0,x.useState)(!1),[q,de]=(0,x.useState)([]),[fe,pe]=(0,x.useState)(!1),[me,J]=(0,x.useState)(!1),Y=(0,x.useRef)(0);(0,x.useEffect)(()=>{ge(),X(!1),he();let e=()=>{J(!1),Y.current=0,ge(),X(!1)},t=()=>{J(!0)};window.addEventListener(`online`,e),window.addEventListener(`offline`,t);let n=()=>{he()};window.addEventListener(`resize`,n);let r=setInterval(()=>{X(!1)},4e3);return()=>{window.removeEventListener(`online`,e),window.removeEventListener(`offline`,t),window.removeEventListener(`resize`,n),clearInterval(r)}},[]);let he=()=>{if(F.current){let e=F.current.offsetWidth;e>0&&se(Math.max(260,Math.min(e-6,520)))}},ge=async()=>{try{let e=localStorage.getItem(`token`),n=await _.get(`${b}/api/items`,{headers:{Authorization:`Bearer ${e}`}});Array.isArray(n.data)&&n.data.length>0&&t(n.data)}catch(e){console.error(`Fetch items error:`,e)}},X=async(e=!1)=>{e&&pe(!0);try{let t=localStorage.getItem(`token`);if(!t)return;let n=await _.get(`${b}/api/requests/me`,{headers:{Authorization:`Bearer ${t}`}});de(Array.isArray(n.data)?n.data:[]),e&&K(!0),Y.current=0,J(!1)}catch(t){console.error(t),Y.current++,Y.current>=2&&J(!0),e&&alert(`Gagal memuat riwayat permintaan`)}finally{e&&pe(!1)}},_e=(e,t=`image/jpeg`)=>{let n=e.split(`,`),r=n[0].match(/:(.*?);/),i=r?r[1]:t,a=atob(n[1]),o=new ArrayBuffer(a.length),s=new Uint8Array(o);for(let e=0;e<a.length;e++)s[e]=a.charCodeAt(e);return new Blob([o],{type:i})},ve=(e,t=960,n=.72)=>new Promise(r=>{try{let i=URL.createObjectURL(e),a=new Image;a.onload=()=>{try{let e=a.width||800,o=a.height||600;(e>t||o>t)&&(e>=o?(o=Math.round(o*t/e),e=t):(e=Math.round(e*t/o),o=t));let s=document.createElement(`canvas`);s.width=e,s.height=o;let c=s.getContext(`2d`);c.fillStyle=`#ffffff`,c.fillRect(0,0,e,o),c.drawImage(a,0,0,e,o);let l=s.toDataURL(`image/jpeg`,n),u=_e(l,`image/jpeg`);try{URL.revokeObjectURL(i)}catch{}r({blob:u,dataUrl:l,previewUrl:l})}catch{r({blob:e,dataUrl:``,previewUrl:i})}},a.onerror=()=>{r({blob:e,dataUrl:``,previewUrl:i})},a.src=i}catch{r({blob:e,dataUrl:``,previewUrl:``})}}),ye=async e=>{let t=e.target.files?.[0];if(t){j(!0),G({type:``,text:``});try{let{blob:e,dataUrl:n,previewUrl:r}=await ve(t,960,.72);T(e),D(n),k(r)}catch{T(t),k(URL.createObjectURL(t))}finally{j(!1),e.target&&(e.target.value=``)}}},be=()=>{P.current?.clear&&P.current.clear()},xe=e=>{if(!e)return`Pcs`;if(e.unit){let t=e.unit.toLowerCase();return t===`lusin`?`Lusin`:t===`box`?`Box`:t===`pcs`?`Pcs`:t===`kaleng`?`Kaleng`:t===`bks`||t===`bungkus`?`Bks`:e.unit}return(e.name||``).includes(`SARUNG`)?`Pasang`:`Pcs`},Se=e=>{if(e.is_available===!1){alert(`Stok "${e.name}" saat ini HABIS. Belum dapat dipesan.`);return}y(t=>{let n={...t};return n[e.id]===void 0?n[e.id]=1:delete n[e.id],n})},Z=(e,t)=>{y(n=>({...n,[e]:Math.max(1,t)}))},Ce=e=>{y(t=>{let n={...t};return delete n[e],n})},we=async t=>{t.preventDefault();let n=Object.keys(m);if(n.length===0){G({type:`error`,text:`Pilih minimal 1 barang terlebih dahulu.`}),window.scrollTo({top:100,behavior:`smooth`});return}for(let t of n){let n=e.find(e=>e.id===parseInt(t,10));if(n&&n.is_available===!1){G({type:`error`,text:`Barang "${n.name}" habis. Silakan hapus dari daftar.`}),window.scrollTo({top:100,behavior:`smooth`});return}}if(!w&&!E){G({type:`error`,text:`Foto bukti barang bekas wajib dilampirkan terlebih dahulu!`});return}if(!P.current||P.current.isEmpty()){G({type:`error`,text:`Tanda tangan wajib diisi pada kotak tanda tangan di atas tombol kirim!`});return}le(!0),G({type:``,text:``});try{let t=localStorage.getItem(`token`),r=typeof P.current?.getCanvas==`function`?P.current.getCanvas():P.current?._canvas||P.current,i=r.toDataURL(`image/png`),a;try{a=_e(i,`image/png`)}catch{a=await new Promise(e=>r.toBlob(e,`image/png`))}let o=n.map(e=>({item_id:parseInt(e,10),qty:m[e]})),s=w,c=E;if(s&&s.size>921600)try{let e=await ve(s,800,.68);e?.blob&&(s=e.blob),e?.dataUrl&&(c=e.dataUrl)}catch{}let l=()=>{let e=new FormData;return e.append(`items_data`,JSON.stringify(o)),s&&e.append(`photo`,s,`photo.jpg`),a&&e.append(`signature`,a,`signature.png`),e.append(`shift_group`,I),R&&B.trim()&&e.append(`on_behalf_of`,B.trim()),e},u;try{u=await _.post(`${b}/api/requests`,l(),{headers:{Authorization:`Bearer ${t}`},timeout:45e3})}catch(e){let n=e.response?.status,r=v(e,``);if(n===400&&(r.includes(`Kuota`)||r.includes(`Stok`)||r.includes(`Minimal`)||r.includes(`tidak ditemukan`))||n===401||n===403)throw e;try{u=await _.post(`${re}/api/requests`,l(),{headers:{Authorization:`Bearer ${t}`},timeout:45e3})}catch(e){let n=e.response?.status,r=v(e,``);if(n===400&&(r.includes(`Kuota`)||r.includes(`Stok`)||r.includes(`Minimal`)))throw e;u=await _.post(`${b}/api/requests`,{items_data:o,photo_base64:c||``,signature_base64:i||``,shift_group:I,on_behalf_of:R&&B.trim()?B.trim():void 0},{headers:{Authorization:`Bearer ${t}`,"Content-Type":`application/json`},timeout:45e3})}}let d=n.map(t=>{let n=e.find(e=>e.id===parseInt(t,10));return{name:n?n.name:`Item #${t}`,qty:m[t]}}),f={};try{f=JSON.parse(localStorage.getItem(`user`)||`{}`)}catch{}ce({docNumber:u.data?.doc_number||`DOC-`+Date.now(),operatorName:f.name||f.username||`Operator DTE`,machine:f.machine||`-`,regu:I,items:d,orderTime:ae(u.data?.request_date||new Date),onBehalfOf:R?B.trim():null}).catch(e=>console.error(`Email error:`,e)),G({type:`success`,text:`Berhasil mengajukan ${n.length} barang${R?` atas nama ${B.trim()}`:``}! Barang segera disiapkan admin.`}),y({}),T(null),D(``),k(``),be(),z(!1),V(``),window.scrollTo({top:100,behavior:`smooth`}),X(!1)}catch(e){console.error(`Order submission error:`,e);let t=v(e,`Gagal mengirim permintaan. Periksa koneksi internet.`);G({type:`error`,text:String(t)})}finally{le(!1)}},Q=[...e].sort((e,t)=>{let n=(e?.name||``).toUpperCase(),r=(t?.name||``).toUpperCase(),i=n.includes(`SARUNG TANGAN`)?1:n.includes(`SARUNG LENGAN`)?2:99,a=r.includes(`SARUNG TANGAN`)?1:r.includes(`SARUNG LENGAN`)?2:99;return i===a?(e?.id||0)-(t?.id||0):i-a}).filter(e=>(e?.name||``).toLowerCase().includes(M.toLowerCase())),Te=M.trim()!==``||S?Q:Q.slice(0,4),$=q.length>0?q[0]:null;
/* ===== Order DTE: alur pop-up langkah demi langkah (untuk operator senior) ===== */
let [step,setStep]=(0,x.useState)(0),
[friend,setFriend]=(0,x.useState)(!1),
[pick,setPick]=(0,x.useState)(null),
[pickQty,setPickQty]=(0,x.useState)(1),
[sigImg,setSigImg]=(0,x.useState)(''),
[warn,setWarn]=(0,x.useState)(''),
[ready,setReady]=(0,x.useState)(!1),
[sigW]=(0,x.useState)(()=>Math.max(240,Math.min(window.innerWidth-72,460))),
body=(0,x.useRef)(null);
(0,x.useEffect)(()=>{body.current&&(body.current.scrollTop=0),setWarn('')},[step]);
/* Layar cek: gulir otomatis atas ke bawah selama 5 detik, baru tombol kirim muncul */
(0,x.useEffect)(()=>{if(step!==4)return;setReady(!1);let raf,t0=performance.now(),run=now=>{let el=body.current,p=Math.min((now-t0)/5e3,1);el&&(el.scrollTop=(el.scrollHeight-el.clientHeight)*p),p<1&&(raf=requestAnimationFrame(run))};raf=requestAnimationFrame(run);let done=setTimeout(()=>{setReady(!0),setTimeout(()=>body.current?.scrollTo({top:body.current.scrollHeight,behavior:'smooth'}),80)},5e3);return()=>{cancelAnimationFrame(raf),clearTimeout(done)}},[step]);
(0,x.useEffect)(()=>{step===4&&W.type==='success'&&setStep(5)},[W]);
let h=(tag,props,...kids)=>(0,H.jsx)(tag,{...props,children:kids.length>1?kids.map((k,i)=>(0,H.jsx)(x.Fragment,{children:k},i)):kids[0]}),
btn=(label,onClick,kind,extra)=>h('button',{type:'button',className:'dtw-btn '+(kind||''),onClick,...extra},label),
chosen=Object.keys(m).map(k=>({id:k,qty:m[k],item:e.find(t=>t.id===parseInt(k,10))})).filter(t=>t.item),
fail=t=>setWarn(t),
openPick=it=>{if(it.is_available===!1)return fail('Maaf Pak, '+it.name+' sedang habis.');setWarn(''),setPick(it),setPickQty(m[it.id]||1)},
savePick=()=>{y(t=>({...t,[pick.id]:pickQty})),setPick(null)},
dropPick=()=>{Ce(pick.id),setPick(null)},
chooseWho=isFriend=>{setFriend(isFriend),z(isFriend),isFriend||(V(''),setStep(1))},
toReview=()=>{if(!P.current||P.current.isEmpty())return fail('Tanda tangan dulu ya Pak, di kotak putih.');setSigImg(P.current.getCanvas().toDataURL('image/png')),G({type:'',text:''}),setStep(4)},
restart=()=>{G({type:'',text:''}),setFriend(!1),setStep(0)},
who=R?'Teman Bapak: '+B.trim():'Bapak sendiri',
steps=['Untuk siapa?','Pilih barang','Foto barang bekas','Tanda tangan','Cek lagi'],
css=`
.dtw-ov{position:fixed;inset:0;z-index:90;background:rgba(15,23,42,.6);display:flex;align-items:center;justify-content:center;padding:10px}
.dtw-card{position:relative;background:#fff;width:100%;max-width:520px;max-height:100%;border-radius:24px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.3);animation:dtwPop .3s cubic-bezier(.3,1.4,.6,1);color:#0f172a}
.dtw-head{padding:14px 18px 10px;border-bottom:1px solid #e2e8f0}
.dtw-top{display:flex;justify-content:space-between;align-items:center;font-size:15px;font-weight:700;color:#64748b}
.dtw-x{border:0;background:#f1f5f9;border-radius:999px;min-width:44px;height:44px;padding:0 14px;font-size:15px;font-weight:800;color:#334155;cursor:pointer}
.dtw-title{font-size:23px;font-weight:800;margin:4px 0 8px}
.dtw-dots{display:flex;gap:6px}.dtw-dots i{flex:1;height:8px;border-radius:9px;background:#e2e8f0}.dtw-dots i.on{background:#2563eb}
.dtw-body{padding:16px 18px;overflow-y:auto;flex:1;min-height:0}
.dtw-foot{padding:12px 18px 16px;display:flex;gap:10px;border-top:1px solid #e2e8f0}
.dtw-btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:58px;padding:12px 16px;border-radius:16px;border:2px solid #cbd5e1;background:#fff;color:#0f172a;font-family:inherit;font-weight:800;font-size:19px;line-height:1.3;text-align:center;cursor:pointer}
.dtw-btn:active{transform:scale(.97)}
.dtw-btn.main{background:#2563eb;border-color:#2563eb;color:#fff}
.dtw-btn.send{background:#16a34a;border-color:#16a34a;color:#fff;min-height:72px;font-size:23px}
.dtw-btn.back{width:auto;flex:0 0 auto}
.dtw-btn:disabled{opacity:.6}
.dtw-who{min-height:104px;font-size:21px;margin-bottom:14px}.dtw-who span{font-size:40px}
.dtw-input{width:100%;box-sizing:border-box;font-family:inherit;font-weight:700;font-size:19px;padding:16px;border-radius:14px;border:2px solid #2563eb;margin:4px 0 12px;color:#0f172a;background:#fff}
.dtw-item{display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;text-align:left;padding:16px;margin-bottom:10px;border-radius:16px;border:2px solid #cbd5e1;background:#fff;font-family:inherit;font-weight:800;font-size:18px;line-height:1.3;color:#0f172a;cursor:pointer}
.dtw-item.on{border-color:#2563eb;background:#eff6ff}.dtw-item.off{opacity:.5}
.dtw-tag{flex:0 0 auto;font-size:16px;padding:6px 12px;border-radius:999px;background:#f1f5f9;color:#475569}.dtw-item.on .dtw-tag{background:#2563eb;color:#fff}
.dtw-pick{position:absolute;inset:0;background:rgba(15,23,42,.55);display:flex;align-items:flex-end;z-index:2}
.dtw-sheet{background:#fff;width:100%;border-radius:24px 24px 0 0;padding:20px 18px;text-align:center;animation:dtwUp .25s ease-out}
.dtw-qty{display:flex;justify-content:center;align-items:center;gap:22px;margin:14px 0}
.dtw-qty b{font-size:54px;min-width:90px}
.dtw-qty button{width:76px;height:76px;border-radius:50%;border:0;background:#2563eb;color:#fff;font-size:40px;font-weight:800;cursor:pointer}
.dtw-quick{display:flex;gap:8px;margin-bottom:12px}
.dtw-photo{width:100%;max-height:300px;object-fit:contain;border-radius:16px;background:#f1f5f9;margin-bottom:12px}
.dtw-pad{border:3px dashed #94a3b8;border-radius:16px;background:#fff;width:fit-content;max-width:100%;margin:0 auto 12px;touch-action:none;overflow:hidden}
.dtw-pad canvas{touch-action:none}
.dtw-note{font-size:17px;color:#475569;margin:0 0 14px;font-weight:600}
.dtw-warn{margin:0 18px 8px;padding:12px 14px;border-radius:12px;background:#fef2f2;color:#b91c1c;font-weight:800;font-size:17px}
.dtw-box{border:2px solid #e2e8f0;border-radius:16px;padding:14px;margin-bottom:12px}
.dtw-box small{display:block;color:#64748b;font-size:15px;font-weight:700;margin-bottom:6px}
.dtw-row{display:flex;justify-content:space-between;gap:12px;font-size:19px;font-weight:800;padding:6px 0}
.dtw-check{text-align:center;padding:8px 0 16px}
.dtw-face{font-size:76px;display:inline-block;animation:dtwLook 1s ease-in-out infinite}
.dtw-check h3{font-size:25px;margin:8px 0 2px}
.dtw-scan{position:absolute;left:0;right:0;height:6px;background:linear-gradient(90deg,transparent,#22c55e,transparent);box-shadow:0 0 22px 8px rgba(34,197,94,.35);pointer-events:none;animation:dtwScan 5s linear forwards;z-index:1}
.dtw-load{height:14px;border-radius:9px;background:#e2e8f0;overflow:hidden}.dtw-load i{display:block;height:100%;background:#16a34a;animation:dtwFill 5s linear forwards}
.dtw-pop{animation:dtwPop .45s cubic-bezier(.3,1.6,.5,1)}
@keyframes dtwPop{from{transform:scale(.8);opacity:0}}
@keyframes dtwUp{from{transform:translateY(100%)}}
@keyframes dtwLook{0%,100%{transform:translateX(-22px) rotate(-12deg)}50%{transform:translateX(22px) rotate(12deg)}}
@keyframes dtwScan{from{top:0}to{top:calc(100% - 6px)}}
@keyframes dtwFill{from{width:0}to{width:100%}}
`,
who0=h('div',{},
 h('p',{className:'dtw-note'},'Barang ini untuk siapa, Pak?'),
 btn(h('div',{},h('span',{},'🙋'),h('div',{},'Untuk Bapak sendiri')),()=>chooseWho(!1),'dtw-who'+(friend?'':' main')),
 btn(h('div',{},h('span',{},'🤝'),h('div',{},'Untuk teman Bapak')),()=>chooseWho(!0),'dtw-who'+(friend?' main':'')),
 friend&&h('div',{},
  h('p',{className:'dtw-note'},'Tulis nama temannya:'),
  h('input',{className:'dtw-input',value:B,placeholder:'Contoh: Budi',onChange:t=>{V(t.target.value),setWarn('')}}),
  btn('Lanjut ➜',()=>B.trim()?setStep(1):fail('Isi dulu nama temannya ya Pak.'),'main'))),
items1=h('div',{},
 h('p',{className:'dtw-note'},'Tekan barang yang Bapak perlukan.'),
 e.length===0?h('p',{className:'dtw-note'},'Memuat daftar barang…'):Q.map(it=>(0,H.jsxs)('button',{type:'button',className:'dtw-item'+(m[it.id]?' on':'')+(it.is_available===!1?' off':''),onClick:()=>openPick(it),children:[h('span',{},it.name),h('span',{className:'dtw-tag'},it.is_available===!1?'HABIS':m[it.id]?'✓ '+m[it.id]+' '+xe(it):'Pilih')]},it.id))),
photo2=h('div',{},
 h('p',{className:'dtw-note'},'Foto barang bekas atau yang rusak.'),
 O?h('img',{src:O,className:'dtw-photo',alt:'Foto barang bekas'}):null,
 A?h('p',{className:'dtw-note'},'Sebentar Pak, foto sedang diproses…'):null,
 h('label',{htmlFor:'direct-camera-input',className:'dtw-btn'+(O?'':' main'),style:{marginBottom:12,minHeight:O?58:120}},O?'📷 Foto ulang':'📷 Tekan untuk ambil foto'),
 h('label',{htmlFor:'camera-input',className:'dtw-btn'},'🖼️ Pilih dari galeri')),
review4=h('div',{},
 h('div',{className:'dtw-check'},h('div',{className:'dtw-face'},'🧐🔍'),h('h3',{},'Dicek dulu semua ya, Pak!'),h('div',{className:'dtw-note'},ready?'Kalau sudah benar, tekan tombol hijau di bawah.':'Pelan-pelan, jangan buru-buru… ☕')),
 h('div',{className:'dtw-box'},h('small',{},'UNTUK'),h('div',{className:'dtw-row'},who),h('small',{},I.replace('Group ','Regu '))),
 h('div',{className:'dtw-box'},h('small',{},'BARANG'),chosen.map(t=>(0,H.jsxs)('div',{className:'dtw-row',children:[h('span',{},t.item.name),h('span',{},t.qty+' '+xe(t.item))]},t.id))),
 h('div',{className:'dtw-box'},h('small',{},'FOTO'),h('img',{src:O,className:'dtw-photo',alt:'Foto'})),
 h('div',{className:'dtw-box'},h('small',{},'TANDA TANGAN'),h('img',{src:sigImg,className:'dtw-photo',alt:'Tanda tangan'})),
 ready?h('div',{className:'dtw-pop'},W.type==='error'&&W.text?h('div',{className:'dtw-warn',style:{margin:'0 0 12px'}},String(W.text)):null,
  btn(U?'Sedang mengirim…':'✅ KIRIM SEKARANG',()=>we({preventDefault(){}}),'send',{disabled:U}),
  W.type==='error'&&String(W.text).includes('Kuota')&&!R?h('div',{style:{marginTop:10}},btn('🤝 Ganti: untuk teman Bapak',()=>{G({type:'',text:''}),chooseWho(!0),setStep(0)})):null)
 :h('div',{},h('div',{className:'dtw-load'},h('i',{})),h('p',{className:'dtw-note',style:{textAlign:'center',marginTop:8}},'Tombol kirim muncul sebentar lagi…'))),
done5=h('div',{className:'dtw-check dtw-pop'},h('div',{style:{fontSize:90}},'🎉'),h('h3',{},'Sudah terkirim, Pak!'),h('p',{className:'dtw-note'},'Barang segera disiapkan admin. Terima kasih 🙏'),btn('Selesai',()=>{G({type:'',text:''}),setStep(-1)},'main'),h('div',{style:{marginTop:12}},btn('Pesan lagi',restart))),
back=to=>btn('← Kembali',()=>setStep(to),'back'),
foot=step===1?[back(0),btn(chosen.length?'Lanjut ('+chosen.length+' barang) ➜':'Pilih barang dulu',()=>chosen.length?setStep(2):fail('Pilih minimal 1 barang ya Pak.'),'main')]
 :step===2?[back(1),btn('Lanjut ➜',()=>A?fail('Tunggu sebentar, foto masih diproses.'):(w||E)?setStep(3):fail('Ambil foto dulu ya Pak.'),'main')]
 :step===3?[back(2),btn('Lanjut ➜',toReview,'main')]
 :step===4?[btn('← Perbaiki lagi',()=>{G({type:'',text:''}),setStep(1)},'',{disabled:U})]:null;
return(0,H.jsxs)('div',{style:{width:'100%',maxWidth:'100%',overflowX:'hidden'},children:[
h('style',{},css),
h('input',{id:'camera-input',type:'file',accept:'image/*',onChange:ye,style:{display:'none'}}),
h('input',{id:'direct-camera-input',type:'file',accept:'image/*',capture:'environment',onChange:ye,style:{display:'none'}}),
me&&h('div',{style:{position:'fixed',top:8,left:'50%',transform:'translateX(-50%)',zIndex:99999,background:'#dc2626',color:'#fff',padding:'8px 16px',borderRadius:30,fontSize:14,fontWeight:700,whiteSpace:'nowrap'}},'Internet terputus, menyambung lagi…'),
h('div',{style:{maxWidth:520,margin:'28px auto',padding:'0 6px'}},
 h('h2',{style:{textAlign:'center',fontSize:25,margin:'0 0 18px',color:'var(--text-main)'}},'Permintaan Alat Kerja'),
 btn('🛒 Mulai Pesan Barang',restart,'main',{style:{minHeight:92,fontSize:23,marginBottom:14}}),
 btn($?.status==='approved'?'📋 Riwayat (terakhir: DISETUJUI)':$?.status==='pending'?'📋 Riwayat (terakhir: MENUNGGU)':$?.status==='rejected'?'📋 Riwayat (terakhir: DITOLAK)':'📋 Riwayat pesanan',()=>X(!0))),
/* Selalu terpasang (hanya disembunyikan) supaya tanda tangan tidak hilang saat pindah langkah */
(0,H.jsx)('div',{className:'dtw-ov',style:{display:step<0?'none':'flex'},role:'dialog','aria-modal':!0,children:(0,H.jsxs)('div',{className:'dtw-card',children:[
 step<5&&h('div',{className:'dtw-head'},
  h('div',{className:'dtw-top'},h('span',{},'Langkah '+(step+1)+' dari 5'),h('button',{type:'button',className:'dtw-x',disabled:U,onClick:()=>setStep(-1)},'✕ Tutup')),
  h('div',{className:'dtw-title'},steps[step]||''),
  h('div',{className:'dtw-dots'},[0,1,2,3,4].map(i=>(0,H.jsx)('i',{className:i<=step?'on':''},i)))),
 (0,H.jsxs)('div',{className:'dtw-body',ref:body,children:[
  step===0&&who0, step===1&&items1, step===2&&photo2,
  (0,H.jsxs)('div',{style:{display:step===3?'block':'none'},children:[
   h('p',{className:'dtw-note'},'Tanda tangan pakai jari di kotak ini.'),
   h('div',{className:'dtw-pad'},(0,H.jsx)(ne,{penColor:'#0f172a',clearOnResize:!1,canvasProps:{width:sigW,height:220,className:'sigCanvas'},ref:P,onBegin:()=>setWarn('')})),
   btn('↺ Ulangi tanda tangan',be)]}),
  step===4&&review4, step===5&&done5]}),
 step===4&&!ready&&h('div',{className:'dtw-scan'}),
 warn&&h('div',{className:'dtw-warn',role:'alert'},warn),
 foot&&(0,H.jsx)('div',{className:'dtw-foot',children:foot.map((f,i)=>(0,H.jsx)(x.Fragment,{children:f},i))}),
 pick&&h('div',{className:'dtw-pick',onClick:()=>setPick(null)},(0,H.jsxs)('div',{className:'dtw-sheet',onClick:t=>t.stopPropagation(),children:[
  h('div',{style:{fontSize:21,fontWeight:800}},pick.name),
  h('p',{className:'dtw-note',style:{margin:'6px 0 0'}},'Berapa '+xe(pick)+', Pak?'),
  (0,H.jsxs)('div',{className:'dtw-qty',children:[h('button',{type:'button','aria-label':'Kurangi',onClick:()=>setPickQty(t=>Math.max(1,t-1))},'−'),h('b',{},pickQty),h('button',{type:'button','aria-label':'Tambah',onClick:()=>setPickQty(t=>Math.min(99,t+1))},'+')]}),
  h('div',{className:'dtw-quick'},[1,2,3,5].map(v=>(0,H.jsx)('button',{type:'button',className:'dtw-btn'+(pickQty===v?' main':''),onClick:()=>setPickQty(v),children:v},v))),
  btn('✓ Pilih '+pickQty+' '+xe(pick),savePick,'main'),
  h('div',{style:{marginTop:10}},m[pick.id]?btn('Batalkan barang ini',dropPick):btn('Tidak jadi',()=>setPick(null)))]}))
]})}),
ue&&(0,H.jsx)(`div`,{className:`modal-overlay`,onClick:()=>K(!1),children:(0,H.jsxs)(`div`,{className:`modal-content-clean`,onClick:e=>e.stopPropagation(),children:[(0,H.jsxs)(`div`,{style:{display:`flex`,justifyContent:`space-between`,alignItems:`center`,marginBottom:`16px`},children:[(0,H.jsxs)(`div`,{style:{display:`flex`,alignItems:`center`,gap:`8px`},children:[(0,H.jsx)(g,{size:20,color:`var(--primary)`}),(0,H.jsx)(`h3`,{style:{margin:0,fontSize:`1.2rem`,fontWeight:`800`},children:`Riwayat Permintaan`})]}),(0,H.jsx)(`button`,{onClick:()=>K(!1),className:`btn-modern btn-modern-outline btn-modern-sm`,children:(0,H.jsx)(h,{size:16})})]}),fe?(0,H.jsx)(`div`,{style:{textAlign:`center`,padding:`24px`},children:`Memuat...`}):q.length===0?(0,H.jsx)(`div`,{style:{textAlign:`center`,padding:`24px`,color:`var(--text-muted)`},children:`Belum ada riwayat permintaan.`}):(0,H.jsx)(`div`,{className:`table-container-modern`,children:(0,H.jsxs)(`table`,{className:`table-modern`,children:[(0,H.jsx)(`thead`,{children:(0,H.jsxs)(`tr`,{children:[(0,H.jsx)(`th`,{children:`Waktu`}),(0,H.jsx)(`th`,{children:`Regu`}),(0,H.jsx)(`th`,{children:`Barang`}),(0,H.jsx)(`th`,{children:`Jumlah`}),(0,H.jsx)(`th`,{children:`Status`})]})}),(0,H.jsx)(`tbody`,{children:q.map(e=>(0,H.jsxs)(`tr`,{children:[(0,H.jsx)(`td`,{style:{whiteSpace:`nowrap`,fontWeight:`600`,fontSize:`0.85rem`},children:ie(e.request_date)}),(0,H.jsx)(`td`,{children:(0,H.jsx)(`span`,{style:{fontSize:`0.75rem`,fontWeight:`800`,padding:`2px 8px`,borderRadius:`999px`,background:`#eef2ff`,color:`#4338ca`},children:e.shift_group||I})}),(0,H.jsxs)(`td`,{style:{fontWeight:`700`},children:[(0,H.jsx)(`div`,{children:e.item_name}),e.on_behalf_of&&(0,H.jsxs)(`div`,{style:{fontSize:`0.74rem`,color:`#b45309`,fontWeight:`700`},children:[`👥 a/n `,e.on_behalf_of]})]}),(0,H.jsxs)(`td`,{style:{fontWeight:`800`,color:`var(--primary)`},children:[e.qty||1,` `,(e.item_name||``).includes(`SARUNG`)?`Pasang`:`Pcs`]}),(0,H.jsx)(`td`,{children:(0,H.jsx)(`span`,{className:`badge-status badge-${e.status}`,children:e.status===`approved`?`Disetujui`:e.status===`rejected`?`Ditolak`:`Menunggu`})})]},e.id))})]})})]})})]})};export{U as default};
