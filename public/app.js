/* ═══════════════════════════════════════════
   InterviewAI – Frontend Logic
═══════════════════════════════════════════ */

// ── State ─────────────────────────────────
let token = localStorage.getItem('token') || '';
let userEmail = localStorage.getItem('userEmail') || '';
let currentInterviewId = '';
let currentQuestionId = 0;
let questionStartTime = 0;
let timerInterval = null;
let mediaRecorder = null;
let audioChunks = [];
let isRecording = false;
let recordedBlob = null;
let ttsUtterance = null;
let currentQ = 1;
let totalQ = 12;
let speechSynthReady = false;

// ── DOM refs ──────────────────────────────
const $ = id => document.getElementById(id);
const escapeHTML = str => !str ? '' : str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
const authSection    = $('auth-section');
const dashboard      = $('dashboard');
const interviewPage  = $('interview');
const loadingSection = $('loading-section');
const reviewLoading  = $('review-loading');
const reviewPage     = $('review');

// ── Toast ─────────────────────────────────
function toast(msg, type = 'info', ms = 4000) {
  const el = $('toast');
  el.textContent = msg;
  el.className = `toast ${type} show`;
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), ms);
}

// ── Show page ─────────────────────────────
function showPage(page) {
  [authSection, dashboard, interviewPage, loadingSection, reviewLoading, reviewPage]
    .forEach(p => p.classList.add('hidden'));
  page.classList.remove('hidden');
}

// ── API helper ─────────────────────────────
async function api(method, path, body, isForm = false) {
  const headers = { 'Authorization': `Bearer ${token}` };
  if (!isForm && body) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, {
    method,
    headers,
    body: isForm ? body : (body ? JSON.stringify(body) : undefined)
  });

  // Handle non-JSON responses gracefully
  let data;
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await res.json();
  } else {
    const text = await res.text();
    data = { error: text || `HTTP ${res.status}` };
  }

  // Auto-logout on auth errors
  if (res.status === 401 || res.status === 403) {
    const msg = data.error || 'Session expired. Please login again.';
    // Only auto-logout if we're not on auth page already
    if (token) {
      logout();
      toast(msg, 'error');
    }
    throw new Error(msg);
  }

  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ── Speech Synthesis (TTS) ────────────────
function initSpeech() {
  if (!('speechSynthesis' in window)) return;
  // Pre-load voices (Safari needs this)
  window.speechSynthesis.getVoices();
  window.speechSynthesis.onvoiceschanged = () => { speechSynthReady = true; };
  setTimeout(() => { speechSynthReady = true; }, 1500);
}

function speakQuestion(text) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 0.92;
  utterance.pitch = 1.05;
  utterance.volume = 1;

  const voices = window.speechSynthesis.getVoices();
  // Prefer a natural female English voice
  const preferred = voices.find(v =>
    v.lang.startsWith('en') && /female|woman|zira|susan|samantha|karen/i.test(v.name)
  ) || voices.find(v => v.lang === 'en-US') || voices.find(v => v.lang.startsWith('en'));
  if (preferred) utterance.voice = preferred;

  const badge = $('speaking-badge');
  badge.textContent = '● Speaking…';
  badge.className = 'hr-badge';
  utterance.onend = () => {
    badge.textContent = '● Listening for your answer';
    badge.className = 'hr-badge idle';
  };
  ttsUtterance = utterance;
  window.speechSynthesis.speak(utterance);
}

// ── Timer ─────────────────────────────────
function startTimer() {
  questionStartTime = Date.now();
  clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    const secs = Math.floor((Date.now() - questionStartTime) / 1000);
    $('timer-display').textContent = secs + 's';
  }, 1000);
}
function stopTimer() {
  clearInterval(timerInterval);
  return Math.floor((Date.now() - questionStartTime) / 1000);
}

// ══════════════════════════════════════════
//  AUTH
// ══════════════════════════════════════════
$('login-tab').addEventListener('click', () => {
  $('login-tab').classList.add('active');
  $('register-tab').classList.remove('active');
  $('login-form').classList.remove('hidden');
  $('register-form').classList.add('hidden');
});
$('register-tab').addEventListener('click', () => {
  $('register-tab').classList.add('active');
  $('login-tab').classList.remove('active');
  $('register-form').classList.remove('hidden');
  $('login-form').classList.add('hidden');
});

async function handleAuth(form, endpoint, btnId) {
  const btn = $(btnId);
  const emailField = form.querySelector('[type=email]');
  const pwField = form.querySelector('[type=password]');
  const email = emailField.value.trim();
  const password = pwField.value;

  btn.disabled = true;
  btn.querySelector('.btn-text').classList.add('hidden');
  btn.querySelector('.btn-spinner').classList.remove('hidden');

  try {
    const data = await api('POST', endpoint, { email, password });
    token = data.token;
    userEmail = data.email || email;
    localStorage.setItem('token', token);
    localStorage.setItem('userEmail', userEmail);
    initDashboard();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.querySelector('.btn-text').classList.remove('hidden');
    btn.querySelector('.btn-spinner').classList.add('hidden');
  }
}

$('login-form').addEventListener('submit', e => { e.preventDefault(); handleAuth($('login-form'), '/api/login', 'login-btn'); });
$('register-form').addEventListener('submit', e => { e.preventDefault(); handleAuth($('register-form'), '/api/register', 'register-btn'); });

function logout() {
  token = '';
  userEmail = '';
  localStorage.removeItem('token');
  localStorage.removeItem('userEmail');
  window.speechSynthesis && window.speechSynthesis.cancel();
  showPage(authSection);
}
$('logout-btn').addEventListener('click', logout);
$('logout-btn-review').addEventListener('click', logout);

// ══════════════════════════════════════════
//  DASHBOARD
// ══════════════════════════════════════════
async function initDashboard() {
  showPage(dashboard);
  $('nav-email').textContent = userEmail;

  // Load past sessions
  try {
    const sessions = await api('GET', '/api/my-interviews');
    if (sessions && sessions.length > 0) {
      $('past-section').classList.remove('hidden');
      $('past-list').innerHTML = sessions.map(s => {
        const d = new Date(s.created_at);
        const dateStr = d.toLocaleDateString('en-IN', { day:'numeric', month:'short', year:'numeric' });
        const isComplete = s.answered_q >= s.total_q;
        return `<div class="past-item">
          <div class="past-item-left">
            <div class="past-role">${s.job_role}</div>
            <div class="past-meta">${dateStr} · ${s.answered_q}/${s.total_q} questions answered</div>
          </div>
          <span class="past-badge ${isComplete ? 'complete' : 'partial'}">${isComplete ? '✓ Done' : 'Partial'}</span>
        </div>`;
      }).join('');
    }
  } catch(e) { /* non-critical */ }
}

// ── Dashboard Tab Switching ────────────────
$('tab-interview').addEventListener('click', () => {
  $('tab-interview').classList.add('active');
  $('tab-ats').classList.remove('active');
  $('panel-interview').classList.remove('hidden');
  $('panel-ats').classList.add('hidden');
});
$('tab-ats').addEventListener('click', () => {
  $('tab-ats').classList.add('active');
  $('tab-interview').classList.remove('active');
  $('panel-ats').classList.remove('hidden');
  $('panel-interview').classList.add('hidden');
});

// ── ATS File Drop UX ──────────────────────
const atsFileDrop  = $('ats-file-drop');
const atsFileInput = $('ats-resume-input');

atsFileDrop.addEventListener('dragover', e => { e.preventDefault(); atsFileDrop.classList.add('drag-over'); });
atsFileDrop.addEventListener('dragleave', () => atsFileDrop.classList.remove('drag-over'));
atsFileDrop.addEventListener('drop', e => {
  e.preventDefault();
  atsFileDrop.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file && file.type === 'application/pdf') {
    const dt = new DataTransfer();
    dt.items.add(file);
    atsFileInput.files = dt.files;
    $('ats-file-drop-content').innerHTML = `<div class="file-icon">✅</div><p style="color:#10b981;font-weight:600">${escapeHTML(file.name)}</p><p class="file-hint">${(file.size/1024).toFixed(0)} KB</p>`;
  } else {
    toast('Please upload a PDF file.', 'error');
  }
});
atsFileInput.addEventListener('change', () => {
  const file = atsFileInput.files[0];
  if (file) {
    $('ats-file-drop-content').innerHTML = `<div class="file-icon">✅</div><p style="color:#10b981;font-weight:600">${escapeHTML(file.name)}</p><p class="file-hint">${(file.size/1024).toFixed(0)} KB</p>`;
  }
});

// ── ATS Form Submit ───────────────────────
$('ats-form').addEventListener('submit', async e => {
  e.preventDefault();
  const file    = atsFileInput.files[0];
  const jobRole = $('ats-role-input').value.trim();

  if (!file)    return toast('Please upload your resume PDF.', 'error');
  if (!jobRole) return toast('Please enter the target job role.', 'error');

  const btn = $('ats-check-btn');
  btn.disabled = true;
  btn.querySelector('.btn-text').classList.add('hidden');
  btn.querySelector('.btn-spinner').classList.remove('hidden');

  // Hide previous results
  $('ats-results').classList.add('hidden');

  try {
    const formData = new FormData();
    formData.append('resume', file);
    formData.append('jobRole', jobRole);
    const data = await api('POST', '/api/ats-check', formData, true);
    renderATSResults(data, jobRole);
  } catch (err) {
    toast('ATS analysis failed: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.querySelector('.btn-text').classList.remove('hidden');
    btn.querySelector('.btn-spinner').classList.add('hidden');
  }
});

// ── ATS Results Renderer ──────────────────
function renderATSResults(data, jobRole) {
  const score = Math.max(0, Math.min(100, data.overallScore || 0));

  // Animate ring (circumference = 2π×52 ≈ 327)
  const ringFill   = $('ats-ring-fill');
  const dashOffset = 327 - (327 * score / 100);
  // Reset first so transition fires
  ringFill.style.strokeDashoffset = '327';
  setTimeout(() => { ringFill.style.strokeDashoffset = dashOffset; }, 50);

  // Animate score counter
  const numEl = $('ats-score-num');
  numEl.textContent = '0';
  let current = 0;
  const step = Math.ceil(score / 40);
  const counter = setInterval(() => {
    current = Math.min(current + step, score);
    numEl.textContent = current;
    if (current >= score) clearInterval(counter);
  }, 30);

  // Grade + colour class
  const gradeEl = $('ats-grade');
  const gradeMap = { Excellent: 'excellent', Good: 'good', Average: 'average', Poor: 'poor' };
  gradeEl.className = 'ats-grade ' + (gradeMap[data.grade] || '');
  gradeEl.textContent = data.grade + (score >= 80 ? ' 🎉' : score >= 65 ? ' 👍' : score >= 45 ? ' ⚠️' : ' 🔴');

  $('ats-summary').textContent = data.summary || '';

  // Categories
  const catEl = $('ats-categories');
  catEl.innerHTML = (data.categories || []).map(cat => {
    const s = Math.max(0, Math.min(100, cat.score || 0));
    const cls = s >= 75 ? 'high' : s >= 55 ? 'medium' : s >= 35 ? 'low' : 'poor';
    return `<div class="ats-cat-row">
      <div class="ats-cat-header">
        <span class="ats-cat-name">${escapeHTML(cat.name)}</span>
        <span class="ats-cat-score">${s}%</span>
      </div>
      <div class="ats-bar-bg"><div class="ats-bar-fill ${cls}" style="width:0%" data-target="${s}"></div></div>
      <div style="font-size:12px;color:var(--text3);margin-top:2px">${escapeHTML(cat.note || '')}</div>
    </div>`;
  }).join('');

  // Animate bars after paint
  setTimeout(() => {
    catEl.querySelectorAll('.ats-bar-fill').forEach(bar => {
      bar.style.width = bar.dataset.target + '%';
    });
  }, 100);

  // Keywords
  const mEl = $('ats-keywords-matched');
  const xEl = $('ats-keywords-missing');
  mEl.innerHTML = (data.matchedKeywords || []).map(k =>
    `<span class="ats-tag matched">${escapeHTML(k)}</span>`).join('') || '<span style="color:var(--text3);font-size:13px">None detected</span>';
  xEl.innerHTML = (data.missingKeywords || []).map(k =>
    `<span class="ats-tag missing">${escapeHTML(k)}</span>`).join('') || '<span style="color:var(--text3);font-size:13px">Great — none missing!</span>';

  // Tips
  $('ats-tips').innerHTML = (data.tips || []).map((tip, i) =>
    `<div class="ats-tip" style="animation-delay:${i * 0.08}s">
       <div class="ats-tip-num">${i + 1}</div>
       <div class="ats-tip-text">${tip}</div>
     </div>`
  ).join('');

  $('ats-results').classList.remove('hidden');
  // Scroll results into view
  $('ats-results').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ── ATS Re-check button ───────────────────
$('ats-recheck-btn').addEventListener('click', () => {
  $('ats-results').classList.add('hidden');
  $('ats-resume-input').value = '';
  $('ats-role-input').value = '';
  $('ats-file-drop-content').innerHTML = `<div class="file-icon">📄</div><p>Drag &amp; drop your PDF here, or <span class="link-text">click to browse</span></p><p class="file-hint">Max 10 MB · PDF only</p>`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

// File drop UX
const fileDrop = $('file-drop');
const resumeInput = $('resume-input');

fileDrop.addEventListener('dragover', e => { e.preventDefault(); fileDrop.classList.add('drag-over'); });
fileDrop.addEventListener('dragleave', () => fileDrop.classList.remove('drag-over'));
fileDrop.addEventListener('drop', e => {
  e.preventDefault();
  fileDrop.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file && file.type === 'application/pdf') {
    // Assign to input
    const dt = new DataTransfer();
    dt.items.add(file);
    resumeInput.files = dt.files;
    $('file-drop-content').innerHTML = `<div class="file-icon">✅</div><p style="color:#10b981;font-weight:600">${file.name}</p><p class="file-hint">${(file.size/1024).toFixed(0)} KB</p>`;
  } else {
    toast('Please upload a PDF file.', 'error');
  }
});

resumeInput.addEventListener('change', () => {
  const file = resumeInput.files[0];
  if (file) {
    $('file-drop-content').innerHTML = `<div class="file-icon">✅</div><p style="color:#10b981;font-weight:600">${file.name}</p><p class="file-hint">${(file.size/1024).toFixed(0)} KB</p>`;
  }
});

// ── Start Interview ───────────────────────
$('resume-form').addEventListener('submit', async e => {
  e.preventDefault();
  const file = resumeInput.files[0];
  const jobRole = $('role-input').value.trim();
  if (!jobRole) return toast('Please select a job role.', 'error');

  const startBtn = $('start-btn');
  startBtn.disabled = true;
  startBtn.querySelector('.btn-text').classList.add('hidden');
  startBtn.querySelector('.btn-spinner').classList.remove('hidden');

  showPage(loadingSection);

  // Animate loading steps
  const step1 = $('step1'), step2 = $('step2'), step3 = $('step3');
  step1.className = 'loading-step active';
  step2.className = 'loading-step';
  step3.className = 'loading-step';

  try {
    let resumeId = null;

    if (file) {
      $('loading-title').textContent = 'Reading your resume…';
      const formData = new FormData();
      formData.append('resume', file);
      const uploadData = await api('POST', '/api/upload-resume', formData, true);
      resumeId = uploadData.resumeId;
    }

    step1.className = 'loading-step done';
    step2.className = 'loading-step active';
    $('loading-title').textContent = 'Generating your questions…';

    const startData = await api('POST', '/api/start-interview', { resumeId, jobRole });
    currentInterviewId = startData.interviewId;
    totalQ = startData.totalQuestions || 12;

    step2.className = 'loading-step done';
    step3.className = 'loading-step active';
    $('loading-title').textContent = 'Setting up your interview…';

    await new Promise(r => setTimeout(r, 600));
    step3.className = 'loading-step done';

    startInterviewSession();
  } catch (err) {
    toast('Failed to start interview: ' + err.message, 'error');
    showPage(dashboard);
  } finally {
    startBtn.disabled = false;
    startBtn.querySelector('.btn-text').classList.remove('hidden');
    startBtn.querySelector('.btn-spinner').classList.add('hidden');
  }
});

// ══════════════════════════════════════════
//  INTERVIEW SESSION
// ══════════════════════════════════════════
function startInterviewSession() {
  currentQ = 1;
  // Reset recording state
  audioChunks = [];
  recordedBlob = null;
  isRecording = false;
  showPage(interviewPage);
  loadNextQuestion();
}

async function loadNextQuestion() {
  // Reset UI for next question
  $('answer-text').value = '';
  $('record-status').textContent = '';
  $('record-status').className = 'record-status';
  $('playback-audio').classList.add('hidden');
  $('record-btn').textContent = '🎙 Record Answer';
  $('record-btn').className = 'btn-record';
  $('submit-answer-btn').disabled = false;
  $('submit-answer-btn').textContent = 'Submit Answer →';
  audioChunks = [];
  recordedBlob = null;
  isRecording = false;
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch(e) {}
  }

  try {
    const data = await api('GET', `/api/interview/${currentInterviewId}/next-question`);

    if (data.done) {
      showReview();
      return;
    }

    currentQuestionId = data.questionId;
    currentQ = data.questionNumber || currentQ;
    totalQ = data.totalQuestions || totalQ;

    // Update progress — show 100% on last question
    const pct = Math.min(100, (currentQ / totalQ) * 100);
    $('progress-bar').style.width = pct + '%';
    $('progress-label').textContent = `Question ${currentQ} of ${totalQ}`;

    // Show question with typing effect
    const questionEl = $('question-text');
    questionEl.textContent = '';
    const text = data.text;
    let i = 0;
    const typeInterval = setInterval(() => {
      questionEl.textContent += text[i];
      i++;
      if (i >= text.length) {
        clearInterval(typeInterval);
        // Speak after fully typed
        speakQuestion(text);
      }
    }, 18);

    startTimer();

  } catch (err) {
    toast('Error loading question: ' + err.message, 'error');
  }
}

// Replay TTS
$('replay-btn').addEventListener('click', () => {
  const text = $('question-text').textContent;
  if (text) speakQuestion(text);
});

// ── Recording ─────────────────────────────
$('record-btn').addEventListener('click', async () => {
  if (!isRecording) {
    // Start recording
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
      mediaRecorder = new MediaRecorder(stream, { mimeType });
      audioChunks = [];

      mediaRecorder.ondataavailable = e => { if (e.data.size > 0) audioChunks.push(e.data); };
      mediaRecorder.onstop = () => {
        recordedBlob = new Blob(audioChunks, { type: mimeType });
        const url = URL.createObjectURL(recordedBlob);
        const audio = $('playback-audio');
        audio.src = url;
        audio.classList.remove('hidden');
        $('record-status').textContent = '✅ Recording saved — review it above or type your answer below.';
        $('record-status').className = 'record-status done';
        // Stop all tracks to release mic
        stream.getTracks().forEach(t => t.stop());
      };

      mediaRecorder.start(250); // chunk every 250ms
      isRecording = true;
      $('record-btn').textContent = '⏹ Stop Recording';
      $('record-btn').className = 'btn-record recording';
      $('record-status').textContent = '🔴 Listening… speak your answer clearly.';
      $('record-status').className = 'record-status active';
      $('playback-audio').classList.add('hidden');
    } catch(err) {
      toast('Microphone access denied. Please allow microphone access in your browser.', 'error');
    }
  } else {
    // Stop recording
    mediaRecorder.stop();
    isRecording = false;
    $('record-btn').textContent = '🔁 Re-record';
    $('record-btn').className = 'btn-record';
  }
});

// ── Skip ──────────────────────────────────
$('skip-btn').addEventListener('click', async () => {
  if (!confirm('Skip this question? It will be marked as unanswered.')) return;
  // Stop any active recording before skipping
  if (isRecording && mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch(e) {}
    isRecording = false;
  }
  const responseTime = stopTimer();
  try {
    await api('POST', `/api/question/${currentQuestionId}/answer`, {
      answerText: '[Skipped]',
      responseTime
    });
    currentQ++;
    loadNextQuestion();
  } catch(err) {
    toast('Could not skip: ' + err.message, 'error');
  }
});

// ── Submit Answer ─────────────────────────
$('submit-answer-btn').addEventListener('click', async () => {
  const answerText = $('answer-text').value.trim();

  if (!answerText && !recordedBlob) {
    toast('Please type your answer or record an audio response before submitting.', 'error');
    return;
  }

  const responseTime = stopTimer();
  const submitBtn = $('submit-answer-btn');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Submitting…';

  try {
    const formData = new FormData();
    formData.append('answerText', answerText);
    formData.append('responseTime', responseTime);
    if (recordedBlob) {
      formData.append('audio', recordedBlob, 'answer.webm');
    }

    await api('POST', `/api/question/${currentQuestionId}/answer`, formData, true);

    currentQ++;
    loadNextQuestion();
  } catch (err) {
    toast('Failed to submit: ' + err.message, 'error');
    submitBtn.disabled = false;
    submitBtn.textContent = 'Submit Answer →';
  }
});

// ══════════════════════════════════════════
//  REVIEW
// ══════════════════════════════════════════
async function showReview() {
  stopTimer();
  window.speechSynthesis && window.speechSynthesis.cancel();
  showPage(reviewLoading);

  try {
    const data = await api('GET', `/api/interview/${currentInterviewId}/review`);
    $('review-feedback').innerHTML = data.feedback;
    $('review-meta').textContent = `${$('role-input').value.trim()} · ${totalQ} questions`;
    showPage(reviewPage);
  } catch (err) {
    toast('Error generating review: ' + err.message, 'error');
    // Still show review page with error message
    $('review-feedback').innerHTML = `<p style="color:#ef4444">Could not load review: ${err.message}</p>`;
    showPage(reviewPage);
  }
}

$('restart-btn').addEventListener('click', () => initDashboard());

// ══════════════════════════════════════════
//  INIT
// ══════════════════════════════════════════
initSpeech();

if (token) {
  initDashboard();
} else {
  showPage(authSection);
}
