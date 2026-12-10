"""Reduz e reempacota as texturas do pacote AK-74 para o GLB do jogo.

Uso: python ak74_textures.py <pasta textures_AK74> <pasta de saída>

Para cada material gera três JPEGs: albedo, normal e metallicRoughness no
formato do glTF (G = rugosidade, B = metalicidade). As variações de polímero
compartilham UV, então as que vieram sem algum mapa reaproveitam o da
variação "ameixa", como o próprio FBX já faz com os normais.
Chamado por build-ak74.mjs; precisa de Pillow.
"""

import os
import sys

from PIL import Image

PLUM = "AK-74_plum_furniture/AK-74_plum_furniture"
PLUM_MAG = "AK-74_plum_mag30rds/AK-74_plum_mag30rds"

# nome no GLB -> (albedo, normal, rugosidade, metalicidade, lado em pixels)
MATERIALS = {
    "body": ("body/body_Albedo", "body/body_Normal", "body/body_Roughness", "body/body_Metalness", 1024),
    "wood_classic": ("furniture_1/furniture_1_Albedo", "furniture_1/furniture_1_Normal", "furniture_1/furniture_1_Roughness", "furniture_1/furniture_1_Metalness", 1024),
    "wood_worn": ("furniture_2/furniture_2_Albedo", "furniture_2/furniture_2_Normal", "furniture_2/furniture_2_Roughness", "furniture_2/furniture_2_Metalness", 1024),
    "mag_bakelite": ("AK-74_mag_bak30rds/AK-74_mag_bak30rds_Albedo", "AK-74_mag_bak30rds/AK-74_mag_bak30rds_Normal", "AK-74_mag_bak30rds/AK-74_mag_bak30rds_Roughness", "AK-74_mag_bak30rds/AK-74_mag_bak30rds_Metalness", 512),
    "polymer_black": ("AK-74_polymer_furniture/AK-74_polymer_furniture_Albedo", "AK-74_polymer_furniture/AK-74_polymer_furniture_Normal", "AK-74_polymer_furniture/AK-74_polymer_furniture_Roughness", "AK-74_polymer_furniture/AK-74_polymer_furniture_Metalness", 1024),
    "polymer_plum": (PLUM + "_Albedo", PLUM + "_Normal", PLUM + "_Roughness", PLUM + "_Metalness", 1024),
    "polymer_brown": ("AK-74_polymer_brown_furniture/AK-74_polymer_brown_furniture_Albedo", PLUM + "_Normal", PLUM + "_Roughness", PLUM + "_Metalness", 1024),
    "mag_black": ("AK-74_polymer_mag30rds/AK-74_polymer_mag30rds_Albedo", PLUM_MAG + "_Normal", PLUM_MAG + "_Roughness", PLUM_MAG + "_Metalness", 512),
    "mag_plum": (PLUM_MAG + "_Albedo", PLUM_MAG + "_Normal", PLUM_MAG + "_Roughness", PLUM_MAG + "_Metalness", 512),
    "mag_brown": ("AK-74_brown_mag30rds/AK-74_brown_mag30rds_Albedo", PLUM_MAG + "_Normal", "AK-74_brown_mag30rds/AK-74_brown_mag30rds_Roughness", PLUM_MAG + "_Metalness", 512),
}


def find(root: str, stem: str) -> str:
    path = os.path.join(root, stem + ".png")
    if not os.path.isfile(path):
        raise FileNotFoundError(f"textura não encontrada: {path}")
    return path


def main() -> None:
    src, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    for name, (albedo, normal, rough, metal, size) in MATERIALS.items():
        dims = (size, size)
        Image.open(find(src, albedo)).convert("RGB").resize(dims, Image.LANCZOS).save(
            os.path.join(out, f"{name}_albedo.jpg"), quality=86, optimize=True, progressive=True)
        Image.open(find(src, normal)).convert("RGB").resize(dims, Image.LANCZOS).save(
            os.path.join(out, f"{name}_normal.jpg"), quality=92, optimize=True)
        g = Image.open(find(src, rough)).convert("L").resize(dims, Image.LANCZOS)
        b = Image.open(find(src, metal)).convert("L").resize(dims, Image.LANCZOS)
        r = Image.new("L", dims, 255)
        Image.merge("RGB", (r, g, b)).save(os.path.join(out, f"{name}_mr.jpg"), quality=90, optimize=True)
        print(f"  {name}: {size}px")


if __name__ == "__main__":
    main()
