"""MinIO object storage helper for MediSA FastAPI AI microservice."""

import io
import mimetypes
import os
from pathlib import Path
from typing import Optional, Tuple

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

try:
    from minio import Minio
    MINIO_SDK_AVAILABLE = True
except ImportError:
    Minio = None
    MINIO_SDK_AVAILABLE = False

_client = None
_bucket_ready = False

ROOT_DIR = Path(__file__).resolve().parent.parent


def _bool_env(name: str, default: str = "false") -> bool:
    return os.getenv(name, default).strip().lower() in ("1", "true", "yes", "on")


def normalize_object_key(object_key: str) -> str:
    """Normalize an object key and strip unsafe path traversal segments."""
    cleaned = str(object_key or "").replace("\\", "/").strip().lstrip("/")
    if cleaned.startswith("uploads/"):
        cleaned = cleaned[len("uploads/"):]
    parts = [p for p in cleaned.split("/") if p and p not in (".", "..")]
    return "/".join(parts)


def get_bucket_name() -> str:
    return os.getenv("MINIO_BUCKET", "medisa-media").strip() or "medisa-media"


def get_minio_client() -> Optional["Minio"]:
    global _client, _bucket_ready
    if not MINIO_SDK_AVAILABLE:
        return None
    endpoint = os.getenv("MINIO_ENDPOINT", "").strip()
    if not endpoint:
        return None
    if _client is None:
        _client = Minio(
            endpoint,
            access_key=os.getenv("MINIO_ACCESS_KEY", "minioadmin"),
            secret_key=os.getenv("MINIO_SECRET_KEY", "minioadmin123"),
            secure=_bool_env("MINIO_SECURE", "false"),
        )
    if not _bucket_ready:
        bucket = get_bucket_name()
        if not _client.bucket_exists(bucket):
            _client.make_bucket(bucket)
        _bucket_ready = True
    return _client


def _local_upload_dirs() -> list[Path]:
    return [
        Path("/app/backend_django/uploads"),
        Path("/app/uploads"),
        ROOT_DIR / "backend_django" / "uploads",
        ROOT_DIR / "uploads",
    ]


def _local_candidates(object_key: str) -> list[Path]:
    norm = normalize_object_key(object_key)
    if not norm:
        return []
    name = Path(norm).name
    candidates = []
    for base in _local_upload_dirs():
        candidates.extend([
            base / norm,
            base / "uploads" / norm,
            base / "uploads" / name,
            base / name,
        ])
    unique = []
    seen = set()
    for p in candidates:
        s = str(p)
        if s not in seen:
            unique.append(p)
            seen.add(s)
    return unique


def upload_bytes(object_key: str, data: bytes, content_type: str = "application/octet-stream") -> dict:
    """Upload bytes to MinIO, falling back to shared uploads dir if MinIO is unavailable."""
    key = normalize_object_key(object_key)
    if not key:
        raise ValueError("Invalid object key")

    minio_required = _bool_env("MINIO_REQUIRED", "false")
    try:
        client = get_minio_client()
        if client is not None:
            bucket = get_bucket_name()
            client.put_object(
                bucket,
                key,
                io.BytesIO(data),
                length=len(data),
                content_type=content_type or "application/octet-stream",
            )
            return {"backend": "minio", "bucket": bucket, "object_key": key}
        if minio_required:
            raise RuntimeError("MinIO client unavailable while MINIO_REQUIRED=true")
    except Exception as exc:
        if minio_required:
            raise RuntimeError(f"MinIO upload failed: {exc}") from exc

    target_dir = next((d for d in _local_upload_dirs() if d.exists()), ROOT_DIR / "backend_django" / "uploads")
    dest = target_dir / key
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)
    return {"backend": "local", "bucket": None, "object_key": key}


def download_bytes(object_key: str) -> Optional[Tuple[bytes, str]]:
    """Fetch object bytes from MinIO first, then fall back to local disk paths."""
    key = normalize_object_key(object_key)
    raw = str(object_key or "").replace("\\", "/").strip().lstrip("/")
    guessed_type, _ = mimetypes.guess_type(key or raw)
    default_mime = guessed_type or "application/octet-stream"

    try:
        client = get_minio_client()
        if client is not None:
            bucket = get_bucket_name()
            for candidate_key in [k for k in (key, raw) if k]:
                try:
                    resp = client.get_object(bucket, candidate_key)
                    try:
                        content = resp.read()
                        ctype = resp.headers.get("Content-Type") or default_mime
                        return content, ctype
                    finally:
                        resp.close()
                        resp.release_conn()
                except Exception:
                    continue
    except Exception:
        pass

    for path in _local_candidates(object_key):
        if path.exists() and path.is_file():
            return path.read_bytes(), default_mime
    return None
