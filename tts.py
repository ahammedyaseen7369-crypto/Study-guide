"""
tts.py — Text-to-speech for voice assistant mode.
Uses edge-tts (free, Microsoft's neural voices, no API key required) so
you don't need to sign up for a third paid service. Swap VOICE below,
or replace synth() with an ElevenLabs/OpenAI TTS call later if you want.
"""
import os
import asyncio
import edge_tts
import uuid

VOICE = "en-US-AndrewNeural"  # natural-sounding US male voice; try en-US-AvaNeural for female
AUDIO_DIR = os.path.join(os.path.dirname(__file__), "static", "audio")
os.makedirs(AUDIO_DIR, exist_ok=True)


async def _synth_async(text, out_path):
    communicate = edge_tts.Communicate(text, VOICE)
    await communicate.save(out_path)


def synth(text):
    """Generate speech audio for text, return the filename (in static/audio/)."""
    # Trim very long text so voice replies stay snappy
    if len(text) > 1500:
        text = text[:1500].rsplit(".", 1)[0] + "."
    filename = f"{uuid.uuid4().hex[:10]}.mp3"
    out_path = os.path.join(AUDIO_DIR, filename)
    asyncio.run(_synth_async(text, out_path))
    return filename


def cleanup_old_audio(keep_last=20):
    """Keep the audio folder from growing unbounded during long sessions."""
    files = sorted(
        (os.path.join(AUDIO_DIR, f) for f in os.listdir(AUDIO_DIR)),
        key=os.path.getmtime,
        reverse=True,
    )
    for f in files[keep_last:]:
        try:
            os.remove(f)
        except OSError:
            pass
