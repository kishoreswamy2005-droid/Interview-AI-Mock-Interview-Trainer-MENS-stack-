require('./loadEnv');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const pdfParse = require('pdf-parse');
const sqlite3 = require('sqlite3').verbose();
const { v4: uuidv4 } = require('uuid');
const openaiService = require('./openaiService');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// Ensure required directories exist
['data', 'uploads', 'public'].forEach(dir => {
  const p = path.join(__dirname, dir);
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
});

// SQLite DB
const db = new sqlite3.Database(path.join(__dirname, 'data', 'database.sqlite'));

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE, password TEXT)`);
  db.run(`CREATE TABLE IF NOT EXISTS resumes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, file_path TEXT, content TEXT, uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  db.run(`CREATE TABLE IF NOT EXISTS interviews (id TEXT PRIMARY KEY, user_id INTEGER, job_role TEXT, resume_id INTEGER, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, completed INTEGER DEFAULT 0)`);
  db.run(`CREATE TABLE IF NOT EXISTS questions (id INTEGER PRIMARY KEY AUTOINCREMENT, interview_id TEXT, q_text TEXT, order_index INTEGER)`);
  db.run(`CREATE TABLE IF NOT EXISTS answers (id INTEGER PRIMARY KEY AUTOINCREMENT, question_id INTEGER UNIQUE, answer_text TEXT, audio_path TEXT, response_time INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  db.run(`CREATE TABLE IF NOT EXISTS reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, interview_id TEXT UNIQUE, review_text TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
});

const upload = multer({
  dest: path.join(__dirname, 'uploads'),
  limits: { fileSize: 10 * 1024 * 1024 } // 10 MB limit
});

const JWT_SECRET = process.env.JWT_SECRET || 'mockinterview_jwt_secret_2024';

function authenticate(req, res, next) {
  const token = req.headers['authorization']?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(403).json({ error: 'Session expired, please login again' });
  }
}

// ── Auth ──────────────────────────────────────────────────────────
app.post('/api/register', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
  if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  const hash = bcrypt.hashSync(password, 10);
  db.run('INSERT INTO users (email, password) VALUES (?, ?)', [email.toLowerCase().trim(), hash], function(err) {
    if (err) return res.status(400).json({ error: 'Email already registered' });
    const token = jwt.sign({ id: this.lastID, email }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, email });
  });
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
  db.get('SELECT * FROM users WHERE email = ?', [email.toLowerCase().trim()], (err, user) => {
    if (err || !user || !bcrypt.compareSync(password, user.password)) {
      return res.status(400).json({ error: 'Invalid email or password' });
    }
    const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, email: user.email });
  });
});

// ── Job Roles ─────────────────────────────────────────────────────
const JOB_ROLES = [
  'Software Engineer', 'Frontend Developer', 'Backend Developer', 'Full Stack Developer',
  'Data Scientist', 'Machine Learning Engineer', 'DevOps Engineer', 'Cloud Architect',
  'Product Manager', 'Project Manager', 'Business Analyst',
  'UX Designer', 'UI Designer',
  'Cybersecurity Analyst', 'QA Engineer',
  'Data Analyst', 'Systems Architect', 'Mobile Developer'
];

app.get('/api/job-roles', authenticate, (req, res) => res.json(JOB_ROLES));

// ── Resume Upload ─────────────────────────────────────────────────
app.post('/api/upload-resume', authenticate, upload.single('resume'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const filePath = req.file.path;
  let text = '';
  try {
    const buffer = fs.readFileSync(filePath);
    const parsed = await pdfParse(buffer);
    text = parsed.text.replace(/\s+/g, ' ').trim();
  } catch (e) {
    console.warn('PDF parse error:', e.message);
    text = '';
  }
  db.run('INSERT INTO resumes (user_id, file_path, content) VALUES (?, ?, ?)',
    [req.user.id, filePath, text],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ resumeId: this.lastID, charCount: text.length });
    }
  );
});

// ── Start Interview (generates & stores all questions upfront) ─────
app.post('/api/start-interview', authenticate, async (req, res) => {
  const { resumeId, jobRole } = req.body;
  if (!jobRole) return res.status(400).json({ error: 'Job role is required' });

  let resumeText = '';
  if (resumeId) {
    await new Promise(resolve => {
      db.get('SELECT content FROM resumes WHERE id = ? AND user_id = ?', [resumeId, req.user.id], (err, row) => {
        if (row) resumeText = row.content || '';
        resolve();
      });
    });
  }

  let questions;
  try {
    questions = await openaiService.generateQuestions(resumeText, jobRole);
  } catch (e) {
    return res.status(500).json({ error: 'Failed to generate questions: ' + e.message });
  }

  const interviewId = uuidv4();
  db.run('INSERT INTO interviews (id, user_id, job_role, resume_id) VALUES (?, ?, ?, ?)',
    [interviewId, req.user.id, jobRole, resumeId || null],
    (err) => {
      if (err) return res.status(500).json({ error: err.message });
      const stmt = db.prepare('INSERT INTO questions (interview_id, q_text, order_index) VALUES (?, ?, ?)');
      questions.forEach((q, idx) => stmt.run(interviewId, q, idx));
      stmt.finalize(() => {
        res.json({ interviewId, totalQuestions: questions.length });
      });
    }
  );
});

// ── Next Unanswered Question ──────────────────────────────────────
app.get('/api/interview/:id/next-question', authenticate, (req, res) => {
  const interviewId = req.params.id;
  // Verify ownership
  db.get('SELECT id FROM interviews WHERE id = ? AND user_id = ?', [interviewId, req.user.id], (err, interview) => {
    if (err || !interview) return res.status(403).json({ error: 'Unauthorized' });
    db.get(
      `SELECT q.*, (SELECT COUNT(*) FROM questions WHERE interview_id = ?) as total,
              (SELECT COUNT(*) FROM answers a JOIN questions q2 ON a.question_id = q2.id WHERE q2.interview_id = ?) as answered
       FROM questions q
       WHERE q.interview_id = ? AND q.id NOT IN (SELECT question_id FROM answers WHERE question_id IS NOT NULL)
       ORDER BY q.order_index ASC LIMIT 1`,
      [interviewId, interviewId, interviewId],
      (err, row) => {
        if (err) return res.status(500).json({ error: err.message });
        if (!row) return res.json({ done: true });
        res.json({
          questionId: row.id,
          text: row.q_text,
          questionNumber: row.answered + 1,
          totalQuestions: row.total
        });
      }
    );
  });
});

// ── Submit Answer ─────────────────────────────────────────────────
app.post('/api/question/:qid/answer', authenticate, upload.single('audio'), (req, res) => {
  const questionId = parseInt(req.params.qid, 10);
  const answerText = (req.body.answerText || '').trim();
  const responseTime = req.body.responseTime ? parseInt(req.body.responseTime, 10) : 0;
  const audioPath = req.file ? req.file.path : null;

  if (!answerText && !audioPath) {
    return res.status(400).json({ error: 'Answer text or audio recording is required' });
  }

  // Verify the question belongs to this user
  db.get(
    `SELECT q.id FROM questions q JOIN interviews i ON q.interview_id = i.id WHERE q.id = ? AND i.user_id = ?`,
    [questionId, req.user.id],
    (err, row) => {
      if (err || !row) return res.status(403).json({ error: 'Unauthorized' });
      db.run(
        'INSERT OR REPLACE INTO answers (question_id, answer_text, audio_path, response_time) VALUES (?, ?, ?, ?)',
        [questionId, answerText, audioPath, responseTime],
        function(err) {
          if (err) return res.status(500).json({ error: err.message });
          res.json({ answerId: this.lastID, ok: true });
        }
      );
    }
  );
});

// ── Get Review ────────────────────────────────────────────────────
app.get('/api/interview/:id/review', authenticate, async (req, res) => {
  const interviewId = req.params.id;

  // Check for cached review
  const cached = await new Promise(resolve => {
    db.get('SELECT review_text FROM reviews WHERE interview_id = ?', [interviewId], (err, row) => resolve(row));
  });
  if (cached) return res.json({ feedback: cached.review_text, cached: true });

  db.get('SELECT job_role FROM interviews WHERE id = ? AND user_id = ?', [interviewId, req.user.id], async (err, interview) => {
    if (err || !interview) return res.status(403).json({ error: 'Interview not found' });
    const jobRole = interview.job_role;

    db.all(
      `SELECT q.q_text, q.order_index, a.answer_text, a.response_time
       FROM questions q LEFT JOIN answers a ON q.id = a.question_id
       WHERE q.interview_id = ? ORDER BY q.order_index ASC`,
      [interviewId],
      async (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        const qAndAs = rows.map(r => ({
          question: r.q_text,
          answer: r.answer_text || '',
          responseTime: r.response_time || 0
        }));

        try {
          const feedback = await openaiService.analyzeAnswers(jobRole, qAndAs);
          db.run('INSERT OR REPLACE INTO reviews (interview_id, review_text) VALUES (?, ?)', [interviewId, feedback]);
          res.json({ feedback });
        } catch (e) {
          res.status(500).json({ error: 'Failed to generate review: ' + e.message });
        }
      }
    );
  });
});

// ── Past Interviews for logged-in user ───────────────────────────
app.get('/api/my-interviews', authenticate, (req, res) => {
  db.all(
    `SELECT i.id, i.job_role, i.created_at,
            (SELECT COUNT(*) FROM questions WHERE interview_id = i.id) as total_q,
            (SELECT COUNT(*) FROM answers a JOIN questions q ON a.question_id = q.id WHERE q.interview_id = i.id) as answered_q,
            (SELECT 1 FROM reviews WHERE interview_id = i.id LIMIT 1) as has_review
     FROM interviews i WHERE i.user_id = ? ORDER BY i.created_at DESC LIMIT 10`,
    [req.user.id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows || []);
    }
  );
});

// ── ATS Score Check ───────────────────────────────────────────────
app.post('/api/ats-check', authenticate, upload.single('resume'), async (req, res) => {
  const jobRole = (req.body.jobRole || '').trim();
  if (!jobRole) return res.status(400).json({ error: 'Job role is required' });
  if (jobRole.length > 255) return res.status(400).json({ error: 'Job role too long' });

  if (!req.file) {
    return res.status(400).json({ error: 'Please upload a resume PDF.' });
  }

  let resumeText = '';
  try {
    const buffer = fs.readFileSync(req.file.path);
    const parsed = await pdfParse(buffer);
    resumeText = parsed.text.replace(/\s+/g, ' ').trim();
  } catch (e) {
    console.warn('ATS PDF parse error:', e.message);
  }

  if (!resumeText || resumeText.length < 50) {
    return res.status(400).json({ error: 'Could not extract text from the PDF. Please ensure it is a text-based (not scanned) PDF.' });
  }

  try {
    const result = await openaiService.checkATSScore(resumeText, jobRole);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: 'ATS analysis failed. Please try again.' });
  }
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`\n✅  Mock Interview Server running → http://localhost:${PORT}\n`));

