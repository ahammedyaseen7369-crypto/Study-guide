/* Study Tutor AI — frontend controller
   Modes: setup, learn, quiz, test, flashcards, doubt, progress
*/
const $ = (sel, root=document) => root.querySelector(sel);
const el = (tag, cls, html) => { const e = document.createElement(tag); if(cls) e.className = cls; if(html!==undefined) e.innerHTML = html; return e; };
const escapeHtml = (s) => (s||'').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));

const state = {
  mode: 'setup',            // setup | learn | quiz | test | flashcards | doubt | progress
  chapters: [],
  activeChapterId: null,
  activeConceptIdx: 0,
  quiz: { questions: [], idx: 0, selected: null, answered: false, score: 0, conceptId: null },
  test: { questions: [], idx: 0, selected: null, answered: false, score: 0, log: [] },
  flash: { cards: [], idx: 0, flipped: false },
  chat: { log: [] },
  uploadFiles: [],
  loading: false,
  loadingLabel: '',
  voice: { active: false, chapterId: null, recording: false, mediaRecorder: null, chunks: [] },
  session: { startedAt: null, chapterId: null, questionsAnswered: 0, questionsCorrect: 0, doubtsAsked: 0 },
};

function activeChapter(){ return state.chapters.find(c => c.id === state.activeChapterId); }
function activeConcept(){ const ch = activeChapter(); return ch ? ch.concepts[state.activeConceptIdx] : null; }

function toast(msg, isError=false){
  const t = el('div', 'toast' + (isError?' error':''), escapeHtml(msg));
  $('#toast-root').appendChild(t);
  setTimeout(()=>t.remove(), 4000);
}

async function api(path, opts={}){
  const res = await fetch(path, opts);
  const data = await res.json().catch(()=>({}));
  if (!res.ok){ throw new Error(data.error || 'Request failed'); }
  return data;
}

/* ============ INITIAL LOAD ============ */
async function loadChapters(){
  try{
    state.chapters = await api('/api/chapters');
    if (state.chapters.length && !state.activeChapterId){
      await selectChapter(state.chapters[0].id);
    } else if (!state.chapters.length){
      state.mode = 'setup'; render();
    }
  } catch(e){ toast(e.message, true); }
}

async function selectChapter(id){
  try{
    const ch = await api('/api/chapters/'+id);
    // merge into state.chapters cache
    const idx = state.chapters.findIndex(c=>c.id===id);
    if (idx>=0) state.chapters[idx] = {...state.chapters[idx], ...ch}; else state.chapters.push(ch);
    state.activeChapterId = id;
    state.activeConceptIdx = 0;
    state.mode = 'learn';
    if (state.session.chapterId !== id){
      state.session = { startedAt: Date.now()/1000, chapterId: id, questionsAnswered:0, questionsCorrect:0, doubtsAsked:0 };
    }
    render();
  } catch(e){ toast(e.message, true); }
}

/* ============ RENDER: RAIL ============ */
function renderRail(){
  const list = $('#concept-list');
  list.innerHTML = '';
  const ch = activeChapter();
  if (!ch){
    list.innerHTML = '<div style="padding:14px 10px;font-size:12.5px;color:var(--dim-2);">No chapter selected. Create one to get started.</div>';
    return;
  }
  list.appendChild(el('div','rail-section-label', escapeHtml(ch.subject || 'Chapter')));
  const chHeader = el('div','chapter-card');
  chHeader.innerHTML = `<div class="ct-title">${escapeHtml(ch.title)}</div><div class="ct-meta">${ch.concepts.length} concepts</div>`;
  chHeader.onclick = () => { state.mode='progress'; render(); };
  list.appendChild(chHeader);

  list.appendChild(el('div','rail-section-label','Concepts'));
  ch.concepts.forEach((c,i)=>{
    const item = el('div','concept-item' + (i===state.activeConceptIdx && state.mode!=='progress' ? ' active':''));
    const top = el('div','concept-item-top');
    top.appendChild(el('div','concept-num', String(i+1).padStart(2,'0')));
    top.appendChild(el('div','concept-name', escapeHtml(c.name)));
    item.appendChild(top);
    const track = el('div','mastery-track');
    const fill = el('div','mastery-fill'); fill.style.width = c.mastery+'%'; fill.style.background = masteryColor(c.mastery);
    track.appendChild(fill); item.appendChild(track);
    item.onclick = () => { state.activeConceptIdx=i; state.mode='learn'; render(); };
    list.appendChild(item);
  });

  const footer = $('#rail-footer');
  footer.innerHTML = '';
  const voiceBtn = el('button','primary-btn','🎙 Voice mode');
  voiceBtn.style.width='100%'; voiceBtn.style.marginBottom='8px';
  voiceBtn.onclick = openVoiceMode;
  footer.appendChild(voiceBtn);
  const doubtBtn = el('button','ghost-btn','Ask a doubt');
  doubtBtn.style.width='100%';
  doubtBtn.onclick = () => { state.mode='doubt'; render(); };
  footer.appendChild(doubtBtn);
}

function masteryColor(m){
  if (m >= 75) return 'var(--moss)';
  if (m >= 40) return 'var(--amber)';
  return 'var(--clay)';
}

/* ============ RENDER: TOPBAR ============ */
function renderTopbar(){
  const ch = activeChapter();
  $('#chapter-title-bar').textContent = ch ? ch.title : 'Study Tutor';
  const tabs = $('#mode-tabs');
  tabs.innerHTML = '';
  if (!ch) return;
  const modes = [
    ['learn','Learn'], ['quiz','Practice'], ['test','Full test'],
    ['flashcards','Flashcards'], ['doubt','Doubts'], ['progress','Progress']
  ];
  modes.forEach(([m,label])=>{
    const btn = el('button','mode-tab'+(state.mode===m?' active':''), escapeHtml(label));
    btn.dataset.mode = m;
    tabs.appendChild(btn);
  });
  const endBtn = el('button','mode-tab end-session-btn','End session');
  endBtn.onclick = () => endSession();
  tabs.appendChild(endBtn);
}

/* ============ RENDER: CONTENT ROUTER ============ */
function renderContent(){
  renderTopbar();
  const inner = $('#inner');
  inner.innerHTML = '';
  if (state.loading){
    const row = el('div','loading-row');
    row.innerHTML = `<div class="spinner"></div><div>${escapeHtml(state.loadingLabel||'Working…')}</div>`;
    inner.appendChild(row);
    return;
  }
  switch(state.mode){
    case 'setup': renderSetup(inner); break;
    case 'learn': renderLearn(inner); break;
    case 'quiz': renderQuiz(inner); break;
    case 'test': renderTest(inner); break;
    case 'flashcards': renderFlashcards(inner); break;
    case 'doubt': renderDoubt(inner); break;
    case 'progress': renderProgress(inner); break;
  }
}

/* ============ SETUP ============ */
function renderSetup(inner){
  const card = el('div','setup-card');
  card.innerHTML = `<h1>New chapter</h1><div class="sub">Upload chapter photos, a PDF, or paste text. The tutor reads it, breaks it into concepts, and teaches them in order.</div>`;

  const fg1 = el('div','field-group'); fg1.innerHTML = `<label>Chapter title</label>`;
  const titleInput = el('input'); titleInput.type='text'; titleInput.placeholder='e.g. Newton\'s Laws of Motion'; titleInput.id='new-title';
  fg1.appendChild(titleInput); card.appendChild(fg1);

  const fg2 = el('div','field-group'); fg2.innerHTML = `<label>Subject</label>`;
  const subjInput = el('input'); subjInput.type='text'; subjInput.placeholder='e.g. Physics'; subjInput.id='new-subject';
  fg2.appendChild(subjInput); card.appendChild(fg2);

  const fg3 = el('div','field-group'); fg3.innerHTML = `<label>Upload images or PDF</label>`;
  const zone = el('div','upload-zone');
  zone.innerHTML = `<div class="icon">📎</div><div>Drop chapter photos or a PDF here, or click to choose</div><div class="hint">JPG, PNG, or PDF — handwritten notes are fine</div>`;
  const fileInput = el('input'); fileInput.type='file'; fileInput.multiple=true; fileInput.accept='.png,.jpg,.jpeg,.webp,.pdf'; fileInput.style.display='none';
  zone.appendChild(fileInput);
  zone.onclick = () => fileInput.click();
  zone.ondragover = (e)=>{e.preventDefault(); zone.classList.add('drag');};
  zone.ondragleave = ()=> zone.classList.remove('drag');
  zone.ondrop = (e)=>{ e.preventDefault(); zone.classList.remove('drag'); addFiles(e.dataTransfer.files); };
  fileInput.onchange = () => addFiles(fileInput.files);
  fg3.appendChild(zone);
  const chipRow = el('div','file-chip-row'); chipRow.id='file-chip-row';
  fg3.appendChild(chipRow);
  card.appendChild(fg3);
  renderFileChips();

  const fg4 = el('div','field-group'); fg4.innerHTML = `<label>Or paste text directly (optional)</label>`;
  const textArea = el('textarea'); textArea.placeholder='Paste chapter text here…'; textArea.id='new-text';
  fg4.appendChild(textArea); card.appendChild(fg4);

  const submitBtn = el('button','primary-btn','Create chapter →');
  submitBtn.onclick = submitNewChapter;
  card.appendChild(submitBtn);

  inner.appendChild(card);
}

function addFiles(fileList){
  Array.from(fileList).forEach(f => state.uploadFiles.push(f));
  renderFileChips();
}
function renderFileChips(){
  const row = $('#file-chip-row');
  if (!row) return;
  row.innerHTML = '';
  state.uploadFiles.forEach((f,i)=>{
    const chip = el('div','file-chip');
    chip.innerHTML = `<span>${escapeHtml(f.name)}</span>`;
    const rm = el('button',null,'✕');
    rm.onclick = () => { state.uploadFiles.splice(i,1); renderFileChips(); };
    chip.appendChild(rm);
    row.appendChild(chip);
  });
}

async function submitNewChapter(){
  const title = $('#new-title').value.trim();
  const subject = $('#new-subject').value.trim();
  const text = $('#new-text').value.trim();
  if (!title){ toast('Give the chapter a title', true); return; }
  if (!text && !state.uploadFiles.length){ toast('Upload files or paste text', true); return; }

  const fd = new FormData();
  fd.append('title', title);
  fd.append('subject', subject);
  fd.append('text', text);
  state.uploadFiles.forEach(f => fd.append('files', f));

  state.loading = true; state.loadingLabel = 'Reading your material and mapping out concepts…'; renderContent();
  try{
    const res = await api('/api/chapters/upload', { method:'POST', body: fd });
    state.uploadFiles = [];
    toast(`Chapter ready — ${res.concept_count} concepts mapped out`);
    await loadChapters();
    await selectChapter(res.chapter_id);
  } catch(e){
    toast(e.message, true);
    state.loading = false; renderContent();
  }
}

/* ============ LEARN ============ */
async function renderLearn(inner){
  const c = activeConcept();
  if (!c){ inner.innerHTML = '<div class="explain-block">No concepts yet.</div>'; return; }

  if (!c.explanation){
    await teachConcept(c);
    return;
  }
  const block = el('div','explain-block');
  block.innerHTML = mdToHtml(c.explanation);
  inner.appendChild(block);

  const actions = el('div','action-row');
  const quizBtn = el('button','primary-btn','Practice this →');
  quizBtn.onclick = () => { state.mode='quiz'; render(); startQuiz(); };
  actions.appendChild(quizBtn);
  const flashBtn = el('button','ghost-btn','Flashcards');
  flashBtn.onclick = () => { state.mode='flashcards'; render(); startFlashcards(); };
  actions.appendChild(flashBtn);
  const reteach = el('button','ghost-btn','Re-explain');
  reteach.onclick = () => teachConcept(c, true);
  actions.appendChild(reteach);
  const ch = activeChapter();
  if (state.activeConceptIdx < ch.concepts.length - 1){
    const nextBtn = el('button','ghost-btn','Next concept →');
    nextBtn.onclick = () => { state.activeConceptIdx++; state.mode='learn'; render(); };
    actions.appendChild(nextBtn);
  }
  inner.appendChild(actions);
}

async function teachConcept(concept, force=false){
  state.loading = true; state.loadingLabel = `Preparing the explanation for "${concept.name}"…`; renderContent();
  try{
    const res = await api('/api/teach', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({concept_id: concept.id}) });
    concept.explanation = res.explanation;
    const ch = activeChapter();
    const idx = ch.concepts.findIndex(x=>x.id===concept.id);
    if (idx>=0) ch.concepts[idx].explanation = res.explanation;
  } catch(e){ toast(e.message, true); }
  state.loading = false; renderContent();
}

/* very small markdown → html (headers, bold, code, lists) */
function mdToHtml(md){
  let html = escapeHtml(md);
  html = html.replace(/```([\s\S]*?)```/g, (m,code)=>`<pre><code>${code}</code></pre>`);
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/^### (.*)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.*)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.*)$/gm, '<h1>$1</h1>');
  html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/^\s*[-*] (.*)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>[\s\S]*?<\/li>)(?!\s*<li>)/g, '<ul>$1</ul>');
  html = html.split(/\n{2,}/).map(p => p.match(/^<(h\d|ul|pre)/) ? p : `<p>${p.replace(/\n/g,'<br>')}</p>`).join('\n');
  return html;
}

/* ============ QUIZ (single concept practice) ============ */
async function startQuiz(){
  const c = activeConcept();
  state.loading = true; state.loadingLabel = 'Writing quiz questions…'; renderContent();
  try{
    const res = await api('/api/quiz/generate', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({concept_id:c.id, n:5})});
    state.quiz = { questions: res.questions, idx:0, selected:null, answered:false, score:0, conceptId:c.id, chapterId: res.chapter_id };
  } catch(e){ toast(e.message, true); }
  state.loading = false; renderContent();
}

function renderQuiz(inner){
  const q = state.quiz;
  if (!q.questions.length){
    const p = el('div', null, '<p>No quiz loaded yet.</p>');
    const btn = el('button','primary-btn','Generate quiz'); btn.onclick = startQuiz;
    inner.appendChild(p); inner.appendChild(btn); return;
  }
  if (q.idx >= q.questions.length){ renderQuizResults(inner, q, 'quiz'); return; }
  const current = q.questions[q.idx];
  const card = el('div','question-card');
  card.appendChild(el('div','q-eyebrow', `Question ${q.idx+1} of ${q.questions.length}`));
  card.appendChild(el('div','q-text', escapeHtml(current.question)));

  if (current.type === 'mc'){
    current.options.forEach((opt,i)=>{
      const b = el('button','mc-option', escapeHtml(opt));
      if (q.answered){
        if (i===current.correct_index) b.classList.add('correct');
        else if (i===q.selected) b.classList.add('incorrect');
      } else if (i===q.selected) b.classList.add('selected');
      b.onclick = () => { if(!q.answered){ q.selected=i; renderContent(); } };
      card.appendChild(b);
    });
  } else {
    const ta = el('textarea'); ta.placeholder='Type your answer…'; ta.id='short-answer-input';
    ta.disabled = q.answered;
    ta.oninput = () => q.selected = ta.value;
    if (q.selected) ta.value = q.selected;
    card.appendChild(ta);
  }

  if (q.answered){
    const fb = el('div','feedback-box ' + (q.lastCorrect?'correct':'incorrect'));
    fb.textContent = (q.lastCorrect ? '✓ Correct — ' : '✗ Not quite — ') + (current.explanation || '');
    card.appendChild(fb);
  }
  inner.appendChild(card);

  const actions = el('div','action-row');
  if (!q.answered){
    const submitBtn = el('button','primary-btn','Submit answer');
    submitBtn.disabled = (current.type==='mc' ? q.selected===null : !q.selected);
    submitBtn.onclick = () => submitQuizAnswer(current, 'quiz');
    actions.appendChild(submitBtn);
  } else {
    const nextBtn = el('button','primary-btn', q.idx+1<q.questions.length?'Next question →':'See results →');
    nextBtn.onclick = () => { q.idx++; q.selected=null; q.answered=false; renderContent(); };
    actions.appendChild(nextBtn);
  }
  inner.appendChild(actions);
}

async function submitQuizAnswer(current, which){
  const store = which==='quiz' ? state.quiz : state.test;
  state.loading = true; state.loadingLabel='Checking your answer…'; renderContent();
  try{
    const body = {
      concept_id: current.concept_id || store.conceptId,
      chapter_id: current.chapter_id || store.chapterId || state.activeChapterId,
      question: current.question,
      type: current.type,
    };
    if (current.type==='mc'){ body.selected_index = store.selected; body.correct_index = current.correct_index; body.explanation = current.explanation; }
    else { body.model_answer = current.model_answer; body.student_answer = store.selected; }
    const res = await api('/api/quiz/submit', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body)});
    store.answered = true; store.lastCorrect = res.correct;
    current.explanation = current.explanation || res.feedback;
    if (which==='test') store.log.push({question: current.question, correct: res.correct, concept: current.concept_name});
    if (res.correct) store.score++;
    state.session.questionsAnswered++;
    if (res.correct) state.session.questionsCorrect++;
    await loadChapters(); // refresh mastery numbers in rail
  } catch(e){ toast(e.message, true); }
  state.loading = false; renderRail(); renderContent();
}

function renderQuizResults(inner, store, which){
  const pct = Math.round(100*store.score/store.questions.length);
  const card = el('div','results-card');
  card.innerHTML = `<div style="font-size:12px;text-transform:uppercase;letter-spacing:0.06em;color:rgba(20,24,31,0.5);margin-bottom:6px;">${which==='test'?'Full chapter test':'Practice results'}</div>
    <div class="score-big">${store.score}/${store.questions.length}</div>
    <div style="color:rgba(20,24,31,0.6);font-size:14px;">${pct}% correct</div>`;
  inner.appendChild(card);
  const actions = el('div','action-row');
  const retry = el('button','ghost-btn','Try again');
  retry.onclick = which==='test' ? startFullTest : startQuiz;
  actions.appendChild(retry);
  const cont = el('button','primary-btn','Continue learning →');
  cont.onclick = () => { state.mode='progress'; render(); };
  actions.appendChild(cont);
  inner.appendChild(actions);
}

/* ============ FULL CHAPTER TEST ============ */
async function startFullTest(){
  state.mode='test';
  state.loading = true; state.loadingLabel = 'Building a full chapter test…'; renderContent();
  try{
    const res = await api('/api/quiz/generate_full_test', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({chapter_id: state.activeChapterId})});
    state.test = { questions: res.questions, idx:0, selected:null, answered:false, score:0, log:[], chapterId: res.chapter_id };
  } catch(e){ toast(e.message, true); }
  state.loading = false; renderContent();
}

function renderTest(inner){
  const t = state.test;
  if (!t.questions.length){
    const p = el('div', null, '<p>Take a full test covering every concept in this chapter.</p>');
    const btn = el('button','primary-btn','Start full test'); btn.onclick = startFullTest;
    inner.appendChild(p); inner.appendChild(btn); return;
  }
  if (t.idx >= t.questions.length){ renderTestResults(inner); return; }
  const current = t.questions[t.idx];
  const card = el('div','question-card');
  card.appendChild(el('div','q-eyebrow', `Question ${t.idx+1} of ${t.questions.length} · ${escapeHtml(current.concept_name)}`));
  card.appendChild(el('div','q-text', escapeHtml(current.question)));

  if (current.type === 'mc'){
    current.options.forEach((opt,i)=>{
      const b = el('button','mc-option', escapeHtml(opt));
      if (t.answered){
        if (i===current.correct_index) b.classList.add('correct');
        else if (i===t.selected) b.classList.add('incorrect');
      } else if (i===t.selected) b.classList.add('selected');
      b.onclick = () => { if(!t.answered){ t.selected=i; renderContent(); } };
      card.appendChild(b);
    });
  } else {
    const ta = el('textarea'); ta.placeholder='Type your answer…';
    ta.disabled = t.answered;
    ta.oninput = () => t.selected = ta.value;
    if (t.selected) ta.value = t.selected;
    card.appendChild(ta);
  }
  if (t.answered){
    const fb = el('div','feedback-box ' + (t.lastCorrect?'correct':'incorrect'));
    fb.textContent = (t.lastCorrect ? '✓ Correct — ' : '✗ Not quite — ') + (current.explanation || '');
    card.appendChild(fb);
  }
  inner.appendChild(card);

  const actions = el('div','action-row');
  if (!t.answered){
    const submitBtn = el('button','primary-btn','Submit answer');
    submitBtn.disabled = (current.type==='mc' ? t.selected===null : !t.selected);
    submitBtn.onclick = () => submitQuizAnswer(current, 'test');
    actions.appendChild(submitBtn);
  } else {
    const nextBtn = el('button','primary-btn', t.idx+1<t.questions.length?'Next question →':'See results →');
    nextBtn.onclick = () => { t.idx++; t.selected=null; t.answered=false; renderContent(); };
    actions.appendChild(nextBtn);
  }
  inner.appendChild(actions);
}

function renderTestResults(inner){
  const t = state.test;
  const pct = Math.round(100*t.score/t.questions.length);
  const card = el('div','results-card');
  card.innerHTML = `<div style="font-size:12px;text-transform:uppercase;letter-spacing:0.06em;color:rgba(20,24,31,0.5);margin-bottom:6px;">Full chapter test</div>
    <div class="score-big">${t.score}/${t.questions.length}</div>
    <div style="color:rgba(20,24,31,0.6);font-size:14px;margin-bottom:20px;">${pct}% correct</div>`;
  const missed = {};
  t.log.filter(l=>!l.correct).forEach(l=>{ missed[l.concept] = (missed[l.concept]||0)+1; });
  if (Object.keys(missed).length){
    const w = el('div','', `<div style="font-weight:600;font-size:13px;margin-bottom:6px;">Areas to revisit:</div>`);
    Object.entries(missed).forEach(([name,n])=>{
      const item = el('div','weak-item'); item.innerHTML = `<span class="weak-dot"></span><span>${escapeHtml(name)} — ${n} missed</span>`; w.appendChild(item);
    });
    card.appendChild(w);
  } else {
    card.appendChild(el('div','', `<div style="color:var(--moss);font-size:14px;font-weight:600;">Excellent — clean sweep across the chapter.</div>`));
  }
  inner.appendChild(card);
  const actions = el('div','action-row');
  const retake = el('button','ghost-btn','Retake full test'); retake.onclick = startFullTest;
  actions.appendChild(retake);
  const prog = el('button','primary-btn','View progress →'); prog.onclick = () => { state.mode='progress'; render(); };
  actions.appendChild(prog);
  inner.appendChild(actions);
}

/* ============ FLASHCARDS ============ */
async function startFlashcards(){
  const c = activeConcept();
  state.loading = true; state.loadingLabel = 'Making flashcards…'; renderContent();
  try{
    const cards = await api('/api/flashcards/'+c.id);
    state.flash = { cards, idx:0, flipped:false };
  } catch(e){ toast(e.message, true); }
  state.loading = false; renderContent();
}

function renderFlashcards(inner){
  const f = state.flash;
  if (!f.cards.length){
    const p = el('div', null, '<p>No flashcards yet for this concept.</p>');
    const btn = el('button','primary-btn','Generate flashcards'); btn.onclick = startFlashcards;
    inner.appendChild(p); inner.appendChild(btn); return;
  }
  const wrap = el('div','flashcard-wrap');
  const card = f.cards[f.idx];
  const fc = el('div','flashcard' + (f.flipped?' flipped':''));
  fc.innerHTML = `<div class="flashcard-inner">
      <div class="flashcard-face front">${escapeHtml(card.front)}</div>
      <div class="flashcard-face back">${escapeHtml(card.back)}</div>
    </div>`;
  fc.onclick = () => { f.flipped = !f.flipped; renderContent(); };
  wrap.appendChild(fc);

  const nav = el('div','flashcard-nav');
  const prev = el('button','ghost-btn','← Prev');
  prev.disabled = f.idx===0;
  prev.onclick = () => { f.idx--; f.flipped=false; renderContent(); };
  nav.appendChild(prev);
  nav.appendChild(el('div','fc-counter', `${f.idx+1} / ${f.cards.length}`));
  const next = el('button','ghost-btn','Next →');
  next.disabled = f.idx===f.cards.length-1;
  next.onclick = () => { f.idx++; f.flipped=false; renderContent(); };
  nav.appendChild(next);
  wrap.appendChild(nav);
  inner.appendChild(wrap);
}

/* ============ DOUBTS (chat) ============ */
function renderDoubt(inner){
  inner.appendChild(el('div', null, `<p style="color:rgba(20,24,31,0.55);font-size:13.5px;margin-bottom:16px;">Ask anything about this chapter — or anything else. The tutor keeps context as you go.</p>`));
  const log = el('div','chat-log'); log.id='chat-log';
  state.chat.log.forEach(m => {
    const bubble = el('div','chat-msg '+m.role);
    bubble.innerHTML = m.role==='assistant' ? mdToHtml(m.content) : escapeHtml(m.content);
    log.appendChild(bubble);
  });
  inner.appendChild(log);

  const row = el('div','chat-input-row');
  const ta = el('textarea'); ta.id='doubt-input'; ta.placeholder='Type your question…';
  ta.onkeydown = (e) => { if(e.key==='Enter' && !e.shiftKey){ e.preventDefault(); sendDoubt(); } };
  row.appendChild(ta);
  const sendBtn = el('button','primary-btn','Ask');
  sendBtn.onclick = sendDoubt;
  row.appendChild(sendBtn);
  inner.appendChild(row);
  setTimeout(()=>{ log.scrollTop = log.scrollHeight; ta.focus(); }, 0);
}

async function sendDoubt(){
  const ta = $('#doubt-input');
  const q = ta.value.trim();
  if (!q) return;
  state.chat.log.push({role:'user', content:q});
  ta.value = '';
  renderContent();
  state.loading = true; state.loadingLabel = 'Thinking…';
  const log = $('#chat-log');
  try{
    const res = await api('/api/doubt', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({chapter_id: state.activeChapterId, question:q})});
    state.chat.log.push({role:'assistant', content: res.answer});
    state.session.doubtsAsked++;
  } catch(e){ toast(e.message, true); }
  state.loading = false;
  renderContent();
}

/* ============ PROGRESS ============ */
async function renderProgress(inner){
  const ch = activeChapter();
  inner.appendChild(el('div','explain-block', `<h2>${escapeHtml(ch.title)}</h2>`));
  let prog;
  try{ prog = await api('/api/progress/'+ch.id); } catch(e){ toast(e.message, true); return; }

  const cards = el('div','stat-cards');
  [[prog.avg_mastery+'%','Avg mastery'],[prog.total_attempts,'Questions done'],[prog.total_attempts?prog.accuracy+'%':'—','Accuracy']].forEach(([n,l])=>{
    const c = el('div','stat-card'); c.innerHTML = `<div class="num">${n}</div><div class="lbl">${l}</div>`; cards.appendChild(c);
  });
  inner.appendChild(cards);

  const testBtn = el('button','primary-btn','Take full chapter test');
  testBtn.style.marginBottom = '20px';
  testBtn.onclick = startFullTest;
  inner.appendChild(testBtn);

  ch.concepts.forEach((c,i)=>{
    const row = el('div','question-card'); row.style.padding = '16px 20px';
    row.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <div style="font-weight:600;font-family:'Fraunces',serif;font-size:15.5px;">${i+1}. ${escapeHtml(c.name)}</div>
        <div style="font-family:'IBM Plex Mono',monospace;font-size:13px;color:${masteryColor(c.mastery)};">${c.mastery}%</div>
      </div>
      <div class="mastery-track" style="margin-left:0;width:100%;height:5px;"><div class="mastery-fill" style="width:${c.mastery}%;background:${masteryColor(c.mastery)};"></div></div>
      <div style="font-size:12px;color:rgba(20,24,31,0.5);margin-top:8px;">${c.attempts} attempts · ${c.correct} correct</div>`;
    const btnRow = el('div'); btnRow.style.display='flex'; btnRow.style.gap='8px'; btnRow.style.marginTop='10px';
    const qb = el('button','ghost-btn', c.attempts ? 'Retake quiz' : 'Start quiz');
    qb.style.fontSize='12px'; qb.style.padding='6px 12px';
    qb.onclick = () => { state.activeConceptIdx=i; state.mode='quiz'; render(); startQuiz(); };
    btnRow.appendChild(qb);
    row.appendChild(btnRow);
    inner.appendChild(row);
  });
}

/* ============ LIBRARY MODAL ============ */
async function openLibraryModal(){
  const root = $('#modal-root');
  const overlay = el('div','modal-overlay');
  const box = el('div','modal-box');
  box.innerHTML = `<h3>My chapters</h3>`;
  const list = el('div','lib-list');
  if (!state.chapters.length){
    list.innerHTML = '<div style="font-size:13px;color:rgba(20,24,31,0.5);">No chapters yet.</div>';
  }
  state.chapters.forEach(c=>{
    const item = el('div','lib-list-item');
    const left = el('div'); left.style.cursor='pointer';
    left.innerHTML = `<div style="font-weight:600;">${escapeHtml(c.title)}</div><div style="font-size:11.5px;color:rgba(20,24,31,0.5);">${c.concept_count} concepts · ${c.avg_mastery}% mastery</div>`;
    left.onclick = () => { overlay.remove(); selectChapter(c.id); };
    const del = el('button',null,'delete');
    del.onclick = async (e) => {
      e.stopPropagation();
      if (confirm('Delete "'+c.title+'"?')){
        await api('/api/chapters/'+c.id, {method:'DELETE'});
        state.chapters = state.chapters.filter(x=>x.id!==c.id);
        if (state.activeChapterId===c.id){ state.activeChapterId = state.chapters[0]?.id || null; state.mode = state.activeChapterId ? 'learn' : 'setup'; }
        overlay.remove(); render();
      }
    };
    item.appendChild(left); item.appendChild(del);
    list.appendChild(item);
  });
  box.appendChild(list);

  try{
    const sessions = await api('/api/sessions');
    if (sessions.length){
      box.appendChild(el('div','rail-section-label', 'Recent sessions'));
      const sessList = el('div','lib-list');
      sessions.slice(0,5).forEach(s=>{
        const mins = Math.round(s.duration_seconds/60) || 1;
        const when = new Date(s.ended_at*1000).toLocaleDateString(undefined, {month:'short', day:'numeric'});
        const row = el('div','lib-list-item');
        row.innerHTML = `<div>
            <div style="font-weight:600;font-size:13px;">${escapeHtml(s.chapter_title)}</div>
            <div style="font-size:11px;color:rgba(20,24,31,0.5);">${when} · ${mins} min · ${s.questions_correct}/${s.questions_answered} correct · ${s.doubts_asked} doubts</div>
          </div>`;
        sessList.appendChild(row);
      });
      box.appendChild(sessList);
    }
  } catch(e){ /* sessions are non-critical, fail silently */ }

  const newBtn = el('button','primary-btn','+ New chapter');
  newBtn.style.width='100%'; newBtn.style.marginTop='16px';
  newBtn.onclick = () => { state.mode='setup'; overlay.remove(); render(); };
  box.appendChild(newBtn);
  const closeBtn = el('button','ghost-btn','Close');
  closeBtn.style.width='100%'; closeBtn.style.marginTop='8px';
  closeBtn.onclick = () => overlay.remove();
  box.appendChild(closeBtn);
  overlay.appendChild(box);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  root.appendChild(overlay);
}

async function endSession(){
  const ch = activeChapter();
  if (!ch || !state.session.startedAt){ state.mode='setup'; render(); return; }
  const payload = {
    chapter_id: ch.id,
    chapter_title: ch.title,
    started_at: state.session.startedAt,
    questions_answered: state.session.questionsAnswered,
    questions_correct: state.session.questionsCorrect,
    doubts_asked: state.session.doubtsAsked,
  };
  try{
    const res = await api('/api/session/end', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(payload)});
    const mins = Math.round(res.duration_seconds/60) || 1;
    toast(`Session saved — ${mins} min · ${res.questions_answered} questions (${res.questions_correct} correct) · ${res.doubts_asked} doubts asked`);
  } catch(e){ toast(e.message, true); }

  if (!$('#voice-overlay').classList.contains('hidden')) closeVoiceMode();
  state.session = { startedAt: null, chapterId: null, questionsAnswered:0, questionsCorrect:0, doubtsAsked:0 };
  state.activeChapterId = null;
  await loadChapters();
  openLibraryModal();
}

/* ============ VOICE MODE ============ */
async function openVoiceMode(){
  state.voice.chapterId = state.activeChapterId;
  $('#voice-overlay').classList.remove('hidden');
  $('#voice-status').textContent = 'Tap the orb to speak';
  $('#voice-transcript').textContent = '';
  $('#voice-orb').className = 'voice-orb';
}

function closeVoiceMode(){
  $('#voice-overlay').classList.add('hidden');
  if (state.voice.mediaRecorder && state.voice.recording){
    state.voice.mediaRecorder.stop();
  }
}

async function toggleVoiceRecording(){
  if (state.voice.recording){
    state.voice.mediaRecorder.stop();
    return;
  }
  try{
    const stream = await navigator.mediaDevices.getUserMedia({audio:true});
    const mr = new MediaRecorder(stream);
    state.voice.chunks = [];
    mr.ondataavailable = (e) => state.voice.chunks.push(e.data);
    mr.onstop = () => handleVoiceRecordingStop(stream);
    mr.start();
    state.voice.mediaRecorder = mr;
    state.voice.recording = true;
    $('#voice-orb').className = 'voice-orb listening';
    $('#voice-status').textContent = 'Listening… tap to stop';
  } catch(e){
    toast('Microphone access denied or unavailable', true);
  }
}

async function handleVoiceRecordingStop(stream){
  state.voice.recording = false;
  stream.getTracks().forEach(t=>t.stop());
  $('#voice-orb').className = 'voice-orb thinking';
  $('#voice-status').textContent = 'Thinking…';

  const blob = new Blob(state.voice.chunks, {type:'audio/webm'});
  const fd = new FormData();
  fd.append('audio', blob, 'voice.webm');
  if (state.voice.chapterId) fd.append('chapter_id', state.voice.chapterId);

  try{
    const res = await api('/api/voice/converse', {method:'POST', body:fd});
    $('#voice-transcript').innerHTML = `<strong>You:</strong> ${escapeHtml(res.question)}<br><br><strong>Tutor:</strong> ${escapeHtml(res.answer)}`;
    state.session.doubtsAsked++;
    $('#voice-orb').className = 'voice-orb speaking';
    $('#voice-status').textContent = 'Speaking…';
    const audio = new Audio(res.audio_url);
    audio.onended = () => {
      $('#voice-orb').className = 'voice-orb';
      $('#voice-status').textContent = 'Tap the orb to speak';
    };
    audio.play();
  } catch(e){
    toast(e.message, true);
    $('#voice-orb').className = 'voice-orb';
    $('#voice-status').textContent = 'Tap the orb to speak';
  }
}

/* ============ EVENTS ============ */
document.addEventListener('click', (e) => {
  if (e.target.classList.contains('mode-tab')){
    state.mode = e.target.dataset.mode;
    if (state.mode==='quiz' && (!state.quiz.questions.length || state.quiz.conceptId !== activeConcept()?.id)){ render(); startQuiz(); return; }
    if (state.mode==='flashcards' && !state.flash.cards.length){ render(); startFlashcards(); return; }
    render();
  }
});
$('#library-btn').onclick = openLibraryModal;
$('#new-chapter-btn').onclick = () => { state.mode='setup'; render(); };
$('#voice-orb').onclick = toggleVoiceRecording;
$('#voice-close').onclick = closeVoiceMode;
$('#voice-end-session').onclick = endSession;

function render(){ renderRail(); renderContent(); }

loadChapters();
