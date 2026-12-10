"""Record the spoken explanations as MP3 with Microsoft neural voices.

    pip install edge-tts
    python scripts/narration_audio.py          # only missing files
    python scripts/narration_audio.py --force  # re-record everything

Writes public/audio/<locale>/<key>.mp3 and app/lib/narration-manifest.json,
and deletes recordings whose text no longer exists.
"""
import asyncio, json, pathlib, subprocess, sys

import edge_tts

ROOT = pathlib.Path(__file__).resolve().parent.parent
AUDIO = ROOT / "public" / "audio"
MANIFEST = ROOT / "app" / "lib" / "narration-manifest.json"
VOICES = {"ar": "ar-IQ-RanaNeural", "en": "en-US-AvaMultilingualNeural"}
RATE = {"ar": "-4%", "en": "-2%"}


def texts():
    npx = "npx.cmd" if sys.platform == "win32" else "npx"
    out = subprocess.run([npx, "-y", "tsx", "scripts/narration-texts.ts"], cwd=ROOT,
                         capture_output=True, check=True).stdout
    return json.loads(out.decode("utf-8"))


async def record(item, force, sem):
    path = AUDIO / item["locale"] / f"{item['key']}.mp3"
    if path.exists() and path.stat().st_size > 0 and not force:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    async with sem:
        for attempt in range(3):
            try:
                await edge_tts.Communicate(item["text"], VOICES[item["locale"]], rate=RATE[item["locale"]]).save(str(path))
                return True
            except Exception as error:  # network hiccup: retry
                if attempt == 2:
                    raise
                print("retry", item["key"], error)
                await asyncio.sleep(2)


async def main():
    force = "--force" in sys.argv
    items = texts()
    sem = asyncio.Semaphore(4)
    made = await asyncio.gather(*(record(item, force, sem) for item in items))
    keep = {(i["locale"], i["key"]) for i in items}
    for mp3 in AUDIO.glob("*/*.mp3"):
        if (mp3.parent.name, mp3.stem) not in keep:
            mp3.unlink()
    manifest = {}
    for item in items:
        manifest.setdefault(item["locale"], [])
        if item["key"] not in manifest[item["locale"]]:
            manifest[item["locale"]].append(item["key"])
    MANIFEST.write_text(json.dumps({k: sorted(v) for k, v in manifest.items()}, indent=1) + "\n", encoding="utf-8")
    size = sum(p.stat().st_size for p in AUDIO.glob("*/*.mp3")) / 1e6
    print(f"recorded {sum(made)} new, {len(items)} total, {size:.1f} MB")


asyncio.run(main())
