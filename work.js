const $=id=>document.getElementById(id), defaults={rate:0,base:0,extra:0,major:0,major2:0,ret:0,panier:0,trajet:0,transport:0,days:0,bonus:0,mon:0,tue:0,wed:0,thu:0,fri:0,sat:0,sun:0};const emptyState=()=>({settings:{...defaults},entries:{},pause:true,preferences:{}});let state=emptyState(),dayDraft=false;
const persist=()=>window.htAccount.save(JSON.parse(JSON.stringify(state)));
const tr=value=>window.chronovaI18n.t(value), uiLocale=()=>window.chronovaI18n.locale();
let premiumUntil = 0, premiumExpiryTimer, historyLimit = 40, adminAccess = false, resetInProgress = false;
let birthdayScope = '';
const birthdayAnimationDates = new Map();
const reducedBirthdayMotion = matchMedia('(prefers-reduced-motion: reduce)');

const localDate=(d=new Date())=>{return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};$('day').value=localDate();$('month').value=localDate().slice(0,7);$('driveMonth').value=$('month').value;const fmt=m=>`${m<0?'−':''}${Math.floor(Math.abs(m)/60)} h ${String(Math.round(Math.abs(m)%60)).padStart(2,'0')}`;const euro=n=>n.toLocaleString('fr-FR',{style:'currency',currency:'EUR'});const isSaturday=d=>new Date(d+'T12:00:00').getDay()===6;const target=d=>60*state.settings[['sun','mon','tue','wed','thu','fri','sat'][new Date(d+'T12:00:00').getDay()]];const mins=t=>{let [h,m]=t.split(':').map(Number);return h*60+m};function autoWeekend(d){return /^\d{4}-\d{2}-\d{2}$/.test(d)&&[0,6].includes(new Date(d+'T12:00:00').getDay())&&target(d)===0?{k:'Week-end',w:0,d:0,t:target(d),start:'00:00',end:'00:00',pause:false,interventions:[],automatic:true}:undefined}function entryFor(d){return state.entries[d]||autoWeekend(d)}function monthRows(month){if(!/^\d{4}-\d{2}$/.test(month))return [];const [y,m]=month.split('-').map(Number);return Array.from({length:new Date(y,m,0).getDate()},(_,i)=>{const d=month+'-'+String(i+1).padStart(2,'0');return [d,entryFor(d)]}).filter(([,e])=>e)}function calc(){let a=mins($('start').value),b=mins($('end').value),t=target($('day').value),k=$('kind').value,w=k==='Travail'?Math.max(0,b-a-(state.pause?60:0)):0;return {interventions:readSites(),mission:readSites()[0]?.name||'',siteAddress:readSites()[0]?.address||'',w,d:k==='Travail'||k==='Absence'?w-t:0,t,k,start:$('start').value,end:$('end').value,pause:state.pause}}function balance(rows,month){let plus=0,minus=0;for(const [d,e] of rows){if(d.slice(0,7)>month)continue;plus+=Math.max(0,e.d);minus+=Math.max(0,-e.d)}return {plus,minus,offset:Math.min(plus,minus),net:plus-minus}}function driving(){const month=$('driveMonth').value;return {days:0,hours:0,rate:0,add:false,...state.driving?.[month]}}function renderDriving(){const d=driving();for(const [id,k] of [['driveDays','days'],['driveHours','hours'],['driveRate','rate']])$(id).value=d[k];$('driveAdd').checked=d.add;const amount=d.days*d.hours*d.rate;$('driveTotal').textContent=fmt(Math.round(d.days*d.hours*60));$('driveGross').textContent=euro(amount);$('driveNet').textContent=tr('Net estimé :')+' '+euro(amount*(1-state.settings.ret/100));return d.add?amount:0}function entrySites(e){const list=Array.isArray(e?.interventions)?e.interventions.map(x=>({...x})): (e?.mission||e?.siteAddress)?[{name:e.mission||'',address:e.siteAddress||''}]:[];if(e?.note){if(!list.length)list.push({name:'',address:''});list[0].note=[list[0].note,e.note].filter(Boolean).join('\n');}return list;}
function readSites(){return Array.from($('sites').children).map(c=>({name:c.querySelector('.sav-name').value.trim(),address:c.querySelector('.sav-address').value.trim(),note:c.querySelector('.sav-note').value,photos:[...c.photos],gps:c.gps||null})).filter(x=>x.name||x.address||x.note||x.photos.length||x.gps)}
function compressPhoto(file){return new Promise((resolve,reject)=>{const img=new Image(),url=URL.createObjectURL(file);img.onload=()=>{try{const scale=Math.min(1,1000/Math.max(img.width,img.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);resolve(canvas.toDataURL('image/jpeg',.65));}catch(e){reject(e)}finally{URL.revokeObjectURL(url)}};img.onerror=()=>{URL.revokeObjectURL(url);reject(Error('Image illisible'))};img.src=url;});}
function showPhotos(c){const area=c.querySelector('.sav-photos');area.replaceChildren();c.photos.forEach((src,i)=>{if(!/^data:image\/jpeg;base64,/.test(src))return;const item=document.createElement('div'),img=document.createElement('img'),btn=document.createElement('button');img.src=src;img.alt='Photo '+(i+1);img.tabIndex=0;img.onclick=()=>openGallery(c.photos,i);img.onkeydown=e=>{if(e.key==='Enter')openGallery(c.photos,i)};btn.type='button';btn.className='alt';btn.textContent=tr('Supprimer');btn.onclick=()=>{c.photos.splice(i,1);showPhotos(c);updateSite()};item.append(img,btn);area.append(item)});}
function wazeURL(a,g){if(g&&Number.isFinite(g.lat)&&Number.isFinite(g.lon))return `https://waze.com/ul?ll=${g.lat},${g.lon}&navigate=yes`;return 'https://waze.com/ul?q='+encodeURIComponent(a)+'&navigate=yes'}
function updateSite(){const list=readSites();$('siteSummary').textContent=list.length?list.length+' '+(window.chronovaI18n.getLanguage()==='fr'?'chantier'+(list.length>1?'s':''):tr('chantier(s)')):tr('Aucune intervention');Array.from($('sites').children).forEach((c,i)=>{c.querySelector('.sav-number').textContent=String(i+1).padStart(2,'0');c.querySelector('strong').textContent=c.querySelector('.sav-name').value.trim()||tr('Nouveau chantier');const count=c.photos?.length||0;c.querySelector('.sav-photo-count').textContent=count+' photo'+(count!==1?'s':'');c.querySelector('.sav-address-text').textContent=c.querySelector('.sav-address').value.trim()||(c.gps?tr('Position GPS enregistrée'):tr('Adresse non renseignée'));c.querySelector('.sav-preview-note').classList.toggle('sav-empty',!c.querySelector('.sav-note').value.trim());const a=c.querySelector('.sav-address').value.trim();for(const link of c.querySelectorAll('a')){link.hidden=!a&&!c.gps;if(a||c.gps)link.href=wazeURL(a,c.gps);else link.removeAttribute('href')}c.querySelector('.sav-link').textContent=a||(c.gps?'Position GPS enregistrée':'');});}
async function locateSite(c){
 const status=c.querySelector('.sav-gps-status'),button=c.querySelector('.sav-gps'),field=c.querySelector('.sav-address');
 if(!navigator.geolocation||!window.isSecureContext){status.textContent='GPS indisponible : ouvre l’application sur son adresse HTTPS.';return;}
 if(!confirm(tr('Autoriser la recherche d’adresse ? Les coordonnées seront transmises au service public de géocodage français.')))return;
 c.locating=true;button.disabled=true;field.disabled=true;status.textContent='Recherche GPS haute précision…';
 try{
 const g=await new Promise((resolve,reject)=>{let best=null,id,timer,done=false;const finish=(error)=>{if(done)return;done=true;clearTimeout(timer);if(id!==undefined)navigator.geolocation.clearWatch(id);best?resolve(best):reject(error||new Error('Position indisponible'));};timer=setTimeout(()=>finish(new Error('Délai dépassé')),25000);id=navigator.geolocation.watchPosition(p=>{const x=p.coords;if(!best||x.accuracy<best.accuracy)best={lat:x.latitude,lon:x.longitude,accuracy:x.accuracy};status.textContent='Précision estimée : '+Math.ceil(best.accuracy)+' m — recherche en cours';if(best.accuracy<=5)finish();},e=>{if(e.code===1)finish(new Error('Autorisation GPS refusée'));},{enableHighAccuracy:true,maximumAge:0,timeout:20000});});
 if(!c.isConnected)return;
 if(g.accuracy>5&&!confirm('Précision estimée : '+Math.ceil(g.accuracy)+' m. Utiliser cette position malgré tout ?')){status.textContent='Position non enregistrée.';return;}
 c.gps=g;field.value='';status.textContent='GPS : ± '+Math.ceil(g.accuracy)+' m. Recherche de l’adresse…';updateSite();
 try{const r=await fetch('https://data.geopf.fr/geocodage/reverse?lon='+g.lon+'&lat='+g.lat+'&limit=1&index=address',{signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error();const j=await r.json();const a=j.features?.[0]?.properties?.label;if(!a)throw Error();field.value=a;status.textContent='GPS : ± '+Math.ceil(g.accuracy)+' m. Adresse proposée à vérifier.';}catch{status.textContent='GPS : ± '+Math.ceil(g.accuracy)+' m. Adresse indisponible ; Waze utilise les coordonnées. Tu peux relancer la recherche.';}updateSite();
 }catch(e){status.textContent=e.message||'Localisation impossible.';}finally{c.locating=false;button.disabled=false;field.disabled=false;}
}
function addSite(data={}){const c=document.createElement('details');c.className='sav-card';c.open=!data.name&&!data.address&&!data.note&&!data.photos?.length;c.innerHTML='<summary class="sav-head"><span class="sav-number"></span><span class="sav-title"><strong></strong><small class="sav-meta">CHANTIER SAV</small></span><svg class="sav-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg><span class="sav-preview"><span class="sav-preview-address"><svg class="premium-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2"/></svg><span class="sav-address-text"></span></span><span class="sav-preview-tools"><span class="sav-preview-waze"><svg class="premium-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 11 18-8-8 18-2-8z"/></svg>Waze</span><span class="sav-preview-note"><svg class="premium-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 8h8m-8 4h8m-8 4h5"/></svg>Note</span><span class="sav-preview-photos"><svg class="premium-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="15" rx="3"/><circle cx="12" cy="13" r="4"/><path d="m8 6 2-3h4l2 3"/></svg><span class="sav-photo-count"></span></span></span></span></summary><div class="sav-body"><label>Nom du chantier<input class="sav-name" placeholder="Nom du chantier"></label><label>Adresse complète<input class="sav-address" placeholder="Rue, code postal, ville"></label><button type="button" class="alt sav-gps"><svg class="premium-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/><circle cx="12" cy="12" r="2"/></svg>Localiser le chantier</button><small class="sav-gps-status" aria-live="polite"></small><a class="sav-link" target="_blank" rel="noopener noreferrer" hidden></a><a class="waze" target="_blank" rel="noopener noreferrer" hidden>Ouvrir dans Waze ↗</a><label>Compte rendu de l’intervention<textarea class="sav-note" rows="4" placeholder="Travaux réalisés, constat, suite à prévoir…"></textarea></label><div class="sav-photo-actions"><label><svg class="premium-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="15" rx="3"/><circle cx="12" cy="13" r="4"/><path d="m8 6 2-3h4l2 3"/></svg>Prendre une photo<input class="sav-camera" type="file" accept="image/*" capture="environment"></label><label><svg class="premium-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="2"/><path d="m3 17 6-5 4 4 4-6 4 5"/></svg>Choisir des photos<input class="sav-gallery" type="file" accept="image/*" multiple></label></div><div class="sav-photos"></div><small class="sav-photo-status" aria-live="polite"></small><button type="button" class="alt sav-delete">Supprimer le chantier</button></div>';window.chronovaI18n.localize(c);c.querySelector('.sav-preview-waze').onclick=e=>{e.preventDefault();e.stopPropagation();const a=c.querySelector('.sav-address').value.trim();if(a||c.gps)window.open(wazeURL(a,c.gps),'_blank','noopener,noreferrer');else{c.open=true;c.querySelector('.sav-address').focus()}};c.querySelector('.sav-name').value=data.name||'';c.querySelector('.sav-address').value=data.address||'';c.gps=data.gps||null;c.querySelector('.sav-gps-status').textContent=c.gps?'Précision GPS estimée : '+Math.ceil(c.gps.accuracy)+' m':'';c.querySelector('.sav-gps').onclick=()=>{dayDraft=true;return locateSite(c)};c.querySelector('.sav-address').addEventListener('input',()=>{c.gps=null;c.querySelector('.sav-gps-status').textContent='Adresse modifiée manuellement.'});c.photos=Array.isArray(data.photos)?[...data.photos]:[];c.querySelector('.sav-note').value=data.note||'';showPhotos(c);for(const input of c.querySelectorAll('input[type=file]'))input.onchange=async()=>{dayDraft=true;const files=Array.from(input.files),status=c.querySelector('.sav-photo-status');input.value='';c.pending=(c.pending||0)+1;status.textContent='Traitement des photos…';try{for(const file of files)c.photos.push(await compressPhoto(file));status.textContent='Photos prêtes à enregistrer.';}catch{status.textContent='Une photo n’a pas pu être lue. Essaie une image JPEG.';}finally{c.pending--;showPhotos(c);updateSite()}};c.addEventListener('input',updateSite);c.querySelector('.sav-delete').onclick=()=>{if(confirm(tr('Supprimer ce chantier et ses photos de la journée ?'))){dayDraft=true;c.remove();updateSite()}};$('sites').append(c);c.addEventListener('toggle',()=>{if(c.open)for(const other of $('sites').children)if(other!==c)other.open=false});updateSite();}
$('addSite').onclick=()=>{dayDraft=true;for(const c of $('sites').children)c.open=false;addSite();$('sites').lastElementChild.querySelector('input').focus()};
function renderMonthlyLive(){
  const month=$('driveMonth').value, settings=state.settings;
  const entries=new Map(Object.entries(state.entries).filter(([day])=>day.startsWith(month+'-')));
  const selected=$('day').value;
  if(selected.startsWith(month+'-') && (progressEntered || state.running?.day===selected)) entries.set(selected,calc());
  if(state.running?.day===localDate() && state.running.day.startsWith(month+'-') && state.running.day!==selected){
    const worked=Math.max(0,mins(now())-mins(state.running.start)-(state.pause?60:0));
    entries.set(state.running.day,{k:'Travail',w:worked});
  }
  let minutes=0,days=0;
  for(const entry of entries.values()) if(entry.k==='Travail' && Number(entry.w)>0){minutes+=Number(entry.w);days++;}
  const base=minutes/60*settings.rate, drivingAmount=renderDriving(), bonus=Number(settings.bonus)||0;
  const gross=base+drivingAmount+bonus;
  $('gross').textContent=euro(gross);
  $('net').textContent=euro(gross*(1-settings.ret/100));
  $('monthlyWorked').textContent=fmt(minutes);
  $('monthlyDays').textContent=window.chronovaI18n.getLanguage()==='fr'?days+' jour'+(days===1?'':'s')+' travaillé'+(days===1?'':'s'):days+' '+tr('jour(s) travaillé(s)');
  const label=/^\d{4}-\d{2}$/.test(month)?new Date(month+'-01T12:00:00').toLocaleDateString(uiLocale(),{month:'long',year:'numeric'}):'';
  $('payMonthLabel').textContent=label;
  $('detail').replaceChildren();
  for(const [label,value] of [['Heures saisies × taux horaire',base],['Primes renseignées',bonus],['Conduite ajoutée',drivingAmount],['Indemnités indicatives (hors total)',(settings.panier+settings.trajet+settings.transport)*days]]){
    const row=document.createElement('div'),l=document.createElement('span'),v=document.createElement('strong');l.textContent=tr(label);v.textContent=euro(value);row.append(l,v);$('detail').append(row);
  }
}
function render(){updateHistoryReset();updateDayActions();updateSite();let c=calc();updateDayProgress();$('worked').textContent=fmt(c.w);$('dailyGross').textContent='≈ '+euro(c.w/60*state.settings.rate)+' '+tr('brut (base)');$('dailyNet').textContent='≈ '+euro(c.w/60*state.settings.rate*(1-state.settings.ret/100))+' '+tr('net estimé');const saturday=isSaturday($('day').value)&&c.k==='Travail';const prior=Object.entries(state.entries).filter(([d])=>d<$('day').value).reduce((a,[d,e])=>a+e.d,0);const recovered=saturday?Math.min(Math.max(0,c.d),Math.max(0,-prior)):0;$('dailyPlus').textContent=fmt(Math.max(0,c.d-recovered));$('satComp').textContent=saturday?tr('Heures dues compensées :')+' '+fmt(recovered):'';$('dailyMinus').textContent=fmt(Math.max(0,-c.d));$('delta').textContent=fmt(c.d);$('pause').setAttribute('aria-pressed',String(state.pause));$('pauseLabel').textContent=tr(state.pause?'Pause activée':'Pause désactivée');$('pauseDetail').textContent=tr(state.pause?'1 heure déduite':'Aucune pause déduite');let s=state.settings;renderMonthlyLive();let rows=Object.entries(state.entries).sort(),month=$('month').value,cur=monthRows(month);$('plus').textContent=fmt(cur.reduce((a,[d,e])=>a+Math.max(0,e.d),0));$('minus').textContent=fmt(cur.reduce((a,[d,e])=>a+Math.max(0,-e.d),0));const bal=balance(rows,month);$('carry').textContent=fmt(bal.net);$('remainingPlus').textContent=fmt(Math.max(0,bal.net));$('remainingMinus').textContent=fmt(Math.max(0,-bal.net));$('offsetDetail').textContent=tr('Total compensé :')+' '+fmt(bal.offset)+' • '+tr('Report automatique entre les mois.');const payBalance=balance(rows,$('driveMonth').value).net;$('payBalance').textContent=fmt(payBalance);const br=payBalance/60*s.rate*(payBalance>0?1+s.major/100:1);$('balanceGross').textContent=euro(br);$('balanceNet').textContent=euro(br*(1-s.ret/100));$('balanceRate').textContent=tr('Valorisation indicative :')+' '+euro(s.rate*(payBalance>0?1+s.major/100:1))+'/h '+tr('brut, hors paie contractuelle.');for(const id of ['payBalance','balanceGross','balanceNet'])$(id).className=(id==='payBalance'?'big ':'')+(payBalance<0?'negative':payBalance>0?'positive':'');drawCalendar(month);$('entries').replaceChildren(...cur.map(([d,e])=>renderHistoryEntry(d,e)));}
function historyElement(tag,className,text){const el=document.createElement(tag);if(className)el.className=className;if(text!==undefined)el.textContent=text;return el}
function historyIcon(kind){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 20 20');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');const add=(tag,attrs)=>{const el=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);svg.append(el)};if(kind==='clock'){add('circle',{cx:10,cy:10,r:7.5});add('path',{d:'M10 5.5V10l3 2'})}else{add('path',{d:'M3 5h11v6a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z M14 6h2a2 2 0 0 1 0 4h-2'})}return svg}
function renderHistoryEntry(d,e){
 const el=historyElement('article','history-entry');
 const heading=historyElement('div','history-entry-heading');
 const date=historyElement('time','history-entry-date',new Intl.DateTimeFormat(uiLocale(),{weekday:'long',day:'numeric',month:'long'}).format(new Date(d+'T12:00:00')));date.dateTime=d;date.title=d;
 const tone=e.k==='Week-end'?'weekend':e.k!=='Travail'&&e.k!=='Absence'?'leave':e.d>0?'up':e.d<0?'down':'even';
 const kind=historyElement('span','history-kind history-'+tone,tr(e.k));
 heading.append(date,kind);if(e.automatic)heading.append(historyElement('small','history-automatic',tr('Automatique')));el.append(heading);
 const timeRow=historyElement('div','history-time-row'),hours=historyElement('div','history-time'),pause=historyElement('div','history-time');
 hours.append(historyIcon('clock'),historyElement('span','history-clock',e.start+' → '+e.end));
 pause.append(historyIcon('pause'),historyElement('span','',tr('Pause')+' '+(e.pause?'1 h':'0 h')));timeRow.append(hours,pause);el.append(timeRow);
 const metrics=historyElement('div','history-metrics'),worked=historyElement('div'),delta=historyElement('div');
 worked.append(historyElement('small','',tr('Temps travaillé')),historyElement('strong','',fmt(e.w)));
 delta.append(historyElement('small','',tr('Solde')),historyElement('strong',e.d>0?'positive':e.d<0?'negative':'',fmt(e.d)));metrics.append(worked,delta);el.append(metrics);
 for(const site of entrySites(e)){const line=document.createElement('div');line.className='history-site';line.textContent=site.name||'Intervention SAV';if(site.address||site.gps){let a=document.createElement('a');a.textContent=(site.address||'Position GPS')+' ↗ Waze';a.href=wazeURL(site.address,site.gps);a.target='_blank';a.rel='noopener noreferrer';a.style.display='block';line.append(a)}if(site.note){const n=document.createElement('p');n.textContent=site.note;n.style.whiteSpace='pre-wrap';line.append(n)}for(const src of site.photos||[]){if(!/^data:image\/jpeg;base64,/.test(src))continue;const img=document.createElement('img');img.src=src;img.alt='Photo intervention';img.tabIndex=0;img.onclick=()=>openGallery(site.photos,site.photos.indexOf(src));img.className='history-photo';line.append(img)}el.append(line);}
 const actions=historyElement('div','history-actions');
 const b=historyElement('button','',tr('Modifier'));b.type='button';b.onclick=()=>openHistoryDay(d);actions.append(b);
 if(!e.automatic){const x=historyElement('button','alt',tr('Supprimer'));x.type='button';x.onclick=()=>resetHistory('day',d);actions.append(x)}el.append(actions);return el;
}
function drawCalendar(month){const root=$('calendar');root.replaceChildren();if(!/^\d{4}-\d{2}$/.test(month))return;const [y,m]=month.split('-').map(Number);for(const name of Array.from({length:7},(_,i)=>new Intl.DateTimeFormat(uiLocale(),{weekday:'short'}).format(new Date(2026,0,5+i,12)))){const el=document.createElement('span');el.className='weekday';el.textContent=name;root.append(el)}const offset=(new Date(y,m-1,1).getDay()+6)%7;for(let i=0;i<offset;i++)root.append(document.createElement('span'));for(let i=1;i<=new Date(y,m,0).getDate();i++){const d=month+'-'+String(i).padStart(2,'0'),e=entryFor(d),b=document.createElement('button');b.type='button';b.textContent=i;b.className=e?(e.k==='Week-end'?'weekend':e.k!=='Travail'&&e.k!=='Absence'?'leave':e.d>0?'up':e.d<0?'down':'even'):'';if(d===localDate())b.classList.add('current');if(e){const sub=document.createElement('small');sub.textContent=e.k==='Travail'?fmt(e.w):window.chronovaI18n.getLanguage()==='fr'?(e.k==='Absence'?'Abs.':e.k==='Congé payé'?'CP':e.k):tr(e.k);b.append(sub)}b.setAttribute('aria-label',d+(e?' '+tr(e.k)+' '+fmt(e.w):' '+tr('non saisi')));b.onclick=()=>openHistoryDay(d);root.append(b)}}function shiftMonth(n){const [y,m]=($('month').value||localDate().slice(0,7)).split('-').map(Number);const d=new Date(y,m-1+n,1);$('month').value=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');render()}function historyRange(scope, day, month) {
  if (scope === 'month') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
    const [y,m]=month.split('-').map(Number);
    return [month+'-01',month+'-'+String(new Date(y,m,0).getDate()).padStart(2,'0')];
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date=new Date(day+'T12:00:00');
  if (isNaN(date.getTime()) || localDate(date)!==day) return null;
  if (scope === 'day') return [day,day];
  if (scope !== 'week') return null;
  date.setDate(date.getDate()-(date.getDay()+6)%7);
  const from=localDate(date);
  date.setDate(date.getDate()+6);
  return [from,localDate(date)];
}
function historyPeriodLabel([from,to]) {
  const format=d=>new Date(d+'T12:00:00').toLocaleDateString(uiLocale());
  return from===to?format(from):tr('du')+' '+format(from)+' '+tr('au')+' '+format(to);
}
function openHistoryDay(day) {
  if(resetInProgress||$('save').disabled) return;
  if(dayDraft&&day!==$('day').value&&!confirm(tr('Quitter la journée sans enregistrer la saisie en cours ?'))) return;
  if(day!==$('day').value||!dayDraft){$('day').value=day;load();}
  tab('today');
}
function updateDayActions() {
  const saved=Object.hasOwn(state.entries,$('day').value);
  let button=$('deleteDay');
  if(!button){
    button=document.createElement('button');
    button.id='deleteDay';button.type='button';
    button.style.width='100%';button.style.background='#a82d36';button.style.color='#fff';
    button.onclick=()=>resetHistory('day',$('day').value);
    $('save').after(button);
  }
  $('save').textContent=tr(saved?'Enregistrer les modifications':'Enregistrer la journée');
  button.textContent=tr('Supprimer la journée');
  button.hidden=!saved;
  button.disabled=resetInProgress||$('save').disabled;
}
function storedHistoryDays(range) {
  return Object.keys(state.entries).filter(d=>d>=range[0]&&d<=range[1]).sort();
}
function updateHistoryReset() {
  const month=$('month').value, input=$('resetDate'), scope=$('resetScope').value;
  const bounds=historyRange('month','',month);
  if(bounds){
    input.min=bounds[0];input.max=bounds[1];
    if(!input.value||input.value.slice(0,7)!==month) input.value=localDate().slice(0,7)===month?localDate():bounds[0];
  }
  $('resetDateLabel').hidden=scope==='month';
  const range=historyRange(scope,input.value,month);
  const count=range?storedHistoryDays(range).length:0;
  $('resetPreview').textContent=range?historyPeriodLabel(range)+' · '+count+' '+tr('journée(s) enregistrée(s)'):tr('Choisissez une date valide.');
  $('resetHistoryButton').disabled=resetInProgress||!hasPremium()||!count;
}
async function resetHistory(scope, day) {
  if((scope!=='day'&&!hasPremium())||resetInProgress||$('save').disabled||!window.htAccount) return;
  const month=$('month').value, range=historyRange(scope,day,month);
  if(!range) return;
  const dates=storedHistoryDays(range);
  if(!dates.length) return;
  const deletingSelectedDraft=scope==='day'&&day===$('day').value&&dayDraft;
  if(dayDraft&&!deletingSelectedDraft){alert(tr('Enregistrez d’abord la journée en cours de modification.'));return;}
  if(state.running?.day>=range[0]&&state.running?.day<=range[1]){
    alert(tr('Terminez d’abord le pointage en cours dans cette période.'));return;
  }
  if(!confirm(tr(scope==='day'?'Supprimer la journée':'Réinitialiser')+' '+(scope==='day'?'':dates.length+' '+tr('journée(s)')+' ')+historyPeriodLabel(range)+' ? '+tr('Les horaires, interventions, notes et photos de ces journées seront supprimés. Les autres journées et réglages resteront intacts.'))) return;
  if(scope!=='day'&&!hasPremium()) return;
  const account=window.htAccount, previous=state.entries, next={...previous};
  dates.forEach(d=>delete next[d]);
  resetInProgress=true;
  state.entries=next;
  updateHistoryReset();
  updateDayActions();
  try{
    await persist();
    if(window.htAccount!==account) return;
    if(dates.includes($('day').value)&&(!dayDraft||deletingSelectedDraft)) load();
    else render();
    renderPremiumSettings();
    alert(tr(scope==='day'?'Journée supprimée sur cet appareil. La synchronisation suit son fonctionnement habituel.':'Historique réinitialisé sur cet appareil. La synchronisation suit son fonctionnement habituel.'));
  }catch{
    if(window.htAccount===account){
      if(state.entries===next) state.entries=previous;
      render();
      alert(tr(scope==='day'?'Suppression non enregistrée. Vérifiez la synchronisation avant de réessayer.':'Réinitialisation non enregistrée. Vérifiez la synchronisation avant de réessayer.'));
    }
  }finally{
    resetInProgress=false;
    updateHistoryReset();
    updateDayActions();
  }
}
$('resetScope').onchange=updateHistoryReset;
$('resetDate').onchange=updateHistoryReset;
$('resetHistoryButton').onclick=()=>resetHistory($('resetScope').value,$('resetDate').value);
$('prevMonth').onclick=()=>shiftMonth(-1);$('nextMonth').onclick=()=>shiftMonth(1);$('calendarView').onclick=()=>{$('calendar').hidden=false;$('entries').hidden=true};$('listView').onclick=()=>{$('calendar').hidden=true;$('entries').hidden=false};let progressEntered=false;function load(){dayDraft=false;updateFullDate();let e=entryFor($('day').value);progressEntered=!!state.entries[$('day').value]||state.running?.day===$('day').value;const noSchedule=target($('day').value)===0;$('start').value=e?.start||(noSchedule?'00:00':'07:00');$('end').value=e?.end||(noSchedule?'00:00':target($('day').value)===420?'15:00':'16:00');$('kind').value=e?.k||([0,6].includes(new Date($('day').value+'T12:00:00').getDay())&&target($('day').value)===0?'Week-end':'Travail');$('sites').replaceChildren();for(const site of entrySites(e))addSite(site);state.pause=e?.pause??true;render()}function tab(id){document.body.classList.toggle('settings-view',id==='settings');document.body.classList.toggle('home-view',id==='home');document.body.classList.toggle('files-view',id==='files');if(id==='pay'&&$('pay').hidden)$('driveMonth').value=localDate().slice(0,7);document.querySelectorAll('#workApp > section').forEach(e=>e.hidden=e.id!==id);document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('active',b.dataset.tab===id));render();if(id==='today')renderBirthday();document.dispatchEvent(new Event('ht-tab-change'))}document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>tab(b.dataset.tab));$('day').onchange=load;$('today').addEventListener('input',e=>{if(e.target.id!=='day')dayDraft=true});for(let id of ['start','end'])$(id).onchange=()=>{progressEntered=true;render()};$('month').onchange=()=>{if(!$('month').value)$('month').value=localDate().slice(0,7);render()};$('kind').onchange=()=>{if($('kind').value==='Travail'&&$('start').value==='00:00'&&$('end').value==='00:00'){$('start').value='07:00';$('end').value='16:00';state.pause=true;progressEntered=false}render()};$('pause').onclick=()=>{dayDraft=true;state.pause=!state.pause;render()};const now=()=>new Date().toTimeString().slice(0,5);$('clockin').onclick=()=>{if($('day').value!==localDate()){$('day').value=localDate();load()}progressEntered=true;$('kind').value='Travail';$('start').value=now();$('end').value=now();state.running={day:$('day').value,start:$('start').value};persist();render()};$('clockout').onclick=()=>{progressEntered=true;$('end').value=now();delete state.running;persist();render()};setInterval(()=>{if(state.running&&state.running.day===$('day').value){$('start').value=state.running.start;$('end').value=now();$('live').textContent=tr('Pointage en cours');render()}else {$('live').textContent='';if(state.running&&!$('pay').hidden)renderMonthlyLive();}},1000);$('save').onclick=async()=>{if(resetInProgress)return;if(!$('day').value||!$('start').value||!$('end').value||mins($('end').value)<mins($('start').value)){alert(tr('Vérifier les horaires (journées sans passage à minuit).'));return}if(Array.from($('sites').children).some(c=>c.pending||c.locating)){alert(tr('Attends la fin du traitement des photos ou de la localisation.'));return}const day=$('day').value,old=state.entries[day];state.entries[day]=calc();$('save').disabled=true;try{await persist()}catch(e){if(old)state.entries[day]=old;else delete state.entries[day];alert(tr('Enregistrement impossible sur cet appareil. Réessayez ou téléchargez la sauvegarde proposée.'));return}finally{$('save').disabled=false}dayDraft=false;progressEntered=true;render();alert(tr('Journée enregistrée'))};const settingsInputs={};let contractSaveEpoch=0;
async function saveContract(){
  const account=window.htAccount;
  if(!account)return;
  const epoch=++contractSaveEpoch;
  for(const [key,input] of Object.entries(settingsInputs)){
    const value=Number(input.value);
    state.settings[key]=Number.isFinite(value)?Math.max(0,value):0;
    if(Number(input.value)!==state.settings[key]||input.value==='')input.value=state.settings[key];
  }
  state.convention=$('convention').value;
  $('contractStatus').textContent='Enregistrement du contrat…';
  window.chronovaI18n.localize($('contractStatus'));
  render();
  try{
    await persist();
    if(window.htAccount!==account||epoch!==contractSaveEpoch)return;
    $('contractStatus').textContent='Contrat enregistré sur cet appareil.';
  }catch{
    if(window.htAccount!==account||epoch!==contractSaveEpoch)return;
    $('contractStatus').textContent='Contrat non enregistré. Réessayez.';
  }
  window.chronovaI18n.localize($('contractStatus'));
}
let labels={rate:'Taux horaire brut (€)',base:'Heures normales mensuelles',extra:'HS contractuelles mensuelles',major:'Majoration contractuelle (%)',major2:'Autre majoration (%) — référence',ret:'Retenues estimées (%)',panier:'Panier par jour (€)',trajet:'Trajet par jour (€)',transport:'Transport par jour (€)',days:'Nombre de jours indemnisés',bonus:'Primes brutes (€)',mon:'Lundi (h)',tue:'Mardi (h)',wed:'Mercredi (h)',thu:'Jeudi (h)',fri:'Vendredi (h)',sat:'Samedi (h)'};const contractGroups=[['Rémunération',['rate','base','extra','major','major2','ret','bonus']],['Indemnités',['panier','trajet','transport','days']],['Horaires hebdomadaires',['mon','tue','wed','thu','fri','sat']]];for(const [title,keys] of contractGroups){const group=document.createElement('div');group.className='contract-group';const heading=document.createElement('h3');heading.textContent=title;const grid=document.createElement('div');grid.className='contract-inputs';group.append(heading,grid);$('fields').append(group);for(const k of keys){const l=labels[k];let label=document.createElement('label');label.textContent=l;let i=document.createElement('input');i.type='number';i.min=0;i.step='0.01';i.value=state.settings[k];settingsInputs[k]=i;i.onchange=saveContract;label.append(i);grid.append(label)}}window.chronovaI18n.localize($('fields'));$('convention').value=state.convention||'À préciser';$('convention').onchange=saveContract;$('contractSave').onclick=saveContract;$('theme').onclick=()=>$('appearanceDialog').showModal();$('themeMode').onchange=event=>chooseTheme(event.target.value);function download(name,data,type){let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}$('csv').onclick=()=>hasPremium()&&download('chronova.csv','\ufeffDate;Type;Arrivée;Départ;Pause minutes;Travail minutes;Écart minutes\n'+Object.entries(state.entries).sort().map(([d,e])=>[d,e.k,e.start,e.end,e.pause?60:0,e.w,e.d].join(';')).join('\n'),'text/csv');$('backup').onclick=()=>download('chronova.json',JSON.stringify(state),'application/json');$('restore').onchange=async()=>{try{const file=$('restore').files[0];if(file)await window.htAccount.restore(JSON.parse(await file.text()))}catch{alert(tr('Cette sauvegarde n’a pas pu être restaurée.'))}finally{$('restore').value=''}};$('driveMonth').onchange=()=>{if(!$('driveMonth').value)$('driveMonth').value=localDate().slice(0,7);render()};for(const [id,k,max] of [['driveDays','days',31],['driveHours','hours',24],['driveRate','rate',Infinity],['driveAdd','add',1]])$(id).onchange=()=>{const month=$('driveMonth').value;if(!month)return;const d=driving();const limit=k==='days'?new Date(Number(month.slice(0,4)),Number(month.slice(5)),0).getDate():max;d[k]=k==='add'?$(id).checked:Math.min(limit,Math.max(0,Number($(id).value)||0));if(k==='days')d[k]=Math.floor(d[k]);state.driving??={};state.driving[month]=d;persist();render()};load();tab('today');function updateFullDate(){const v=$('day').value;if(!v)return;const d=new Date(v+'T12:00:00');const t=d.toLocaleDateString(uiLocale(),{weekday:'long',day:'numeric',month:'long',year:'numeric'});$('fullDate').textContent=t.charAt(0).toUpperCase()+t.slice(1);}function progressValues(work,goal){work=Math.max(0,Number(work)||0);goal=Math.max(0,Number(goal)||0);return {work,goal,pct:goal?Math.min(100,work/goal*100):0,remaining:Math.max(0,goal-work),extra:Math.max(0,work-goal)}}function progressColor(pct){const stops=[[0,229,57,53],[50,245,145,30],[75,230,190,35],[100,34,168,91]];const p=Math.max(0,Math.min(100,pct));let i=1;while(i<stops.length-1&&p>stops[i][0])i++;const a=stops[i-1],b=stops[i],t=(p-a[0])/(b[0]-a[0]);return 'rgb('+a.slice(1).map((v,j)=>Math.round(v+(b[j+1]-v)*t)).join(',')+')'}function updateDayProgress(){updateFullDate();const day=$('day').value;if(!day)return;const d=new Date(day+'T12:00:00');const working=$('kind').value==='Travail';const running=state.running?.day===day;const entered=progressEntered||running;const start=mins(running?state.running.start:$('start').value);const end=mins(running?new Date().toTimeString().slice(0,5):$('end').value);const work=working&&entered?Math.max(0,end-start-(state.pause?60:0)):0;const p=progressValues(work,working?target(day):0);$('dayPercent').textContent=p.goal?(Math.floor(p.pct*10)/10).toLocaleString('fr-FR',{minimumFractionDigits:1,maximumFractionDigits:1})+' %':'—';$('dayFill').style.width=p.pct+'%';$('dayFill').style.backgroundColor=progressColor(p.pct);$('dayTrack').setAttribute('aria-valuenow',p.pct.toFixed(2));$('dayHalf').textContent=p.goal?fmt(p.goal/2):'';$('dayGoal').textContent=p.goal?fmt(p.goal):tr('Sans objectif');$('dayClock').textContent=working&&!entered?tr('Horaires non renseignés'):fmt(p.work)+' '+tr('travaillées');$('dayRemaining').textContent=p.extra? '+'+fmt(p.extra)+' '+tr('sup.'):p.goal?fmt(p.remaining)+' '+tr('restantes'):tr('Aucun objectif');} updateDayProgress();setInterval(updateDayProgress,1000);document.addEventListener('visibilitychange',updateDayProgress);const VERSION='1', BUILD='chronova-20261224-parrainage-admin-v1';let reg,available=false,busy=false;const status=t=>$('updateStatus').textContent=t;$('autoUpdate').checked=localStorage.getItem('ht-auto-update')==='true';$('autoUpdate').onchange=()=>localStorage.setItem('ht-auto-update',String($('autoUpdate').checked));
async function backupUpdate(){if(window.htAccount)await window.htAccount.flush();}
function notifyUpdate(on){$('updateNotice').hidden=!on;$('updateDot').hidden=!on;$('updateBell').setAttribute('aria-label',on?'Nouvelle mise à jour disponible':'Mises à jour');}function offer(){notifyUpdate(true);available=true;$('applyUpdate').hidden=false;status('Nouvelle version disponible.');}

$('releaseNotes').addEventListener('toggle', async event => {
  const history = $('releaseHistory');
  if (!event.currentTarget.open || history.childElementCount) return;
  const message = $('releaseStatus');
  message.textContent = 'Chargement de l’historique…';
  try {
    const response = await fetch('./version.json');
    if (!response.ok) throw Error();
    const { history: [release, previous] } = await response.json();
    if (!release) {
      message.textContent = 'Aucune note de version disponible.';
      return;
    }
    const section = document.createElement('details');
    section.className = 'release-entry';
    section.open = true;
    const summary = document.createElement('summary');
    const heading = previewElement('span', '', 'release-heading');
    heading.append(previewElement('span', 'Version ' + release.version, 'release-version'));
    if (release.title) heading.append(previewElement('span', release.title, 'release-title'));
    summary.append(heading);
    const list = document.createElement('ul');
    list.className = 'release-details';
    for (const description of release.details) {
      const item = document.createElement('li');
      item.textContent = description;
      list.append(item);
    }
    section.append(summary);
    if (previous) {
      const previousLabel = previous.version === release.version ? 'Mise à jour précédente' + (previous.title ? ' · ' + previous.title : '') : 'Version précédente : ' + previous.version + (previous.title ? ' · ' + previous.title : '');
      section.append(previewElement('p', previousLabel, 'release-previous'));
    }
    section.append(list);
    history.replaceChildren(section);
    message.textContent = '';
  } catch {
    message.textContent = 'Historique indisponible. Refermez puis rouvrez cette rubrique pour réessayer.';
  }
});

async function checkUpdate(){if(!reg){status('Mises à jour disponibles après hébergement HTTPS.');return;}try{status('Recherche en cours…');const r=await fetch('./version.json',{cache:'no-store'});if(!r.ok)throw Error();const v=await r.json();$('latestVersion').textContent=tr('Dernière version disponible :')+' '+v.version;await reg.update();if(reg.waiting)offer();else if(v.version!==VERSION||(v.build&&v.build!==BUILD)){notifyUpdate(true);status('Nouvelle version détectée, préparation en cours…');}else{notifyUpdate(false);available=false;$('applyUpdate').hidden=true;status('Aucune mise à jour disponible.');}}catch{status('Recherche impossible. Vérifiez la connexion.');}}
async function applyUpdate(){if(!reg?.waiting||busy)return;if(state.running){status('Terminez le pointage avant la mise à jour.');return;}if(!confirm(tr('Enregistrez toute journée en cours avant de continuer. Installer la mise à jour ?')))return;try{await backupUpdate();busy=true;reg.waiting.postMessage({type:'SKIP_WAITING'});status('Installation en cours…');}catch{busy=false;status('Sauvegarde impossible : mise à jour annulée.');}}
$('updateBell').onclick=$('updateNotice').onclick=()=>{tab('settings');$('settingsAbout').open=true;$('updateStatus').scrollIntoView({block:'center',behavior:'smooth'});};document.addEventListener('visibilitychange',()=>{if(!document.hidden&&reg&&!busy)checkUpdate();});setInterval(()=>{if(!document.hidden&&reg&&!busy)checkUpdate();},120000);$('checkUpdate').onclick=checkUpdate;$('applyUpdate').onclick=applyUpdate;
if('serviceWorker'in navigator&&location.protocol.startsWith('http')){let hadController=!!navigator.serviceWorker.controller;navigator.serviceWorker.addEventListener('controllerchange',()=>{if(busy)location.reload();else if(hadController)status('Nouvelle version active. Rechargez après avoir enregistré votre journée.');});navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(async r=>{reg=r;async function ready(){if(reg.waiting){offer();if($('autoUpdate').checked&&!state.running&&!document.hidden&&document.activeElement===document.body){try{await backupUpdate();busy=true;reg.waiting.postMessage({type:'SKIP_WAITING'});}catch{status('Sauvegarde impossible.');}}}}r.addEventListener('updatefound',()=>{const w=r.installing;w?.addEventListener('statechange',()=>{if(w.state==='installed'&&navigator.serviceWorker.controller)ready();});});await checkUpdate();ready();}).catch(()=>status('Installation du système de mise à jour impossible.'));}else status('Mises à jour disponibles après hébergement HTTPS.');
let gallery=[],galleryIndex=0,zoom=1,panX=0,panY=0;const pointers=new Map();let gesture=null;
function photoTransform(){$('photoFull').style.transform='translate('+panX+'px,'+panY+'px) scale('+zoom+')'}
function galleryRender(){zoom=1;panX=panY=0;photoTransform();$('photoFull').src=gallery[galleryIndex];$('photoPosition').textContent='Photo '+(galleryIndex+1)+' / '+gallery.length;$('photoMessage').textContent='';$('photoPrev').disabled=galleryIndex===0;$('photoNext').disabled=galleryIndex===gallery.length-1}
function openGallery(list,i){gallery=list.filter(x=>/^data:image\/jpeg;base64,/.test(x));galleryIndex=Math.max(0,gallery.indexOf(list[i]));if(!gallery.length)return;galleryRender();if(!$('photoViewer').open)$('photoViewer').showModal()}
$('photoClose').onclick=()=>$('photoViewer').close();$('photoPrev').onclick=()=>{if(galleryIndex>0){galleryIndex--;galleryRender()}};$('photoNext').onclick=()=>{if(galleryIndex<gallery.length-1){galleryIndex++;galleryRender()}};$('photoZoom').onclick=()=>{zoom=zoom>1?1:2.5;panX=panY=0;photoTransform()};
const stage=$('photoStage');stage.onpointerdown=e=>{stage.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);const p=[...pointers.values()];gesture={x:e.clientX,y:e.clientY,px:panX,py:panY,z:zoom,d:p.length===2?Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1]):0}};stage.onpointermove=e=>{if(!pointers.has(e.pointerId)||!gesture)return;pointers.set(e.pointerId,[e.clientX,e.clientY]);const p=[...pointers.values()];if(p.length===2&&gesture.d){zoom=Math.max(1,Math.min(5,gesture.z*Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1])/gesture.d));photoTransform()}else if(p.length===1&&zoom>1&&!gesture.d){panX=gesture.px+e.clientX-gesture.x;panY=gesture.py+e.clientY-gesture.y;photoTransform()}};stage.onpointerup=e=>{if(pointers.size===1&&gesture&&!gesture.d&&zoom===1&&Math.abs(e.clientX-gesture.x)>50){if(e.clientX<gesture.x)$('photoNext').click();else $('photoPrev').click()}pointers.delete(e.pointerId);if(!pointers.size)gesture=null};stage.onpointercancel=()=>{pointers.clear();gesture=null};
function photoFile(){const raw=atob(gallery[galleryIndex].split(',')[1]);return new File([Uint8Array.from(raw,c=>c.charCodeAt(0))],'chantier-'+(galleryIndex+1)+'.jpg',{type:'image/jpeg'})}
$('photoDownload').onclick=()=>{const url=URL.createObjectURL(photoFile()),a=document.createElement('a');a.href=url;a.download=photoFile().name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);$('photoMessage').textContent='Enregistrement via le navigateur.'};$('photoShare').onclick=async()=>{try{const file=photoFile();if(navigator.canShare?.({files:[file]}))await navigator.share({files:[file]});else $('photoMessage').textContent='Partage indisponible : utilise Enregistrer.'}catch(e){if(e.name!=='AbortError')$('photoMessage').textContent='Partage indisponible.'}};
const seasons={noel:['🎄 Joyeuses fêtes','#e4f3e9','#15372e','#35b982',['❄','✦','❅']],hiver:['❄️ Hiver','#e2effa','#193b58','#79baf5',['❄','❅','✧']],printemps:['🌷 Printemps','#e9f4e3','#254a32','#72b96d',['🌸','✿','❀']],ete:['☀️ Été','#fff3d5','#62451e','#efb84d',['✧','☀','✦']],automne:['🍂 Automne','#faebdc','#543323','#dc9554',['🍂','🍁','🍃']],off:['Chronova','#edf2f7','#20252d','#35d399',[]]};
let weather = null, weatherBusy = false, weatherEpoch = 0;
let weatherPrompted = false, weatherEnabled = false;
try {
  weatherEnabled = localStorage.getItem('ht-weather-consent') === 'yes';
} catch {
  // The banner remains available when browser storage is disabled.
}
function autoSeason(){const d=new Date(),n=(d.getMonth()+1)*100+d.getDate();return n>=1201||n<=106?'noel':n<320?'hiver':n<621?'printemps':n<923?'ete':'automne'}
function weatherIcon(c,day){return c===0?(day?'☀️':'🌙'):c<=3?'☁️':c<=48?'🌫️':c>=95?'⛈️':(c>=71&&c<=77||c>=85&&c<=86)?'❄️':'🌧️'}
function seasonRender(){const k=autoSeason(),t=seasons[k],b=$('seasonBanner'),p=$('seasonParticles');b.style.setProperty('--season-light',t[1]);b.style.setProperty('--season-dark',t[2]);b.style.setProperty('--season-accent',t[3]);$('seasonTitle').textContent=tr(t[0]);p.replaceChildren();const enabled=weatherEnabled;let n={off:0,low:6,normal:14,high:24}[$('seasonIntensity').value]||0;const chars=[...t[4]];if(enabled&&weather){const c=weather.current.weather_code;chars.push(c>=95?'✦':c>=71&&c<=77?'❄':c>=51?'│':c===0?'✧':c<=3?'☁':'·')}if(chars.length)for(let i=0;i<n;i++){const e=document.createElement('span');e.className='seasonParticle';e.textContent=chars[i%chars.length];e.style.cssText='left:'+((i*37)%100)+'%;--speed:'+(5+i%6)+'s;--delay:-'+(i*.83)+'s;font-size:'+(10+i%5*3)+'px';p.append(e)}if(k==='noel'&&n)for(let i=0;i<Math.min(n,14);i++){const e=document.createElement('span');e.className='seasonLight';e.style.cssText='left:'+((i+1)*100/(Math.min(n,14)+1))+'%;--c:'+['#ff6464','#ffdc78','#60e6a3','#8dbbff'][i%4]+';--delay:'+i*.24+'s';p.append(e)}$('weatherCity').hidden=!enabled;if(!enabled){$('weatherDetails').hidden=true;$('weatherToggle').textContent=tr('Météo —');$('weatherToggle').setAttribute('aria-expanded','false');}if(enabled&&weather){const c=weather.current;$('weatherToggle').textContent=weatherIcon(c.weather_code,c.is_day)+' '+Math.round(c.temperature_2m)+'°';$('weatherCity').textContent=weather.city||'Position GPS';$('weatherInfo').textContent='Ressenti '+Math.round(c.apparent_temperature)+'° · Vent '+Math.round(c.wind_speed_10m)+' km/h · Humidité '+c.relative_humidity_2m+' % · '+new Date(weather.at).toLocaleString('fr-FR');}else if(enabled){$('weatherToggle').textContent=tr('Météo —');$('weatherCity').textContent='En attente de localisation'}renderBirthday()}
function rememberWeatherConsent(enabled) {
  try {
    if (enabled) localStorage.setItem('ht-weather-consent', 'yes');
    else localStorage.removeItem('ht-weather-consent');
  } catch {
    // The preference can still be used during this session.
  }
}

function openWeatherPermission() {
  if (!$('weatherPermission').open) $('weatherPermission').showModal();
}

function startWeather() {
  if (weatherEnabled) refreshWeather();
  else if (!weatherPrompted) {
    weatherPrompted = true;
    openWeatherPermission();
  }
}

function weatherPlace(properties) {
  const city = properties?.city?.trim();
  if (!city) return 'Position GPS';
  const districtSuffix = /(?:^|\s)([1-9]\d?)(?:er|e|ème)?\s+arrondissement$/i;
  const district = properties.district?.trim().match(districtSuffix) || city.match(districtSuffix);
  if (!district) return city;
  const number = Number(district[1]);
  return city.replace(districtSuffix, '') + ' · ' + number + (number === 1 ? 'er' : 'e');
}

async function refreshWeather() {
  if ($('workApp').hidden || !weatherEnabled || weatherBusy) return;
  weatherBusy = true;
  const epoch = weatherEpoch;
  try {
    const position = await new Promise((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 15000, maximumAge: 300000 }));
    if (epoch !== weatherEpoch || !weatherEnabled) return;
    rememberWeatherConsent(true);
    const lat = position.coords.latitude.toFixed(2);
    const lon = position.coords.longitude.toFixed(2);
    const forecast = await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
      '&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m&timezone=auto');
    if (!forecast.ok) throw Error('Météo indisponible');
    const data = await forecast.json();
    if (epoch !== weatherEpoch || !weatherEnabled) return;

    let city = 'Position GPS';
    try {
      const lookup = new URLSearchParams({
        lon: position.coords.longitude.toFixed(3),
        lat: position.coords.latitude.toFixed(3),
        index: 'address',
        limit: '1'
      });
      const area = await fetch('https://data.geopf.fr/geocodage/reverse?' + lookup);
      const place = await area.json();
      city = weatherPlace(place.features?.[0]?.properties);
    } catch {
      // The forecast can still be displayed without the place name.
    }
    if (epoch !== weatherEpoch || !weatherEnabled) return;
    weather = { current: data.current, city, at: Date.now() };
    seasonRender();
  } catch (error) {
    if (epoch !== weatherEpoch || !weatherEnabled) return;
    if (error?.code === 1) {
      weatherEnabled = false;
      rememberWeatherConsent(false);
      seasonRender();
      $('weatherCity').hidden = false;
      $('weatherCity').textContent = 'Localisation refusée. Vérifiez les autorisations du navigateur.';
    } else {
      $('weatherCity').textContent = weather ? 'Dernière météo connue · ' + weather.city : 'Météo indisponible';
    }
  } finally {
    weatherBusy = false;
    if (epoch !== weatherEpoch) refreshWeather();
  }
}

$('seasonIntensity').onchange = () => {
  savePreference('intensity', $('seasonIntensity').value);
  seasonRender();
};
$('weatherLater').onclick = () => $('weatherPermission').close();
$('weatherAllow').onclick = () => {
  $('weatherPermission').close();
  weatherEnabled = true;
  seasonRender();
  refreshWeather();
};
$('weatherDisable').onclick = () => {
  ++weatherEpoch;
  weatherEnabled = false;
  weather = null;
  rememberWeatherConsent(false);
  seasonRender();
};
$('weatherToggle').onclick = () => {
  if (!weatherEnabled) {
    openWeatherPermission();
    return;
  }
  const details = $('weatherDetails');
  details.hidden = !details.hidden;
  $('weatherToggle').setAttribute('aria-expanded', String(!details.hidden));
};
$('weatherRefresh').onclick = refreshWeather;
seasonRender();
setInterval(() => {
  if (!document.hidden) {
    seasonRender();
    refreshWeather();
  }
}, 900000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  seasonRender();
  if (!weather || Date.now() - weather.at >= 900000) refreshWeather();
});

function moveDay(offset) {
  if (dayDraft && !confirm(tr('Quitter la journée sans enregistrer la saisie en cours ?'))) return;
  const selected = $('day').value || localDate();
  const day = new Date(selected + 'T12:00:00');
  day.setDate(day.getDate() + offset);
  $('day').value = localDate(day);
  load();
}
$('previousDay').onclick = () => moveDay(-1);
$('nextDay').onclick = () => moveDay(1);

const reportForm = $('monthlyReportForm');
const reportDialog = $('monthlyReport');
const reportText = $('monthlyReportText');
const reportPreview = $('monthlyReportPreview');
const smsLink = $('monthlyReportSms');
const noPause = 'Pause : non';
let report;

function previewElement(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function monthlyReport(month, format) {
  const entries = monthRows(month).filter(([, entry]) => !entry.automatic);
  const monthLabel = new Intl.DateTimeFormat('fr-FR', {month:'long', year:'numeric'})
    .format(new Date(month + '-01T12:00:00'));
  if (format === 'pauses') return pauseReport(entries, monthLabel);
  const worked = entries.reduce((total, [, entry]) => total + (Number(entry.w) || 0), 0);
  const excess = entries.filter(([, entry]) => Number(entry.d) > 0);
  const deficits = entries.filter(([, entry]) => Number(entry.d) < 0);
  const plus = excess.reduce((total, [, entry]) => total + Number(entry.d), 0);
  const minus = deficits.reduce((total, [, entry]) => total - Number(entry.d), 0);
  const cumulative = balance(Object.entries(state.entries), month).net;
  const subject = 'Relevé d’heures · ' + monthLabel;
  const totals = [
    ['Heures supplémentaires avant déductions', plus, 'credit'],
    ['Écarts à déduire du mois', minus, 'debit'],
    ['Solde du mois après déductions', plus - minus, 'total'],
    ['Solde cumulé en fin de mois', cumulative, 'neutral']
  ];
  if (format === 'work') totals.unshift(['Heures travaillées', worked, 'neutral']);

  let section = {
    title: 'Heures supplémentaires par jour',
    empty: 'Aucune heure supplémentaire.',
    rows: excess.map(([date, entry]) => ({date, details:[], amount:'+' + fmt(entry.d), tone:'credit'}))
  };
  if (format === 'details') {
    section = {
      title: 'Détail des journées',
      empty: 'Aucune journée saisie.',
      rows: entries.map(([date, entry]) => {
        const details = [entry.k || 'Journée saisie'];
        if (entry.k === 'Travail') {
          if (entry.start && entry.end) details.push(entry.start + ' → ' + entry.end);
          details.push(pauseDescription(entry));
        }
        details.push('Travaillé : ' + fmt(Number(entry.w) || 0));
        const overtime = Number(entry.d) > 0 ? 'Supplémentaires : +' + fmt(entry.d) : '';
        if (Number(entry.d) < 0) details.push('Écart : ' + fmt(entry.d));
        return {date, details, overtime};
      })
    };
  } else if (format === 'work') {
    section = {
      title: 'Heures travaillées et supplémentaires par jour',
      empty: 'Aucune journée saisie.',
      rows: entries.map(([date, entry]) => ({
        date,
        details: Number(entry.d) > 0 ? ['+' + fmt(entry.d) + ' supplémentaires'] : [],
        amount: fmt(Number(entry.w) || 0)
      }))
    };
  }

  const deductions = {
    title: 'Détail des déductions',
    empty: 'Aucune déduction.',
    rows: deficits.map(([date, entry]) => {
      const actual = Number(entry.w) || 0;
      const target = Number.isFinite(entry.t) ? entry.t : actual - Number(entry.d);
      return {
        date, amount:fmt(entry.d), tone:'debit',
        details: [entry.k === 'Absence' ? 'Absence' : 'Objectif journalier non atteint',
          fmt(actual) + ' travaillées sur ' + fmt(target)]
      };
    })
  };

  return reportContent(subject, monthLabel, totals, [section, deductions]);
}

function pauseDescription(entry) {
  if (entry.pause === true) return 'Pause : oui (1 h)';
  return entry.pause === false ? noPause : 'Pause : non renseignée';
}

function pauseReport(entries, monthLabel) {
  const days = entries.filter(([, entry]) => entry.k === 'Travail');
  const withPause = days.filter(([, entry]) => entry.pause === true).length;
  const withoutPause = days.filter(([, entry]) => entry.pause === false).length;
  const unspecified = days.length - withPause - withoutPause;
  const totals = [
    ['Jours avec pause', String(withPause), 'neutral'],
    ['Jours sans pause', String(withoutPause), 'debit'],
    ['Pauses déduites', withPause * 60, 'neutral']
  ];
  if (unspecified) totals.push(['Jours sans information', String(unspecified), 'neutral']);
  return reportContent('Résumé des pauses · ' + monthLabel, monthLabel, totals, [{
    title: 'Pauses par jour travaillé',
    empty: 'Aucune journée de travail saisie.',
    rows: days.map(([date, entry]) => ({ date, details: [pauseDescription(entry)] }))
  }]);
}

function reportAmount(amount) {
  return typeof amount === 'string' ? amount : fmt(amount);
}

function reportContent(subject, monthLabel, totals, sections) {
  const lines = [subject, '', ...totals.map(([label, amount]) => label + ' : ' + reportAmount(amount))];
  for (const {title, empty, rows} of sections) {
    lines.push('', title);
    if (!rows.length) lines.push(empty);
    for (const {date, amount, details, overtime} of rows) {
      const day = date.split('-').reverse().join('/');
      lines.push([day, amount, ...details, overtime].filter(Boolean).join(' · '));
    }
  }
  return {subject, monthLabel, totals, sections, body:lines.join('\n')};
}

function renderReportPreview({monthLabel, totals, sections}) {
  const heading = previewElement('header', '', 'report-document-header');
  heading.append(
    previewElement('h3', monthLabel),
    previewElement('span', 'Chronova', 'report-document-brand')
  );

  const summary = previewElement('dl', '', 'report-totals');
  for (const [label, amount, tone] of totals) {
    const item = previewElement('div', '', 'report-total ' + tone);
    item.append(previewElement('dt', label), previewElement('dd', reportAmount(amount)));
    if (tone === 'total' && amount < 0) item.classList.add('debit');
    summary.append(item);
  }

  const fragment = document.createDocumentFragment();
  fragment.append(heading, summary);
  for (const {title, empty, rows} of sections) {
    const section = previewElement('section', '', 'report-section');
    section.append(previewElement('h4', title));
    if (!rows.length) section.append(previewElement('p', empty, 'report-empty'));
    else {
      const list = previewElement('ul', '', 'report-rows');
      for (const {date, details, amount, tone, overtime} of rows) {
        const row = previewElement('li', '', 'report-row');
        const day = previewElement('time', date.split('-').reverse().join('/'), overtime ? 'credit' : '');
        day.dateTime = date;
        row.append(day);
        if (details.length || overtime) {
          const content = previewElement('span', '', 'report-row-details');
          details.forEach((detail, index) => {
            if (index) content.append(' · ');
            content.append(detail === noPause ? previewElement('strong', detail, 'debit') : detail);
          });
          if (overtime) {
            if (details.length) content.append(' · ');
            content.append(previewElement('strong', overtime, 'credit'));
          }
          row.append(content);
        }
        if (amount) row.append(previewElement('strong', amount, 'report-row-amount ' + (tone || '')));
        list.append(row);
      }
      section.append(list);
    }
    fragment.append(section);
  }
  reportPreview.replaceChildren(fragment);
  reportPreview.scrollTop = 0;
}

function setReportMailto() {
  const recipient = $('monthlyReportEmail').value.trim();
  $('monthlyReportMail').href = 'mailto:' + encodeURIComponent(recipient).replace('%40', '@') +
    '?subject=' + encodeURIComponent(report.subject) +
    '&body=' + encodeURIComponent(report.body.replaceAll('\n', '\r\n'));
}

function updateReport() {
  const format = $('monthlyReportFormat').value;
  report = monthlyReport($('month').value, format);
  renderReportPreview(report);
  reportText.value = report.body;
  setReportMailto();
  smsLink.hidden = format !== 'pauses';
  if (smsLink.hidden) smsLink.removeAttribute('href');
  else {
    const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    smsLink.href = (appleMobile ? 'sms:&body=' : 'sms:?body=') + encodeURIComponent(report.body);
  }
}

$('openMonthlyReport').onclick = () => {
  if (!$('month').value) {
    $('month').reportValidity();
    return;
  }
  updateReport();
  reportDialog.showModal();
};
$('monthlyReportFormat').onchange = updateReport;
$('closeMonthlyReport').onclick = () => reportDialog.close();
reportDialog.addEventListener('close', () => {
  report = undefined;
  reportPreview.replaceChildren();
  $('monthlyReportPlain').open = false;
  reportText.value = '';
  $('monthlyReportMail').removeAttribute('href');
  smsLink.removeAttribute('href');
  smsLink.hidden = true;
  $('monthlyReportEmail').value = '';
  $('monthlyReportFeedback').textContent = '';
});
$('monthlyReportEmail').oninput = setReportMailto;
reportForm.onsubmit = event => {
  event.preventDefault();
  $('monthlyReportMail').click();
};
$('monthlyReportMail').onclick = event => {
  if (!reportForm.reportValidity()) {
    event.preventDefault();
    return;
  }
  setReportMailto();
  $('monthlyReportFeedback').textContent = 'Le brouillon s’ouvre dans votre messagerie. Vous pourrez le vérifier et l’envoyer.';
};
smsLink.onclick = () => {
  $('monthlyReportFeedback').textContent = 'Choisissez le destinataire dans votre application de SMS. Vous pourrez relire le brouillon avant de l’envoyer.';
};
$('downloadMonthlyReport').onclick = () => {
  download('releve-heures-' + $('month').value + '.txt', report.body, 'text/plain;charset=utf-8');
};
$('copyMonthlyReport').onclick = async () => {
  try {
    await navigator.clipboard.writeText(report.body);
    $('monthlyReportFeedback').textContent = 'Relevé copié.';
  } catch {
    $('monthlyReportPlain').open = true;
    reportText.select();
    $('monthlyReportFeedback').textContent = 'Le relevé est sélectionné. Copiez-le pour le coller dans votre message.';
  }
};

const themeLabels = {auto:'Auto', light:'Clair', dark:'Sombre'};

function themePreference() {
  const theme = state.preferences?.theme;
  if (Object.hasOwn(themeLabels, theme)) return theme;
  return typeof state.dark === 'boolean' ? (state.dark ? 'dark' : 'light') : 'auto';
}

function renderTheme() {
  const choice = themePreference();
  const hour = new Date().getHours();
  document.body.classList.toggle('dark', choice === 'dark' || (choice === 'auto' && (hour < 7 || hour >= 19)));
  $('themeMode').value = choice;
  $('theme').textContent = tr(themeLabels[choice]);
  $('theme').setAttribute('aria-label', tr('Mode clair / sombre')+' · '+tr(themeLabels[choice]));
}

function chooseTheme(choice) {
  state.preferences ??= {};
  state.preferences.theme = choice;
  renderTheme();
  persist();
}

renderTheme();
setInterval(() => {
  renderTheme();
  renderBirthday();
}, 60000);
document.addEventListener('visibilitychange', renderTheme);

function savePreference(key,value){state.preferences??={};state.preferences[key]=value;persist()}

const birthdayMonthNames = new Intl.DateTimeFormat(uiLocale(), { month: 'long' });
for (let month = 1; month <= 12; month++) {
  const name = birthdayMonthNames.format(new Date(2000, month - 1, 1));
  $('birthdayMonth').add(new Option(name, String(month)));
}

function renderBirthdaySettings(birthday) {
  $('birthdayDay').value = birthday?.day ?? '';
  $('birthdayMonth').value = birthday?.month ?? '';
  $('birthdayAnimation').checked = birthday?.animate !== false;
  $('birthdayRemove').hidden = !birthday;
}

function renderBirthday() {
  const date = new Date();
  const birthday = state.preferences?.birthday;
  const matches = !!birthdayScope && birthday?.month === date.getMonth() + 1
    && birthday?.day === date.getDate();
  $('seasonTitle').hidden = matches;
  $('birthdayGreeting').hidden = !matches;
  const confetti = $('birthdayConfetti');
  if (!matches || birthday.animate === false || reducedBirthdayMotion.matches) {
    if (confetti.childElementCount) confetti.replaceChildren();
    return;
  }
  if ($('workApp').hidden || $('today').hidden || document.hidden || $('weatherPermission').open) return;
  const dateKey = localDate(date);
  if (birthdayAnimationDates.get(birthdayScope) === dateKey) return;
  const storageKey = 'ht-birthday-animation:' + birthdayScope;
  try {
    if (localStorage.getItem(storageKey) === dateKey) return;
    localStorage.setItem(storageKey, dateKey);
  } catch {
    // When storage is unavailable, the animation can still play once in this page.
  }
  birthdayAnimationDates.set(birthdayScope, dateKey);

  const colors = ['#7df0bb', '#ffe194', '#f7a8be', '#bfa9ff', '#80b9ff'];
  for (let index = 0; index < 26; index++) {
    const piece = document.createElement('span');
    piece.className = 'birthday-confetto';
    piece.style.left = (index * 37 % 100) + '%';
    piece.style.backgroundColor = colors[index % colors.length];
    piece.style.animationDelay = (index % 5) * 55 + 'ms';
    piece.style.setProperty('--birthday-drift', (index % 2 ? 1 : -1) * (12 + index % 8) + 'px');
    piece.addEventListener('animationend', () => piece.remove(), { once: true });
    confetti.append(piece);
  }
}

async function saveBirthday(birthday) {
  const account = window.htAccount;
  if (!account || $('birthdaySave').disabled) return;
  state.preferences ??= {};
  const previous = state.preferences.birthday;
  state.preferences.birthday = birthday;
  const status = $('birthdayStatus');
  $('birthdaySave').disabled = $('birthdayRemove').disabled = true;
  status.textContent = 'Enregistrement en cours…';
  try {
    await persist();
    if (window.htAccount !== account) return;
    renderBirthdaySettings(birthday);
    renderBirthday();
    status.textContent = birthday ? 'Anniversaire enregistré.' : 'Date effacée.';
  } catch {
    if (window.htAccount !== account) return;
    if (previous === undefined) delete state.preferences.birthday;
    else state.preferences.birthday = previous;
    status.textContent = 'Enregistrement impossible. Réessayez.';
  } finally {
    if (window.htAccount === account) $('birthdaySave').disabled = $('birthdayRemove').disabled = false;
  }
}

$('birthdayForm').onsubmit = event => {
  event.preventDefault();
  const day = Number($('birthdayDay').value);
  const month = Number($('birthdayMonth').value);
  if (!month || !day || day > new Date(2000, month, 0).getDate()) {
    $('birthdayStatus').textContent = 'Choisissez un jour et un mois valides.';
    return;
  }
  saveBirthday({ day, month, animate: $('birthdayAnimation').checked });
};
$('birthdayRemove').onclick = () => saveBirthday(null);
$('weatherPermission').addEventListener('close', renderBirthday);
reducedBirthdayMotion.addEventListener('change', renderBirthday);

window.htWork={
  empty:emptyState,
  settingLabel:key=>key==='sun'?'Dimanche (ancien réglage)':labels[key],
  tab,
  startTab(){ tab('today'); },
  startWeather,
  setPremium,
  setAdmin(value){ adminAccess=!!value; renderPremiumSettings(); },
  startBirthday(scope) {
    birthdayScope = scope;
    renderBirthday();
  },
  hasDayDraft:()=>dayDraft,
  busy:()=>dayDraft||document.activeElement?.matches('#workApp input, #workApp textarea, #workApp select')||$('photoViewer').open||reportDialog.open||$('appearanceDialog').open,
  replace(next,{force=false}={}){
    const prefs=next.preferences||{};
    const copy=JSON.parse(JSON.stringify(next));
    state={...copy,settings:{...defaults,...copy.settings}};
    Object.entries(settingsInputs).forEach(([key,input])=>{input.value=state.settings[key]});
    $('convention').value=state.convention||'À préciser';
    renderTheme();
    $('seasonIntensity').value=prefs.intensity||'low';
    renderBirthdaySettings(prefs.birthday);
    if(force||!dayDraft)load();
    seasonRender();
    renderPremiumSettings();
  },
  clear(){
    ++contractSaveEpoch;
    $('contractStatus').textContent='';
    birthdayScope = '';
    $('birthdayStatus').textContent = '';
    $('birthdaySave').disabled = $('birthdayRemove').disabled = false;
    if(reportDialog.open)reportDialog.close();
    if($('appearanceDialog').open)$('appearanceDialog').close();
    if($('weatherPermission').open)$('weatherPermission').close();
    if($('photoViewer').open)$('photoViewer').close();
    ++weatherEpoch;gallery=[];$('photoFull').removeAttribute('src');weather=null;
    $('day').value=localDate();$('month').value=localDate().slice(0,7);$('driveMonth').value=$('month').value;
    $('historyReset').open=false;$('resetScope').value='day';$('resetDate').value='';
    this.replace(emptyState(),{force:true});
  },
  download(data,name='chronova.json'){download(name,JSON.stringify(data),'application/json')}
};


// The existing server-owned ht_premium record is the source of entitlement.
// The tools below operate only on the current user's already accessible local data.

function hasPremium() { return adminAccess || premiumUntil > Date.now(); }
function setPremium(until) {
  premiumUntil = Date.parse(until || '') || 0;
  clearTimeout(premiumExpiryTimer);
  if (premiumUntil > Date.now()) premiumExpiryTimer = setTimeout(() => setPremium(premiumUntil > Date.now() ? new Date(premiumUntil).toISOString() : null), Math.min(premiumUntil - Date.now() + 10, 2147483647));
  renderPremiumSettings();
}
function renderPremiumSettings() {
  const allowed = hasPremium();
  const days = Math.max(0, Math.ceil((premiumUntil - Date.now()) / 86400000));
  $('profilePremiumDays').textContent = adminAccess || !days ? '' : days+' '+tr(days===1?'jour Premium restant':'jours Premium restants');
  for (const item of document.querySelectorAll('[data-premium-only]')) {
    item.hidden = !allowed;
    if (!allowed && item.tagName === 'DETAILS') item.open = false;
  }
  updateHistoryReset();
  const prefs = state.preferences || {};
  const accent = ['violet', 'blue', 'emerald'].includes(prefs.premiumAccent) ? prefs.premiumAccent : 'violet';
  $('premiumAccent').value = accent;
  $('premiumCompact').checked = prefs.premiumCompact === true;
  $('settings').dataset.accent = allowed ? accent : 'violet';
  $('settings').classList.toggle('settings-compact', allowed && prefs.premiumCompact === true);
  if (!allowed) {
    $('premiumStatsOutput').replaceChildren();
    $('premiumHistoryList').replaceChildren();
    $('premiumHistoryCount').textContent = '';
    $('premiumHistorySearch').value = '';
    $('premiumHistoryMore').hidden = true;
    $('premiumToolsOutput').textContent = '';
    $('premiumHours').value = $('premiumMinutes').value = $('premiumRate').value = '0';
    $('premiumPrintSheet').replaceChildren();
    document.body.classList.remove('premium-print');
    historyLimit = 40;
    return;
  }
  if ($('settingsStats').open) renderPremiumStats();
  if ($('settingsHistory').open) renderPremiumHistory();
  if ($('settingsTools').open) renderPremiumCalculator();
}
function premiumEntries() {
  return Object.entries(state.entries || {}).filter(([, entry]) => !entry.automatic).sort(([a],[b]) => b.localeCompare(a));
}
function renderPremiumStats() {
  if (!hasPremium()) return;
  const period = $('premiumStatsPeriod').value;
  const today = localDate();
  const rows = premiumEntries().filter(([day]) => period === 'all' || day.startsWith(today.slice(0, period === 'month' ? 7 : 4)));
  const sum = (get) => rows.reduce((total, [, entry]) => total + get(entry), 0);
  const worked = sum(e => Number(e.w) || 0), days = rows.filter(([,e]) => e.k === 'Travail').length;
  const metrics = [['Journées travaillées', String(days)], ['Temps travaillé', fmt(worked)], ['Excédents', fmt(sum(e => Math.max(0, Number(e.d)||0)))], ['Écarts négatifs', fmt(sum(e => Math.max(0, -(Number(e.d)||0))))], ['Moyenne / jour travaillé', days ? fmt(Math.round(worked / days)) : '—'], ['Solde des saisies', fmt(sum(e => Number(e.d)||0))]];
  $('premiumStatsOutput').replaceChildren(...metrics.map(([label,value]) => {
    const card = document.createElement('div'); card.className = 'premium-metric';
    const caption = document.createElement('small'); caption.textContent = tr(label);
    const number = document.createElement('strong'); number.textContent = value;
    card.append(caption, number); return card;
  }));
}
function renderPremiumHistory() {
  if (!hasPremium()) return;
  const query = $('premiumHistorySearch').value.trim().toLocaleLowerCase('fr');
  const rows = premiumEntries().filter(([day,e]) => (day+' '+e.k+' '+tr(e.k)).toLocaleLowerCase('fr').includes(query));
  $('premiumHistoryCount').textContent = rows.length+' '+tr('journée(s) enregistrée(s)');
  $('premiumHistoryList').replaceChildren(...rows.slice(0,historyLimit).map(([day,e]) => {
    const row = document.createElement('article');
    const text = document.createElement('div'); text.textContent = day+' · '+tr(e.k)+' · '+fmt(Number(e.w)||0)+' · '+tr('solde')+' '+fmt(Number(e.d)||0);
    const button = document.createElement('button'); button.type = 'button'; button.className = 'alt'; button.textContent = tr('Modifier');
    button.onclick = () => { if (hasPremium()) openHistoryDay(day); };
    const remove=document.createElement('button'); remove.type='button'; remove.className='alt'; remove.textContent=tr('Supprimer');
    remove.onclick=()=>{if(hasPremium())resetHistory('day',day);};
    row.append(text,button,remove); return row;
  }));
  $('premiumHistoryMore').hidden = rows.length <= historyLimit;
}
function renderPremiumCalculator() {
  if (!hasPremium()) return;
  const fields = ['premiumHours','premiumMinutes','premiumRate'].map($);
  if (fields.some(input => !input.validity.valid || input.value === '')) {
    $('premiumToolsOutput').textContent = tr('Vérifiez les heures, minutes et taux.'); return;
  }
  const [hours,minutes,rate] = fields.map(input => Number(input.value));
  const decimal = hours + minutes / 60;
  $('premiumToolsOutput').textContent = decimal.toLocaleString('fr-FR',{maximumFractionDigits:2}) + ' h décimales · ' + euro(decimal*rate) + ' brut indicatif';
}
function printPremium() {
  if (!hasPremium()) return;
  const sheet = $('premiumPrintSheet');
  const title = document.createElement('h1'); title.textContent = 'Chronova — Relevé des journées';
  const table = document.createElement('table');
  const head = table.createTHead().insertRow();
  for (const value of ['Date','Type','Arrivée','Départ','Travail','Solde']) {
    const th = document.createElement('th'); th.textContent = value; head.append(th);
  }
  const body = table.createTBody();
  for (const [day,e] of premiumEntries()) {
    const tr = body.insertRow();
    for (const value of [day,e.k,e.start,e.end,fmt(Number(e.w)||0),fmt(Number(e.d)||0)]) tr.insertCell().textContent = value || '—';
  }
  sheet.replaceChildren(title,table);
  document.body.classList.add('premium-print');
  window.print();
}
window.addEventListener('afterprint', () => {
  document.body.classList.remove('premium-print');
  $('premiumPrintSheet').replaceChildren();
});
$('settingsProfile').onclick = () => { $('settingsAccount').open = true; $('settingsAccount').scrollIntoView({block:'start'}); };
$('settingsAppearance').onclick = () => $('appearanceDialog').showModal();
$('settingsInbox').onclick = () => { if (!$('inboxBell').hidden) $('inboxBell').click(); };
$('settingsUpdates').onclick = () => { $('settingsAbout').open = true; $('settingsAbout').scrollIntoView({block:'start'}); };
$('settingsWeatherOff').onclick = () => $('weatherDisable').click();
$('premiumStatsPeriod').onchange = renderPremiumStats;
$('premiumHistorySearch').oninput = () => { historyLimit = 40; renderPremiumHistory(); };
$('premiumHistoryMore').onclick = () => { if (hasPremium()) { historyLimit += 40; renderPremiumHistory(); } };
$('premiumAccent').onchange = () => { if(hasPremium()) {savePreference('premiumAccent',$('premiumAccent').value);renderPremiumSettings();} };
$('premiumCompact').onchange = () => { if(hasPremium()) {savePreference('premiumCompact',$('premiumCompact').checked);renderPremiumSettings();} };
$('premiumCsv').onclick = () => { if(hasPremium()) $('csv').click(); };
$('premiumPrint').onclick = $('historyPrint').onclick = printPremium;
for (const id of ['premiumHours','premiumMinutes','premiumRate']) $(id).oninput = renderPremiumCalculator;
for (const [id, callback] of [['settingsStats',renderPremiumStats],['settingsHistory',renderPremiumHistory],['settingsTools',()=>{$('premiumRate').value=state.settings.rate;renderPremiumCalculator();}]]) {
  $(id).addEventListener('toggle', () => { if ($(id).open && hasPremium()) callback(); });
}
document.addEventListener('ht-tab-change', () => { if (!$('settings').hidden) renderPremiumSettings(); });

// The new home menu routes to existing screens, preserving their data and behaviour.
$('homeDashboard').onclick = () => tab('today');
$('homeFiles').onclick = () => tab('files');
$('homeCalendar').onclick = () => tab('history');
$('homeSettings').onclick = () => tab('settings');
$('homeProfile').onclick = () => { tab('settings'); $('settingsAccount').open = true; };
$('filesBack').onclick = () => tab('today');
$('filesReport').onclick = () => { tab('history'); $('openMonthlyReport').click(); };
$('filesInterventions').onclick = () => tab('history');
$('filesBackup').onclick = () => { tab('settings'); $('settingsPrivacy').open=true; $('dataRecovery').open=true; };
$('premiumOffersButton').onclick = () => $('premiumOfferPlans').scrollIntoView({block:'start',behavior:'smooth'});
for (const [id,target] of [['homeStats','settingsStats'],['homeExport','settingsExport'],['homeCustomize','settingsCustomize'],['homeHistory','settingsHistory'],['homeTools','settingsTools'],['filesExport','settingsExport']]) {
  $(id).onclick = () => { if (!hasPremium()) return; tab('settings'); $(target).open=true; $(target).scrollIntoView({block:'start'}); };
}

// Refresh display only; never reload, save or change the current entry when language changes.
document.addEventListener('chronova-language-change',()=>{
  for(const option of $('birthdayMonth').options){
    if(!option.value)continue;
    option.textContent=new Intl.DateTimeFormat(uiLocale(),{month:'long'}).format(new Date(2000,Number(option.value)-1,1));
  }
  renderTheme();
  $('seasonTitle').textContent=tr(seasons[autoSeason()][0]);
  render();
  renderPremiumSettings();
});
