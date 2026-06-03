require('./loadEnv');
const path = require('path');
const fs = require('fs');

const API_KEY = process.env.GEMINI_KEY || '';
const MODEL = 'models/gemini-2.0-flash'; // Standard model that supports generateContent

// Generate a set of 10 to 15 interview questions based on resume & job role
async function generateQuestions(resumeText, jobRole) {
  const prompt = `You are an HR Interviewer. Analyze the following candidate resume and the job role: "${jobRole}".
Generate exactly 12 tailored interview questions. 
- The questions must be context-aware, referencing specific skills, projects, or experiences from the resume where relevant.
- Include general questions like "Introduce yourself", "Explain about your project", and technical/behavioral questions matching the job role.
- Return ONLY a JSON array of strings containing the questions. Do not include markdown code block formatting or any extra text.

Resume:
${resumeText || 'No resume uploaded.'}
`;

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/${MODEL}:generateContent?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json"
        }
      })
    });
    const data = await response.json();
    if (data.error) {
      throw new Error(data.error.message);
    }
    const text = data.candidates[0].content.parts[0].text;
    const questions = JSON.parse(text);
    if (Array.isArray(questions)) {
      return questions;
    }
    throw new Error("Invalid format returned from Gemini");
  } catch (err) {
    console.warn("Gemini API error during question generation (using fallback mock questions):", err.message);
    
    // Fallback: Generate context-aware mock questions if API key is rate-limited/exhausted
    return [
      "Introduce yourself and highlight key achievements.",
      `What makes you a good fit for the ${jobRole} position?`,
      "Can you explain one of the major projects listed in your resume and your role in it?",
      "Describe a challenging technical problem you solved and how you approached it.",
      "How do you stay updated with the latest tools and technologies in this domain?",
      "Explain a time when you had to work with a difficult teammate and how you resolved it.",
      "What are your core strengths and how do they apply to this job role?",
      "Where do you see yourself in the next three to five years?",
      "How do you prioritize your tasks when handling multiple deadlines?",
      "Why do you want to join our organization specifically?",
      "Do you have any questions for us regarding the job profile?",
      "Describe a project where you had to learn a new skill on the fly."
    ];
  }
}

// Analyze questions and candidate answers at the end of the session to give a review
async function analyzeAnswers(jobRole, qAndAs) {
  const prompt = `You are an expert HR Interviewer. Analyze the candidate's answers to the questions for the role: "${jobRole}".
Provide a detailed performance review:
- Assess communication style, confidence, technical depth, and alignment with the role.
- Give constructive feedback for improvement.
- Keep the response clean and format it using HTML tags (like <p>, <ul>, <li>, <strong>) for direct display on the website dashboard.

Questions and Answers:
${qAndAs.map((qa, i) => `${i + 1}. Q: ${qa.question}\n   A: ${qa.answer}`).join('\n\n')}
`;

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/${MODEL}:generateContent?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }]
      })
    });
    const data = await response.json();
    if (data.error) {
      throw new Error(data.error.message);
    }
    return data.candidates[0].content.parts[0].text;
  } catch (err) {
    console.warn("Gemini API error during review generation (using fallback mock review):", err.message);

    // Fallback: Generate structured HTML review
    const answeredCount = qAndAs.filter(qa => qa.answer && qa.answer.trim().length > 0).length;
    return `
      <h3>Interview Performance Summary</h3>
      <p><strong>Role Applied:</strong> ${jobRole}</p>
      <p><strong>Questions Attempted:</strong> ${answeredCount} / ${qAndAs.length}</p>
      <hr style="margin: 15px 0; border: 0; border-top: 1px solid rgba(255,255,255,0.1);">
      <h4>Strengths</h4>
      <ul>
        <li>Good initiative and intent to practice mock sessions.</li>
        <li>Structured approach to explaining projects and personal introduction.</li>
      </ul>
      <h4>Areas for Improvement</h4>
      <ul>
        <li>Provide more specific technical metrics and outcomes when describing projects.</li>
        <li>Ensure all audio or text answers directly address the interviewer's prompt.</li>
      </ul>
      <p style="margin-top: 15px;"><em>Note: The live Gemini API returned: "${err.message}". A static review template has been loaded for display.</em></p>
    `;
  }
}

module.exports = {
  generateQuestions,
  analyzeAnswers
};
