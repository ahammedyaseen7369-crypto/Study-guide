"""
file_processing.py — Turns uploaded chapter files (images, PDFs) into raw text
the AI can teach from. PDFs with real text layers are read directly; scanned/
image-based PDFs and photos are read via Groq's vision model.
"""
import os
import fitz  # PyMuPDF
from ai import read_image_content

TMP_DIR = os.path.join(os.path.dirname(__file__), "uploads", "_tmp")
os.makedirs(TMP_DIR, exist_ok=True)


def process_upload(filepath):
    """Returns extracted text for a single uploaded file (image or pdf)."""
    ext = filepath.rsplit(".", 1)[-1].lower()
    if ext in ("png", "jpg", "jpeg", "webp"):
        return read_image_content(filepath)
    elif ext == "pdf":
        return process_pdf(filepath)
    else:
        raise ValueError(f"Unsupported file type: {ext}")


def process_pdf(filepath):
    doc = fitz.open(filepath)
    text_parts = []
    for page_num, page in enumerate(doc):
        text = page.get_text().strip()
        if len(text) > 40:
            # Real text layer present — use it directly (fast, free, accurate)
            text_parts.append(f"[Page {page_num + 1}]\n{text}")
        else:
            # Likely scanned/image page — render to image and use vision model
            pix = page.get_pixmap(dpi=200)
            img_path = os.path.join(TMP_DIR, f"page_{page_num}.png")
            pix.save(img_path)
            try:
                vision_text = read_image_content(img_path)
                text_parts.append(f"[Page {page_num + 1} - scanned]\n{vision_text}")
            finally:
                if os.path.exists(img_path):
                    os.remove(img_path)
    doc.close()
    return "\n\n".join(text_parts)


def process_multiple_uploads(filepaths):
    """Combine text from several files into one chapter body."""
    all_text = []
    for fp in filepaths:
        try:
            text = process_upload(fp)
            all_text.append(f"=== {os.path.basename(fp)} ===\n{text}")
        except Exception as e:
            all_text.append(f"=== {os.path.basename(fp)} ===\n[Error reading file: {e}]")
    return "\n\n".join(all_text)
