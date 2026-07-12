"""
db.py — SQLite storage layer for Study Tutor AI.
All chapter content, concepts, mastery stats, quiz logs and chat history
live in a local SQLite file (data/study.db). Nothing leaves your PC except
API calls to Groq.
"""
import sqlite3
import json
import os
import time
import uuid

DB_PATH = os.path.join(os.path.dirname(__file__), "data", "study.db")
os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    conn = get_db()
    c = conn.cursor()
    c.executescript("""
    CREATE TABLE IF NOT EXISTS chapters (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        subject TEXT,
        raw_text TEXT,
        summary TEXT,
        created_at REAL
    );

    CREATE TABLE IF NOT EXISTS concepts (
        id TEXT PRIMARY KEY,
        chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
        idx INTEGER NOT NULL,
        name TEXT NOT NULL,
        summary TEXT,
        explanation TEXT,
        attempts INTEGER DEFAULT 0,
        correct INTEGER DEFAULT 0,
        mastery INTEGER DEFAULT 0,
        last_seen REAL
    );

    CREATE TABLE IF NOT EXISTS flashcards (
        id TEXT PRIMARY KEY,
        concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
        front TEXT,
        back TEXT
    );

    CREATE TABLE IF NOT EXISTS quiz_log (
        id TEXT PRIMARY KEY,
        concept_id TEXT REFERENCES concepts(id) ON DELETE CASCADE,
        chapter_id TEXT,
        question TEXT,
        correct INTEGER,
        created_at REAL
    );

    CREATE TABLE IF NOT EXISTS doubts (
        id TEXT PRIMARY KEY,
        chapter_id TEXT,
        question TEXT,
        answer TEXT,
        created_at REAL
    );

    CREATE TABLE IF NOT EXISTS chat_history (
        id TEXT PRIMARY KEY,
        chapter_id TEXT,
        role TEXT,
        content TEXT,
        created_at REAL
    );

    CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        chapter_id TEXT,
        chapter_title TEXT,
        started_at REAL,
        ended_at REAL,
        duration_seconds INTEGER,
        questions_answered INTEGER DEFAULT 0,
        questions_correct INTEGER DEFAULT 0,
        doubts_asked INTEGER DEFAULT 0
    );
    """)
    conn.commit()
    conn.close()


def new_id():
    return uuid.uuid4().hex[:12]


# ---------- Chapters ----------
def create_chapter(title, subject, raw_text, summary=""):
    conn = get_db()
    cid = new_id()
    conn.execute(
        "INSERT INTO chapters (id, title, subject, raw_text, summary, created_at) VALUES (?,?,?,?,?,?)",
        (cid, title, subject, raw_text, summary, time.time()),
    )
    conn.commit()
    conn.close()
    return cid


def list_chapters():
    conn = get_db()
    rows = conn.execute("SELECT * FROM chapters ORDER BY created_at DESC").fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_chapter(chapter_id):
    conn = get_db()
    row = conn.execute("SELECT * FROM chapters WHERE id=?", (chapter_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def delete_chapter(chapter_id):
    conn = get_db()
    conn.execute("DELETE FROM chapters WHERE id=?", (chapter_id,))
    conn.commit()
    conn.close()


# ---------- Concepts ----------
def add_concepts(chapter_id, concept_list):
    """concept_list: list of {name, summary} dicts, in teaching order."""
    conn = get_db()
    ids = []
    for i, c in enumerate(concept_list):
        cid = new_id()
        conn.execute(
            "INSERT INTO concepts (id, chapter_id, idx, name, summary) VALUES (?,?,?,?,?)",
            (cid, chapter_id, i, c["name"], c.get("summary", "")),
        )
        ids.append(cid)
    conn.commit()
    conn.close()
    return ids


def list_concepts(chapter_id):
    conn = get_db()
    rows = conn.execute(
        "SELECT * FROM concepts WHERE chapter_id=? ORDER BY idx", (chapter_id,)
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_concept(concept_id):
    conn = get_db()
    row = conn.execute("SELECT * FROM concepts WHERE id=?", (concept_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def update_concept_explanation(concept_id, explanation):
    conn = get_db()
    conn.execute(
        "UPDATE concepts SET explanation=?, last_seen=? WHERE id=?",
        (explanation, time.time(), concept_id),
    )
    conn.commit()
    conn.close()


def record_attempt(concept_id, was_correct):
    conn = get_db()
    conn.execute(
        "UPDATE concepts SET attempts = attempts + 1, correct = correct + ?, last_seen=? WHERE id=?",
        (1 if was_correct else 0, time.time(), concept_id),
    )
    row = conn.execute("SELECT attempts, correct FROM concepts WHERE id=?", (concept_id,)).fetchone()
    mastery = round(100 * row["correct"] / row["attempts"]) if row["attempts"] else 0
    conn.execute("UPDATE concepts SET mastery=? WHERE id=?", (mastery, concept_id))
    conn.commit()
    conn.close()
    return mastery


# ---------- Flashcards ----------
def add_flashcards(concept_id, cards):
    conn = get_db()
    for card in cards:
        conn.execute(
            "INSERT INTO flashcards (id, concept_id, front, back) VALUES (?,?,?,?)",
            (new_id(), concept_id, card["front"], card["back"]),
        )
    conn.commit()
    conn.close()


def get_flashcards(concept_id):
    conn = get_db()
    rows = conn.execute("SELECT * FROM flashcards WHERE concept_id=?", (concept_id,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


# ---------- Quiz log ----------
def log_quiz(concept_id, chapter_id, question, correct):
    conn = get_db()
    conn.execute(
        "INSERT INTO quiz_log (id, concept_id, chapter_id, question, correct, created_at) VALUES (?,?,?,?,?,?)",
        (new_id(), concept_id, chapter_id, question, int(correct), time.time()),
    )
    conn.commit()
    conn.close()


def chapter_progress(chapter_id):
    concepts = list_concepts(chapter_id)
    total_attempts = sum(c["attempts"] for c in concepts)
    total_correct = sum(c["correct"] for c in concepts)
    avg_mastery = round(sum(c["mastery"] for c in concepts) / len(concepts)) if concepts else 0
    weak = sorted([c for c in concepts if c["attempts"] > 0], key=lambda c: c["mastery"])[:5]
    return {
        "avg_mastery": avg_mastery,
        "total_attempts": total_attempts,
        "total_correct": total_correct,
        "accuracy": round(100 * total_correct / total_attempts) if total_attempts else 0,
        "weak_concepts": weak,
        "concepts": concepts,
    }


# ---------- Doubts ----------
def save_doubt(chapter_id, question, answer):
    conn = get_db()
    conn.execute(
        "INSERT INTO doubts (id, chapter_id, question, answer, created_at) VALUES (?,?,?,?,?)",
        (new_id(), chapter_id, question, answer, time.time()),
    )
    conn.commit()
    conn.close()


def list_doubts(chapter_id):
    conn = get_db()
    rows = conn.execute(
        "SELECT * FROM doubts WHERE chapter_id=? ORDER BY created_at DESC", (chapter_id,)
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


# ---------- Chat history (for voice mode / doubt continuity) ----------
def add_chat(chapter_id, role, content):
    conn = get_db()
    conn.execute(
        "INSERT INTO chat_history (id, chapter_id, role, content, created_at) VALUES (?,?,?,?,?)",
        (new_id(), chapter_id, role, content, time.time()),
    )
    conn.commit()
    conn.close()


def get_recent_chat(chapter_id, limit=12):
    conn = get_db()
    rows = conn.execute(
        "SELECT * FROM chat_history WHERE chapter_id=? ORDER BY created_at DESC LIMIT ?",
        (chapter_id, limit),
    ).fetchall()
    conn.close()
    return [dict(r) for r in reversed(rows)]


# ---------- Sessions ----------
def end_session(chapter_id, chapter_title, started_at, questions_answered, questions_correct, doubts_asked):
    """Save a summary of a completed study session."""
    conn = get_db()
    sid = new_id()
    ended_at = time.time()
    duration = max(0, round(ended_at - started_at))
    conn.execute(
        """INSERT INTO sessions
           (id, chapter_id, chapter_title, started_at, ended_at, duration_seconds,
            questions_answered, questions_correct, doubts_asked)
           VALUES (?,?,?,?,?,?,?,?,?)""",
        (sid, chapter_id, chapter_title, started_at, ended_at, duration,
         questions_answered, questions_correct, doubts_asked),
    )
    conn.commit()
    conn.close()
    return {
        "id": sid,
        "chapter_title": chapter_title,
        "duration_seconds": duration,
        "questions_answered": questions_answered,
        "questions_correct": questions_correct,
        "doubts_asked": doubts_asked,
    }


def list_sessions(limit=50):
    conn = get_db()
    rows = conn.execute(
        "SELECT * FROM sessions ORDER BY ended_at DESC LIMIT ?", (limit,)
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]
