(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const app = () => $('#app');
  const auth = () => window.WNARAuth;
  const client = () => auth() && auth().client;
  const user = () => auth() && auth().user;
  const notify = msg => window.toast ? window.toast(msg) : alert(msg);
  const localDate = d => {
    const x = d || new Date();
    return [x.getFullYear(), String(x.getMonth()+1).padStart(2,'0'), String(x.getDate()).padStart(2,'0')].join('-');
  };
  const monday = () => {
    const d = new Date(); d.setHours(0,0,0,0);
    d.setDate(d.getDate() - ((d.getDay()+6)%7));
    return localDate(d);
  };
  const dayLabel = value => {
    if (!value) return 'بدون موعد';
    const d = new Date(value+'T00:00:00');
    return d.toLocaleDateString('ar-OM',{day:'numeric',month:'short'});
  };
  const percent = (a,b) => b ? Math.max(0,Math.min(100,Math.round(a/b*100))) : 0;
  const fmt = mins => {
    const h = Math.floor(mins/60), m = mins%60;
    return h ? h+' س '+(m ? m+' د' : '') : m+' د';
  };
  const state = { files:[], tasks:[], sessions:[], goal:300, schemaReady:false, quizzes:[], attempts:[], activeQuiz:null, activeQuestions:[] };
  let focus = { owner:null, duration:25, remainingMs:25*60000, endsAt:0, running:false };
  let timerLoop = null, timerSaving = false;

  function loginGate() {
    if (user()) return true;
    notify('سجّل الدخول أولاً للوصول إلى لوحة الطالب.');
    auth() && auth().login();
    return false;
  }
  async function loadDashboardData() {
    const sb = client(), uid = user().id;
    const start = monday();
    const results = await Promise.all([
      sb.from('study_files').select('*').order('last_opened_at',{ascending:false}),
      sb.from('study_tasks').select('*').order('created_at',{ascending:false}),
      sb.from('study_goals').select('*').eq('user_id',uid).maybeSingle(),
      sb.from('study_sessions').select('*').gte('studied_on',start).order('studied_on')
    ]);
    state.files = results[0].error ? [] : (results[0].data || []);
    state.tasks = results[1].error ? [] : (results[1].data || []);
    state.goal = results[2].data && results[2].data.weekly_target_minutes || 300;
    state.sessions = results[3].error ? [] : (results[3].data || []);
    state.schemaReady = !results[1].error && !results[2].error && !results[3].error;
    return { fileError:results[0].error, dashboardError:results.slice(1).find(x=>x.error)?.error || null };
  }
  function progressOf(file) {
    const total = Number(file.total_pages || 0);
    const done = Array.isArray(file.completed_pages) ? file.completed_pages.length : 0;
    return { total, done, percent: total ? percent(done,total) : 0 };
  }
  function recentFiles() {
    return state.files.slice(0,5).map(file => {
      const p = progressOf(file);
      const title = esc(file.title || 'ملف دراسي');
      const subject = esc(file.subject || 'مادة غير محددة');
      return '<a class="wnar-file-row" href="#study-'+esc(file.id)+'"><span class="wnar-file-icon">PDF</span><span class="wnar-file-info"><b>'+title+'</b><small>'+subject+' · '+(p.total ? p.done+'/'+p.total+' صفحة مكتملة' : 'صفحة '+Number(file.current_page||1))+'</small><span class="wnar-progress"><i style="width:'+p.percent+'%"></i></span></span><span class="wnar-file-open">فتح ←</span></a>';
    }).join('') || '<div class="wnar-empty">لم تفتح أي ملف بعد. انتقل إلى الصفوف واختر ملفاً لبدء المذاكرة.</div>';
  }
  function weekStats() {
    const days = [];
    const start = new Date(monday()+'T00:00:00');
    for (let i=0;i<7;i++) {
      const d = new Date(start); d.setDate(d.getDate()+i);
      const key = localDate(d);
      const mins = state.sessions.filter(s=>s.studied_on===key).reduce((n,s)=>n+Number(s.duration_minutes||0),0);
      days.push({key,mins,label:d.toLocaleDateString('ar-OM',{weekday:'short'})});
    }
    const total = days.reduce((n,d)=>n+d.mins,0);
    return {days,total};
  }
  function taskMarkup() {
    const rows = state.tasks.slice().sort((a,b)=>{
      if (a.is_done!==b.is_done) return a.is_done ? 1 : -1;
      return String(a.due_date||'9999').localeCompare(String(b.due_date||'9999'));
    });
    if (!rows.length) return '<div class="wnar-empty">ما عندك مهام حالياً. أضف أول مهمة لتنظيم مذاكرتك.</div>';
    return rows.map(t=>'<div class="wnar-task '+(t.is_done?'is-done':'')+'"><button class="wnar-task-check" data-task-toggle="'+esc(t.id)+'" aria-label="'+(t.is_done?'إعادة فتح':'إنجاز')+'">'+(t.is_done?'✓':'')+'</button><span class="wnar-task-text"><b>'+esc(t.title)+'</b><small>'+esc(t.subject||'عام')+' · '+dayLabel(t.due_date)+'</small></span><button class="wnar-task-delete" data-task-delete="'+esc(t.id)+'" aria-label="حذف المهمة">×</button></div>').join('');
  }
  function focusLoad() {
    const key = 'wnar-focus-'+user().id;
    try {
      const saved = JSON.parse(localStorage.getItem(key)||'null');
      if (saved && saved.owner===user().id) focus = Object.assign(focus,saved);
    } catch(e) {}
    if (focus.running && focus.endsAt<=Date.now()) finishFocus();
  }
  function focusStore() {
    try { localStorage.setItem('wnar-focus-'+user().id,JSON.stringify(focus)); } catch(e) {}
  }
  function timerText(ms) {
    const seconds = Math.max(0,Math.ceil(ms/1000));
    return String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
  }
  function timerPaint() {
    const el = $('#wnar-timer');
    if (!el) return;
    const remain = focus.running ? Math.max(0,focus.endsAt-Date.now()) : focus.remainingMs;
    el.textContent = timerText(remain);
    const start = $('#wnar-timer-start'), pause = $('#wnar-timer-pause');
    if (start) start.hidden = focus.running;
    if (pause) pause.hidden = !focus.running;
    const hint = $('#wnar-timer-hint');
    if (hint) hint.textContent = focus.running ? 'ركز على مهمتك الحالية، وسنحفظ وقت الجلسة عند اكتمالها.' : 'اختر مدة مناسبة وابدأ جلسة تركيز.';
  }
  function stopTimerLoop() {
    if (timerLoop) clearInterval(timerLoop);
    timerLoop = null;
  }
  function startTimerLoop() {
    if (timerLoop) return;
    timerLoop = setInterval(()=>{
      if (!focus.running) return;
      if (focus.endsAt<=Date.now()) finishFocus();
      else timerPaint();
    },250);
  }
  async function saveSession(minutes) {
    if (!client() || !user() || !state.schemaReady || minutes<1) return false;
    const {error} = await client().from('study_sessions').insert({user_id:user().id,duration_minutes:minutes,studied_on:localDate()});
    if (error) { notify('تعذّر حفظ جلسة المذاكرة.'); return false; }
    return true;
  }
  async function finishFocus() {
    if (timerSaving) return;
    timerSaving = true;
    focus.running = false; focus.remainingMs = 0; focusStore(); timerPaint();
    const ok = await saveSession(focus.duration);
    timerSaving = false;
    if (ok) {
      notify('أحسنت! اكتملت جلسة التركيز وتم حفظها.');
      focus.duration = 25; focus.remainingMs = 25*60000; focus.endsAt = 0; focus.running = false; focusStore(); timerPaint();
      if (location.hash==='#dashboard') { await loadDashboardData(); renderDashboard(); }
    }
  }
  function startFocus() {
    if (focus.remainingMs<=0) focus.remainingMs=focus.duration*60000;
    focus.owner=user().id; focus.endsAt=Date.now()+focus.remainingMs; focus.running=true;
    focusStore(); timerPaint(); startTimerLoop();
  }
  function pauseFocus() {
    focus.remainingMs=Math.max(0,focus.endsAt-Date.now()); focus.running=false; focus.endsAt=0;
    focusStore(); timerPaint();
  }
  function resetFocus() {
    focus.running=false; focus.endsAt=0; focus.remainingMs=focus.duration*60000;
    focusStore(); timerPaint();
  }
  async function savePartialFocus() {
    if (focus.running) pauseFocus();
    const elapsed = focus.duration*60000-focus.remainingMs;
    const minutes = Math.floor(elapsed/60000);
    if (minutes<1) { notify('أكمل دقيقة واحدة على الأقل لحفظ الجلسة.'); return; }
    const ok = await saveSession(minutes);
    if (ok) {
      notify('تم حفظ '+fmt(minutes)+' من المذاكرة.');
      resetFocus();
      if(location.hash==='#dashboard'){await loadDashboardData();renderDashboard();}
    }
  }
  function renderDashboard() {
    const root=app(); if(!root) return;
    const userName = esc(user().name || user().u || 'طالب');
    const week=weekStats(), fileCount=state.files.length;
    const completed=state.files.filter(f=>f.review_status==='completed').length;
    const working=state.files.filter(f=>f.review_status==='in_progress').length;
    const favorites=state.files.filter(f=>f.is_favorite).length;
    const goalPct=percent(week.total,state.goal);
    const maxBar=Math.max(15,...week.days.map(d=>d.mins));
    const chart=week.days.map(d=>'<div class="wnar-day"><div class="wnar-bar-track"><i style="height:'+Math.max(3,Math.round(d.mins/maxBar*100))+'%"></i></div><b>'+d.mins+'</b><small>'+d.label+'</small></div>').join('');
    const schemaNotice=state.schemaReady?'':'<div class="wnar-notice">بعض أدوات لوحة الطالب تحتاج إلى تطبيق ترحيل قاعدة البيانات الجديد من مجلد <b>supabase/migrations</b> في Supabase SQL Editor. ستبقى ملفاتك الحالية متاحة.</div>';
    root.innerHTML='<div class="wnar-dashboard">'+
      '<section class="wnar-welcome"><div><span class="wnar-eyebrow">مساحتك التعليمية</span><h1>أهلاً '+userName+'،<br>مستعد لإنجاز جديد؟</h1><p>تابع تقدمك، رتّب مهامك، وخصص وقتاً للتركيز.</p><div class="wnar-welcome-actions"><a class="wnar-primary" href="#grades">استكشف المواد والملفات <span>←</span></a><a class="wnar-secondary" href="#practice">مركز الاختبارات</a></div></div><div class="wnar-welcome-mark" aria-hidden="true"><span>و</span><i></i></div></section>'+
      schemaNotice+
      '<section class="wnar-stats-grid">'+
        '<article class="wnar-stat"><span>ملفاتي</span><b>'+fileCount+'</b><small>ملفات في مكتبتك</small></article>'+
        '<article class="wnar-stat"><span>قيد المذاكرة</span><b>'+working+'</b><small>ملفات بدأت بها</small></article>'+
        '<article class="wnar-stat"><span>مكتمل</span><b>'+completed+'</b><small>ملفات أنهيت مراجعتها</small></article>'+
        '<article class="wnar-stat"><span>المفضلة</span><b>'+favorites+'</b><small>ملفات للرجوع إليها</small></article>'+
      '</section>'+
      '<div class="wnar-dashboard-grid">'+
        '<section class="wnar-panel wnar-recent"><div class="wnar-section-head"><div><span class="wnar-eyebrow">واصل من حيث توقفت</span><h2>آخر ملفاتك</h2></div><a href="#my-files">عرض الكل ←</a></div>'+recentFiles()+'</section>'+
        '<section class="wnar-panel wnar-focus"><div class="wnar-section-head"><div><span class="wnar-eyebrow">تقنية التركيز</span><h2>جلسة مذاكرة</h2></div><span class="wnar-focus-tag">FOCUS</span></div><div class="wnar-timer" id="wnar-timer">25:00</div><p id="wnar-timer-hint" class="wnar-muted">اختر مدة مناسبة وابدأ جلسة تركيز.</p><div class="wnar-timer-presets">'+[15,25,45].map(n=>'<button data-focus-duration="'+n+'" class="'+(focus.duration===n?'active':'')+'" '+(focus.running?'disabled':'')+'>'+n+' دقيقة</button>').join('')+'</div><div class="wnar-timer-actions"><button class="wnar-primary" id="wnar-timer-start" data-focus-start>ابدأ</button><button class="wnar-primary" id="wnar-timer-pause" data-focus-pause hidden>إيقاف مؤقت</button><button class="wnar-secondary" data-focus-reset>إعادة</button><button class="wnar-secondary" data-focus-save>حفظ الوقت</button></div></section>'+
        '<section class="wnar-panel wnar-week"><div class="wnar-section-head"><div><span class="wnar-eyebrow">إيقاعك الأسبوعي</span><h2>وقت المذاكرة</h2></div><b class="wnar-week-total">'+fmt(week.total)+'</b></div><div class="wnar-week-chart">'+chart+'</div><div class="wnar-goal-row"><span>هدفك الأسبوعي: <b>'+fmt(state.goal)+'</b></span><span>'+goalPct+'%</span></div><div class="wnar-goal-track"><i style="width:'+goalPct+'%"></i></div><form id="wnar-goal-form" class="wnar-goal-form"><label for="wnar-goal">تعديل الهدف (بالدقائق)</label><input id="wnar-goal" type="number" min="60" max="1800" step="30" value="'+state.goal+'"><button class="wnar-secondary" type="submit">حفظ الهدف</button></form></section>'+
        '<section class="wnar-panel wnar-tasks"><div class="wnar-section-head"><div><span class="wnar-eyebrow">خطوات صغيرة تصنع فرقاً</span><h2>مهامي الدراسية</h2></div><span class="wnar-task-count">'+state.tasks.filter(t=>!t.is_done).length+' متبقية</span></div><form id="wnar-task-form" class="wnar-task-form"><input name="title" maxlength="120" placeholder="مثلاً: مراجعة الوحدة الثانية" required><input name="subject" maxlength="60" placeholder="المادة (اختياري)"><input name="due_date" type="date" min="'+localDate()+'"><button class="wnar-primary" type="submit">＋ إضافة</button></form><div class="wnar-task-list">'+taskMarkup()+'</div></section>'+
      '</div><section class="wnar-bottom-links"><a href="#my-files"><b>ملفاتي</b><small>كل كتبك وملخصاتك في مكان واحد</small><span>←</span></a><a href="#practice"><b>مركز الاختبارات</b><small>أنشئ اختباراتك وتابع نتائجك</small><span>←</span></a><a href="#discuss"><b>مجموعة النقاش</b><small>شارك المعرفة مع زملائك</small><span>←</span></a></section>'+
      '</div>';
    bindDashboard();
    timerPaint(); startTimerLoop();
    if(window.gsap&&!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const cards=$$('.wnar-dashboard .wnar-panel, .wnar-dashboard .wnar-stat',root);
      window.gsap.fromTo(cards,{opacity:0,y:12},{opacity:1,y:0,duration:.45,stagger:.045,ease:'power2.out'});
    }
  }
  function bindDashboard() {
    const root=app();
    root.onclick=async e=>{
      const b=e.target.closest('button'); if(!b)return;
      if(b.dataset.focusDuration){if(focus.running)return;focus.duration=Number(b.dataset.focusDuration);focus.remainingMs=focus.duration*60000;focusStore();renderDashboard();return}
      if(b.hasAttribute('data-focus-start')){startFocus();return}
      if(b.hasAttribute('data-focus-pause')){pauseFocus();return}
      if(b.hasAttribute('data-focus-reset')){resetFocus();timerPaint();return}
      if(b.hasAttribute('data-focus-save')){await savePartialFocus();return}
      if(b.dataset.taskToggle){const task=state.tasks.find(t=>t.id===b.dataset.taskToggle);if(!task)return;const {error}=await client().from('study_tasks').update({is_done:!task.is_done}).eq('id',task.id);if(error){notify('تعذّر تحديث المهمة.');return}await loadDashboardData();renderDashboard();return}
      if(b.dataset.taskDelete){if(!confirm('هل تريد حذف هذه المهمة؟'))return;const {error}=await client().from('study_tasks').delete().eq('id',b.dataset.taskDelete);if(error){notify('تعذّر حذف المهمة.');return}await loadDashboardData();renderDashboard();return}
    };
    $('#wnar-task-form',root).onsubmit=async e=>{
      e.preventDefault();const fd=new FormData(e.currentTarget),title=String(fd.get('title')||'').trim();
      if(!title)return;
      const {error}=await client().from('study_tasks').insert({user_id:user().id,title,subject:String(fd.get('subject')||'').trim()||null,due_date:String(fd.get('due_date')||'')||null});
      if(error){notify('تعذّر إضافة المهمة. تأكد من تطبيق تحديث قاعدة البيانات.');return}
      await loadDashboardData();renderDashboard();
    };
    $('#wnar-goal-form',root).onsubmit=async e=>{
      e.preventDefault();const value=Number($('#wnar-goal',root).value);
      if(!Number.isInteger(value)||value<60||value>1800){notify('اختر هدفاً بين 60 و1800 دقيقة أسبوعياً.');return}
      const {error}=await client().from('study_goals').upsert({user_id:user().id,weekly_target_minutes:value},{onConflict:'user_id'});
      if(error){notify('تعذّر حفظ الهدف. تأكد من تطبيق تحديث قاعدة البيانات.');return}
      await loadDashboardData();renderDashboard();notify('تم تحديث هدفك الأسبوعي.');
    };
  }
  async function mountDashboard() {
    if(!loginGate())return;
    if(!client()){notify('تعذّر الاتصال بقاعدة البيانات.');return}
    focusLoad();
    const root=app(); if(root)root.innerHTML='<div class="wnar-loading">جارٍ تجهيز لوحة الطالب…</div>';
    const result=await loadDashboardData();
    if(result.fileError){if(root)root.innerHTML='<div class="wnar-notice">تعذّر تحميل مكتبتك حالياً. تحقق من اتصال Supabase ثم أعد المحاولة.</div>';return}
    renderDashboard();
  }

  async function loadPracticeData() {
    const sb=client(),uid=user().id;
    const [q,a,f]=await Promise.all([
      sb.from('study_quizzes').select('*').order('created_at',{ascending:false}),
      sb.from('study_quiz_attempts').select('*').order('completed_at',{ascending:false}).limit(30),
      sb.from('study_files').select('id,title,subject').order('title')
    ]);
    state.quizzes=q.error?[]:(q.data||[]);
    state.attempts=a.error?[]:(a.data||[]);
    state.practiceFiles=f.error?[]:(f.data||[]);
    state.practiceReady=!q.error&&!a.error;
    return q.error||a.error||null;
  }
  function questionEditor(i) {
    return '<article class="wnar-editor-question" data-question-row><div class="wnar-question-editor-head"><b>السؤال '+(i+1)+'</b><button type="button" class="wnar-remove-question" data-remove-question aria-label="حذف السؤال">حذف</button></div><textarea data-question-prompt maxlength="600" placeholder="اكتب نص السؤال…" required></textarea><div class="wnar-option-grid">'+[0,1,2,3].map((n)=>'<label><span>'+'أبجد'[n]+'</span><input data-option="'+n+'" maxlength="220" placeholder="الخيار '+(n+1)+'" required></label>').join('')+'</div><div class="wnar-question-meta"><label>الإجابة الصحيحة<select data-correct>'+[0,1,2,3].map((n)=>'<option value="'+n+'">الخيار '+'أبجد'[n]+'</option>').join('')+'</select></label><label class="wnar-explain-label">توضيح الإجابة<input data-explanation maxlength="500" placeholder="سبب اختيار الإجابة (اختياري)"></label></div></article>';
  }
  function quizCards() {
    if(!state.quizzes.length)return '<div class="wnar-empty">لم تنشئ اختبارات بعد. جهّز أول اختبار من أسئلة دروسك وابدأ المراجعة.</div>';
    return state.quizzes.map(q=>{
      const attempts=state.attempts.filter(a=>a.quiz_id===q.id);
      const latest=attempts[0];
      return '<article class="wnar-quiz-card"><div class="wnar-quiz-card-top"><span class="wnar-quiz-icon">؟</span><span class="wnar-quiz-date">'+dayLabel((q.created_at||'').slice(0,10))+'</span></div><h3>'+esc(q.title)+'</h3><p>'+esc(q.subject||'مراجعة عامة')+' · '+Number(q.question_count||0)+' أسئلة</p><div class="wnar-quiz-card-foot"><span>'+(latest?'آخر نتيجة: '+latest.score+'/'+latest.total:'لم تبدأه بعد')+'</span><button class="wnar-primary" data-start-quiz="'+esc(q.id)+'">ابدأ الاختبار ←</button><button class="wnar-remove-question" data-delete-quiz="'+esc(q.id)+'">حذف</button></div></article>';
    }).join('');
  }
  function renderPractice() {
    const root=app(); if(!root)return;
    root.innerHTML='<div class="wnar-practice"><section class="wnar-practice-hero"><span class="wnar-eyebrow">تدرّب، اختبر، وتقدم</span><h1>مركز الاختبارات</h1><p>أنشئ اختباراتك من محتوى دروسك، حلّها، وراجع إجاباتك ونتائجك.</p><button class="wnar-primary" data-show-builder>＋ إنشاء اختبار جديد</button></section><div class="wnar-notice">يمكنك ربط الاختبار بملف من مكتبتك. إنشاء الأسئلة هنا يدوي؛ لا يتم استخراج الأسئلة تلقائياً من PDF في هذه النسخة.</div><section class="wnar-practice-section"><div class="wnar-section-head"><div><span class="wnar-eyebrow">مكتبتك الشخصية</span><h2>اختباراتي</h2></div><span class="wnar-task-count">'+state.quizzes.length+' اختبار</span></div><div class="wnar-quiz-grid">'+quizCards()+'</div></section><section class="wnar-practice-section"><div class="wnar-section-head"><div><span class="wnar-eyebrow">تطور مستواك</span><h2>آخر المحاولات</h2></div></div>'+attemptMarkup()+'</section><section id="wnar-quiz-area"></section><section id="wnar-builder" hidden>'+builderMarkup()+'</section></div>';
    bindPractice();
    if(window.gsap&&!matchMedia('(prefers-reduced-motion: reduce)').matches)window.gsap.fromTo($$('.wnar-practice-section, .wnar-practice-hero',root),{opacity:0,y:12},{opacity:1,y:0,duration:.45,stagger:.06,ease:'power2.out'});
  }
  function attemptMarkup() {
    if(!state.attempts.length)return '<div class="wnar-empty">ستظهر هنا نتائج محاولاتك بعد حل أول اختبار.</div>';
    return '<div class="wnar-attempt-list">'+state.attempts.slice(0,8).map(a=>{
      const q=state.quizzes.find(x=>x.id===a.quiz_id);
      return '<div><span><b>'+esc(q?q.title:'اختبار')+'</b><small>'+new Date(a.completed_at).toLocaleDateString('ar-OM')+'</small></span><strong>'+a.score+'/'+a.total+' · '+percent(a.score,a.total)+'%</strong></div>';
    }).join('')+'</div>';
  }
  function builderMarkup() {
    const files=state.practiceFiles||[];
    return '<div class="wnar-builder-panel"><div class="wnar-section-head"><div><span class="wnar-eyebrow">إعداد اختبار جديد</span><h2>أنشئ اختبارك</h2></div><button class="wnar-remove-question" type="button" data-hide-builder>إغلاق ×</button></div><form id="wnar-quiz-form"><div class="wnar-quiz-fields"><label>عنوان الاختبار<input name="title" maxlength="100" placeholder="مثلاً: مراجعة الوحدة الأولى" required></label><label>المادة<input name="subject" maxlength="60" placeholder="الفيزياء، اللغة العربية…" required></label><label>الملف المرتبط<select name="source_file_id"><option value="">بدون ملف مرتبط</option>'+files.map(f=>'<option value="'+esc(f.id)+'">'+esc(f.title)+' — '+esc(f.subject||'')+'</option>').join('')+'</select></label></div><div class="wnar-section-head wnar-questions-title"><h3>الأسئلة</h3><button type="button" class="wnar-secondary" data-add-question>＋ إضافة سؤال</button></div><div id="wnar-question-editors">'+questionEditor(0)+'</div><button type="submit" class="wnar-primary wnar-save-quiz">حفظ الاختبار</button></form></div>';
  }
  function bindPractice() {
    const root=app();
    root.onclick=async e=>{
      const b=e.target.closest('button');if(!b)return;
      if(b.hasAttribute('data-show-builder')){$('#wnar-builder',root).hidden=false;$('#wnar-builder',root).scrollIntoView({behavior:'smooth',block:'start'});return}
      if(b.hasAttribute('data-hide-builder')){$('#wnar-builder',root).hidden=true;return}
      if(b.hasAttribute('data-add-question')){const wrap=$('#wnar-question-editors',root);wrap.insertAdjacentHTML('beforeend',questionEditor($$('[data-question-row]',wrap).length));return}
      if(b.hasAttribute('data-remove-question')){const rows=$$('[data-question-row]',root);if(rows.length<=1){notify('يجب أن يحتوي الاختبار على سؤال واحد على الأقل.');return}b.closest('[data-question-row]').remove();$$('[data-question-row]',root).forEach((r,i)=>{const h=$('b',r);if(h)h.textContent='السؤال '+(i+1)});return}
      if(b.dataset.startQuiz){await startQuiz(b.dataset.startQuiz);return}
      if(b.dataset.deleteQuiz){if(!confirm('حذف الاختبار ومحاولاته؟'))return;const {error}=await client().from('study_quizzes').delete().eq('id',b.dataset.deleteQuiz);if(error){notify('تعذّر حذف الاختبار.');return}await loadPracticeData();renderPractice();notify('تم حذف الاختبار.');return}
      if(b.hasAttribute('data-submit-quiz')){await submitQuiz();return}
      if(b.hasAttribute('data-back-quizzes')){$('#wnar-quiz-area',root).innerHTML='';return}
    };
    const form=$('#wnar-quiz-form',root);
    if(form)form.onsubmit=async e=>{
      e.preventDefault();const title=String(new FormData(form).get('title')||'').trim(),subject=String(new FormData(form).get('subject')||'').trim();
      const rows=$$('[data-question-row]',form);
      if(!title||!subject||!rows.length){notify('أكمل عنوان الاختبار والمادة وأضف سؤالاً واحداً على الأقل.');return}
      const questions=[];
      for(let i=0;i<rows.length;i++){
        const row=rows[i],prompt=$('[data-question-prompt]',row).value.trim(),options=[0,1,2,3].map(n=>$('[data-option="'+n+'"]',row).value.trim()),correct=Number($('[data-correct]',row).value),explanation=$('[data-explanation]',row).value.trim();
        if(!prompt||options.some(x=>!x)){notify('أكمل نص السؤال وجميع الخيارات في السؤال '+(i+1)+'.');return}
        questions.push({prompt,options,correct_index:correct,explanation,order_index:i});
      }
      const source=String(new FormData(form).get('source_file_id')||'')||null;
      const save=$('.wnar-save-quiz',form);save.disabled=true;save.textContent='جارٍ الحفظ…';
      const created=await client().from('study_quizzes').insert({user_id:user().id,title,subject,source_file_id:source,question_count:questions.length}).select('id').single();
      if(created.error){save.disabled=false;save.textContent='حفظ الاختبار';notify('تعذّر إنشاء الاختبار. تأكد من تطبيق ترحيل قاعدة البيانات.');return}
      const payload=questions.map(q=>Object.assign(q,{quiz_id:created.data.id,user_id:user().id}));
      const inserted=await client().from('study_quiz_questions').insert(payload);
      if(inserted.error){await client().from('study_quizzes').delete().eq('id',created.data.id);save.disabled=false;save.textContent='حفظ الاختبار';notify('تعذّر حفظ أسئلة الاختبار، ولم نحتفظ باختبار ناقص.');return}
      await loadPracticeData();renderPractice();notify('تم إنشاء الاختبار بنجاح.');
    };
  }
  async function startQuiz(id) {
    const area=$('#wnar-quiz-area');if(!area)return;
    area.innerHTML='<div class="wnar-loading">جارٍ تجهيز الاختبار…</div>';
    const quiz=state.quizzes.find(q=>q.id===id);
    const {data,error}=await client().from('study_quiz_questions').select('*').eq('quiz_id',id).order('order_index');
    if(error||!data||!data.length){area.innerHTML='<div class="wnar-notice">تعذّر تحميل الأسئلة. تحقق من قاعدة البيانات ثم حاول مجدداً.</div>';return}
    state.activeQuiz=quiz;state.activeQuestions=data;
    area.innerHTML='<div class="wnar-quiz-run"><div class="wnar-section-head"><div><span class="wnar-eyebrow">اختبارك الآن</span><h2>'+esc(quiz.title)+'</h2></div><span class="wnar-task-count">'+data.length+' أسئلة</span></div><form id="wnar-taking-form">'+data.map((q,i)=>'<article class="wnar-take-question"><b>'+ (i+1)+'. '+esc(q.prompt)+'</b><div class="wnar-answer-options">'+q.options.map((op,n)=>'<label><input type="radio" name="answer-'+i+'" value="'+n+'"><span>'+String('أبجد'[n]||n+1)+'. '+esc(op)+'</span></label>').join('')+'</div></article>').join('')+'<button type="button" class="wnar-primary" data-submit-quiz>إنهاء الاختبار وتصحيح الإجابات</button><button type="button" class="wnar-secondary" data-back-quizzes>إلغاء والعودة</button></form></div>';
    area.scrollIntoView({behavior:'smooth',block:'start'});
  }
  async function submitQuiz() {
    const questions=state.activeQuestions,quiz=state.activeQuiz,root=app();
    if(!questions.length||!quiz)return;
    const answers=questions.map((q,i)=>{
      const selected=$('input[name="answer-'+i+'"]:checked',$('#wnar-quiz-area'));
      return selected ? Number(selected.value) : -1;
    });
    if(answers.some(n=>n<0)){notify('أجب عن جميع الأسئلة قبل التصحيح.');return}
    const score=answers.reduce((n,a,i)=>n+(a===Number(questions[i].correct_index)?1:0),0);
    const payload={user_id:user().id,quiz_id:quiz.id,score,total:questions.length,answers};
    const saved=await client().from('study_quiz_attempts').insert(payload);
    if(saved.error)notify('تم التصحيح، لكن تعذّر حفظ المحاولة في سجل النتائج.');
    const rows=questions.map((q,i)=>{
      const ok=answers[i]===Number(q.correct_index);
      return '<article class="wnar-result-question '+(ok?'is-correct':'is-wrong')+'"><b>'+(ok?'✓ ':'✕ ')+(i+1)+'. '+esc(q.prompt)+'</b><p>إجابتك: '+esc(q.options[answers[i]])+'</p><p>الإجابة الصحيحة: <strong>'+esc(q.options[Number(q.correct_index)])+'</strong></p>'+(q.explanation?'<small>'+esc(q.explanation)+'</small>':'')+'</article>';
    }).join('');
    $('#wnar-quiz-area',root).innerHTML='<div class="wnar-quiz-run wnar-result"><span class="wnar-eyebrow">نتيجة المحاولة</span><h2>أكملت الاختبار</h2><div class="wnar-score">'+score+'<small> / '+questions.length+'</small></div><p>نسبتك '+percent(score,questions.length)+'% — راجع الإجابات وتعلّم من الأخطاء.</p><div class="wnar-result-list">'+rows+'</div><button class="wnar-primary" data-back-quizzes>العودة إلى اختباراتي</button></div>';
    state.activeQuiz=null;state.activeQuestions=[];await loadPracticeData();
  }
  async function mountPractice() {
    if(!loginGate())return;
    const root=app();if(root)root.innerHTML='<div class="wnar-loading">جارٍ تحميل مركز الاختبارات…</div>';
    const error=await loadPracticeData();
    if(error){root.innerHTML='<div class="wnar-practice"><div class="wnar-notice">مركز الاختبارات يحتاج إلى تطبيق ترحيل قاعدة البيانات الجديد من <b>supabase/migrations</b> في Supabase SQL Editor.</div><a class="wnar-primary" href="#dashboard">العودة إلى لوحة الطالب</a></div>';return}
    renderPractice();
  }
  window.WNARDashboard = { mountDashboard, mountPractice };
  window.addEventListener('wnar:auth-changed',()=>{
    if(location.hash==='#dashboard')mountDashboard();
    if(location.hash==='#practice')mountPractice();
  });
  document.addEventListener('visibilitychange',()=>{if(focus.running){focus.remainingMs=Math.max(0,focus.endsAt-Date.now());focusStore();}});
})();