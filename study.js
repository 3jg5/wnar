/* WNAR Study Workspace */
(function(){
 const BUCKET='wnar-student-files',DB_NAME='wnar-study-v1',STORE='pending';
 let current=null,pdf=null,pdfBytes=null,pdfSourceUrl=null,pageNo=1,pageCount=0,tool='pen',color='#174f49',highlightColor='#facc15',width=2.5,lineStyle='solid',highlightOpacity=.28,eraserMode='stroke',eraserSize=.018,touchPoints=new Map(),touchGesture=null,zoomRenderTimer=null,drawFrame=0,strokes=[],history=[],redo=[],active=null,saveTimer=null,progressTimer=null,idb=null,pageCanvas=null,inkCanvas=null,pageCtx=null,inkCtx=null,selectedIndex=-1,zoom=1,fitMode='width',nightMode=false,thumbObserver=null,keyHandler=null,pageViews=new Map(),renderObserver=null,activeObserver=null,saveTimers=new Map(),pendingSaveData=new Map(),pageStack=null,notebookDirty=false,notebookEntries=[],editingNotebookId=null,thumbRenderTasks=new Map();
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
 async function loadPdfSource(row){
  if(row.source_type==='upload'){
   if(!row.storage_path)throw new Error('مسار الملف المرفوع غير محفوظ في قاعدة البيانات.');
   const result=await window.WNARAuth.client.storage.from(BUCKET).createSignedUrl(row.storage_path,3600);
   if(result.error||!result.data||!result.data.signedUrl)throw new Error('تعذّر تجهيز رابط قراءة الملف: '+(result.error&&result.error.message||'تحقق من صلاحيات التخزين.'));
   return result.data.signedUrl;
  }
  return '/api/drive-pdf?id='+encodeURIComponent(row.source_id);
 }
 async function loadPdfBytesForExport(){
  if(pdfBytes)return pdfBytes;
  if(!pdfSourceUrl)throw new Error('رابط الملف غير متاح للتصدير.');
  const response=await fetch(pdfSourceUrl,{credentials:'same-origin'});
  if(!response.ok)throw new Error('تعذّر تنزيل الملف للتصدير (HTTP '+response.status+').');
  const bytes=await response.arrayBuffer();
  const signature=new TextDecoder().decode(new Uint8Array(bytes,0,Math.min(1024,bytes.byteLength)));
  if(!signature.includes('%PDF-'))throw new Error('المصدر لم يُرجع ملف PDF صالحاً.');
  pdfBytes=bytes;return pdfBytes;
 }
 async function upsertFile(meta){if(!logged())return null;const payload={user_id:window.WNARAuth.user.id,source_type:meta.source_type,source_id:String(meta.source_id),title:meta.title,subject:meta.subject||null,grade:meta.grade||null,term:meta.term||null,storage_path:meta.storage_path||null,last_opened_at:new Date().toISOString()};const r=await window.WNARAuth.client.from('study_files').upsert(payload,{onConflict:'user_id,source_type,source_id'}).select('*').single();if(r.error){console.error(r.error);toast('تعذّر حفظ سجل الملف. طبّق ترحيل قاعدة البيانات أولاً.');return null}return r.data}
 function uploadPdfWithProgress(file,path,onProgress){
  return new Promise(async(resolve,reject)=>{
   try{
    const client=window.WNARAuth.client;
    const sessionResult=await client.auth.getSession();
    const session=sessionResult.data&&sessionResult.data.session;
    if(sessionResult.error)throw sessionResult.error;
    if(!session||!session.access_token)throw new Error('انتهت جلسة الدخول. سجّل الدخول ثم حاول مجدداً.');
    const encodedPath=path.split('/').map(encodeURIComponent).join('/');
    const url=client.supabaseUrl.replace(/\/$/,'')+'/storage/v1/object/'+BUCKET+'/'+encodedPath;
    const xhr=new XMLHttpRequest();xhr.open('POST',url,true);
    xhr.setRequestHeader('apikey',client.supabaseKey);
    xhr.setRequestHeader('Authorization','Bearer '+session.access_token);
    xhr.setRequestHeader('Content-Type','application/pdf');
    xhr.setRequestHeader('x-upsert','false');
    xhr.setRequestHeader('cache-control','3600');
    xhr.upload.onprogress=e=>{if(e.lengthComputable&&onProgress)onProgress(Math.min(99,Math.round(e.loaded/e.total*100)))};
    xhr.onload=()=>{
     let body={};try{body=JSON.parse(xhr.responseText||'{}')}catch{}
     if(xhr.status>=200&&xhr.status<300){if(onProgress)onProgress(100);resolve(body);return}
     const error=new Error(body.message||body.error||body.error_description||('HTTP '+xhr.status));error.status=xhr.status;reject(error)
    };
    xhr.onerror=()=>reject(new Error('تعذّر الاتصال بخدمة التخزين. تحقق من اتصال الإنترنت وحاول مجدداً.'));
    xhr.onabort=()=>reject(new Error('تم إلغاء رفع الملف.'));
    xhr.send(file);
   }catch(error){reject(error)}
  })
 }
 async function openFromButton(b){if(!logged())return;const row=await upsertFile({source_type:'drive',source_id:b.dataset.id,title:b.dataset.nm||'ملف دراسي',subject:b.dataset.subject,grade:b.dataset.grade,term:b.dataset.term});if(row){current=row;location.hash='study-'+row.id}}
 function studyShell(){return [
 '<div class="study-shell" id="study-workspace">',
 '<header class="study-top"><a class="study-back" href="#my-files" aria-label="العودة إلى ملفاتي">← <span>ملفاتي</span></a>',
 '<div class="study-heading"><strong id="study-title">مساحة المذاكرة</strong><small id="study-subtitle">يتم تحميل الملف…</small></div><span id="study-save-state" role="status" aria-live="polite">جاهز</span>',
 '<div class="study-top-actions"><div class="study-page-control" role="group" aria-label="التنقل بين الصفحات"><button type="button" id="study-page-prev" aria-label="الصفحة السابقة">‹</button><input id="study-page-input" type="number" min="1" value="1" inputmode="numeric" aria-label="رقم الصفحة"><span id="study-page-total">/ —</span><button type="button" id="study-page-next" aria-label="الصفحة التالية">›</button></div><button class="study-icon-btn" id="study-save-manual" type="button" disabled>تم الحفظ</button><button class="study-icon-btn" id="study-outline-toggle" type="button">الفهرس</button><button class="study-icon-btn" id="study-night" type="button">الوضع الليلي</button><button class="study-icon-btn primary" id="study-fullscreen" type="button">⛶ ملء الشاشة</button></div><div id="study-outline" class="study-outline" hidden></div></header>',
 '<section id="study-leave-dialog" class="study-leave-dialog" role="dialog" aria-modal="true" aria-labelledby="study-leave-title" hidden><div class="study-leave-card"><span class="study-leave-icon">!</span><h3 id="study-leave-title">لديك تغييرات غير محفوظة</h3><p>هل تريد حفظ ملاحظاتك قبل مغادرة الملف؟</p><div class="study-leave-actions"><button id="study-leave-save" class="primary" type="button">حفظ ومغادرة</button><button id="study-leave-discard" class="danger" type="button">مغادرة دون حفظ</button><button id="study-leave-cancel" class="ghost" type="button">إلغاء</button></div></div></section>',
 '<nav class="study-toolbar" role="toolbar" aria-label="أدوات المذاكرة"><div class="study-tools-group">',
 '<button class="tool-btn" id="study-thumbs-toggle" type="button" aria-expanded="false">▤ المصغرات</button><button class="tool-btn" id="study-notebook-toggle" type="button" aria-expanded="false">▤ دفتر الملاحظات</button><button class="tool-btn active" data-tool="pen" type="button">✎ قلم الكتابة</button><button class="tool-btn tool-options-toggle" id="pen-options-toggle" type="button" aria-label="إعدادات القلم" aria-expanded="false">⌄</button><button class="tool-btn" data-tool="highlighter" type="button">▰ تظليل حر</button><button class="tool-btn" data-tool="smart-highlight" type="button">تحديد النص</button><button class="tool-btn tool-options-toggle" id="highlight-options-toggle" type="button" aria-label="إعدادات التظليل" aria-expanded="false">⌄</button><button class="tool-btn" data-tool="eraser" type="button">⌫ ممحاة</button><button class="tool-btn tool-options-toggle" id="eraser-options-toggle" type="button" aria-label="إعدادات الممحاة" aria-expanded="false">⌄</button></div>',
 '<div class="study-tool-panel" id="pen-options" hidden><div class="tool-panel-title">إعدادات القلم</div><div class="tool-swatches"><button type="button" data-pen-color="#174f49" style="--swatch:#174f49" aria-label="أخضر داكن"></button><button type="button" data-pen-color="#111827" style="--swatch:#111827" aria-label="أسود"></button><button type="button" data-pen-color="#2563eb" style="--swatch:#2563eb" aria-label="أزرق"></button><button type="button" data-pen-color="#dc2626" style="--swatch:#dc2626" aria-label="أحمر"></button><button type="button" data-pen-color="#7c3aed" style="--swatch:#7c3aed" aria-label="بنفسجي"></button><button type="button" data-pen-color="#0f766e" style="--swatch:#0f766e" aria-label="فيروزي"></button></div><div class="tool-line-styles"><button type="button" data-line-style="solid" class="active">عادي <i class="line-preview solid"></i></button><button type="button" data-line-style="dotted">منقّط <i class="line-preview dotted"></i></button><button type="button" data-line-style="dashed">متقطّع <i class="line-preview dashed"></i></button></div><div class="tool-line-styles pen-tip-presets"><button type="button" data-pen-tip="fountain" class="active">حبر مرن</button><button type="button" data-pen-tip="ballpoint">حبر ثابت</button><button type="button" data-pen-tip="pencil">رصاص</button></div><label class="panel-check"><input id="study-pressure-toggle" type="checkbox" checked> الاستفادة من ضغط القلم</label></div>',
 '<div class="study-tool-panel" id="highlight-options" hidden><div class="tool-panel-title">ألوان التظليل</div><div class="tool-swatches"><button type="button" data-highlight-color="#facc15" style="--swatch:#facc15" aria-label="أصفر"></button><button type="button" data-highlight-color="#86efac" style="--swatch:#86efac" aria-label="أخضر"></button><button type="button" data-highlight-color="#93c5fd" style="--swatch:#93c5fd" aria-label="أزرق"></button><button type="button" data-highlight-color="#f9a8d4" style="--swatch:#f9a8d4" aria-label="وردي"></button><button type="button" data-highlight-color="#c4b5fd" style="--swatch:#c4b5fd" aria-label="بنفسجي"></button><button type="button" data-highlight-color="#fdba74" style="--swatch:#fdba74" aria-label="برتقالي"></button></div><label class="panel-range">شفافية التظليل <input id="study-highlight-opacity" type="range" min="10" max="55" step="5" value="28"></label></div>',
 '<div class="study-tool-panel" id="eraser-options" hidden><div class="tool-panel-title">طريقة الممحاة</div><div class="tool-line-styles"><button type="button" data-eraser-mode="stroke" class="active">مسح الكلمة أو الرسمة كاملة</button><button type="button" data-eraser-mode="pixel">مسح تدريجي</button></div><label class="panel-range">حجم الممحاة <input id="study-eraser-size" type="range" min="8" max="48" step="2" value="18"></label></div>',
 '<div class="study-tool-settings"><label class="study-color"><input id="study-color" type="color" value="#174f49" aria-label="لون القلم"></label><label class="study-size">السماكة <input id="study-width" type="range" min="1" max="12" step=".5" value="2.5" aria-label="سماكة القلم"></label></div>',
 '<div class="study-actions-group"><button class="tool-btn" id="study-undo" type="button">↶ تراجع</button><button class="tool-btn" id="study-redo" type="button">↷ إعادة</button><button class="tool-btn" id="study-clear" type="button">مسح الصفحة</button><button class="tool-btn export" id="study-export" type="button">تصدير PDF</button></div>',
 '</nav>',
 '<section class="study-notebook-panel" id="study-notebook-panel" hidden aria-label="دفتر ملاحظات الملف"><div class="study-notebook-head"><div><strong>دفتر الملاحظات</strong><small>ملاحظات مرتبطة بهذا الملف</small></div><div><button type="button" id="study-notebook-new" class="study-icon-btn">＋ جديدة</button><button type="button" id="study-notebook-close" class="study-icon-btn" aria-label="إغلاق الدفتر">×</button></div></div><div class="study-notebook-editor"><label>عنوان الملاحظة<input id="study-note-title" maxlength="160" placeholder="مثلاً: أهم أفكار الدرس"></label><label>ربط الملاحظة بالصفحة<input id="study-note-page" type="number" min="1" value="1" inputmode="numeric"></label><label>المحتوى<textarea id="study-note-content" rows="5" maxlength="12000" placeholder="اكتب ملاحظاتك هنا…"></textarea></label><button type="button" id="study-notebook-save" class="study-icon-btn primary">حفظ الملاحظة</button></div><div id="study-notebook-list" class="study-notebook-list"><p class="study-notebook-empty">افتح الدفتر لتحميل ملاحظاتك.</p></div></section>',
 '<div class="study-layout"><aside class="study-pages" id="study-thumbnails" hidden aria-label="التنقل بين صفحات الملف"><div class="study-pages-head"><strong>الصفحات</strong><small id="study-page-count">—</small></div><div id="study-page-list"></div></aside>',
 '<main class="study-stage-wrap" id="study-reader" data-lenis-prevent tabindex="0" aria-label="قارئ PDF بتمرير رأسي"><div class="study-page-stack" id="study-page-stack"></div>',
 '<p class="study-tip">اكتب بالقلم أو بالماوس. استخدم إصبعين للتحريك والتكبير، أو لوحة اللمس للتمرير.</p></main></div></div>'
 ].join('')}
 function filesShell(){return [
 '<section class="myfiles-head"><a class="btn ghost" href="#grades">العودة للمواد</a><h1 class="page-t">ملفاتي</h1><p class="mute">مكتبتك الدراسية الشخصية، محفوظة في حسابك.</p>',
 '<div class="myfiles-actions"><input id="myfiles-search" class="ai" placeholder="ابحث عن ملف…"><label class="btn" for="myfiles-upload">＋ رفع PDF</label><input id="myfiles-upload" type="file" accept="application/pdf,.pdf" hidden></div><div class="upload-progress" id="myfiles-upload-progress" hidden role="status" aria-live="polite"><div class="upload-progress-head"><span id="myfiles-upload-label">جارٍ تجهيز الملف…</span><b id="myfiles-upload-percent">0%</b></div><div class="upload-progress-track"><i id="myfiles-upload-bar"></i></div></div><div class="myfiles-stats" id="myfiles-stats"></div>',
 '<div class="chips myfiles-tabs" id="myfiles-tabs"><button class="chip on" data-filter="recent">الأخيرة</button><button class="chip" data-filter="in_progress">قيد المراجعة</button><button class="chip" data-filter="completed">تمت مراجعتها</button><button class="chip" data-filter="favorite">المفضلة</button><button class="chip" data-filter="uploads">ملفاتي المرفوعة</button></div>',
 '<div class="myfiles-folder"><input id="myfiles-folder-name" class="ai" placeholder="اسم مجلد جديد"><button class="btn" id="myfiles-create-folder">إنشاء مجلد</button><select id="myfiles-folder-filter" class="ai"><option value="">كل المجلدات</option></select></div><div id="myfiles-list" class="myfiles-grid"><p class="mute">جارٍ تحميل ملفاتك…</p></div></section>'
 ].join('')}
 async function mountStudy(id){
  if(!logged())return;const app=q('#app');app.innerHTML=studyShell();pageStack=q('#study-page-stack');
  q('#study-title').textContent=current?current.title:'مساحة المذاكرة';bindToolbar();
  try{
   await openDB();
   if(!current||current.id!==id){const r=await window.WNARAuth.client.from('study_files').select('*').eq('id',id).single();if(r.error)throw r.error;current=r.data}
   q('#study-title').textContent=current.title;q('#study-subtitle').textContent=current.subject||'ملف دراسي';status('جارٍ فتح الملف…');bindManualSave();
   if(!window.pdfjsLib)throw new Error('PDF.js غير محمّل');
   window.pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
   status('جارٍ الاتصال بالملف…');
   pdfSourceUrl=await loadPdfSource(current);
   status('جارٍ تحميل الصفحة الأولى…');
   pdf=await window.pdfjsLib.getDocument({url:pdfSourceUrl,isEvalSupported:false,disableAutoFetch:false,disableStream:false,rangeChunkSize:262144}).promise;pageCount=pdf.numPages;
   q('#study-page-count').textContent=pageCount+' صفحة';
   if(current.total_pages!==pageCount){current.total_pages=pageCount;window.WNARAuth.client.from('study_files').update({total_pages:pageCount}).eq('id',id).then(({error})=>{if(error)console.warn('Could not update PDF page count:',error)})}
   pageNo=1;
   buildPageStack();renderPageList();renderOutline().catch(error=>console.warn('PDF outline skipped:',error));bindNav();bindTouchGestures();setupPageObservers();await renderPage(pageNo);status('تم تحميل الملف','ok');
  }catch(e){console.error(e);status('تعذّر فتح PDF','error');const isDrive=current&&current.source_type==='drive';pageStack.innerHTML='<div class="study-error"><b>تعذّر فتح ملف PDF.</b><p>'+(isDrive?'تأكد أن إعداد المشاركة في Google Drive هو «أي شخص لديه الرابط – مشاهد»، وأن تنزيل الملف مسموح. قد يمنع Google الوصول إذا كان الملف خاصاً أو تجاوز حد التنزيل.':'تأكد أن الملف سليم ومن نوع PDF، ثم حاول رفعه مرة أخرى.')+'</p>'+(isDrive?'<a class="btn" target="_blank" rel="noopener" href="https://drive.google.com/file/d/'+encodeURIComponent(current.source_id)+'/view">فتح الملف في Google Drive</a>':'')+' <a class="btn ghost" href="#my-files">العودة إلى ملفاتي</a></div>'}
 }
 function buildPageStack(){
  pageViews.clear();pageStack.innerHTML='';
  for(let n=1;n<=pageCount;n++){
   const section=document.createElement('section');section.className='study-page-sheet';section.dataset.page=String(n);section.setAttribute('aria-label','الصفحة '+n);
   section.innerHTML='<div class="study-page-caption">صفحة '+n+'</div><div class="study-page-canvas-wrap"><canvas class="study-pdf-page"></canvas><div class="study-pdf-text-layer textLayer" aria-label="نص قابل للتحديد"></div><canvas class="study-ink-page" data-page="'+n+'" aria-label="ملاحظات الصفحة '+n+'"></canvas></div>';
   pageStack.appendChild(section);
   const ink=section.querySelector('.study-ink-page');bindCanvas(ink);
   pageViews.set(n,{number:n,section,pdfCanvas:section.querySelector('.study-pdf-page'),textLayer:section.querySelector('.study-pdf-text-layer'),inkCanvas:ink,strokes:[],history:[],redo:[],loaded:false,rendered:false,rendering:null});
  }
 }
 async function renderOutline(){
  const host=q('#study-outline');if(!host||!pdf)return;
  try{
   const outline=await pdf.getOutline();
   if(!outline||!outline.length){
    host.innerHTML='<p class="mute">لا يتوفر فهرس داخل هذا الملف.</p>';
    return;
   }
   const entries=[];
   async function collect(items,depth){
    for(const item of items||[]){
     let page=null;
     try{
      let dest=item.dest;
      if(typeof dest==='string')dest=await pdf.getDestination(dest);
      if(Array.isArray(dest)&&dest[0])page=await pdf.getPageIndex(dest[0])+1;
     }catch(error){console.warn('Could not resolve PDF outline destination:',error)}
     entries.push({title:item.title||'قسم دون عنوان',page,depth});
     if(item.items&&item.items.length)await collect(item.items,depth+1);
    }
   }
   await collect(outline,0);
   host.innerHTML=entries.map(entry=>'<button class="page-thumb study-outline-item" type="button" data-outline-page="'+(entry.page||'')+'" style="margin-inline-start:'+Math.min(entry.depth,5)*12+'px" '+(entry.page?'':'disabled')+'>'+esc(entry.title)+(entry.page?' · '+entry.page:'')+'</button>').join('');
   host.onclick=e=>{
    const button=e.target.closest('[data-outline-page]');
    if(button&&button.dataset.outlinePage)renderPage(Number(button.dataset.outlinePage));
   };
  }catch(error){
   console.warn('PDF outline unavailable:',error);
   host.innerHTML='<p class="mute">تعذّر تحميل فهرس الملف.</p>';
  }
 }
 function renderPageList(){
  const host=q('#study-page-list');if(!host)return;
  if(host.dataset.pageCount!==String(pageCount)){
   host.innerHTML=Array.from({length:pageCount},(_,i)=>'<button class="page-thumb" type="button" data-page="'+(i+1)+'" aria-label="الانتقال إلى الصفحة '+(i+1)+'"><canvas width="72" height="96" aria-hidden="true"></canvas><span>'+(i+1)+'</span></button>').join('');
   host.dataset.pageCount=String(pageCount);
   host.onclick=e=>{const button=e.target.closest('[data-page]');if(button)renderPage(Number(button.dataset.page))};
  }
  host.querySelectorAll('[data-page]').forEach(button=>{const active=Number(button.dataset.page)===pageNo;button.classList.toggle('active',active);if(active)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current')});
  const activeButton=host.querySelector('[data-page="'+pageNo+'"]');if(activeButton&&!q('#study-thumbnails').hidden)activeButton.scrollIntoView({block:'nearest',inline:'nearest'});
 }
 function setupThumbnailObserver(){const host=q('#study-page-list');if(thumbObserver)thumbObserver.disconnect();if(!host||!pdf||q('#study-thumbnails').hidden)return;thumbObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{if(!entry.isIntersecting)return;const n=Number(entry.target.dataset.page);renderPageThumbnail(n);thumbObserver.unobserve(entry.target)}),{root:host,rootMargin:'180px 0px',threshold:0});host.querySelectorAll('[data-page]').forEach(button=>thumbObserver.observe(button))}
 async function renderPageThumbnail(n){const button=q('#study-page-list [data-page="'+n+'"]'),canvas=button&&button.querySelector('canvas');if(!canvas||canvas.dataset.rendered==='1'||thumbRenderTasks.has(n))return;const task=(async()=>{try{const page=await pdf.getPage(n),base=page.getViewport({scale:1}),scale=Math.min(76/base.width,96/base.height),vp=page.getViewport({scale}),dpr=Math.min(devicePixelRatio||1,1.25);canvas.width=Math.max(1,Math.round(vp.width*dpr));canvas.height=Math.max(1,Math.round(vp.height*dpr));canvas.style.width=vp.width+'px';canvas.style.height=vp.height+'px';const ctx=canvas.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);await page.render({canvasContext:ctx,viewport:vp,transform:dpr!==1?[dpr,0,0,dpr,0,0]:null,background:'rgb(255,255,255)'}).promise;canvas.dataset.rendered='1'}catch(error){console.warn('Thumbnail render failed:',n,error)}finally{thumbRenderTasks.delete(n)}})();thumbRenderTasks.set(n,task);return task;
 }
 function setupPageObservers(){
  if(renderObserver)renderObserver.disconnect();if(activeObserver)activeObserver.disconnect();
  const reader=q('#study-reader');
  renderObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){const n=+entry.target.dataset.page;ensurePageRendered(n).catch(e=>{console.error('PDF page render failed',n,e);status('تعذّر عرض الصفحة '+n+' — حاول فتحها مرة أخرى','error')})}}),{root:reader,rootMargin:'500px 0px',threshold:0});
  activeObserver=new IntersectionObserver(entries=>{
   const visible=entries.filter(x=>x.isIntersecting).sort((x,y)=>y.intersectionRatio-x.intersectionRatio);
   if(visible.length){const n=+visible[0].target.dataset.page;if(n!==pageNo)activatePage(n);trimRenderedPages(n)}
  },{root:reader,rootMargin:'-12% 0px -28% 0px',threshold:[.05,.2,.4,.6,.8]});
  pageStack.querySelectorAll('.study-page-sheet').forEach(section=>{renderObserver.observe(section);activeObserver.observe(section)});
 }
 async function loadPageState(n){
  const state=pageViews.get(n);if(!state)throw new Error('Unknown page '+n);
  if(!state.loaded){state.strokes=await getAnnotations(n);state.loaded=true}
  return state;
 }
 function trimRenderedPages(center){
  const reader=q('#study-reader');if(!reader)return;const rr=reader.getBoundingClientRect();
  for(const [n,state] of pageViews){if(Math.abs(n-center)<=2||!state.rendered||state.rendering)continue;const r=state.section.getBoundingClientRect();if(r.bottom>=rr.top-900&&r.top<=rr.bottom+900)continue;
   state.pdfCanvas.width=0;state.pdfCanvas.height=0;state.inkCanvas.width=0;state.inkCanvas.height=0;state.textLayer.innerHTML='';state.rendered=false;
   if(renderObserver){renderObserver.unobserve(state.section);renderObserver.observe(state.section)}
  }
 }
 function activatePage(n){
  const state=pageViews.get(n);if(!state)return;
  if(pageNo!==n&&pageViews.has(pageNo)){const old=pageViews.get(pageNo);old.strokes=strokes;old.history=history;old.redo=redo}
  pageNo=n;pageCanvas=state.pdfCanvas;inkCanvas=state.inkCanvas;pageCtx=pageCanvas.getContext('2d',{alpha:false});inkCtx=inkCanvas.getContext('2d');
  strokes=state.strokes;history=state.history;redo=state.redo;selectedIndex=-1;draw();updatePageControls();renderPageList();
 }
 async function ensurePageRendered(n){
  const state=await loadPageState(n);if(state.rendered)return state;if(state.rendering)return state.rendering;
  state.rendering=(async()=>{
   const p=await pdf.getPage(n),base=p.getViewport({scale:1}),reader=q('#study-reader'),availableWidth=Math.max(180,reader.clientWidth-32),fitWidth=availableWidth/base.width,fitPage=Math.min(fitWidth,Math.max(180,reader.clientHeight-42)/base.height),fitScale=fitMode==='page'?fitPage:fitWidth,scale=Math.max(.3,Math.min(2,fitScale*zoom)),vp=p.getViewport({scale}),dpr=Math.min(devicePixelRatio||1,1.5);
   state.section.style.setProperty('--page-ratio',base.width+'/'+base.height);
   const pixelWidth=Math.max(1,Math.floor(vp.width*dpr)),pixelHeight=Math.max(1,Math.floor(vp.height*dpr)),staging=document.createElement('canvas');staging.width=pixelWidth;staging.height=pixelHeight;
   const stagingContext=staging.getContext('2d',{alpha:false});stagingContext.fillStyle='#fff';stagingContext.fillRect(0,0,pixelWidth,pixelHeight);
   await p.render({canvasContext:stagingContext,viewport:vp,transform:dpr!==1?[dpr,0,0,dpr,0,0]:null,background:'rgb(255,255,255)'}).promise;
   const visible=state.pdfCanvas,ctx=visible.getContext('2d',{alpha:false});visible.width=pixelWidth;visible.height=pixelHeight;visible.style.width=vp.width+'px';visible.style.height=vp.height+'px';ctx.drawImage(staging,0,0);
   state.inkCanvas.width=pixelWidth;state.inkCanvas.height=pixelHeight;state.inkCanvas.style.width=vp.width+'px';state.inkCanvas.style.height=vp.height+'px';
   state.textLayer.innerHTML='';state.textLayer.style.width=vp.width+'px';state.textLayer.style.height=vp.height+'px';
   try{if(window.pdfjsLib.renderTextLayer){const textContent=await p.getTextContent();const textTask=window.pdfjsLib.renderTextLayer({textContent,container:state.textLayer,viewport:vp,textDivs:[]});if(textTask&&textTask.promise)await textTask.promise}}catch(textError){console.warn('PDF text selection layer unavailable on page '+n,textError)}
   state.rendered=true;if(pageNo===n)activatePage(n);return state;
  })().finally(()=>{state.rendering=null});return state.rendering;
 }
 function updatePageControls(){
  const inp=q('#study-page-input');if(inp){inp.value=pageNo;inp.max=pageCount}
  const indicator=q('#study-page-count');if(indicator)indicator.textContent=pageCount+' صفحة';
  const total=q('#study-page-total');if(total)total.textContent='/ '+pageCount;
 }
 async function renderPage(n){
  if(!pdf)return;const target=Math.max(1,Math.min(n,pageCount));
  const reader=q('#study-reader');
  await ensurePageRendered(target);activatePage(target);
  const section=pageViews.get(target).section;
  reader.scrollTo({top:Math.max(0,section.offsetTop-8),behavior:'auto'});
  scheduleProgress();
 }
 async function rerenderLoadedPages(anchor){
  const reader=q('#study-reader'),stack=q('#study-page-stack');let restore=null;
  if(anchor&&reader&&stack){const rr=reader.getBoundingClientRect(),sr=stack.getBoundingClientRect();restore={clientX:anchor.x,clientY:anchor.y,readerTop:rr.top,readerLeft:rr.left,stackTop:reader.scrollTop+sr.top-rr.top,stackLeft:reader.scrollLeft+sr.left-rr.left,localY:anchor.y-sr.top,localX:anchor.x-sr.left,oldScale:zoom}}
  const rr=reader.getBoundingClientRect();const loaded=Array.from(pageViews.values()).filter(st=>{const r=st.section.getBoundingClientRect();return st.rendered&&(Math.abs(st.number-pageNo)<=1||(r.bottom>rr.top-300&&r.top<rr.bottom+300))});
  for(const st of pageViews.values()){if(st.rendered&&!loaded.includes(st)){st.pdfCanvas.width=0;st.pdfCanvas.height=0;st.inkCanvas.width=0;st.inkCanvas.height=0;st.textLayer.innerHTML='';st.rendered=false}}
  await Promise.all(loaded.map(async st=>{st.rendered=false;await ensurePageRendered(st.number)}));
  if(pageViews.has(pageNo))activatePage(pageNo);
  if(restore&&reader){const ratio=zoom/restore.oldScale;reader.scrollTop=Math.max(0,restore.stackTop+restore.localY*ratio-(restore.clientY-restore.readerTop));reader.scrollLeft=Math.max(0,restore.stackLeft+restore.localX*ratio-(restore.clientX-restore.readerLeft))}
 }
 async function getAnnotations(page){const key=keyFor(current.id,page),local=await localGet(key);if(Array.isArray(local)){pendingSaveData.set(current.id+':'+page,{fileId:current.id,page,data:local});updateManualSaveButton();return local}if(navigator.onLine){const r=await window.WNARAuth.client.from('study_annotations').select('data').eq('study_file_id',current.id).eq('page_number',page).maybeSingle();if(!r.error&&r.data)return Array.isArray(r.data.data)?r.data.data:[]}return []}
 function draw(){
  if(!inkCtx||!inkCanvas)return;const w=inkCanvas.width,h=inkCanvas.height;inkCtx.clearRect(0,0,w,h);
  strokes.forEach((s,i)=>{inkCtx.save();
   if(s.type==='smartHighlight'){inkCtx.fillStyle=s.color||highlightColor;inkCtx.globalAlpha=Number.isFinite(s.opacity)?s.opacity:highlightOpacity;inkCtx.globalCompositeOperation='multiply';(s.rects||[]).forEach(r=>inkCtx.fillRect(r.x*w,r.y*h,r.w*w,r.h*h));inkCtx.restore();return}
   if(s.type==='text'){inkCtx.fillStyle=s.color||color;inkCtx.font=(s.fontSize||20)+'px Tajawal,sans-serif';inkCtx.fillText(s.text||'',s.x*w,s.y*h);inkCtx.restore();return}
   if(s.type==='note'){const x=s.x*w,y=s.y*h,nw=(s.w||.28)*w,nh=(s.h||.15)*h;inkCtx.fillStyle='#fff2b8';inkCtx.strokeStyle='#d4ad45';inkCtx.lineWidth=1.5;inkCtx.fillRect(x,y,nw,nh);inkCtx.strokeRect(x,y,nw,nh);inkCtx.fillStyle='#4a3b16';inkCtx.font='16px Tajawal,sans-serif';String(s.text||'').split('\n').slice(0,5).forEach((line,j)=>inkCtx.fillText(line,x+9,y+22+j*19,nw-18));inkCtx.restore();return}
   const pts=s.points||[];if(!pts.length){inkCtx.restore();return}
   inkCtx.strokeStyle=s.color||color;inkCtx.fillStyle=s.color||color;inkCtx.lineWidth=s.width||width;inkCtx.lineCap='round';inkCtx.lineJoin='round';inkCtx.globalAlpha=s.type==='highlighter'?(s.opacity||highlightOpacity):(s.penStyle==='pencil'?.72:1);inkCtx.setLineDash(s.lineStyle==='dotted'?[1,Math.max(4,(s.width||width)*2.5)]:s.lineStyle==='dashed'?[Math.max(7,(s.width||width)*3),Math.max(4,s.width||width)]:[]);
   if(s.type==='rectangle'&&pts.length>1){const p=pts[0],z=pts[pts.length-1];inkCtx.strokeRect(p.x*w,p.y*h,(z.x-p.x)*w,(z.y-p.y)*h)}
   else if(s.type==='line'&&pts.length>1){inkCtx.beginPath();inkCtx.moveTo(pts[0].x*w,pts[0].y*h);inkCtx.lineTo(pts[pts.length-1].x*w,pts[pts.length-1].y*h);inkCtx.stroke()}
   else if(pts.length===1){const pressure=s.pressureEnabled?Math.max(.12,Math.min(1,pts[0].pressure||.5)):1,factor=s.penStyle==='fountain'?.38+pressure*.92:s.penStyle==='pencil'?.58+pressure*.46:1;inkCtx.beginPath();inkCtx.arc(pts[0].x*w,pts[0].y*h,(s.width||width)*factor/2,0,Math.PI*2);inkCtx.fill()}
   else{const base=s.width||width;for(let j=1;j<pts.length;j++){const a=pts[j-1],b=pts[j],prev=j===1?a:{x:(pts[j-2].x+a.x)/2,y:(pts[j-2].y+a.y)/2},next=j===pts.length-1?b:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},p=s.pressureEnabled?Math.max(.12,Math.min(1,((a.pressure||.5)+(b.pressure||.5))/2)):1,factor=s.penStyle==='fountain'?.38+p*.92:s.penStyle==='pencil'?.58+p*.46:1;inkCtx.lineWidth=base*factor;inkCtx.beginPath();inkCtx.moveTo(prev.x*w,prev.y*h);inkCtx.quadraticCurveTo(a.x*w,a.y*h,next.x*w,next.y*h);inkCtx.stroke()}}
   if(i===selectedIndex){const p=pts[0];inkCtx.setLineDash([5,4]);inkCtx.globalAlpha=1;inkCtx.strokeStyle='#e0a52f';inkCtx.strokeRect(p.x*w-7,p.y*h-7,14,14)}inkCtx.restore();
  });
 }
 function snapshot(){history.push(JSON.stringify(strokes));if(history.length>60)history.shift();redo=[];syncActivePage()}
 function syncActivePage(){const state=pageViews.get(pageNo);if(state){state.strokes=strokes;state.history=history;state.redo=redo}}
 function eventPoint(e,canvas){const r=canvas.getBoundingClientRect();return{x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height)),pressure:e.pointerType==='pen'&&e.pressure?e.pressure:.5}}
 function distance(a,b){return Math.hypot(a.x-b.x,a.y-b.y)}
 function pointSegmentDistance(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,len=dx*dx+dy*dy;if(!len)return distance(p,a);const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/len));return Math.hypot(p.x-(a.x+t*dx),p.y-(a.y+t*dy))}
 function eraseAt(point){
  const radius=eraserSize;
  if(eraserMode==='stroke'){
   const hit=strokes.findIndex(s=>{if(s.type==='smartHighlight')return(s.rects||[]).some(r=>point.x>=r.x-radius&&point.x<=r.x+r.w+radius&&point.y>=r.y-radius&&point.y<=r.y+r.h+radius);const pts=s.points||[];if(pts.length===1)return distance(point,pts[0])<radius*1.8;for(let i=1;i<pts.length;i++)if(pointSegmentDistance(point,pts[i-1],pts[i])<radius*1.8)return true;return false});
   if(hit<0)return false;
   const bounds=s=>{const pts=s.points||[];if(!pts.length)return null;let x1=1,y1=1,x2=0,y2=0;for(const p of pts){x1=Math.min(x1,p.x);y1=Math.min(y1,p.y);x2=Math.max(x2,p.x);y2=Math.max(y2,p.y)}return{x1,y1,x2,y2}};
   const boxes=strokes.map(bounds),cluster=new Set([hit]);let expanded=true;
   while(expanded){expanded=false;for(let i=0;i<boxes.length;i++){if(cluster.has(i)||!boxes[i])continue;for(const j of cluster){const a=boxes[i],b=boxes[j],dx=Math.max(0,a.x1-b.x2,b.x1-a.x2),dy=Math.max(0,a.y1-b.y2,b.y1-a.y2);if(Math.hypot(dx,dy)<.035){cluster.add(i);expanded=true;break}}}}
   Array.from(cluster).sort((a,b)=>b-a).forEach(i=>strokes.splice(i,1));
   return true;
  }
  let changed=false,next=[];
  strokes.forEach(stroke=>{
   if(stroke.type==='smartHighlight'){const rects=(stroke.rects||[]).filter(r=>!(point.x>=r.x-radius&&point.x<=r.x+r.w+radius&&point.y>=r.y-radius&&point.y<=r.y+r.h+radius));if(rects.length!==(stroke.rects||[]).length){changed=true;if(rects.length)next.push({...stroke,rects})}else next.push(stroke);return}
   const pts=stroke.points||[];if(!pts.length){next.push(stroke);return}
   const kept=[];let segment=[];
   const flush=()=>{if(segment.length>1)kept.push({...stroke,points:segment});else if(segment.length===1)kept.push({...stroke,points:segment});segment=[]};
   pts.forEach((p,i)=>{
    const near=i===0?distance(point,p)<radius:pointSegmentDistance(point,pts[i-1],p)<radius;
    if(near){changed=true;flush()}else segment.push(p)
   });
   flush();next.push(...kept);
  });
  if(changed)strokes=next;
  return changed;
 }
 function bindCanvas(canvas){
  canvas.style.touchAction='none';
  canvas.addEventListener('pointerdown',e=>{
   if(!current||!window.WNARAuth.user||touchPoints.size>1||(active&&active.pointerType!=='touch'))return;
   if(e.pointerType==='mouse'&&e.button!==0)return;
   const n=+canvas.dataset.page;activatePage(n);if(!pageViews.get(n)?.loaded)return;
   if(canvas.setPointerCapture)canvas.setPointerCapture(e.pointerId);
   const pt=eventPoint(e,canvas);
   if(tool==='eraser'){snapshot();active={type:'erase',pointerId:e.pointerId,pointerType:e.pointerType,changed:false};if(eraseAt(pt)){active.changed=true;syncActivePage();draw()}return}
   snapshot();active={type:tool==='highlighter'?'highlighter':'pen',color:tool==='highlighter'?highlightColor:color,width:tool==='highlighter'?Math.max(width*3,12):width,lineStyle:tool==='pen'?lineStyle:'solid',penStyle,pressureEnabled,opacity:tool==='highlighter'?highlightOpacity:1,points:[pt],pointerId:e.pointerId,pointerType:e.pointerType};strokes.push(active);syncActivePage();draw();
  });
  canvas.addEventListener('pointermove',e=>{
   if(touchPoints.size>1||!active||active.pointerId!==e.pointerId||!canvas.hasPointerCapture(e.pointerId))return;
   const pt=eventPoint(e,canvas);
   if(active.type==='erase'){if(eraseAt(pt)){active.changed=true;syncActivePage();draw()}return}
   const events=e.getCoalescedEvents?e.getCoalescedEvents():[e];
   events.forEach(sample=>active.points.push(eventPoint(sample,canvas)));
   syncActivePage();if(!drawFrame)drawFrame=requestAnimationFrame(()=>{drawFrame=0;draw()});
  });
  const end=e=>{
   if(active&&active.pointerId===e.pointerId){const changed=active.type==='erase'?active.changed:true;active=null;syncActivePage();if(drawFrame){cancelAnimationFrame(drawFrame);drawFrame=0;draw()}if(changed)scheduleSave()}
   if(e&&canvas.hasPointerCapture&&canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
  };
  canvas.addEventListener('pointerup',end);canvas.addEventListener('pointercancel',end);
  canvas.addEventListener('lostpointercapture',e=>{if(active&&active.pointerId===e.pointerId){const changed=active.type==='erase'?active.changed:true;active=null;syncActivePage();if(changed)scheduleSave()}});
 }
 function bindTouchGestures(){
  const reader=q('#study-reader'),stack=q('#study-page-stack');if(!reader||!stack)return;
  reader.style.touchAction='none';
  const coords=e=>({x:e.clientX,y:e.clientY});
  const centerOf=pts=>({x:(pts[0].x+pts[1].x)/2,y:(pts[0].y+pts[1].y)/2});
  const begin=e=>{
   if(e.pointerType!=='touch'||(active&&active.pointerType!=='touch'))return;
   touchPoints.set(e.pointerId,coords(e));
   if(touchPoints.size===2){
    if(active){const changed=active.type==='erase'?active.changed:true;active=null;syncActivePage();if(changed)scheduleSave()}
    const pts=Array.from(touchPoints.values()).slice(0,2),center=centerOf(pts),rect=stack.getBoundingClientRect();
    const local={x:center.x-rect.left,y:center.y-rect.top};
    touchGesture={distance:Math.max(1,distance(pts[0],pts[1])),zoom,center,local,scale:zoom,scrollTop:reader.scrollTop,scrollLeft:reader.scrollLeft};
    e.preventDefault();
   }else if(touchPoints.size>2)e.preventDefault();
  };
  const move=e=>{
   if(e.pointerType!=='touch'||!touchPoints.has(e.pointerId))return;
   touchPoints.set(e.pointerId,coords(e));
   if(touchPoints.size>=2&&touchGesture){
    e.preventDefault();
    const pts=Array.from(touchPoints.values()).slice(0,2),center=centerOf(pts);
    const ratio=distance(pts[0],pts[1])/touchGesture.distance,next=Math.max(.5,Math.min(2.5,touchGesture.zoom*ratio));
    touchGesture.scale=next;reader.scrollTop=touchGesture.scrollTop+(touchGesture.center.y-center.y);reader.scrollLeft=touchGesture.scrollLeft+(touchGesture.center.x-center.x);
    const rect=stack.getBoundingClientRect(),originX=touchGesture.local.x,originY=touchGesture.local.y;
    stack.style.transformOrigin=originX+'px '+originY+'px';
    stack.style.transform='scale('+(next/touchGesture.zoom)+')';
    if(q('#study-zoom-label'))q('#study-zoom-label').textContent=Math.round(next*100)+'%';
   }
  };
  const finish=e=>{
   if(e.pointerType!=='touch')return;
   touchPoints.delete(e.pointerId);
   if(touchGesture&&touchPoints.size<2){
    const gesture=touchGesture;touchGesture=null;stack.style.transform='';stack.style.transformOrigin='';
    setZoom(gesture.scale,gesture.center,true);
   }
  };
  reader.addEventListener('pointerdown',begin,true);reader.addEventListener('pointermove',move,true);reader.addEventListener('pointerup',finish,true);reader.addEventListener('pointercancel',finish,true);
  reader.addEventListener('wheel',e=>{
   if(!e.ctrlKey)return;
   e.preventDefault();
   const factor=Math.exp(-e.deltaY*.002),next=Math.max(.5,Math.min(2.5,zoom*factor));
   setZoom(next,{x:e.clientX,y:e.clientY},false);
  },{passive:false});
 }
 async function savePage(page,data,fileId=current&&current.id){
  if(!fileId||!window.WNARAuth.user)return false;const key=keyFor(fileId,page);await localPut(key,data);
  if(!navigator.onLine){status('المسودة محفوظة على هذا الجهاز — اتصل بالإنترنت للحفظ السحابي','pending');return false}
  if(current&&current.id===fileId&&page===pageNo)status('جارٍ حفظ التغييرات…');
  const old=await window.WNARAuth.client.from('study_annotations').select('revision').eq('study_file_id',fileId).eq('page_number',page).maybeSingle();
  if(old.error){console.error(old.error);status('تعذّر قراءة نسخة الحفظ السابقة','error');return false}
  const r=await window.WNARAuth.client.from('study_annotations').upsert({user_id:window.WNARAuth.user.id,study_file_id:fileId,page_number:page,data:data,revision:(old.data&&old.data.revision||0)+1},{onConflict:'user_id,study_file_id,page_number'});
  if(r.error){console.error(r.error);status('فشل الحفظ السحابي — بقيت المسودة على الجهاز','error');return false}
  await localDel(key);pendingSaveData.delete(fileId+':'+page);if(current&&current.id===fileId&&page===pageNo)status('تم حفظ التغييرات بنجاح','ok');return true;
 }
 function scheduleSave(){if(!current)return;syncActivePage();const page=pageNo,fileId=current.id,data=JSON.parse(JSON.stringify(strokes));pendingSaveData.set(fileId+':'+page,{fileId,page,data});localPut(keyFor(fileId,page),data);status('لديك تغييرات غير محفوظة سحابياً','pending');updateManualSaveButton()}
 function hasUnsavedChanges(){return pendingSaveData.size>0||notebookDirty}
 function updateManualSaveButton(){const btn=q('#study-save-manual');if(!btn)return;const dirty=hasUnsavedChanges();btn.disabled=!dirty;btn.classList.toggle('has-changes',dirty);btn.textContent=dirty?'حفظ التغييرات':'تم الحفظ'}
 async function flushPendingSaves(){if(!window.WNARAuth.user)return false;let all=true;if(notebookDirty&&!await saveNotebookEntry(true))all=false;for(const entry of Array.from(pendingSaveData.values()))if(!await savePage(entry.page,entry.data,entry.fileId))all=false;updateManualSaveButton();return all}
 function showLeaveDialog(){const host=q('#study-leave-dialog');if(host)host.hidden=false}
 function hideLeaveDialog(){const host=q('#study-leave-dialog');if(host)host.hidden=true}
 async function saveThenLeave(){if(!await flushPendingSaves())return;hideLeaveDialog();location.hash='#my-files'}
 function bindManualSave(){
  q('#study-save-manual')?.addEventListener('click',()=>flushPendingSaves());
  q('#study-leave-save')?.addEventListener('click',saveThenLeave);
  q('#study-leave-discard')?.addEventListener('click',async()=>{for(const entry of Array.from(pendingSaveData.values()))await localDel(keyFor(entry.fileId,entry.page));pendingSaveData.clear();resetNotebookEditor();updateManualSaveButton();hideLeaveDialog();location.hash='#my-files'});
  q('#study-leave-cancel')?.addEventListener('click',hideLeaveDialog);
  q('.study-back')?.addEventListener('click',e=>{if(hasUnsavedChanges()){e.preventDefault();showLeaveDialog()}});
  window.addEventListener('beforeunload',e=>{if(q('#study-workspace')&&hasUnsavedChanges()){e.preventDefault();e.returnValue=''}});
 }
 function resetNotebookEditor(){const title=q('#study-note-title'),content=q('#study-note-content'),page=q('#study-note-page'),save=q('#study-notebook-save');if(title)title.value='';if(content)content.value='';if(page)page.value=pageNo;editingNotebookId=null;notebookDirty=false;if(save)save.textContent='حفظ الملاحظة';updateManualSaveButton()}
  function renderNotebookEntries(){const host=q('#study-notebook-list');if(!host)return;host.innerHTML=notebookEntries.length?notebookEntries.map(note=>'<article class="study-notebook-entry"><div class="study-notebook-entry-copy"><strong>'+esc(note.title)+'</strong><small>'+(note.page_number?'صفحة '+note.page_number:'ملاحظة عامة')+'</small><p>'+esc(String(note.content||'').slice(0,180)).replace(/\n/g,' ')+'</p></div><div class="study-notebook-entry-actions"><button type="button" data-note-edit="'+note.id+'">تعديل</button>'+(note.page_number?'<button type="button" data-note-page="'+note.id+'">فتح الصفحة</button>':'')+'<button type="button" data-note-delete="'+note.id+'">حذف</button></div></article>').join(''):'<p class="study-notebook-empty">لا توجد ملاحظات لهذا الملف بعد. اكتب أول ملاحظة من الأعلى.</p>'}
  async function loadNotebookEntries(){const host=q('#study-notebook-list');if(!current||!host)return;host.innerHTML='<p class="study-notebook-empty">جارٍ تحميل دفتر الملاحظات…</p>';const result=await window.WNARAuth.client.from('study_notebook_entries').select('id,title,content,page_number,created_at,updated_at').eq('study_file_id',current.id).order('updated_at',{ascending:false});if(result.error){console.error('Notebook load failed:',result.error);host.innerHTML='<p class="study-notebook-error">تعذّر تحميل الدفتر. طبّق ترحيل <b>202612100001_study_notebook.sql</b> في Supabase ثم أعد فتح الملف.</p>';return}notebookEntries=result.data||[];renderNotebookEntries()}
  async function saveNotebookEntry(silent){if(!current||!window.WNARAuth.user)return false;const title=q('#study-note-title').value.trim(),content=q('#study-note-content').value.trim(),rawPage=Number(q('#study-note-page').value),page=Number.isInteger(rawPage)&&rawPage>=1&&rawPage<=pageCount?rawPage:null;if(!title||!content){status('اكتب عنوان الملاحظة ومحتواها قبل الحفظ','error');return false}const payload={user_id:window.WNARAuth.user.id,study_file_id:current.id,page_number:page,title,content};let result;if(editingNotebookId)result=await window.WNARAuth.client.from('study_notebook_entries').update(payload).eq('id',editingNotebookId).eq('study_file_id',current.id);else result=await window.WNARAuth.client.from('study_notebook_entries').insert(payload);if(result.error){console.error('Notebook save failed:',result.error);status('تعذّر حفظ الدفتر. تحقق من تطبيق ترحيل دفتر الملاحظات.','error');return false}resetNotebookEditor();await loadNotebookEntries();if(!silent)status('تم حفظ ملاحظة الدفتر','ok');return true}
  async function handleNotebookListClick(e){const button=e.target.closest('button');if(!button)return;const id=button.dataset.noteEdit||button.dataset.notePage||button.dataset.noteDelete,note=notebookEntries.find(item=>item.id===id);if(!note)return;if(button.dataset.noteEdit){q('#study-note-title').value=note.title;q('#study-note-content').value=note.content;q('#study-note-page').value=note.page_number||'';editingNotebookId=note.id;notebookDirty=false;q('#study-notebook-save').textContent='حفظ التعديلات';updateManualSaveButton();return}if(button.dataset.notePage){renderPage(Number(note.page_number));return}if(button.dataset.noteDelete){if(!confirm('حذف هذه الملاحظة من دفتر الملف؟'))return;const result=await window.WNARAuth.client.from('study_notebook_entries').delete().eq('id',note.id).eq('study_file_id',current.id);if(result.error){status('تعذّر حذف الملاحظة','error');return}if(editingNotebookId===note.id)resetNotebookEditor();await loadNotebookEntries();status('تم حذف الملاحظة','ok')}}
  function handleSmartTextSelection(e){if(tool!=='smart-highlight'||!e.target.closest||!e.target.closest('.study-pdf-text-layer'))return;requestAnimationFrame(()=>{const selection=window.getSelection();if(!selection||selection.isCollapsed||!selection.rangeCount)return;const range=selection.getRangeAt(0),node=range.commonAncestorContainer,element=node.nodeType===1?node:node.parentElement,section=element&&element.closest('.study-page-sheet');if(!section)return;const wrap=section.querySelector('.study-page-canvas-wrap'),bounds=wrap.getBoundingClientRect(),rects=Array.from(range.getClientRects()).map(r=>{const left=Math.max(bounds.left,r.left),top=Math.max(bounds.top,r.top),right=Math.min(bounds.right,r.right),bottom=Math.min(bounds.bottom,r.bottom);return{x:(left-bounds.left)/bounds.width,y:(top-bounds.top)/bounds.height,w:(right-left)/bounds.width,h:(bottom-top)/bounds.height}}).filter(r=>r.w>0&&r.h>0).slice(0,240);if(!rects.length)return;const n=Number(section.dataset.page);activatePage(n);snapshot();strokes.push({type:'smartHighlight',rects,color:highlightColor,opacity:highlightOpacity,text:selection.toString().trim().slice(0,1200)});syncActivePage();draw();scheduleSave();selection.removeAllRanges();status('تم تظليل النص المحدد','ok')})}
  function scheduleProgress(){
  if(progressTimer)clearTimeout(progressTimer);const page=pageNo;
  progressTimer=setTimeout(async()=>{const r=await window.WNARAuth.client.from('study_files').update({current_page:page,last_opened_at:new Date().toISOString()}).eq('id',current.id);if(r.error)status('تعذّر حفظ التقدم','error')},450);
 }
 function bindToolbar(){
  q('.study-toolbar').querySelectorAll('[data-tool]').forEach(btn=>btn.onclick=()=>{tool=btn.dataset.tool;q('.study-toolbar').querySelectorAll('[data-tool]').forEach(x=>x.classList.toggle('active',x===btn));q('#study-reader').classList.toggle('ink-mode',tool!=='eraser'&&tool!=='smart-highlight');q('#study-workspace').classList.toggle('smart-highlight',tool==='smart-highlight');closeToolPanels()});
  const panels=['pen-options','highlight-options','eraser-options'];function closeToolPanels(){panels.forEach(id=>{const panel=q('#'+id);if(panel)panel.hidden=true});['pen','highlight','eraser'].forEach(id=>q('#'+id+'-options-toggle')?.setAttribute('aria-expanded','false'))}
  function togglePanel(id){const panel=q('#'+id),willOpen=panel.hidden;closeToolPanels();panel.hidden=!willOpen;const key=id==='pen-options'?'pen':id==='highlight-options'?'highlight':'eraser';q('#'+key+'-options-toggle').setAttribute('aria-expanded',String(willOpen))}
  q('#pen-options-toggle').onclick=()=>togglePanel('pen-options');q('#highlight-options-toggle').onclick=()=>togglePanel('highlight-options');q('#eraser-options-toggle').onclick=()=>togglePanel('eraser-options');
  q('[data-tool="pen"]').onclick=()=>{tool='pen';q('#study-workspace').classList.remove('smart-highlight');q('#study-reader').classList.add('ink-mode');q('.study-toolbar').querySelectorAll('[data-tool]').forEach(x=>x.classList.toggle('active',x.dataset.tool==='pen'));togglePanel('pen-options')};
  q('[data-tool="highlighter"]').onclick=()=>{tool='highlighter';q('#study-workspace').classList.remove('smart-highlight');q('#study-reader').classList.add('ink-mode');q('.study-toolbar').querySelectorAll('[data-tool]').forEach(x=>x.classList.toggle('active',x.dataset.tool==='highlighter'));togglePanel('highlight-options')};
  q('[data-tool="eraser"]').onclick=()=>{tool='eraser';q('#study-workspace').classList.remove('smart-highlight');q('#study-reader').classList.remove('ink-mode');q('.study-toolbar').querySelectorAll('[data-tool]').forEach(x=>x.classList.toggle('active',x.dataset.tool==='eraser'));togglePanel('eraser-options')};
  q('#study-color').oninput=e=>color=e.target.value;q('#study-width').oninput=e=>width=+e.target.value;
  q('#study-highlight-opacity').oninput=e=>highlightOpacity=Number(e.target.value)/100;
  q('#study-eraser-size').oninput=e=>eraserSize=Number(e.target.value)/1000;
  q('#pen-options').querySelectorAll('[data-pen-color]').forEach(btn=>btn.onclick=()=>{color=btn.dataset.penColor;q('#study-color').value=color;q('#pen-options').querySelectorAll('[data-pen-color]').forEach(x=>x.classList.toggle('selected',x===btn))});
  q('#pen-options').querySelectorAll('[data-line-style]').forEach(btn=>btn.onclick=()=>{lineStyle=btn.dataset.lineStyle;q('#pen-options').querySelectorAll('[data-line-style]').forEach(x=>x.classList.toggle('active',x===btn))});
  q('#pen-options').querySelectorAll('[data-pen-tip]').forEach(btn=>btn.onclick=()=>{penStyle=btn.dataset.penTip;q('#pen-options').querySelectorAll('[data-pen-tip]').forEach(x=>x.classList.toggle('active',x===btn))});q('#study-pressure-toggle').onchange=e=>pressureEnabled=e.target.checked;
  q('#highlight-options').querySelectorAll('[data-highlight-color]').forEach(btn=>btn.onclick=()=>{highlightColor=btn.dataset.highlightColor;q('#highlight-options').querySelectorAll('[data-highlight-color]').forEach(x=>x.classList.toggle('selected',x===btn))});
  q('#eraser-options').querySelectorAll('[data-eraser-mode]').forEach(btn=>btn.onclick=()=>{eraserMode=btn.dataset.eraserMode;q('#eraser-options').querySelectorAll('[data-eraser-mode]').forEach(x=>x.classList.toggle('active',x===btn))});
  q('#study-undo').onclick=()=>{if(!history.length)return;redo.push(JSON.stringify(strokes));strokes=JSON.parse(history.pop());syncActivePage();selectedIndex=-1;draw();scheduleSave()};
  q('#study-redo').onclick=()=>{if(!redo.length)return;history.push(JSON.stringify(strokes));strokes=JSON.parse(redo.pop());syncActivePage();selectedIndex=-1;draw();scheduleSave()};
  q('#study-clear').onclick=()=>{if(!confirm('مسح جميع التعديلات على هذه الصفحة؟'))return;snapshot();strokes=[];syncActivePage();selectedIndex=-1;draw();scheduleSave()};
  q('#study-export').onclick=exportPDF;
  q('#study-night').onclick=()=>{nightMode=!nightMode;q('#study-workspace').classList.toggle('is-night',nightMode);q('#study-night').classList.toggle('active',nightMode)};
  q('#study-outline-toggle').onclick=()=>{const host=q('#study-outline');host.hidden=!host.hidden;q('#study-outline-toggle').classList.toggle('active',!host.hidden)};
  q('#study-fullscreen').onclick=toggleFullscreen;
  q('#study-thumbs-toggle').onclick=()=>{const panel=q('#study-thumbnails'),layout=q('.study-layout'),open=panel.hidden;panel.hidden=!open;layout.classList.toggle('is-thumbs-open',open);q('#study-thumbs-toggle').classList.toggle('active',open);q('#study-thumbs-toggle').setAttribute('aria-expanded',String(open));if(open)setupThumbnailObserver();else if(thumbObserver)thumbObserver.disconnect()};
  q('#study-notebook-toggle').onclick=()=>{const panel=q('#study-notebook-panel'),open=panel.hidden;panel.hidden=!open;q('#study-notebook-toggle').classList.toggle('active',open);q('#study-notebook-toggle').setAttribute('aria-expanded',String(open));if(open){q('#study-note-page').value=pageNo;loadNotebookEntries()}};
  q('#study-notebook-close').onclick=()=>{q('#study-notebook-panel').hidden=true;q('#study-notebook-toggle').classList.remove('active');q('#study-notebook-toggle').setAttribute('aria-expanded','false')};
  q('#study-notebook-new').onclick=()=>{if(notebookDirty&&!confirm('تجاهل التعديلات غير المحفوظة على هذه الملاحظة؟'))return;resetNotebookEditor()};q('#study-notebook-save').onclick=()=>saveNotebookEntry(false);
  ['study-note-title','study-note-content','study-note-page'].forEach(id=>q('#'+id).addEventListener('input',()=>{notebookDirty=Boolean(q('#study-note-title').value.trim()||q('#study-note-content').value.trim());updateManualSaveButton()}));q('#study-notebook-list').onclick=handleNotebookListClick;
  document.addEventListener('pointerup',handleSmartTextSelection,true);
  document.addEventListener('fullscreenchange',()=>{const el=q('#study-workspace');if(!el)return;el.classList.toggle('native-fullscreen',document.fullscreenElement===el);rerenderLoadedPages()});
  updateViewControls();
 }
 function updateViewControls(){const label=q('#study-zoom-label');if(label)label.textContent=Math.round(zoom*100)+'%'}
 function setZoom(value,anchor,immediate){const next=Math.max(.5,Math.min(2.5,Math.round(value*20)/20));if(Math.abs(next-zoom)<.005)return;zoom=next;updateViewControls();if(zoomRenderTimer)clearTimeout(zoomRenderTimer);if(immediate)rerenderLoadedPages(anchor);else zoomRenderTimer=setTimeout(()=>{zoomRenderTimer=null;rerenderLoadedPages(anchor)},90)}
 async function toggleFullscreen(){const el=q('#study-workspace');if(!el)return;try{if(document.fullscreenElement)await document.exitFullscreen();else if(el.requestFullscreen)await el.requestFullscreen();else el.classList.toggle('native-fullscreen')}catch(e){el.classList.toggle('native-fullscreen')}}
 function bindNav(){
  q('#study-page-prev')?.addEventListener('click',()=>renderPage(pageNo-1));
  q('#study-page-next')?.addEventListener('click',()=>renderPage(pageNo+1));
  const pageInput=q('#study-page-input');if(pageInput){pageInput.max=pageCount;pageInput.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();renderPage(Number(pageInput.value));pageInput.blur()}});pageInput.addEventListener('change',()=>renderPage(Number(pageInput.value)))}
  if(keyHandler)window.removeEventListener('keydown',keyHandler);
  keyHandler=e=>{if(!q('#study-workspace'))return;const tag=(e.target&&e.target.tagName||'').toLowerCase();if(['input','textarea','select'].includes(tag)||e.target.isContentEditable)return;
   if(e.ctrlKey&&e.key.toLowerCase()==='z'){e.preventDefault();q('#study-undo').click();return}
   if(e.ctrlKey&&e.key.toLowerCase()==='y'){e.preventDefault();q('#study-redo').click();return}
   if(e.key==='ArrowRight'||e.key==='PageUp'){e.preventDefault();renderPage(pageNo-1)}
   else if(e.key==='ArrowLeft'||e.key==='PageDown'){e.preventDefault();renderPage(pageNo+1)}
   else if(e.key==='+'||e.key==='='){e.preventDefault();setZoom(zoom+.1)}
   else if(e.key==='-'){e.preventDefault();setZoom(zoom-.1)}
   else if(e.key.toLowerCase()==='f'){e.preventDefault();toggleFullscreen()}
   else if(e.key==='0'){e.preventDefault();fitMode='width';zoom=1;updateViewControls();rerenderLoadedPages()}
  };window.addEventListener('keydown',keyHandler);
  window.addEventListener('resize',()=>{if(pdf&&q('#study-workspace'))rerenderLoadedPages().catch(console.error)},{passive:true});
 }
 async function exportPDF(){
  try{status('جارٍ تجهيز PDF…');const sourceBytes=await loadPdfBytesForExport();const doc=await window.PDFLib.PDFDocument.load(sourceBytes),pages=doc.getPages();
   for(let i=0;i<pages.length;i++){const data=await getAnnotations(i+1),pg=pages[i],sz=pg.getSize();data.forEach(s=>{if(s.type==='text'){pg.drawText(s.text,{x:s.x*sz.width,y:sz.height-s.y*sz.height,size:s.fontSize||12,color:window.PDFLib.rgb(.08,.25,.22)});return}if(s.type==='smartHighlight'){const hex=String(s.color||'#facc15').replace('#','');const rr=parseInt(hex.slice(0,2),16)/255,gg=parseInt(hex.slice(2,4),16)/255,bb=parseInt(hex.slice(4,6),16)/255;(s.rects||[]).forEach(r=>pg.drawRectangle({x:r.x*sz.width,y:sz.height-(r.y+r.h)*sz.height,width:r.w*sz.width,height:r.h*sz.height,color:window.PDFLib.rgb(rr,gg,bb),opacity:s.opacity||.28,borderWidth:0}));return}const pts=s.points||[];for(let j=1;j<pts.length;j++){const a=pts[j-1],b=pts[j];pg.drawLine({start:{x:a.x*sz.width,y:sz.height-a.y*sz.height},end:{x:b.x*sz.width,y:sz.height-b.y*sz.height},thickness:s.width||2,color:window.PDFLib.rgb(.08,.3,.27),opacity:s.type==='highlighter'?.25:1})}})}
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
   q('#myfiles-upload').onchange=async e=>{
    const input=e.target,file=input.files&&input.files[0];if(!file)return;
    const progress=q('#myfiles-upload-progress'),bar=q('#myfiles-upload-bar'),label=q('#myfiles-upload-label'),percent=q('#myfiles-upload-percent');
    const showProgress=(value,message)=>{progress.hidden=false;bar.style.width=value+'%';percent.textContent=value+'%';if(message)label.textContent=message};
    try{
     const isPdfName=/\.pdf$/i.test(file.name),isPdfType=file.type==='application/pdf';
     if(!isPdfName&&!isPdfType)throw new Error('الملف المحدد ليس بصيغة PDF.');
     if(file.size<8)throw new Error('ملف PDF فارغ أو غير صالح.');
     if(file.size>50*1024*1024)throw new Error('حجم الملف أكبر من الحد المسموح (50 ميجابايت).');
     const head=new TextDecoder().decode(await file.slice(0,1024).arrayBuffer());
     if(!head.includes('%PDF-'))throw new Error('امتداد الملف PDF لكن محتواه لا يبدو ملف PDF صالحاً.');
     if(!logged())return;
     const id=crypto.randomUUID(),path=window.WNARAuth.user.id+'/'+id+'.pdf';
     showProgress(0,'جارٍ رفع '+file.name);
     await uploadPdfWithProgress(file,path,value=>showProgress(value,'جارٍ رفع '+file.name));
     showProgress(100,'اكتمل الرفع، جارٍ حفظ الملف في مكتبتك…');
     const row=await upsertFile({source_type:'upload',source_id:id,title:file.name.replace(/\.pdf$/i,''),storage_path:path});
     if(!row){await window.WNARAuth.client.storage.from(BUCKET).remove([path]);throw new Error('تم رفع الملف لكن تعذّر حفظ بياناته. تحقق من جداول ملفاتي في Supabase.')}
     input.value='';await load();showProgress(100,'تم رفع الملف بنجاح');toast('تم رفع الملف إلى مكتبتك');
     setTimeout(()=>{if(progress.isConnected)progress.hidden=true},1800);
    }catch(error){
     console.error('WNAR local PDF upload failed:',error);
     const detail=error.status===403?'لا توجد صلاحية للرفع. تحقق من سياسات Storage وتسجيل الدخول.':error.status===413?'حجم الملف يتجاوز الحد المسموح.':error.status===409?'يوجد ملف بالمسار نفسه؛ أعد المحاولة.':(error.message||'حدث خطأ غير معروف أثناء الرفع.');
     showProgress(0,'تعذّر رفع الملف: '+detail);bar.style.width='0%';percent.textContent='—';toast('تعذّر رفع الملف: '+detail);
    }
   };
  list.onclick=async e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.open){current=all.find(x=>x.id===b.dataset.open);location.hash='study-'+b.dataset.open;return}if(b.dataset.fav){const x=all.find(x=>x.id===b.dataset.fav);await window.WNARAuth.client.from('study_files').update({is_favorite:!x.is_favorite}).eq('id',x.id);load();return}if(b.dataset.move){const x=all.find(x=>x.id===b.dataset.move),name=prompt('اكتب اسم المجلد:\n'+folders.map(f=>f.name).join('\n')+'\n(اتركه فارغاً لإزالة المجلد)');if(name===null)return;const f=folders.find(f=>f.name===name.trim());const r=await window.WNARAuth.client.from('study_files').update({folder_id:f?f.id:null}).eq('id',x.id);if(r.error)toast('تعذّر النقل');else load();return}if(b.dataset.delete){const x=all.find(x=>x.id===b.dataset.delete);if(!confirm('حذف الملف وملاحظاته من حسابك؟'))return;const r=await window.WNARAuth.client.from('study_files').delete().eq('id',x.id);if(r.error){toast('تعذّر الحذف');return}if(x.storage_path)await window.WNARAuth.client.storage.from(BUCKET).remove([x.storage_path]);await load()}}
  await load()
 }
 window.WNARStudy={openFromButton:openFromButton,mountStudy:mountStudy,mountMyFiles:mountMyFiles};
 window.addEventListener('hashchange',()=>{if(q('#study-workspace'))flushPendingSaves()});
 window.addEventListener('pagehide',()=>{if(q('#study-workspace')&&current)syncActivePage()});
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'&&q('#study-workspace')&&current)syncActivePage()});
 window.addEventListener('online',async()=>{if(!window.WNARAuth.user)return;const all=await pendingAll();for(const item of all){if(!item.key.startsWith('ann:'))continue;const parts=item.key.split(':');const fileId=parts[1],page=Number(parts[2]);if(!fileId||!Number.isInteger(page))continue;const old=await window.WNARAuth.client.from('study_annotations').select('revision').eq('study_file_id',fileId).eq('page_number',page).maybeSingle();const result=await window.WNARAuth.client.from('study_annotations').upsert({user_id:window.WNARAuth.user.id,study_file_id:fileId,page_number:page,data:item.value,revision:(old.data&&old.data.revision||0)+1},{onConflict:'user_id,study_file_id,page_number'});if(!result.error){await localDel(item.key);pendingSaveData.delete(fileId+':'+page)}}if(current){const pending=await localGet(keyFor(current.id,pageNo));if(Array.isArray(pending)&&pageViews.has(pageNo)){const state=pageViews.get(pageNo);state.strokes=pending;if(pageNo===pageNo){strokes=pending;draw()}status('تمت مزامنة الملاحظات','ok')}}});
 openDB().catch(console.warn)
})();