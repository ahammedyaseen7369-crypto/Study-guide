# Study Tutor AI

A local, Python-based AI study tutor. Upload chapter photos/PDFs or paste text,
and it reads the material, breaks it into concepts, teaches them one by one,
quizzes you, tracks mastery, answers doubts, and can hold a full spoken
conversation in voice mode. Runs entirely on your PC — the only thing that
leaves your machine is API calls to Groq.

## What it does

- **Chapter upload** — drop in photos of textbook pages or handwritten notes,
  or a PDF (scanned or text-based). Groq's vision model reads photos and
  scanned pages; native PDF text is extracted directly (faster, free).
- **Teach mode** — the tutor breaks the chapter into an ordered list of
  concepts and explains each one: intuition first, then precise definition,
  worked examples, common mistakes, and a check-your-understanding question.
- **Practice** — per-concept quizzes (multiple choice + short answer, AI-graded)
  that update a live mastery percentage.
- **Full chapter test** — a mixed test across every concept, with a
  weak-areas report at the end.
- **Flashcards** — auto-generated front/back cards per concept.
- **Doubts** — ask anything, anytime, in a running chat. Context-aware to
  whatever chapter you're on.
- **Voice mode** — tap the orb, talk, and the tutor answers back out loud
  (Whisper for speech-to-text, Groq for the answer, edge-tts for speech).
- **Progress dashboard** — mastery per concept, accuracy, questions attempted.

## Setup

1. **Install Python 3.10+** if you don't have it.

2. **Install dependencies:**
   ```bash
   cd study_tutor
   pip install -r requirements.txt
   ```

3. **Add your Groq API key:**
   - Copy `.env.example` to `.env`
   - Get a free key at https://console.groq.com/keys
   - Paste it in: `GROQ_API_KEY=your_key_here`

4. **Run it:**
   ```bash
   python app.py
   ```
   Open **http://localhost:5000** in your browser.

## Notes on voice mode

Voice mode needs microphone access, so your browser will ask for permission
the first time. It uses:
- **Groq Whisper** (`whisper-large-v3-turbo`) for speech-to-text — covered by
  your existing Groq key.
- **edge-tts** for text-to-speech — free, no extra key needed, runs locally.
  If you'd rather use a different TTS voice/provider (e.g. ElevenLabs), swap
  the `synth()` function in `tts.py`.

## Project structure

```
study_tutor/
├── app.py               Flask routes
├── ai.py                All Groq API calls (chat, vision, whisper, JSON gen)
├── db.py                SQLite storage (chapters, concepts, mastery, chat log)
├── file_processing.py   PDF/image → text extraction
├── tts.py                Text-to-speech (edge-tts)
├── requirements.txt
├── .env.example
├── templates/index.html
├── static/css/style.css
├── static/js/app.js      Frontend logic (all modes)
└── data/study.db         Created automatically on first run
```

## Models used (easy to change in `ai.py`)

- Text/teaching/grading: `llama-3.3-70b-versatile`
- Vision (reading images/scanned pages): `llama-3.2-90b-vision-preview`
- Speech-to-text: `whisper-large-v3-turbo`

If Groq renames or deprecates a model, update the constants at the top of
`ai.py` — everything else references them by name.

## Privacy

All chapter content, mastery stats, and chat history are stored locally in
`data/study.db`. Nothing is sent anywhere except the text/images you submit
to Groq's API for processing.
