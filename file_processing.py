"""
file_processing.py — Turns uploaded chapter files (images, PDFs) into raw text
the AI can teach from. PDFs with real text layers are read directly; scanned/
image-based PDFs and photos are read via Groq's vision model.
"""
import os
from concurrent.futures import ThreadPoolExecutor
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
    # Split into: pages with a real text layer (free, instant) vs scanned
    # pages that need the vision model (slow, so run those concurrently).
    direct_pages = {}
    scan_jobs = []  # (page_num, img_path)
    for page_num, page in enumerate(doc):
        text = page.get_text().strip()
        if len(text) > 40:
            direct_pages[page_num] = text
        else:
            pix = page.get_pixmap(dpi=200)
            img_path = os.path.join(TMP_DIR, f"page_{os.getpid()}_{page_num}.png")
            pix.save(img_path)
            scan_jobs.append((page_num, img_path))
    doc.close()

    scanned_pages = {}
    if scan_jobs:
        def do_scan(job):
            page_num, img_path = job
            try:
                return page_num, read_image_content(img_path)
            finally:
                if os.path.exists(img_path):
                    os.remove(img_path)
        with ThreadPoolExecutor(max_workers=min(6, len(scan_jobs))) as pool:
            for page_num, text in pool.map(do_scan, scan_jobs):
                scanned_pages[page_num] = text

    text_parts = []
    for page_num in sorted(set(direct_pages) | set(scanned_pages)):
        if page_num in direct_pages:
            text_parts.append(f"[Page {page_num + 1}]\n{direct_pages[page_num]}")
        else:
            text_parts.append(f"[Page {page_num + 1} - scanned]\n{scanned_pages[page_num]}")
    return "\n\n".join(text_parts)


def process_multiple_uploads(filepaths):
    """Combine text from several files into one chapter body. Files are
    processed concurrently since each is an independent API round-trip."""
    def do_one(fp):
        try:
            return os.path.basename(fp), process_upload(fp)
        except Exception as e:
            return os.path.basename(fp), f"[Error reading file: {e}]"

    results = {}
    with ThreadPoolExecutor(max_workers=min(6, len(filepaths) or 1)) as pool:
        for name, text in pool.map(do_one, filepaths):
            results[name] = text

    # Preserve original file order in the combined output
    ordered = [f"=== {os.path.basename(fp)} ===\n{results[os.path.basename(fp)]}" for fp in filepaths]
    return "\n\n".join(ordered)
