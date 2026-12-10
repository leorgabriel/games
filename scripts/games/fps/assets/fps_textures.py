"""Reduz e reempacota texturas PBR para os GLBs do FPS.

Uso: python fps_textures.py <trabalhos.json> <pasta de saída>

Cada trabalho: {"name", "size", "albedo", "normal"?, "mr"?, "metallic"?, "roughness"?, "normalSize"?, "mrSize"?}
- "mr" é um mapa já no formato do glTF (G = rugosidade, B = metalicidade).
- Sem "mr", ele é montado com "roughness" e "metallic" (cada um opcional).
Grava <name>_albedo.jpg, <name>_normal.jpg e <name>_mr.jpg. Chamado pelos build-*.mjs; precisa de Pillow.
"""

import json
import os
import sys

from PIL import Image

Image.MAX_IMAGE_PIXELS = None


def load(path: str, mode: str, size: int) -> Image.Image:
    return Image.open(path).convert(mode).resize((size, size), Image.LANCZOS)


def main() -> None:
    jobs = json.load(open(sys.argv[1], encoding="utf-8"))
    out = sys.argv[2]
    os.makedirs(out, exist_ok=True)
    for job in jobs:
        name, size = job["name"], job["size"]
        load(job["albedo"], "RGB", size).save(os.path.join(out, f"{name}_albedo.jpg"), quality=86, optimize=True, progressive=True)
        if job.get("normal"):
            load(job["normal"], "RGB", job.get("normalSize", size)).save(os.path.join(out, f"{name}_normal.jpg"), quality=90, optimize=True)
        mr_size = job.get("mrSize", max(256, size // 2))
        if job.get("mr"):
            load(job["mr"], "RGB", mr_size).save(os.path.join(out, f"{name}_mr.jpg"), quality=88, optimize=True)
        elif job.get("roughness") or job.get("metallic"):
            g = load(job["roughness"], "L", mr_size) if job.get("roughness") else Image.new("L", (mr_size, mr_size), 200)
            b = load(job["metallic"], "L", mr_size) if job.get("metallic") else Image.new("L", (mr_size, mr_size), 0)
            Image.merge("RGB", (Image.new("L", (mr_size, mr_size), 255), g, b)).save(os.path.join(out, f"{name}_mr.jpg"), quality=88, optimize=True)
        print(f"  {name}: {size}px")


if __name__ == "__main__":
    main()
