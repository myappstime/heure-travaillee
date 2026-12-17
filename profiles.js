// Profile data is separate from authentication and private work data.
const el=id=>document.getElementById(id);
const fields=['display_name','pseudonym','bio','instagram','facebook','tiktok','snapchat','linkedin'];
const networks=[['instagram','Instagram'],['facebook','Facebook'],['tiktok','TikTok'],['snapchat','Snapchat'],['linkedin','LinkedIn']];
const columns=['user_id',...fields,'avatar','is_public'].join(',');
const node=(tag,text='',cls)=>{
  const item=document.createElement(tag);item.textContent=text;if(cls)item.className=cls;return item;
};
const initials=text=>(String(text||'Membre').trim().split(/\s+/).slice(0,2).map(s=>s[0]||'').join('').toLocaleUpperCase('fr-FR')||'M');
const validPhoto=value=>typeof value==='string'&&value.length<=180000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
let dialogSeq=0;
export function closeProfileCard(){
  ++dialogSeq;
  const dialog=el('memberProfileDialog');
  if(dialog.open)dialog.close();
  el('memberProfileContent').replaceChildren();el('memberProfileTitle').textContent='Profil du membre';
}
el('memberProfileDialog').addEventListener('close',()=>{if(!el('memberProfileDialog').open){++dialogSeq;el('memberProfileContent').replaceChildren();}});
function profileAvatar(profile,name){
  const avatar=node('div',initials(name),'profile-avatar');
  if(validPhoto(profile?.avatar)){
    avatar.textContent='';
    const img=node('img');img.src=profile.avatar;img.alt='Photo de profil';avatar.append(img);
  }
  return avatar;
}
function profileCard(profile,member){
  const root=node('div','','profile-read');
  const name=profile?.display_name||profile?.pseudonym||'Membre';
  const heading=node('div','','profile-heading');
  const info=node('div');
  info.append(node('h3',name));
  if(profile?.pseudonym)info.append(node('small','@'+profile.pseudonym.replace(/^@/,'')));
  if(member?.email)info.append(node('small',member.email));
  heading.append(profileAvatar(profile,name),info);
  root.append(heading);
  if(member?.email)root.append(node('span',profile?.is_public?'Profil public':'Profil privé','profile-visibility'));
  if(!profile){root.append(node('p','Ce membre n’a pas encore complété son profil.'));return root;}
  if(profile.bio)root.append(node('p',profile.bio,'profile-bio'));
  const list=node('dl');
  for(const [key,title] of networks){
    if(!profile[key])continue;
    list.append(node('dt',title),node('dd',profile[key]));
  }
  if(list.children.length)root.append(node('h4','Réseaux sociaux'),list);
  else root.append(node('p','Aucun réseau social renseigné.'));
  return root;
}
export async function showMemberProfile(client,member,current){
  if(!current())return;
  const seq=++dialogSeq,dialog=el('memberProfileDialog');
  el('memberProfileTitle').textContent='Profil du membre';
  el('memberProfileContent').replaceChildren(node('p','Chargement du profil…'));
  if(!dialog.open)dialog.showModal();
  try{
    const {data,error}=await client.from('ht_member_profiles').select(columns).eq('user_id',member.user_id).maybeSingle();
    if(error)throw error;
    if(!current()||seq!==dialogSeq||!dialog.open)return;
    if(!data&&!member.email){el('memberProfileContent').replaceChildren(node('p','Ce profil n’est plus visible.'));return;}
    el('memberProfileContent').replaceChildren(profileCard(data,member));
  }catch{
    if(current()&&seq===dialogSeq&&dialog.open)el('memberProfileContent').replaceChildren(node('p','Profil temporairement indisponible.'));
  }
}
async function resizePhoto(file){
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>8*1024*1024)throw Error('Choisissez une image JPEG, PNG ou WebP de moins de 8 Mo.');
  const url=URL.createObjectURL(file);
  try{
    const image=new Image();image.src=url;
    await image.decode();
    if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>32000000)throw Error('Image trop grande.');
    const canvas=document.createElement('canvas');canvas.width=canvas.height=320;
    const ctx=canvas.getContext('2d');const side=Math.min(image.naturalWidth,image.naturalHeight);
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,320,320);
    ctx.drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,320,320);
    const result=canvas.toDataURL('image/jpeg',.8);
    if(!validPhoto(result))throw Error('La photo est trop volumineuse.');
    return result;
  }finally{URL.revokeObjectURL(url);}
}
export function startProfiles(client,user,current){
  let loaded=false,busy=false,avatar=null,seq=0,directorySeq=0,photoSeq=0,active=true;
  const valid=()=>active&&current();
  const panel=el('profileAccount'),form=el('profileForm'),status=el('profileStatus');
  const setBusy=value=>{
    busy=value;for(const field of form.querySelectorAll('input,textarea,button'))field.disabled=value;
    el('profileReload').disabled=value;
    if(!value)el('profileDelete').disabled=!loaded;
  };
  function renderAvatar(){
    el('profileAvatarPreview').replaceChildren(profileAvatar({avatar},el('profile_display_name').value||el('profile_pseudonym').value||'Membre'));
  }
  function populate(data){
    for(const field of fields)el('profile_'+field).value=data?.[field]||'';
    el('profile_public').checked=!!data?.is_public;
    avatar=validPhoto(data?.avatar)?data.avatar:null;
    el('profilePhoto').value='';
    renderAvatar();loaded=true;
  }
  async function load(){
    if(!valid()||busy)return;
    const request=++seq;setBusy(true);status.textContent='Chargement du profil…';
    try{
      const {data,error}=await client.from('ht_member_profiles').select(columns).eq('user_id',user.id).maybeSingle();
      if(error)throw error;
      if(!valid()||request!==seq)return;
      populate(data);status.textContent='';
    }catch{if(valid()&&request===seq){loaded=false;status.textContent='Le profil n’a pas pu être chargé. Actualisez avant de modifier.';}}
    finally{if(valid()&&request===seq){setBusy(false);if(!loaded)for(const field of form.querySelectorAll('input,textarea,button'))field.disabled=true;}}
  }
  async function save(event){
    event.preventDefault();
    if(!valid()||busy||!loaded)return;
    const request=++seq;++photoSeq;setBusy(true);status.textContent='Enregistrement du profil…';
    const data={user_id:user.id,avatar,is_public:el('profile_public').checked};
    for(const field of fields)data[field]=el('profile_'+field).value.trim();
    try{
      if(data.is_public&&!data.display_name&&!data.pseudonym)throw Error('Renseignez un nom ou un pseudonyme avant de rendre le profil public.');
      const {error}=await client.from('ht_member_profiles').upsert(data,{onConflict:'user_id'});
      if(error)throw error;
      if(!valid()||request!==seq)return;
      populate(data);status.textContent='Profil enregistré.';
      ++directorySeq;el('profileDirectoryRefresh').disabled=false;el('profileDirectoryList').replaceChildren();el('profileDirectoryStatus').textContent='';
    }catch(e){if(valid()&&request===seq)status.textContent=e?.message?.startsWith('Renseignez')?e.message:'Impossible d’enregistrer le profil. Réessayez.';}
    finally{if(valid()&&request===seq)setBusy(false);}
  }
  async function remove(){
    if(!valid()||!loaded||busy||!confirm('Effacer les informations et la photo de votre profil ? Vos heures, votre compte et vos TimeCoins seront conservés.'))return;
    const request=++seq;++photoSeq;setBusy(true);
    try{
      const {error}=await client.from('ht_member_profiles').delete().eq('user_id',user.id);
      if(error)throw error;
      if(valid()&&request===seq){populate(null);status.textContent='Profil effacé.';++directorySeq;el('profileDirectoryRefresh').disabled=false;el('profileDirectoryList').replaceChildren();el('profileDirectoryStatus').textContent='';}
    }catch{if(valid()&&request===seq)status.textContent='Impossible d’effacer le profil.';}
    finally{if(valid()&&request===seq)setBusy(false);}
  }
  async function directory(){
    if(!valid())return;
    const request=++directorySeq;const button=el('profileDirectoryRefresh');button.disabled=true;
    const output=el('profileDirectoryList');output.replaceChildren();
    el('profileDirectoryStatus').textContent='Chargement des profils publics…';
    try{
      const {data,error}=await client.from('ht_member_profiles').select('user_id,display_name,pseudonym').eq('is_public',true)
        .order('display_name').order('user_id').limit(50);
      if(error)throw error;
      if(!valid()||request!==directorySeq)return;
      el('profileDirectoryStatus').textContent=data?.length?data.length+' profil(s) public(s) affiché(s), au maximum 50.':'Aucun profil public.';
      for(const member of data||[]){
        const button=node('button',member.display_name||member.pseudonym||'Membre','alt profile-directory-row');
        button.type='button';button.onclick=()=>showMemberProfile(client,{user_id:member.user_id},valid);
        output.append(button);
      }
    }catch{if(valid()&&request===directorySeq)el('profileDirectoryStatus').textContent='Annuaire indisponible.';}
    finally{if(valid()&&request===directorySeq)button.disabled=false;}
  }
  panel.ontoggle=()=>{if(panel.open&&!loaded)load();};
  form.onsubmit=save;
  el('profileDelete').onclick=remove;
  el('profileReload').onclick=()=>{if(confirm('Recharger les informations enregistrées ? Les modifications non sauvegardées seront perdues.'))load();};
  el('profile_display_name').oninput=renderAvatar;
  el('profile_pseudonym').oninput=renderAvatar;
  el('profilePhoto').onchange=async()=>{
    const file=el('profilePhoto').files?.[0];if(!file||!loaded||busy||!valid())return;
    const request=++photoSeq;setBusy(true);
    try{const photo=await resizePhoto(file);if(valid()&&request===photoSeq){avatar=photo;renderAvatar();status.textContent='Photo prête. Enregistrez le profil.';}}
    catch(error){if(valid()&&request===photoSeq)status.textContent=error.message||'Photo non valide.';}
    finally{if(valid()&&request===photoSeq){el('profilePhoto').value='';setBusy(false);}}
  };
  el('profilePhotoRemove').onclick=()=>{++photoSeq;avatar=null;el('profilePhoto').value='';renderAvatar();};
  el('profileDirectoryRefresh').onclick=directory;
  function clear(){
    active=false;++seq;++directorySeq;++photoSeq;
    panel.ontoggle=null;panel.open=false;panel.hidden=true;
    form.reset();setBusy(false);loaded=false;avatar=null;
    el('profileDirectoryRefresh').disabled=false;
    ++directorySeq;el('profileDirectoryRefresh').disabled=false;el('profileDirectoryList').replaceChildren();el('profileDirectoryStatus').textContent='';
    el('profileAvatarPreview').replaceChildren();status.textContent='';
    closeProfileCard();
  }
  panel.hidden=false;
  form.reset();renderAvatar();
  for(const field of form.querySelectorAll('input,textarea,button'))field.disabled=true;
  return {clear,load};
}
