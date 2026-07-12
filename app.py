"""
app.py — Study Tutor AI. Flask backend tying together file ingestion,
Groq-powered teaching/quizzing/doubt-solving, and voice mode.

Run with:  python app.py
Then open: http://localhost:5000
"""
import os
import uuid
from concurrent.futures import ThreadPoolExecutor
from flask import Flask, request, jsonify, render_template, send_from_directory
from dotenv import load_dotenv

load_dotenv()

import db
import ai
import file_processing
import tts

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 40 * 1024 * 1024  # 40MB upload limit

UPLOAD_DIR = os.path.join(os.path.dirname(__file__), "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)

db.init_db()


def require_api_key():
    if not os.environ.get("GROQ_API_KEY"):
        return jsonify({"error": "GROQ_API_KEY not set. Add it to your .env file and restart the app."}), 500
    return None


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/static/audio/<path:filename>")
def serve_audio(filename):
    return send_from_directory(tts.AUDIO_DIR, filename)


# ---------------- Chapters ----------------
@app.route("/api/chapters", methods=["GET"])
def api_list_chapters():
    chapters = db.list_chapters()
    for c in chapters:
        concepts = db.list_concepts(c["id"])
        c["concept_count"] = len(concepts)
        c["avg_mastery"] = round(sum(x["mastery"] for x in concepts) / len(concepts)) if concepts else 0
    return jsonify(chapters)


@app.route("/api/chapters/<chapter_id>", methods=["GET"])
def api_get_chapter(chapter_id):
    ch = db.get_chapter(chapter_id)
    if not ch:
        return jsonify({"error": "not found"}), 404
    ch["concepts"] = db.list_concepts(chapter_id)
    return jsonify(ch)


@app.route("/api/chapters/<chapter_id>", methods=["DELETE"])
def api_delete_chapter(chapter_id):
    db.delete_chapter(chapter_id)
    return jsonify({"ok": True})


@app.route("/api/chapters/upload", methods=["POST"])
def api_upload_chapter():
    err = require_api_key()
    if err:
        return err

    title = request.form.get("title", "").strip()
    subject = request.form.get("subject", "").strip()
    manual_text = request.form.get("text", "").strip()
    files = request.files.getlist("files")

    if not title:
        return jsonify({"error": "Chapter title is required"}), 400

    saved_paths = []
    try:
        for f in files:
            if f and f.filename:
                fname = f"{uuid.uuid4().hex[:8]}_{f.filename}"
                fpath = os.path.join(UPLOAD_DIR, fname)
                f.save(fpath)
                saved_paths.append(fpath)

        extracted = ""
        if saved_paths:
            extracted = file_processing.process_multiple_uploads(saved_paths)

        raw_text = "\n\n".join(t for t in [manual_text, extracted] if t).strip()
        if not raw_text:
            return jsonify({"error": "No content provided — upload files or paste text"}), 400

        with ThreadPoolExecutor(max_workers=2) as pool:
            summary_future = pool.submit(ai.summarize_chapter, title, raw_text)
            concepts_future = pool.submit(ai.extract_concepts, title, raw_text)
            summary = summary_future.result()
            concepts = concepts_future.result()

        chapter_id = db.create_chapter(title, subject, raw_text, summary)
        db.add_concepts(chapter_id, concepts)

        return jsonify({"chapter_id": chapter_id, "summary": summary, "concept_count": len(concepts)})
    finally:
        for p in saved_paths:
            if os.path.exists(p):
                os.remove(p)


# ---------------- Teaching ----------------
@app.route("/api/teach", methods=["POST"])
def api_teach():
    err = require_api_key()
    if err:
        return err
    data = request.json
    concept_id = data["concept_id"]
    concept = db.get_concept(concept_id)
    chapter = db.get_chapter(concept["chapter_id"])
    level = "revisiting, mastery is " + str(concept["mastery"]) + "%" if concept["attempts"] > 0 else "first time seeing this"

    explanation = ai.teach_concept(
        chapter["title"], chapter["raw_text"], concept["name"], concept["summary"], level
    )
    db.update_concept_explanation(concept_id, explanation)
    return jsonify({"explanation": explanation})


# ---------------- Doubts ----------------
@app.route("/api/doubt", methods=["POST"])
def api_doubt():
    err = require_api_key()
    if err:
        return err
    data = request.json
    chapter_id = data.get("chapter_id")
    question = data["question"]

    chapter = db.get_chapter(chapter_id) if chapter_id else None
    history = db.get_recent_chat(chapter_id) if chapter_id else []

    answer = ai.answer_doubt(
        chapter["title"] if chapter else "General",
        chapter["raw_text"] if chapter else "",
        question,
        history,
    )

    if chapter_id:
        db.add_chat(chapter_id, "user", question)
        db.add_chat(chapter_id, "assistant", answer)
        db.save_doubt(chapter_id, question, answer)

    return jsonify({"answer": answer})


@app.route("/api/doubts/<chapter_id>", methods=["GET"])
def api_list_doubts(chapter_id):
    return jsonify(db.list_doubts(chapter_id))


# ---------------- Quiz / Practice ----------------
@app.route("/api/quiz/generate", methods=["POST"])
def api_quiz_generate():
    err = require_api_key()
    if err:
        return err
    data = request.json
    concept_id = data["concept_id"]
    n = data.get("n", 5)
    concept = db.get_concept(concept_id)
    chapter = db.get_chapter(concept["chapter_id"])
    questions = ai.generate_quiz(chapter["title"], concept["name"], concept["summary"], chapter["raw_text"], n=n)
    return jsonify({"questions": questions, "concept_id": concept_id, "chapter_id": chapter["id"]})


@app.route("/api/quiz/generate_full_test", methods=["POST"])
def api_quiz_full_test():
    err = require_api_key()
    if err:
        return err
    data = request.json
    chapter_id = data["chapter_id"]
    chapter = db.get_chapter(chapter_id)
    concepts = db.list_concepts(chapter_id)

    def gen_for_concept(c):
        qs = ai.generate_quiz(chapter["title"], c["name"], c["summary"], chapter["raw_text"], n=2)
        for q in qs:
            q["concept_id"] = c["id"]
            q["concept_name"] = c["name"]
        return qs

    all_questions = []
    with ThreadPoolExecutor(max_workers=min(8, len(concepts) or 1)) as pool:
        for qs in pool.map(gen_for_concept, concepts):
            all_questions.extend(qs)

    return jsonify({"questions": all_questions, "chapter_id": chapter_id})


@app.route("/api/quiz/submit", methods=["POST"])
def api_quiz_submit():
    err = require_api_key()
    if err:
        return err
    data = request.json
    concept_id = data["concept_id"]
    chapter_id = data["chapter_id"]
    question = data["question"]
    qtype = data["type"]

    if qtype == "mc":
        correct = data["selected_index"] == data["correct_index"]
        feedback = data.get("explanation", "")
    else:
        grade = ai.grade_short_answer(question, data["model_answer"], data["student_answer"])
        correct = grade["correct"]
        feedback = grade["feedback"]

    mastery = db.record_attempt(concept_id, correct)
    db.log_quiz(concept_id, chapter_id, question, correct)

    return jsonify({"correct": correct, "feedback": feedback, "mastery": mastery})


@app.route("/api/flashcards/<concept_id>", methods=["GET"])
def api_get_flashcards(concept_id):
    cards = db.get_flashcards(concept_id)
    if not cards:
        concept = db.get_concept(concept_id)
        chapter = db.get_chapter(concept["chapter_id"])
        generated = ai.generate_flashcards(concept["name"], concept["summary"], chapter["raw_text"])
        db.add_flashcards(concept_id, generated)
        cards = db.get_flashcards(concept_id)
    return jsonify(cards)


# ---------------- Progress ----------------
@app.route("/api/progress/<chapter_id>", methods=["GET"])
def api_progress(chapter_id):
    return jsonify(db.chapter_progress(chapter_id))


# ---------------- Sessions ----------------
@app.route("/api/session/end", methods=["POST"])
def api_session_end():
    data = request.json
    result = db.end_session(
        chapter_id=data.get("chapter_id"),
        chapter_title=data.get("chapter_title", "Untitled"),
        started_at=data["started_at"],
        questions_answered=data.get("questions_answered", 0),
        questions_correct=data.get("questions_correct", 0),
        doubts_asked=data.get("doubts_asked", 0),
    )
    return jsonify(result)


@app.route("/api/sessions", methods=["GET"])
def api_sessions_list():
    return jsonify(db.list_sessions())


# ---------------- Voice mode ----------------
@app.route("/api/voice/transcribe", methods=["POST"])
def api_voice_transcribe():
    err = require_api_key()
    if err:
        return err
    audio_file = request.files["audio"]
    tmp_path = os.path.join(UPLOAD_DIR, f"voice_{uuid.uuid4().hex[:8]}.webm")
    audio_file.save(tmp_path)
    try:
        text = ai.transcribe_audio(tmp_path)
        return jsonify({"text": text})
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


@app.route("/api/voice/speak", methods=["POST"])
def api_voice_speak():
    data = request.json
    text = data["text"]
    filename = tts.synth(text)
    tts.cleanup_old_audio()
    return jsonify({"audio_url": f"/static/audio/{filename}"})


@app.route("/api/voice/converse", methods=["POST"])
def api_voice_converse():
    """One-shot: audio in -> transcribe -> answer -> synthesize -> audio out."""
    err = require_api_key()
    if err:
        return err
    audio_file = request.files["audio"]
    chapter_id = request.form.get("chapter_id") or None

    tmp_path = os.path.join(UPLOAD_DIR, f"voice_{uuid.uuid4().hex[:8]}.webm")
    audio_file.save(tmp_path)
    try:
        question = ai.transcribe_audio(tmp_path)
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

    chapter = db.get_chapter(chapter_id) if chapter_id else None
    history = db.get_recent_chat(chapter_id) if chapter_id else []
    answer = ai.answer_doubt(
        chapter["title"] if chapter else "General",
        chapter["raw_text"] if chapter else "",
        question,
        history,
    )
    if chapter_id:
        db.add_chat(chapter_id, "user", question)
        db.add_chat(chapter_id, "assistant", answer)

    filename = tts.synth(answer)
    tts.cleanup_old_audio()
    return jsonify({"question": question, "answer": answer, "audio_url": f"/static/audio/{filename}"})


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    print(f"\n  Study Tutor AI running at http://localhost:{port}\n")
    app.run(debug=True, port=port)
