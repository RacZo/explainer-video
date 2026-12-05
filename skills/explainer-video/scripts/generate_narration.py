# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = [
#   "kokoro-onnx>=0.4.9",
#   "numpy>=2.0.2",
# ]
# ///
"""Generate narration audio, synthesized transition SFX, and word/scene captions."""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import re
import sys
import urllib.request
import wave
from pathlib import Path
from typing import Any

import numpy as np

KOKORO_RELEASE_BASE = (
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
)
MODEL_FILES = {
    "int8": "kokoro-v1.0.int8.onnx",
    "fp16": "kokoro-v1.0.fp16.onnx",
    "fp32": "kokoro-v1.0.onnx",
}
VOICES_FILE = "voices-v1.0.bin"

INTER_SCENE_GAP_MS = 200
TAIL_BUFFER_MS = 450


def count_syllables(word: str) -> int:
    """Estimate syllable count via vowel-cluster heuristic for cadence weighting."""
    cleaned = re.sub(r"[^a-zA-Z0-9]", "", word.lower())
    if not cleaned:
        return 1
    if cleaned.isdigit():
        return max(1, len(cleaned))
    groups = re.findall(r"[aeiouy]+", cleaned)
    count = len(groups)
    if cleaned.endswith("e") and not cleaned.endswith("le") and count > 1:
        count -= 1
    return max(1, count)


def word_weight(word: str) -> float:
    """Compute relative spoken duration weight including punctuation pauses."""
    weight = float(count_syllables(word))
    if re.search(r"[,;:]$", word):
        weight += 0.45
    elif re.search(r"[.!?—]$", word):
        weight += 0.9
    return weight


def align_words_to_span(text: str, start_ms: int, end_ms: int) -> list[dict[str, Any]]:
    """Distribute word timestamps proportionally across [start_ms, end_ms]."""
    tokens = [tok for tok in text.strip().split() if tok]
    if not tokens:
        return []
    total_ms = max(1, end_ms - start_ms)
    weights = [word_weight(tok) for tok in tokens]
    total_weight = sum(weights) or float(len(tokens))

    words: list[dict[str, Any]] = []
    cursor = float(start_ms)
    for idx, (tok, w) in enumerate(zip(tokens, weights)):
        slice_ms = total_ms * (w / total_weight)
        w_start = int(round(cursor))
        cursor += slice_ms
        w_end = end_ms if idx == len(tokens) - 1 else max(w_start + 40, int(round(cursor)))
        words.append({"text": tok, "startMs": w_start, "endMs": min(end_ms, w_end)})
    return words


def align_words_whisper(audio_path: Path) -> list[dict[str, Any]]:
    """Compute exact millisecond word timestamps using optional faster-whisper."""
    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise RuntimeError(
            "faster-whisper is not installed. Run with: "
            "uv run --with faster-whisper skills/explainer-video/scripts/generate_narration.py --align whisper ..."
        ) from exc

    model = WhisperModel("base.en", device="cpu", compute_type="int8")
    segments, _ = model.transcribe(str(audio_path), word_timestamps=True)
    words: list[dict[str, Any]] = []
    for seg in segments:
        for w in seg.words or []:
            text = w.word.strip()
            if text:
                words.append(
                    {
                        "text": text,
                        "startMs": int(round(w.start * 1000)),
                        "endMs": max(int(round(w.start * 1000)) + 40, int(round(w.end * 1000))),
                    }
                )
    return words


def resolve_cached_or_download(url: str, filename: str, cache_dir: Path) -> Path:
    """Reuse legacy video-explainer or video-slater cache if present, else download atomically."""
    dest = cache_dir / filename
    if dest.exists() and dest.stat().st_size > 0:
        return dest

    for legacy_dir in ("video-explainer", "video-slater"):
        legacy_dest = Path.home() / ".cache" / legacy_dir / "kokoro" / filename
        if legacy_dest.exists() and legacy_dest.stat().st_size > 0:
            return legacy_dest

    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = dest.with_suffix(dest.suffix + ".tmp")
    print(f"Downloading {filename} to {dest}...", file=sys.stderr)
    req = urllib.request.Request(url, headers={"User-Agent": "explainer-video/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=300) as resp, tmp_path.open("wb") as out:
            while True:
                chunk = resp.read(1024 * 256)
                if not chunk:
                    break
                out.write(chunk)
        tmp_path.replace(dest)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink()
        raise
    return dest


def write_wav_pcm16(path: Path, samples: np.ndarray, sample_rate: int) -> None:
    """Write float32 audio samples [-1, 1] as a mono 16-bit PCM WAV file."""
    clean = np.nan_to_num(samples, nan=0.0, posinf=1.0, neginf=-1.0)
    clipped = np.clip(clean, -1.0, 1.0)
    pcm16 = (clipped * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm16.tobytes())


def read_wav_float32(raw_bytes: bytes) -> tuple[np.ndarray, int]:
    """Decode WAV bytes into mono float32 samples and sample rate."""
    with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        sample_rate = wf.getframerate()
        frames = wf.readframes(wf.getnframes())
    if sampwidth != 2:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth} bytes")
    data = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32767.0
    if channels > 1:
        data = data.reshape(-1, channels).mean(axis=1)
    return data, sample_rate


def make_whoosh(sample_rate: int, duration_s: float = 0.22) -> np.ndarray:
    """Synthesize a soft low-passed noise sweep whoosh using NumPy."""
    n = int(round(sample_rate * duration_s))
    rng = np.random.default_rng(42)
    noise = rng.normal(0.0, 1.0, n).astype(np.float32)
    # Two-pass moving average for warm airy timbre
    kernel = np.ones(18, dtype=np.float32) / 18.0
    smooth = np.convolve(np.convolve(noise, kernel, mode="same"), kernel, mode="same")
    env = np.maximum(0.0, np.sin(np.linspace(0.0, np.pi, n, dtype=np.float32))) ** 1.6
    peak = np.max(np.abs(smooth)) or 1.0
    return (smooth / peak) * env * 0.28


def make_pop(sample_rate: int, duration_s: float = 0.11) -> np.ndarray:
    """Synthesize a subtle pitch-dropping UI pop using NumPy."""
    n = int(round(sample_rate * duration_s))
    t = np.linspace(0.0, duration_s, n, dtype=np.float32)
    freq = 440.0 * np.exp(-10.0 * t) + 120.0
    phase = 2.0 * np.pi * np.cumsum(freq) / sample_rate
    env = np.exp(-26.0 * t) * np.minimum(1.0, t / 0.008)
    return np.sin(phase).astype(np.float32) * env * 0.30


def build_sfx_track(
    total_samples: int,
    sample_rate: int,
    scenes: list[dict[str, Any]],
    scene_timings: list[dict[str, Any]],
) -> np.ndarray:
    """Place subtle synthesized transition SFX at scene boundaries."""
    track = np.zeros(total_samples, dtype=np.float32)
    whoosh = make_whoosh(sample_rate)
    pop = make_pop(sample_rate)

    for idx in range(1, len(scenes)):
        sfx_kind = str(scenes[idx].get("sfx", "whoosh")).lower()
        if sfx_kind == "none":
            continue
        clip = pop if sfx_kind == "pop" else whoosh
        start_ms = scene_timings[idx]["startMs"]
        center_sample = int(round((start_ms / 1000.0) * sample_rate))
        offset = max(0, center_sample - len(clip) // 3)
        end = min(total_samples, offset + len(clip))
        if end > offset:
            track[offset:end] += clip[: end - offset]

    return np.clip(track, -1.0, 1.0)


def synthesize_scene_kokoro(
    kokoro: Any, text: str, voice: str, speed: float, lang: str
) -> tuple[np.ndarray, int]:
    """Synthesize a single scene with kokoro-onnx."""
    samples, sr = kokoro.create(text, voice=voice, speed=speed, lang=lang)
    return np.asarray(samples, dtype=np.float32), int(sr)


def synthesize_scene_openai(text: str, voice: str, speed: float) -> tuple[np.ndarray, int]:
    """Synthesize a single scene using OpenAI TTS API (WAV response)."""
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise RuntimeError(
            "OPENAI_API_KEY environment variable is required for --provider openai."
        )
    openai_voice = (
        voice
        if voice in {"alloy", "ash", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer"}
        else "nova"
    )
    payload = json.dumps(
        {
            "model": "gpt-4o-mini-tts",
            "input": text,
            "voice": openai_voice,
            "speed": max(0.25, min(4.0, speed)),
            "response_format": "wav",
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://api.openai.com/v1/audio/speech",
        data=payload,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        return read_wav_float32(resp.read())


def synthesize_scene_elevenlabs(text: str, voice: str) -> tuple[np.ndarray, int]:
    """Synthesize a single scene using ElevenLabs TTS API (PCM 24kHz)."""
    api_key = os.environ.get("ELEVENLABS_API_KEY")
    if not api_key:
        raise RuntimeError(
            "ELEVENLABS_API_KEY environment variable is required for --provider elevenlabs."
        )
    voice_id = voice if len(voice) >= 16 and voice.isalnum() else "21m00Tcm4TlvDq8ikWAM"
    payload = json.dumps(
        {
            "text": text,
            "model_id": "eleven_flash_v2_5",
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=pcm_24000",
        data=payload,
        headers={
            "xi-api-key": api_key,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        raw_pcm = resp.read()
    samples = np.frombuffer(raw_pcm, dtype=np.int16).astype(np.float32) / 32767.0
    return samples, 24000


def synthesize_scene_gemini(text: str, voice: str) -> tuple[np.ndarray, int]:
    """Synthesize a single scene using Gemini TTS API (PCM 24kHz)."""
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY environment variable is required for --provider gemini."
        )
    gemini_voice = (
        voice
        if voice in {"Kore", "Puck", "Charon", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr"}
        else "Kore"
    )
    payload = json.dumps(
        {
            "contents": [{"parts": [{"text": text}]}],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {
                    "voiceConfig": {
                        "prebuiltVoiceConfig": {"voiceName": gemini_voice}
                    }
                },
            },
        }
    ).encode("utf-8")
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"gemini-2.5-flash-preview-tts:generateContent?key={api_key}"
    )
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    part = data["candidates"][0]["content"]["parts"][0]["inlineData"]
    raw_pcm = base64.b64decode(part["data"])
    samples = np.frombuffer(raw_pcm, dtype=np.int16).astype(np.float32) / 32767.0
    return samples, 24000


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Generate Explainer Video narration audio, SFX, and word-level captions."
    )
    parser.add_argument("--manifest", help="Path to manifest.json")
    parser.add_argument("--storyboard", help="Alias for --manifest")
    parser.add_argument("--out-dir", required=True, help="Output directory")
    parser.add_argument(
        "--provider",
        choices=["kokoro", "openai", "elevenlabs", "gemini"],
        default="kokoro",
        help="TTS provider (default: kokoro)",
    )
    parser.add_argument("--voice", default=None, help="Voice ID override")
    parser.add_argument("--speed", type=float, default=None, help="Speech speed override")
    parser.add_argument("--lang", default="en-us", help="Kokoro language code (default: en-us)")
    parser.add_argument(
        "--model-variant",
        choices=["int8", "fp16", "fp32"],
        default="int8",
        help="Kokoro ONNX model variant (default: int8)",
    )
    parser.add_argument(
        "--align",
        choices=["syllable", "whisper"],
        default="syllable",
        help="Word alignment strategy (default: syllable)",
    )
    parser.add_argument(
        "--no-sfx",
        action="store_true",
        help="Skip synthesizing transition SFX audio track",
    )
    parser.add_argument(
        "--cache-dir",
        default=str(Path.home() / ".cache" / "explainer-video" / "kokoro"),
        help="Model cache directory for Kokoro ONNX files",
    )
    args = parser.parse_args()

    manifest_arg = args.manifest or args.storyboard
    if not manifest_arg:
        parser.error("--manifest <path> is required.")

    manifest_path = Path(manifest_arg).resolve()
    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    scenes = manifest.get("scenes", [])
    if not scenes:
        raise ValueError("Manifest contains no scenes.")

    voice = args.voice or manifest.get("voice") or "af_heart"
    speed = float(args.speed if args.speed is not None else manifest.get("speed", 1.05))

    kokoro_instance = None
    if args.provider == "kokoro":
        from kokoro_onnx import Kokoro

        cache_dir = Path(args.cache_dir).expanduser().resolve()
        model_filename = MODEL_FILES[args.model_variant]
        model_path = resolve_cached_or_download(
            f"{KOKORO_RELEASE_BASE}/{model_filename}", model_filename, cache_dir
        )
        voices_path = resolve_cached_or_download(
            f"{KOKORO_RELEASE_BASE}/{VOICES_FILE}", VOICES_FILE, cache_dir
        )
        kokoro_instance = Kokoro(str(model_path), str(voices_path))

    audio_chunks: list[np.ndarray] = []
    all_words: list[dict[str, Any]] = []
    scene_timings: list[dict[str, Any]] = []
    sample_rate: int | None = None
    cursor_ms = 0

    for idx, scene in enumerate(scenes):
        narration = str(scene.get("narration", "")).strip()
        if not narration:
            raise ValueError(f"Scene {idx} ({scene.get('id', 'unknown')}) has empty narration.")

        if args.provider == "kokoro":
            samples, sr = synthesize_scene_kokoro(kokoro_instance, narration, voice, speed, args.lang)
        elif args.provider == "openai":
            samples, sr = synthesize_scene_openai(narration, voice, speed)
        elif args.provider == "elevenlabs":
            samples, sr = synthesize_scene_elevenlabs(narration, voice)
        else:
            samples, sr = synthesize_scene_gemini(narration, voice)

        if sample_rate is None:
            sample_rate = sr
        elif sr != sample_rate:
            raise ValueError(f"Inconsistent sample rate across scenes: {sr} vs {sample_rate}")

        spoken_ms = int(round((len(samples) / sample_rate) * 1000))
        scene_start_ms = cursor_ms
        spoken_end_ms = scene_start_ms + spoken_ms

        all_words.extend(align_words_to_span(narration, scene_start_ms, spoken_end_ms))
        audio_chunks.append(samples)

        gap_ms = TAIL_BUFFER_MS if idx == len(scenes) - 1 else INTER_SCENE_GAP_MS
        gap_samples = int(round((gap_ms / 1000.0) * sample_rate))
        audio_chunks.append(np.zeros(gap_samples, dtype=np.float32))

        scene_end_ms = spoken_end_ms + gap_ms
        scene_timings.append(
            {
                "id": scene.get("id", f"scene-{idx + 1}"),
                "index": idx,
                "startMs": scene_start_ms,
                "endMs": scene_end_ms,
            }
        )
        cursor_ms = scene_end_ms

    assert sample_rate is not None
    full_audio = np.concatenate(audio_chunks)
    total_duration_ms = int(round((len(full_audio) / sample_rate) * 1000))
    if scene_timings:
        scene_timings[-1]["endMs"] = total_duration_ms

    audio_path = out_dir / "narration.wav"
    write_wav_pcm16(audio_path, full_audio, sample_rate)

    if args.align == "whisper":
        all_words = align_words_whisper(audio_path)

    sfx_file: str | None = None
    if not args.no_sfx and len(scenes) > 1:
        sfx_track = build_sfx_track(len(full_audio), sample_rate, scenes, scene_timings)
        sfx_path = out_dir / "sfx.wav"
        write_wav_pcm16(sfx_path, sfx_track, sample_rate)
        sfx_file = "sfx.wav"

    captions_payload = {
        "audioFile": "narration.wav",
        "sfxFile": sfx_file,
        "provider": args.provider,
        "align": args.align,
        "voice": voice,
        "speed": speed,
        "sampleRate": sample_rate,
        "durationMs": total_duration_ms,
        "durationSec": round(total_duration_ms / 1000.0, 2),
        "words": all_words,
        "scenes": scene_timings,
    }
    captions_path = out_dir / "captions.json"
    captions_path.write_text(json.dumps(captions_payload, indent=2) + "\n", encoding="utf-8")

    summary = {
        "audioPath": str(audio_path),
        "sfxPath": str(out_dir / sfx_file) if sfx_file else None,
        "captionsPath": str(captions_path),
        "provider": args.provider,
        "align": args.align,
        "voice": voice,
        "durationSec": captions_payload["durationSec"],
        "wordCount": len(all_words),
        "sceneCount": len(scene_timings),
    }
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
