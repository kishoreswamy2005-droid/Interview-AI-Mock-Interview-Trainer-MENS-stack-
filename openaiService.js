require('./loadEnv');
const OPENAI_KEY = process.env.OPENAI_KEY || '';

async function callOpenAI(messages, temperature = 0.7) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${OPENAI_KEY}`
    },
    body: JSON.stringify({ model: 'gpt-4o-mini', messages, temperature })
  });
  const data = await response.json();
  if (data.error) throw new Error(data.error.message);
  return data.choices[0].message.content.trim();
}

async function generateQuestions(resumeText, jobRole) {
  const hasResume = resumeText && resumeText.trim().length > 50;

  const systemPrompt = `You are a senior HR interviewer with 15+ years of experience conducting interviews for ${jobRole} roles. Create deeply personalised interview questions.`;

  const userPrompt = hasResume
    ? `Analyze this resume carefully and generate EXACTLY 12 tailored interview questions for a candidate applying for "${jobRole}".

Rules:
1. First question must be "Tell me about yourself" style
2. Ask 3-4 questions directly referencing ACTUAL projects, skills, technologies from the resume
3. Include 3 technical/domain-specific questions for the "${jobRole}" role
4. Include 2 behavioural STAR-format questions
5. End with a forward-looking career goals question

Return ONLY a valid JSON array of 12 strings. No markdown, no numbering, no extra text.

RESUME:
${resumeText}`
    : `Generate EXACTLY 12 realistic interview questions for a "${jobRole}" candidate.

Cover: intro (1), technical depth (4), project experience (3), behavioural (2), teamwork (1), career goals (1).

Return ONLY a valid JSON array of 12 strings. No markdown. No numbering.`;

  try {
    const content = await callOpenAI([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ], 0.75);

    const clean = content.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/, '').trim();
    const questions = JSON.parse(clean);
    if (Array.isArray(questions) && questions.length >= 10) return questions.slice(0, 12);
    throw new Error('Not enough questions returned');
  } catch (err) {
    console.warn('[openaiService] generateQuestions failed, using role-tailored fallback:', err.message);
    return buildFallbackQuestions(jobRole);
  }
}

function buildFallbackQuestions(jobRole) {
  const role = jobRole || 'this role';
  return [
    `Please introduce yourself and walk us through your background relevant to the ${role} position.`,
    `What drew you to the ${role} field and how has your journey so far prepared you for this role?`,
    `Describe the most complex or impactful project you have worked on. What was your specific contribution?`,
    `How do you stay updated with the latest trends, tools, and best practices in the ${role} domain?`,
    `Tell me about a time you had to learn something entirely new under a tight deadline. How did you approach it?`,
    `Give an example of a situation where you disagreed with your team or manager. How did you resolve it?`,
    `How do you prioritise tasks when working on multiple projects or deadlines simultaneously?`,
    `Describe a professional failure or mistake. What happened and what did you learn from it?`,
    `How do you ensure the quality and accuracy of your work before you deliver or deploy it?`,
    `What tools, technologies, or methodologies do you rely on most in your daily work as a ${role}?`,
    `Where do you see yourself professionally in the next three to five years?`,
    `Do you have any questions for us about the team, the role, or the organisation?`
  ];
}

async function analyzeAnswers(jobRole, qAndAs) {
  const answered = qAndAs.filter(qa => qa.answer && qa.answer.trim().length > 0);
  const totalQ = qAndAs.length;
  const answeredCount = answered.length;
  const avgResponseTime = answeredCount > 0
    ? Math.round(answered.reduce((s, qa) => s + qa.responseTime, 0) / answeredCount)
    : 0;

  const transcript = qAndAs.map((qa, i) =>
    `Q${i+1}: ${qa.question}\nAnswer: ${qa.answer || '[No answer provided]'}\nResponse time: ${qa.responseTime}s`
  ).join('\n\n---\n\n');

  const systemPrompt = `You are an expert mock interview coach and HR evaluator specialising in "${jobRole}". Produce a comprehensive, honest, constructive evaluation in clean HTML with inline styles only (dark background context).`;

  const userPrompt = `Evaluate this mock interview for "${jobRole}".

TRANSCRIPT:
${transcript}

Output HTML with these 6 sections using inline styles (dark bg: #0f172a):

1. <h3 style="color:#f8fafc;margin:20px 0 10px">Overall Performance Summary</h3>
   2-3 honest sentences about overall performance.

2. <h3 style="color:#f8fafc;margin:20px 0 10px">Key Metrics</h3>
   A 2x2 grid of metric cards. COMPUTE REAL scores 0-100 from actual answer content:
   - Grammar & Sentence Structure (penalise very short/incomplete answers)
   - Communication & Confidence (reward structured, detailed responses)
   - Response Quality & Depth (reward STAR-method, examples, specificity)
   - Technical Relevance to ${jobRole}
   
   Card style: background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.08);padding:14px;border-radius:10px;text-align:center
   Score style: font-size:26px;font-weight:700;color:#2563eb
   Label style: font-size:12px;color:#94a3b8;margin-top:4px
   Grid wrapper: display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:20px

3. <h3 style="color:#f8fafc;margin:20px 0 10px">Question-by-Question Breakdown</h3>
   For each Q: rating (Good/Average/Needs Work/Not Answered) with 1-line reason and word count.

4. <h3 style="color:#f8fafc;margin:20px 0 10px">Strengths</h3>
   2-3 genuine bullet points.

5. <h3 style="color:#f8fafc;margin:20px 0 10px">Areas for Improvement</h3>
   3-4 specific, actionable bullet points.

6. <h3 style="color:#f8fafc;margin:20px 0 10px">Recommended Next Steps</h3>
   2-3 concrete actions.

Return ONLY the inner HTML. No html/body/head tags. Use style="color:#94a3b8" for body text.`;

  try {
    const html = await callOpenAI([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ], 0.45);
    return html;
  } catch (err) {
    console.warn('[openaiService] analyzeAnswers failed, computing local scores:', err.message);
    return buildFallbackReview(jobRole, qAndAs, answeredCount, totalQ, avgResponseTime);
  }
}

function buildFallbackReview(jobRole, qAndAs, answeredCount, totalQ, avgResponseTime) {
  const answered = qAndAs.filter(qa => qa.answer && qa.answer.trim().length > 0);

  function computeScores() {
    if (answered.length === 0) return { grammar: 0, communication: 0, quality: 0, technical: 0 };
    let g = 0, c = 0, q = 0, t = 0;
    answered.forEach(qa => {
      const text = qa.answer.trim();
      const words = text.split(/\s+/).filter(Boolean);
      const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 2);
      const wc = words.length;
      const avgWL = words.reduce((s, w) => s + w.length, 0) / (wc || 1);

      g += Math.min(100, Math.max(0, 35 + wc * 1.4 + (avgWL > 5 ? 6 : 0) + (/^[A-Z]/.test(text) ? 5 : -5)));
      c += Math.min(100, Math.max(0, 25 + wc * 1.1 + sentences.length * 4));
      q += Math.min(100, Math.max(0, 15 + wc * 1.8 + sentences.length * 6));

      const techKws = ['project','implement','develop','design','build','manage','system','team','solution','result','achieved','deployed','built','created','led','optimized','tested','integrated'];
      const techHits = techKws.filter(k => text.toLowerCase().includes(k)).length;
      t += Math.min(100, Math.max(0, 25 + techHits * 7 + (wc > 30 ? 18 : 0)));
    });
    const n = answered.length;
    return {
      grammar: Math.round(g/n),
      communication: Math.round(c/n),
      quality: Math.round(q/n),
      technical: Math.round(t/n)
    };
  }

  const sc = computeScores();
  const label = s => s >= 80 ? 'Excellent' : s >= 65 ? 'Good' : s >= 45 ? 'Average' : 'Needs Improvement';

  const breakdown = qAndAs.map((qa, i) => {
    const wc = qa.answer ? qa.answer.trim().split(/\s+/).filter(Boolean).length : 0;
    const rating = wc > 50 ? 'Good' : wc > 20 ? 'Average' : wc > 0 ? 'Needs Work' : 'Not Answered';
    const col = rating === 'Good' ? '#10b981' : rating === 'Average' ? '#f59e0b' : '#ef4444';
    return `<li style="margin-bottom:10px;color:#94a3b8;list-style:none;">
      <span style="color:#f8fafc;font-weight:600;">Q${i+1}:</span> ${qa.question}<br>
      <span style="color:${col};font-size:13px;font-weight:600;">● ${rating}</span>
      <span style="color:#475569;font-size:12px;margin-left:10px;">${wc} words · ${qa.responseTime}s response time</span>
    </li>`;
  }).join('');

  const overall = answeredCount >= totalQ
    ? `You completed all ${totalQ} questions for the <strong style="color:#f8fafc">${jobRole}</strong> role with an average response time of <strong style="color:#f8fafc">${avgResponseTime}s</strong>. ${sc.quality >= 60 ? 'Your responses show reasonable depth.' : 'Focus on providing more detailed, structured answers.'}`
    : `You answered <strong style="color:#f8fafc">${answeredCount} of ${totalQ}</strong> questions for the <strong style="color:#f8fafc">${jobRole}</strong> role. Ensure you address every question in a real interview — even a brief answer demonstrates engagement.`;

  return `
<h3 style="color:#f8fafc;margin:0 0 10px">Overall Performance Summary</h3>
<p style="color:#94a3b8;margin-bottom:20px;line-height:1.7">${overall}</p>

<h3 style="color:#f8fafc;margin:20px 0 12px">Key Metrics</h3>
<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:24px">
  <div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.08);padding:16px;border-radius:10px;text-align:center">
    <div style="font-size:28px;font-weight:700;color:#2563eb">${sc.grammar}%</div>
    <div style="font-size:12px;color:#94a3b8;margin-top:5px">Grammar &amp; Structure</div>
    <div style="font-size:11px;color:#64748b;margin-top:2px">${label(sc.grammar)}</div>
  </div>
  <div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.08);padding:16px;border-radius:10px;text-align:center">
    <div style="font-size:28px;font-weight:700;color:#2563eb">${sc.communication}%</div>
    <div style="font-size:12px;color:#94a3b8;margin-top:5px">Communication &amp; Confidence</div>
    <div style="font-size:11px;color:#64748b;margin-top:2px">${label(sc.communication)}</div>
  </div>
  <div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.08);padding:16px;border-radius:10px;text-align:center">
    <div style="font-size:28px;font-weight:700;color:#2563eb">${sc.quality}%</div>
    <div style="font-size:12px;color:#94a3b8;margin-top:5px">Response Quality &amp; Depth</div>
    <div style="font-size:11px;color:#64748b;margin-top:2px">${label(sc.quality)}</div>
  </div>
  <div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.08);padding:16px;border-radius:10px;text-align:center">
    <div style="font-size:28px;font-weight:700;color:#2563eb">${sc.technical}%</div>
    <div style="font-size:12px;color:#94a3b8;margin-top:5px">Technical Relevance</div>
    <div style="font-size:11px;color:#64748b;margin-top:2px">${label(sc.technical)}</div>
  </div>
</div>

<h3 style="color:#f8fafc;margin:20px 0 10px">Question-by-Question Breakdown</h3>
<ul style="padding:0;margin-bottom:20px">${breakdown}</ul>

<h3 style="color:#f8fafc;margin:20px 0 10px">Strengths</h3>
<ul style="color:#94a3b8;padding-left:20px;margin-bottom:16px;line-height:2">
  <li>${answeredCount >= totalQ ? 'Committed to answering all questions — demonstrates thoroughness' : `Attempted ${answeredCount} of ${totalQ} questions`}</li>
  <li>${sc.grammar >= 60 ? 'Answers are grammatically structured and readable' : 'Willingness to engage with challenging questions'}</li>
  <li>Average response time of ${avgResponseTime}s shows ${avgResponseTime < 25 ? 'quick thinking' : 'measured consideration before responding'}</li>
</ul>

<h3 style="color:#f8fafc;margin:20px 0 10px">Areas for Improvement</h3>
<ul style="color:#94a3b8;padding-left:20px;margin-bottom:16px;line-height:2">
  <li>Use the <strong style="color:#f8fafc">STAR method</strong> (Situation → Task → Action → Result) for every behavioural question</li>
  <li>Include <strong style="color:#f8fafc">specific numbers and outcomes</strong> (e.g., "reduced API latency by 40%", "led a team of 5")</li>
  <li>Aim for answers of <strong style="color:#f8fafc">50–120 words</strong> — enough detail without rambling</li>
  <li>${answeredCount < totalQ ? 'Always attempt every question — partial answers are better than none' : 'Incorporate more domain-specific technical vocabulary into your answers'}</li>
</ul>

<h3 style="color:#f8fafc;margin:20px 0 10px">Recommended Next Steps</h3>
<ul style="color:#94a3b8;padding-left:20px;margin-bottom:16px;line-height:2">
  <li>Redo this interview using your <strong style="color:#f8fafc">microphone</strong> to practice speaking — verbal fluency is critical</li>
  <li>Prepare 2–3 strong STAR stories that can be adapted to multiple <strong style="color:#f8fafc">${jobRole}</strong> interview scenarios</li>
  <li>Record a mock video interview and review your <strong style="color:#f8fafc">pacing, filler words, and eye contact</strong></li>
</ul>
`;
}

// ── ATS Score Checker ─────────────────────────────────────────────
async function checkATSScore(resumeText, jobRole) {
  const systemPrompt = `You are an expert ATS (Applicant Tracking System) analyst and career coach with 15+ years of experience. Analyse resumes against specific job roles and provide precise, actionable scoring.`;

  const userPrompt = `Analyse this resume for the job role "${jobRole}" and return a JSON object ONLY (no markdown, no extra text).

RESUME:
${resumeText.slice(0, 4000)}

Return exactly this JSON structure:
{
  "overallScore": <integer 0-100>,
  "grade": "<Excellent|Good|Average|Poor>",
  "summary": "<2 sentence honest summary of resume fit for this role>",
  "categories": [
    { "name": "Keyword Match", "score": <0-100>, "note": "<brief note>" },
    { "name": "Format & Structure", "score": <0-100>, "note": "<brief note>" },
    { "name": "Quantifiable Achievements", "score": <0-100>, "note": "<brief note>" },
    { "name": "Action Verbs", "score": <0-100>, "note": "<brief note>" },
    { "name": "Skills Relevance", "score": <0-100>, "note": "<brief note>" },
    { "name": "Experience Depth", "score": <0-100>, "note": "<brief note>" }
  ],
  "matchedKeywords": [<array of up to 15 relevant keywords found in resume>],
  "missingKeywords": [<array of up to 10 important keywords missing for this role>],
  "tips": [
    "<specific actionable tip 1 referencing exact resume content>",
    "<specific actionable tip 2>",
    "<specific actionable tip 3>",
    "<specific actionable tip 4>",
    "<specific actionable tip 5>"
  ]
}`;

  try {
    const raw = await callOpenAI([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ], 0.3);

    const clean = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/, '').trim();
    const result = JSON.parse(clean);

    // Validate required fields
    if (typeof result.overallScore !== 'number' || !Array.isArray(result.categories)) {
      throw new Error('Invalid structure from AI');
    }
    return result;
  } catch (err) {
    console.warn('[openaiService] checkATSScore AI failed, using local fallback:', err.message);
    return buildFallbackATS(resumeText, jobRole);
  }
}

function buildFallbackATS(resumeText, jobRole) {
  const text = resumeText.toLowerCase();
  const role = jobRole.toLowerCase();

  // Role-specific keyword banks
  const roleKeywords = {
    default: ['experience','skills','education','projects','achievements','team','managed','developed','built','led','designed','implemented','collaborated','delivered','results'],
    software: ['javascript','python','react','node','api','git','agile','sql','aws','docker','testing','ci/cd','microservices','restful','algorithms'],
    data: ['python','sql','machine learning','tensorflow','pandas','numpy','tableau','powerbi','statistics','r','keras','deep learning','data pipeline','etl','visualization'],
    product: ['roadmap','stakeholder','agile','scrum','kpi','metrics','user research','prioritization','launch','go-to-market','okr','a/b testing','cross-functional'],
    design: ['figma','ux','ui','wireframe','prototyping','user research','design system','accessibility','adobe','sketch','usability','typography','branding'],
    devops: ['kubernetes','docker','terraform','ci/cd','jenkins','aws','azure','linux','bash','monitoring','prometheus','ansible','cloud','infrastructure'],
  };

  let kwBank = roleKeywords.default;
  if (/software|engineer|developer|frontend|backend|fullstack/i.test(role)) kwBank = [...roleKeywords.default, ...roleKeywords.software];
  else if (/data|scientist|analyst|ml|machine/i.test(role)) kwBank = [...roleKeywords.default, ...roleKeywords.data];
  else if (/product|manager|pm\b/i.test(role)) kwBank = [...roleKeywords.default, ...roleKeywords.product];
  else if (/design|ux|ui/i.test(role)) kwBank = [...roleKeywords.default, ...roleKeywords.design];
  else if (/devops|cloud|infra/i.test(role)) kwBank = [...roleKeywords.default, ...roleKeywords.devops];

  const matched = kwBank.filter(k => text.includes(k));
  const missing = kwBank.filter(k => !text.includes(k)).slice(0, 10);

  // Score computation
  const kwScore    = Math.min(100, Math.round((matched.length / Math.max(kwBank.length, 1)) * 100));
  const hasNumbers = (text.match(/\d+%|\d+ people|\$\d+|\d+ years|\d+x/g) || []).length;
  const achieveScore = Math.min(100, 30 + hasNumbers * 12);
  const hasActionVerbs = (text.match(/\b(led|built|designed|managed|developed|created|improved|reduced|increased|launched|delivered|implemented|architected|drove|optimized)\b/g) || []).length;
  const actionScore = Math.min(100, 20 + hasActionVerbs * 6);
  const hasSections = ['experience','education','skills','projects','summary','objective'].filter(s => text.includes(s)).length;
  const formatScore = Math.min(100, 20 + hasSections * 13);
  const wordCount = text.split(/\s+/).length;
  const expScore = Math.min(100, 30 + Math.min(wordCount / 20, 40) + (text.includes('year') ? 15 : 0));
  const skillsScore = Math.min(100, kwScore * 0.7 + actionScore * 0.3);

  const overall = Math.round((kwScore * 0.3 + achieveScore * 0.2 + actionScore * 0.15 + formatScore * 0.15 + expScore * 0.1 + skillsScore * 0.1));
  const grade = overall >= 80 ? 'Excellent' : overall >= 65 ? 'Good' : overall >= 45 ? 'Average' : 'Poor';

  return {
    overallScore: overall,
    grade,
    summary: `Your resume scored ${overall}/100 for the ${jobRole} role. ${overall >= 65 ? 'It shows solid alignment with the role requirements.' : 'There are several key areas to improve before applying.'}`,
    categories: [
      { name: 'Keyword Match',              score: kwScore,      note: `${matched.length} of ${kwBank.length} key terms found` },
      { name: 'Format & Structure',         score: formatScore,  note: `${hasSections} of 6 standard sections detected` },
      { name: 'Quantifiable Achievements',  score: achieveScore, note: `${hasNumbers} metric${hasNumbers !== 1 ? 's' : ''} with numbers found` },
      { name: 'Action Verbs',               score: actionScore,  note: `${hasActionVerbs} strong action verb${hasActionVerbs !== 1 ? 's' : ''} found` },
      { name: 'Skills Relevance',           score: skillsScore,  note: 'Based on role-specific keyword alignment' },
      { name: 'Experience Depth',           score: expScore,     note: wordCount > 300 ? 'Good content depth' : 'Resume may be too brief' }
    ],
    matchedKeywords: matched.slice(0, 15),
    missingKeywords: missing,
    tips: [
      `Add quantifiable results to your experience (e.g. "Increased performance by 40%" or "Managed team of 8 engineers").`,
      `Include these missing keywords naturally: <strong>${missing.slice(0, 3).join(', ') || 'role-specific technical skills'}</strong>.`,
      `Start each bullet point with a strong action verb like Led, Built, Designed, Optimised, or Delivered.`,
      `Ensure your resume has clearly labelled sections: Summary, Experience, Skills, Education, and Projects.`,
      `Tailor your skills section specifically to the <strong>${jobRole}</strong> role — remove unrelated tools and add domain-specific ones.`
    ]
  };
}

module.exports = { generateQuestions, analyzeAnswers, checkATSScore };

