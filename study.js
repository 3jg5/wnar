/* WNAR Study Workspace */
(function(){
 const BUCKET='wnar-student-files',DB_NAME='wnar-study-v1',STORE='pending';
 let current=null,pdf=null,pdfBytes=null,pageNo=1,pageCount=0,tool='pen',color='#174f49',width=2.5,strokes=[],history=[],redo=[],active=null,saveTimer=null,idb=null,pageCanvas=null,inkCanvas=null,pageCtx=null,inkCtx=null;
 const q=(s,r=document)=>r.querySelector(s);
 const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const logged=()=>{if(window.WNARAuth.user)return true;toast('سجّل الدخول أولاً لحفظ ملفاتك وملاحظاتك');window.WNARAuth.login();return false};
 function openDB(){return new Promise(resolve=>{if(!indexedDB)return resolve(null);const r=indexedDB.open(DB_NAME,1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(STORE))r.result.createObjectStore(STORE,{keyPath:'key'})};r.onsuccess=()=>{idb=r.result;resolve(idb)};r.onerror=()=>resolve(null)})}
 function localGet(key){return new Promise(resolve=>{if(!idb)return resolve(null);const r=idb.transaction(STORE,'readonly').objectStore(STORE).get(key);r.onsuccess=()=>resolve(r.result?r.result.value:null);r.onerror=()=>resolve(null)})}
 function localPut(key,value){return new Promise(resolve=>{if(!idb)return resolve(false);const tx=idb.transaction(STORE,'readwrite');tx.objectStore(STORE).put({key:key,value:value});tx.oncomplete=()=>resolve(true);tx.onerror=()=>resolve(false)})}
 function localDel(key){return new Promise(resolve=>{if(!idb)return resolve();const tx=idb.transaction(STORE,'readwrite');tx.objectStore(STORE).delete(key);tx.oncomplete=resolve;tx.onerror=resolve})}
 function pendingAll(){return new Promise(resolve=>{if(!idb)return resolve([]);const r=idb.transaction(STORE,'readonly').objectStore(STORE).getAll();r.onsuccess=()=>resolve(r.result||[]);r.onerror=()=>resolve([])})}
 function status(msg,kind){const el=q('#study-save-state');if(el){el.textContent=msg;el.dataset.kind=kind||''}}
 function keyFor(id,page){return 'ann:'+id+':'+page}
 async function fileUrl(row){if(row.source_type==='upload'){const r=await window.WNARAuth.client.storage.from(BUCKET).createSignedUrl(row.storage_path,3600);if(r.error)throw r.error;return r.data.signedUrl}return 'https://drive.google.com/uc?export=download&id='+encodeURIComponent(row.source_id)}
 async function upsertFile(meta){if(!logged())return null;const payload={user_id:window.WNARAuth.user.id,source_type:meta.source_type,source_id:String(meta.source_id),title:meta.title,subject:meta.subject||null,grade:meta.grade||null,term:meta.term||null,storage_path:meta.storage_path||null,last_opened_at:new Date().toISOString()};const r=await window.WNARAuth.client.from('study_files').upsert(payload,{onConflict:'user_id,source_type,source_id'}).select('*').single();if(r.error){console.error(r.error);toast('تعذّر حفظ سجل الملف. طبّق ترحيل قاعدة البيانات أولاً.');return null}return r.data}
 async function openFromButton(b){if(!logged())return;const row=await upsertFile({source_type:'drive',source_id:b.dataset.id,title:b.dataset.nm||'ملف دراسي',subject:b.dataset.subject,grade:b.dataset.grade,term:b.dataset.term});if(row){current=row;location.hash='study-'+row.id}}
 function studyShell(){return [
 '<div class="study-shell">',
 '<div class="study-top"><a class="btn ghost" href="#my-files">ملفاتي</a><div class="study-heading"><strong id="study-title">مساحة المذاكرة</strong><small id="study-subtitle">يتم تحميل الملف…</small></div><span id="study-save-state">جاهز</span><a class="btn ghost" href="#grades">المواد</a></div>',
 '<div class="study-toolbar" role="toolbar"><button class="tool-btn active" data-tool="pen">✎ القلم</button><button class="tool-btn" data-tool="highlighter">▰ المحدد</button><button class="tool-btn" data-tool="eraser">⌫ الممحاة</button><button class="tool-btn" data-tool="text">T نص</button><button class="tool-btn" data-tool="select">↖ تحديد</button><label class="study-color"><input id="study-color" type="color" value="#174f49"></label><label class="study-size">السماكة <input id="study-width" type="range" min="1" max="12" step=".5" value="2.5"></label><button class="tool-btn" id="study-undo">↶ تراجع</button><button class="tool-btn" id="study-redo">↷ إعادة</button><button class="tool-btn" id="study-clear">مسح الصفحة</button><button class="tool-btn" id="study-export">تصدير PDF</button></div>',
 '<div class="study-layout"><aside class="study-pages"><strong>الصفحات</strong><div id="study-page-list"></div></aside><section class="study-stage-wrap"><div class="study-stage" id="study-stage"><canvas id="study-pdf"></canvas><canvas id="study-ink"></canvas></div><div class="study-nav"><button class="btn ghost" id="study-prev">السابق</button><span id="study-page-label">صفحة 1</span><button class="btn ghost" id="study-mark">○ علّم كمراجعة</button><button class="btn ghost" id="study-next">التالي</button></div><p class="study-tip">تحفظ الملاحظات تلقائياً في حسابك، وتتم مزامنتها عند عودة الإنترنت.</p></section></div></div>'
 ].join('')}
 function filesShell(){return [
 '<section class="myfiles-head"><a class="btn ghost" href="#grades">العودة للمواد</a><h1 class="page-t">ملفاتي</h1><p class="mute">مكتبتك الدراسية الشخصية، محفوظة في حسابك.</p>',
 '<div class="myfiles-actions"><input id="myfiles-search" class="ai" placeholder="ابحث عن ملف…"><label class="btn" for="myfiles-upload">＋ رفع PDF</label><input id="myfiles-upload" type="file" accept="application/pdf,.pdf" hidden></div><div class="myfiles-stats" id="myfiles-stats"></div>',
 '<div class="chips myfiles-tabs" id="myfiles-tabs"><button class="chip on" data-filter="recent">الأخيرة</button><button class="chip" data-filter="in_progress">قيد المراجعة</button><button class="chip" data-filter="completed">تمت مراجعتها</button><button class="chip" data-filter="favorite">المفضلة</button><button class="chip" data-filter="uploads">ملفاتي المرفوعة</button></div>',
 '<div class="myfiles-folder"><input id="myfiles-folder-name" class="ai" placeholder="اسم مجلد جديد"><button class="btn" id="myfiles-create-folder">إنشاء مجلد</button><select id="myfiles-folder-filter" class="ai"><option value="">كل المجلدات</option></select></div><div id="myfiles-list" class="myfiles-grid"><p class="mute">جارٍ تحميل ملفاتك…</p></div></section>'
 ].join('')}
 async function mountStudy(id){
  if(!logged())return;const app=q('#app');app.innerHTML=studyShell();pageCanvas=q('#study-pdf');inkCanvas=q('#study-ink');pageCtx=pageCanvas.getContext('2d',{alpha:false});inkCtx=inkCanvas.getContext('2d');
  q('#study-title').textContent=current?current.title:'مساحة المذاكرة';bindToolbar();
  try{
   await openDB();
   if(!current||current.id!==id){const r=await window.WNARAuth.client.from('study_files').select('*').eq('id',id).single();if(r.error)throw r.error;current=r.data}
   q('#study-title').textContent=current.title;q('#study-subtitle').textContent=current.subject||'ملف دراسي';status('جارٍ فتح الملف…');
   const url=await fileUrl(current);if(!window.pdfjsLib)throw new Error('PDF.js غير محمّل');
   window.pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
   pdf=await window.pdfjsLib.getDocument({url,withCredentials:false}).promise;pageCount=pdf.numPages;
   pdfBytes=await fetch(url).then(r=>{if(!r.ok)throw new Error('تعذر تنزيل PDF');return r.arrayBuffer()}).catch(()=>null);
   if(current.total_pages!==pageCount){current.total_pages=pageCount;await window.WNARAuth.client.from('study_files').update({total_pages:pageCount}).eq('id',id)}
   pageNo=Math.max(1,Math.min(pageCount,current.current_page||1));renderPageList();await renderPage(pageNo);bindNav();status('تم تحميل الملف','ok');
  }catch(e){console.error(e);status('تعذّر فتح PDF','error');q('#study-stage').innerHTML='<div class="study-error"><b>تعذّر عرض الملف داخل مساحة المذاكرة.</b><p>قد تمنع إعدادات Google Drive أو قيود CORS قراءة الملف مباشرة. جرّب رفع نسخة PDF إلى «ملفاتي»؛ الملفات المرفوعة تدعم أدوات التدوين.</p><a class="btn" target="_blank" rel="noopener" href="'+(current&&current.source_type==='drive'?'https://drive.google.com/file/d/'+encodeURIComponent(current.source_id)+'/view':'#')+'">فتح الملف الأصلي</a></div>'}
 }
 function renderPageList(){const el=q('#study-page-list');if(!el)return;el.innerHTML=Array.from({length:pageCount},(_,i)=>'<button class="page-thumb '+(i+1===pageNo?'active':'')+'" data-page="'+(i+1)+'">'+(i+1)+'</button>').join('');el.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>renderPage(+b.dataset.page))}
 async function getAnnotations(page){const key=keyFor(current.id,page),local=await localGet(key);if(Array.isArray(local))return local;if(navigator.onLine){const r=await window.WNARAuth.client.from('study_annotations').select('data').eq('study_file_id',current.id).eq('page_number',page).maybeSingle();if(!r.error&&r.data)return Array.isArray(r.data.data)?r.data.data:[]}return []}
 function draw(){if(!inkCtx||!inkCanvas)return;inkCtx.clearRect(0,0,inkCanvas.width,inkCanvas.height);strokes.forEach((s,i)=>{if(s.type==='text'){inkCtx.save();inkCtx.fillStyle=s.color||color;inkCtx.font=(s.fontSize||20)+'px Tajawal,sans-serif';inkCtx.fillText(s.text||'',s.x*inkCanvas.width,s.y*inkCanvas.height);inkCtx.restore();return}if(!s.points||!s.points.length)return;inkCtx.save();inkCtx.globalAlpha=s.type==='highlighter'?.28:1;inkCtx.strokeStyle=s.color||color;inkCtx.lineWidth=s.width||width;inkCtx.lineCap='round';inkCtx.lineJoin='round';inkCtx.beginPath();inkCtx.moveTo(s.points[0].x*inkCanvas.width,s.points[0].y*inkCanvas.height);s.points.slice(1).forEach(p=>inkCtx.lineTo(p.x*inkCanvas.width,p.y*inkCanvas.height));if(s.points.length===1)inkCtx.lineTo(s.points[0].x*inkCanvas.width+.1,s.points[0].y*inkCanvas.height+.1);inkCtx.stroke();if(i===selectedIndex){inkCtx.setLineDash([5,4]);inkCtx.strokeStyle='#e0a52f';inkCtx.strokeRect(s.points[0].x*inkCanvas.width-6,s.points[0].y*inkCanvas.height-6,12,12)}inkCtx.restore()})}
 function resizeInk(){inkCanvas.width=pageCanvas.width;inkCanvas.height=pageCanvas.height;inkCanvas.style.width=pageCanvas.style.width;inkCanvas.style.height=pageCanvas.style.height;draw()}
 async function renderPage(n){
  if(!pdf)return;pageNo=Math.max(1,Math.min(n,pageCount));status('جارٍ تحميل الصفحة…');
  const p=await pdf.getPage(pageNo),base=p.getViewport({scale:1}),max=Math.min(980,Math.max(280,(q('#study-stage').clientWidth||700)-24)),scale=Math.min(2.2,max/base.width),vp=p.getViewport({scale}),dpr=Math.min(devicePixelRatio||1,2);
  pageCanvas.width=Math.floor(vp.width*dpr);pageCanvas.height=Math.floor(vp.height*dpr);pageCanvas.style.width=vp.width+'px';pageCanvas.style.height=vp.height+'px';
  await p.render({canvasContext:pageCtx,viewport:vp,transform:dpr!==1?[dpr,0,0,dpr,0,0]:null}).promise;
  resizeInk();strokes=await getAnnotations(pageNo);history=[];redo=[];selectedIndex=-1;draw();
  q('#study-page-label').textContent='صفحة '+pageNo+' من '+pageCount;q('#study-prev').disabled=pageNo<=1;q('#study-next').disabled=pageNo>=pageCount;q('#study-mark').textContent=(current.completed_pages||[]).includes(pageNo)?'✓ تمت مراجعتها':'○ علّم كمراجعة';
  current.current_page=pageNo;renderPageList();scheduleProgress();status('تم التحميل','ok')
 }
 function snapshot(){history.push(JSON.stringify(strokes));if(history.length>60)history.shift();redo=[]}
 function eventPoint(e){const r=inkCanvas.getBoundingClientRect();return{x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))}}
 function bindCanvas(){
  inkCanvas.style.touchAction='none';
  inkCanvas.addEventListener('pointerdown',e=>{
   if(!current||!window.WNARAuth.user)return;if(e.pointerType==='touch'&&tool==='pen')return;inkCanvas.setPointerCapture(e.pointerId);const pt=eventPoint(e);
   if(tool==='text'){const v=prompt('اكتب ملاحظتك:');if(v&&v.trim()){snapshot();strokes.push({type:'text',x:pt.x,y:pt.y,text:v.trim(),color:color,fontSize:20});draw();scheduleSave()}return}
   if(tool==='eraser'){let best=-1,dist=.025;strokes.forEach((s,i)=>(s.points||[]).forEach(p=>{const d=Math.hypot(p.x-pt.x,p.y-pt.y);if(d<dist){dist=d;best=i}}));if(best>=0){snapshot();strokes.splice(best,1);draw();scheduleSave()}return}
   if(tool==='select'){let best=-1,dist=.04;strokes.forEach((s,i)=>(s.points||[]).forEach(p=>{const d=Math.hypot(p.x-pt.x,p.y-pt.y);if(d<dist){dist=d;best=i}}));selectedIndex=best;draw();return}
   snapshot();active={type:tool==='highlighter'?'highlighter':'pen',color:color,width:tool==='highlighter'?Math.max(width*3,8):width,points:[pt]};strokes.push(active);draw()
  });
  inkCanvas.addEventListener('pointermove',e=>{if(!active)return;active.points.push(eventPoint(e));draw()});
  const end=()=>{if(active){active=null;scheduleSave()}};inkCanvas.addEventListener('pointerup',end);inkCanvas.addEventListener('pointercancel',end)
 }
 async function saveNow(){
  if(!current||!window.WNARAuth.user)return;const key=keyFor(current.id,pageNo),data=JSON.parse(JSON.stringify(strokes));await localPut(key,data);
  if(!navigator.onLine){status('محفوظ محلياً — بانتظار الإنترنت','pending');return}
  status('جارٍ الحفظ السحابي…');const old=await window.WNARAuth.client.from('study_annotations').select('revision').eq('study_file_id',current.id).eq('page_number',pageNo).maybeSingle();
  const r=await window.WNARAuth.client.from('study_annotations').upsert({user_id:window.WNARAuth.user.id,study_file_id:current.id,page_number:pageNo,data:data,revision:(old.data&&old.data.revision||0)+1},{onConflict:'user_id,study_file_id,page_number'});
  if(r.error){status('محفوظ محلياً — تعذرت المزامنة','pending');console.error(r.error);return}await localDel(key);status('تم الحفظ والمزامنة','ok')
 }
 function scheduleSave(){status('تغييرات غير محفوظة','pending');clearTimeout(saveTimer);saveTimer=setTimeout(saveNow,650)}
 function scheduleProgress(){clearTimeout(saveTimer);saveTimer=setTimeout(async()=>{const r=await window.WNARAuth.client.from('study_files').update({current_page:pageNo,last_opened_at:new Date().toISOString()}).eq('id',current.id);if(r.error)status('تعذّر حفظ التقدم','error')},450)}
 function bindToolbar(){
  q('.study-toolbar').querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>{tool=b.dataset.tool;q('.study-toolbar').querySelectorAll('[data-tool]').forEach(x=>x.classList.toggle('active',x===b));inkCanvas.style.cursor=tool==='text'?'text':tool==='eraser'?'cell':tool==='select'?'grab':'crosshair'});
  q('#study-color').oninput=e=>color=e.target.value;q('#study-width').oninput=e=>width=+e.target.value;
  q('#study-undo').onclick=()=>{if(!history.length)return;redo.push(JSON.stringify(strokes));strokes=JSON.parse(history.pop());draw();scheduleSave()};
  q('#study-redo').onclick=()=>{if(!redo.length)return;history.push(JSON.stringify(strokes));strokes=JSON.parse(redo.pop());draw();scheduleSave()};
  q('#study-clear').onclick=()=>{if(!confirm('مسح جميع التعديلات على هذه الصفحة؟'))return;snapshot();strokes=[];draw();scheduleSave()};
  q('#study-export').onclick=exportPDF;bindCanvas()
 }
 function bindNav(){
  q('#study-prev').onclick=()=>renderPage(pageNo-1);q('#study-next').onclick=()=>renderPage(pageNo+1);
  q('#study-mark').onclick=async()=>{const set=new Set(current.completed_pages||[]);set.has(pageNo)?set.delete(pageNo):set.add(pageNo);current.completed_pages=Array.from(set).sort((a,b)=>a-b);current.review_status=set.size>=pageCount?'completed':'in_progress';const r=await window.WNARAuth.client.from('study_files').update({completed_pages:current.completed_pages,review_status:current.review_status}).eq('id',current.id);if(r.error){toast('تعذّر حفظ تقدم المراجعة');return}q('#study-mark').textContent=set.has(pageNo)?'✓ تمت مراجعتها':'○ علّم كمراجعة';status('تم حفظ التقدم','ok')}
  window.addEventListener('resize',()=>{if(pdf)renderPage(pageNo).catch(console.error)},{passive:true})
 }
 async function exportPDF(){
  if(!pdfBytes){toast('التصدير غير متاح لهذا المصدر؛ ارفع نسخة PDF إلى ملفاتي.');return}
  try{status('جارٍ تجهيز PDF…');const doc=await window.PDFLib.PDFDocument.load(pdfBytes),pages=doc.getPages();
   for(let i=0;i<pages.length;i++){const data=await getAnnotations(i+1),pg=pages[i],sz=pg.getSize();data.forEach(s=>{if(s.type==='text'){pg.drawText(s.text,{x:s.x*sz.width,y:sz.height-s.y*sz.height,size:s.fontSize||12,color:window.PDFLib.rgb(.08,.25,.22)});return}const pts=s.points||[];for(let j=1;j<pts.length;j++){const a=pts[j-1],b=pts[j];pg.drawLine({start:{x:a.x*sz.width,y:sz.height-a.y*sz.height},end:{x:b.x*sz.width,y:sz.height-b.y*sz.height},thickness:s.width||2,color:window.PDFLib.rgb(.08,.3,.27),opacity:s.type==='highlighter'?.25:1})}})}
   const bytes=await doc.save(),url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})),a=document.createElement('a');a.href=url;a.download=(current.title||'WNAR')+'-annotated.pdf';a.click();URL.revokeObjectURL(url);status('تم تصدير PDF','ok')
  }catch(e){console.error(e);status('فشل التصدير','error')}
 }
 async function mountMyFiles(){
  if(!logged())return;const app=q('#app');app.innerHTML=filesShell();await openDB();
  let filter='recent',all=[],folders=[];const list=q('#myfiles-list'),stats=q('#myfiles-stats'),fs=q('#myfiles-folder-filter');
  async function load(){
   list.innerHTML='<p class="mute">جارٍ تحميل ملفاتك…</p>';
   const [fr,fo]=await Promise.all([window.WNARAuth.client.from('study_files').select('*').order('last_opened_at',{ascending:false}),window.WNARAuth.client.from('study_folders').select('*').order('name')]);
   if(fr.error||fo.error){list.innerHTML='<p class="mute">تعذّر التحميل. طبّق ترحيل قاعدة البيانات أولاً.</p>';return}
   all=fr.data||[];folders=fo.data||[];const count={all:all.length,progress:all.filter(x=>x.review_status==='in_progress').length,done:all.filter(x=>x.review_status==='completed').length,fav:all.filter(x=>x.is_favorite).length};
   stats.innerHTML='<div><b>'+count.all+'</b><small>كل الملفات</small></div><div><b>'+count.progress+'</b><small>قيد المراجعة</small></div><div><b>'+count.done+'</b><small>تمت مراجعتها</small></div><div><b>'+count.fav+'</b><small>المفضلة</small></div>';
   fs.innerHTML='<option value="">كل المجلدات</option>'+folders.map(f=>'<option value="'+f.id+'">'+esc(f.name)+'</option>').join('');render()
  }
  function render(){
   const term=(q('#myfiles-search').value||'').toLowerCase(),folder=fs.value;let rows=all.filter(x=>(!term||x.title.toLowerCase().includes(term)||String(x.subject||'').toLowerCase().includes(term))&&(!folder||x.folder_id===folder));
   if(filter==='in_progress')rows=rows.filter(x=>x.review_status==='in_progress');if(filter==='completed')rows=rows.filter(x=>x.review_status==='completed');if(filter==='favorite')rows=rows.filter(x=>x.is_favorite);if(filter==='uploads')rows=rows.filter(x=>x.source_type==='upload');
   list.innerHTML=rows.length?rows.map(x=>{const total=x.total_pages||0,done=(x.completed_pages||[]).length,pct=total?Math.round(done/total*100):0,folderName=folders.find(f=>f.id===x.folder_id);return '<article class="myfile-card"><div class="myfile-icon">PDF</div><div class="myfile-info"><b>'+esc(x.title)+'</b><small>'+esc(x.subject||'ملف دراسي')+(folderName?' · '+esc(folderName.name):'')+'</small><div class="myfile-progress"><i style="width:'+pct+'%"></i></div><small>'+pct+'% · الصفحة '+(x.current_page||1)+(total?' من '+total:'')+' · '+(x.review_status==='completed'?'تمت المراجعة':x.review_status==='in_progress'?'قيد المراجعة':'لم تبدأ')+'</small></div><div class="myfile-actions"><button class="btn" data-open="'+x.id+'">متابعة</button><button class="btn ghost" data-fav="'+x.id+'">'+(x.is_favorite?'★':'☆')+'</button><button class="btn ghost" data-move="'+x.id+'">نقل</button>'+(x.source_type==='upload'?'<button class="btn ghost" data-delete="'+x.id+'">حذف</button>':'')+'</div></article>'}).join(''):'<div class="body"><p>لا توجد ملفات هنا بعد. افتح ملخصاً من المواد أو ارفع ملف PDF.</p></div>'
  }
  q('#myfiles-tabs').querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{filter=b.dataset.filter;q('#myfiles-tabs').querySelectorAll('.chip').forEach(x=>x.classList.toggle('on',x===b));render()});
  q('#myfiles-search').oninput=render;fs.onchange=render;
  q('#myfiles-create-folder').onclick=async()=>{const name=q('#myfiles-folder-name').value.trim();if(!name)return;const r=await window.WNARAuth.client.from('study_folders').insert({user_id:window.WNARAuth.user.id,name});if(r.error){toast('تعذّر إنشاء المجلد');return}q('#myfiles-folder-name').value='';load()};
  q('#myfiles-upload').onchange=async e=>{const file=e.target.files&&e.target.files[0];if(!file)return;if(file.type!=='application/pdf'){toast('اختر ملف PDF');return}if(file.size>50*1024*1024){toast('الحد الأقصى 50 ميجابايت');return}toast('جارٍ رفع الملف…');const id=crypto.randomUUID(),path=window.WNARAuth.user.id+'/'+id+'.pdf',u=await window.WNARAuth.client.storage.from(BUCKET).upload(path,file,{contentType:'application/pdf'});if(u.error){console.error(u.error);toast('تعذّر الرفع. طبّق ترحيل قاعدة البيانات وسياسات التخزين.');return}const row=await upsertFile({source_type:'upload',source_id:id,title:file.name.replace(/\.pdf$/i,''),storage_path:path});if(!row){await window.WNARAuth.client.storage.from(BUCKET).remove([path]);return}e.target.value='';await load();toast('تم رفع الملف إلى مكتبتك')};
  list.onclick=async e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.open){current=all.find(x=>x.id===b.dataset.open);location.hash='study-'+b.dataset.open;return}if(b.dataset.fav){const x=all.find(x=>x.id===b.dataset.fav);await window.WNARAuth.client.from('study_files').update({is_favorite:!x.is_favorite}).eq('id',x.id);load();return}if(b.dataset.move){const x=all.find(x=>x.id===b.dataset.move),name=prompt('اكتب اسم المجلد:\n'+folders.map(f=>f.name).join('\n')+'\n(اتركه فارغاً لإزالة المجلد)');if(name===null)return;const f=folders.find(f=>f.name===name.trim());const r=await window.WNARAuth.client.from('study_files').update({folder_id:f?f.id:null}).eq('id',x.id);if(r.error)toast('تعذّر النقل');else load();return}if(b.dataset.delete){const x=all.find(x=>x.id===b.dataset.delete);if(!confirm('حذف الملف وملاحظاته من حسابك؟'))return;const r=await window.WNARAuth.client.from('study_files').delete().eq('id',x.id);if(r.error){toast('تعذّر الحذف');return}if(x.storage_path)await window.WNARAuth.client.storage.from(BUCKET).remove([x.storage_path]);await load()}}
  await load()
 }
 window.WNARStudy={openFromButton:openFromButton,mountStudy:mountStudy,mountMyFiles:mountMyFiles};
 window.addEventListener('online',async()=>{if(!window.WNARAuth.user)return;const all=await pendingAll();for(const item of all){if(!item.key.startsWith('ann:'))continue;const parts=item.key.split(':');const fileId=parts[1],page=Number(parts[2]);if(!fileId||!Number.isInteger(page))continue;const old=await window.WNARAuth.client.from('study_annotations').select('revision').eq('study_file_id',fileId).eq('page_number',page).maybeSingle();const result=await window.WNARAuth.client.from('study_annotations').upsert({user_id:window.WNARAuth.user.id,study_file_id:fileId,page_number:page,data:item.value,revision:(old.data&&old.data.revision||0)+1},{onConflict:'user_id,study_file_id,page_number'});if(!result.error)await localDel(item.key)}if(current){const pending=await localGet(keyFor(current.id,pageNo));if(Array.isArray(pending)){strokes=pending;draw();status('تمت مزامنة الملاحظات','ok')}}});
 openDB().catch(console.warn)
})();