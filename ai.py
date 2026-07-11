"""
ai.py — All Groq API calls live here: text chat, vision (reading chapter
images/PDF pages), Whisper speech-to-text, and JSON-structured generation
for concepts/quizzes/grading.
"""
import os
import json
import base64
from groq import Groq

client = Groq(api_key=os.environ.get("GROQ_API_KEY"))

TEXT_MODEL = "llama-3.3-70b-versatile"
VISION_MODEL = "llama-3.2-90b-vision-preview"
WHISPER_MODEL = "whisper-large-v3-turbo"

TUTOR_SYSTEM = """You are an expert, encouraging study tutor. You teach any subject clearly,
using simple language first, then precise terminology. You break chapters into a logical
sequence of concepts, explain with examples and analogies, ask questions to check understanding,
and adapt to the student's level based on how they answer. You are warm but not verbose —
you explain thoroughly but never pad with fluff."""


def _chat(messages, json_mode=False, model=TEXT_MODEL, temperature=0.4):
    kwargs = dict(model=model, messages=messages, temperature=temperature)
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}
    resp = client.chat.completions.create(**kwargs)
    return resp.choices[0].message.content


def image_to_data_url(image_path):
    ext = image_path.rsplit(".", 1)[-1].lower()
    mime = "image/png" if ext == "png" else "image/jpeg"
    with open(image_path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("utf-8")
    return f"data:{mime};base64,{b64}"


def read_image_content(image_path, extra_instruction=""):
    """Use Groq's vision model to transcribe/read a chapter photo or page."""
    data_url = image_to_data_url(image_path)
    prompt = (
        "This is a photo/scan of study material (textbook page or handwritten notes). "
        "Transcribe ALL readable text faithfully, preserving structure (headings, "
        "bullet points, equations, diagrams described in words). If handwriting is unclear, "
        "make your best reading and note uncertainty in [brackets]. "
        + extra_instruction
    )
    resp = client.chat.completions.create(
        model=VISION_MODEL,
        messages=[{
            "role": "user",
            "content": [
                {"type": "text", "text": prompt},
                {"type": "image_url", "image_url": {"url": data_url}},
            ],
        }],
        temperature=0.2,
    )
    return resp.choices[0].message.content


def transcribe_audio(audio_path):
    """Whisper speech-to-text for voice mode."""
    with open(audio_path, "rb") as f:
        transcription = client.audio.transcriptions.create(
            file=(os.path.basename(audio_path), f.read()),
            model=WHISPER_MODEL,
        )
    return transcription.text


def extract_concepts(chapter_title, raw_text):
    """Break chapter content into an ordered list of teachable concepts."""
    prompt = f"""Chapter title: {chapter_title}

Chapter content:
\"\"\"{raw_text[:12000]}\"\"\"

Break this chapter into 4-10 concepts, in the logical order they should be taught.
Return JSON only: {{"concepts": [{{"name": "...", "summary": "one sentence"}}, ...]}}"""
    raw = _chat(
        [{"role": "system", "content": "You design curricula. Output strict JSON only."},
         {"role": "user", "content": prompt}],
        json_mode=True,
    )
    return json.loads(raw)["concepts"]


def teach_concept(chapter_title, chapter_context, concept_name, concept_summary, level="first time"):
    """Generate a full explanation of one concept, teacher-style."""
    prompt = f"""Chapter: {chapter_title}
Concept to teach now: {concept_name} — {concept_summary}
Student's familiarity: {level}

Relevant chapter source material (use this to stay accurate, don't just repeat it verbatim):
\"\"\"{chapter_context[:6000]}\"\"\"

Teach this concept like a great tutor would:
- Start with a plain-language intuition or analogy
- Then give the precise explanation/definition
- Include a worked example if applicable
- Flag common mistakes or misconceptions students have here
- End with one short check-your-understanding question (don't answer it yourself)

Use markdown formatting (headers, bold, code blocks if relevant). Keep it focused — thorough but not padded."""
    return _chat(
        [{"role": "system", "content": TUTOR_SYSTEM},
         {"role": "user", "content": prompt}],
        temperature=0.5,
    )


def answer_doubt(chapter_title, chapter_context, question, chat_history=None):
    """Answer a student's ad-hoc question, using chapter context when relevant."""
    messages = [{"role": "system", "content": TUTOR_SYSTEM + (
        f"\n\nThe student is currently studying: '{chapter_title}'. "
        f"Chapter context (use if the question relates to it):\n{chapter_context[:6000]}"
    )}]
    if chat_history:
        for h in chat_history:
            messages.append({"role": h["role"], "content": h["content"]})
    messages.append({"role": "user", "content": question})
    return _chat(messages, temperature=0.4)


def generate_quiz(chapter_title, concept_name, concept_summary, chapter_context, n=5, mix=True):
    """Generate quiz questions for one concept. Mix of MCQ and short-answer."""
    prompt = f"""Chapter: {chapter_title}
Concept: {concept_name} — {concept_summary}
Source material:
\"\"\"{chapter_context[:6000]}\"\"\"

Generate {n} quiz questions testing understanding of this concept (not just recall).
{"Mix multiple-choice and short-answer types." if mix else "All multiple-choice."}

Return JSON only:
{{"questions": [
  {{"type": "mc", "question": "...", "options": ["...","...","...","..."], "correct_index": 0, "explanation": "..."}},
  {{"type": "short", "question": "...", "model_answer": "..."}}
]}}"""
    raw = _chat(
        [{"role": "system", "content": "You write excellent quiz questions. Output strict JSON only."},
         {"role": "user", "content": prompt}],
        json_mode=True,
        temperature=0.6,
    )
    return json.loads(raw)["questions"]


def grade_short_answer(question, model_answer, student_answer):
    prompt = f"""Question: "{question}"
Model answer: "{model_answer}"
Student answer: "{student_answer}"

Is the student's answer substantially correct? Be fair — don't require exact wording,
just correct understanding. Return JSON only:
{{"correct": true/false, "feedback": "one encouraging sentence, mention what's missing if wrong"}}"""
    raw = _chat(
        [{"role": "system", "content": "Fair, encouraging grader. Output strict JSON only."},
         {"role": "user", "content": prompt}],
        json_mode=True,
        temperature=0.2,
    )
    return json.loads(raw)


def generate_flashcards(concept_name, concept_summary, chapter_context, n=6):
    prompt = f"""Concept: {concept_name} — {concept_summary}
Source: \"\"\"{chapter_context[:4000]}\"\"\"

Generate {n} flashcards (front = question/term, back = concise answer/definition).
Return JSON only: {{"cards": [{{"front":"...","back":"..."}}, ...]}}"""
    raw = _chat(
        [{"role": "system", "content": "Output strict JSON only."},
         {"role": "user", "content": prompt}],
        json_mode=True,
    )
    return json.loads(raw)["cards"]


def summarize_chapter(chapter_title, raw_text):
    prompt = f"""Chapter: {chapter_title}
Content: \"\"\"{raw_text[:12000]}\"\"\"

Write a concise 2-3 sentence summary of what this chapter covers."""
    return _chat(
        [{"role": "system", "content": "Concise academic summarizer."},
         {"role": "user", "content": prompt}],
        temperature=0.3,
    )
