"""
Blender 5.2 headless decimation & semantic-layer baking script for Isle Settlers.

Invoked by `scripts/build-models.mjs`:
  blender --background --python scripts/blender_decimate.py -- --config <path/to/config.json>

For each piece, terrain tile, and prop:
1. Imports the highest-priority upstream `.glb` (or extracts the named prototype from
   `isle-settlers-catan-kit.glb` when individual tile workshop `.glb`s are not yet present).
2. Strips studio backdrops, lights, armatures, debug icospheres, and baked static smoke spheres.
3. Extracts animated child sub-parts (`Piece_City` war flag, `Piece_Metropolis` astrolabe crown,
   `Tile_Fields` 4-sail windmill rotor with exact PCA axle vector) around their true local pivots.
4. Splits faces by material slot so material boundaries never bleed during decimation, collapses
   redundant micro-bevel subdivisions, and decimates each asset into its target triangle budget
   (`1,500–4,500` tris per piece, `2,000–4,500` tris per tile).
5. Bakes procedural two-tone masonry/timber/foliage colors + subtle AO/bevel relief into `COLOR_0`
   vertex colors and merges into clean semantic layers (`__static`, `__tint`, `__glow`, `__track`)
   for ultra-low draw-call `InstancedMesh` rendering in Three.js (WebGPU & WebGL2).
"""

import os
import sys
import json
import math
import bpy
import bmesh
from mathutils import Vector, Matrix, noise

# Complete ground-truth material palette from upstream Blender studio_kit & workshops:
# name -> (hex_main, hex_alt, roughness, metallic, em_hex, em_strength)
MATERIAL_PALETTE = {
    "Mat_Beach_Sand": ("#dec892", "#cab179", 0.80, 0.00, "#000000", 0.0),
    "Mat_Black_Hull": ("#262229", "#1a171c", 0.55, 0.00, "#000000", 0.0),
    "Mat_Brick_Clay": ("#c9643b", "#a64b28", 0.64, 0.00, "#000000", 0.0),
    "Mat_Burlap_Sack": ("#b89358", "#997640", 0.85, 0.00, "#000000", 0.0),
    "Mat_Burlap_Patch": ("#8f6532", "#6e4b22", 0.88, 0.00, "#000000", 0.0),
    "Mat_Cactus_Green": ("#448c4f", "#316e3b", 0.62, 0.00, "#000000", 0.0),
    "Mat_Crimson_Trim": ("#c22b32", "#961c22", 0.45, 0.00, "#000000", 0.0),
    "Mat_Desert_Base": ("#e6d29e", "#d1b87d", 0.80, 0.00, "#000000", 0.0),
    "Mat_Desert_Dune": ("#dcba86", "#be9964", 0.88, 0.00, "#000000", 0.0),
    "Mat_Desert_Sandstone": ("#c99b68", "#a37444", 0.80, 0.00, "#000000", 0.0),
    "Mat_Driftwood": ("#947d64", "#725c46", 0.84, 0.00, "#000000", 0.0),
    "Mat_Fields_Base": ("#e3b849", "#c9992e", 0.74, 0.00, "#000000", 0.0),
    "Mat_Fog_Cloud": ("#e6f2fa", "#cde0ed", 0.90, 0.00, "#000000", 0.0),
    "Mat_Fog_Sea": ("#8eb0c6", "#7396ad", 0.35, 0.00, "#000000", 0.0),
    "Mat_Forest_Base": ("#409652", "#2f753e", 0.72, 0.00, "#000000", 0.0),
    "Mat_Gold_Nugget": ("#ffd242", "#e6a817", 0.22, 0.92, "#593d00", 0.22),
    "Mat_Gold_Antique": ("#d48a17", "#ad660b", 0.33, 0.88, "#2e1a00", 0.07),
    "Mat_Gold_Valley": ("#7d5e36", "#614726", 0.78, 0.00, "#000000", 0.0),
    "Mat_Hex_Rim": ("#cbbfa6", "#b5a489", 0.68, 0.00, "#000000", 0.0),
    "Mat_Hills_Base": ("#c7683e", "#a84f2b", 0.76, 0.00, "#000000", 0.0),
    "Mat_Iron_Dark": ("#3a3e47", "#282b32", 0.38, 0.82, "#000000", 0.0),
    "Mat_Kiln_Glow": ("#ff8c24", "#ff5500", 0.25, 0.00, "#ff6a00", 4.0),
    "Mat_Kiln_Stone": ("#7d7268", "#635950", 0.80, 0.00, "#000000", 0.0),
    "Mat_Knight_Steel": ("#cfd8e3", "#a3aeb9", 0.24, 0.88, "#000000", 0.0),
    "Mat_Chainmail_Iron": ("#656c78", "#434952", 0.34, 0.88, "#000000", 0.0),
    "Mat_Metropolis_Gold": ("#ffd042", "#e5a519", 0.22, 0.90, "#593a00", 0.20),
    "Mat_Mortar_Dark": ("#3d3834", "#2e2a27", 0.92, 0.00, "#000000", 0.0),
    "Mat_Mountain_Base": ("#828894", "#676d78", 0.78, 0.00, "#000000", 0.0),
    "Mat_Oasis_Water": ("#26b0c9", "#1b89a3", 0.12, 0.00, "#000000", 0.0),
    "Mat_Ore_Crystal": ("#5994ff", "#8cbaff", 0.16, 0.35, "#2c68eb", 0.85),
    "Mat_Palm_Leaf": ("#4d9946", "#357830", 0.58, 0.00, "#000000", 0.0),
    "Mat_Pasture_Base": ("#8ac466", "#6ea84c", 0.75, 0.00, "#000000", 0.0),
    "Mat_Piece_Tintable": ("#ffffff", "#ebebeb", 0.38, 0.00, "#000000", 0.0),
    "Mat_Pine_Dark": ("#348549", "#266837", 0.66, 0.00, "#000000", 0.0),
    "Mat_Pine_Light": ("#58b862", "#42964c", 0.64, 0.00, "#000000", 0.0),
    "Mat_Plaster_Cream": ("#f4eee1", "#e2d7c3", 0.72, 0.00, "#000000", 0.0),
    "Mat_Robber_Cloak": ("#38343b", "#272429", 0.76, 0.00, "#000000", 0.0),
    "Mat_Robber_Mantle": ("#564942", "#3d332e", 0.70, 0.00, "#000000", 0.0),
    "Mat_Robber_Tunic": ("#665c4e", "#4b4338", 0.82, 0.00, "#000000", 0.0),
    "Mat_Robber_Mask": ("#a12b2b", "#701919", 0.72, 0.00, "#000000", 0.0),
    "Mat_Robber_Eye": ("#ffd166", "#ffa62b", 0.15, 0.00, "#ffb238", 1.35),
    "Mat_Hood_Shadow": ("#0b090e", "#060508", 0.99, 0.00, "#000000", 0.0),
    "Mat_Bandit_Skin": ("#ba8664", "#946446", 0.64, 0.00, "#000000", 0.0),
    "Mat_Visage_Skin": ("#d8a886", "#bc8866", 0.58, 0.00, "#000000", 0.0),
    "Mat_Brass_Aged": ("#dda93b", "#aa7b1f", 0.26, 0.88, "#000000", 0.0),
    "Mat_Ruby_Gem": ("#e6263a", "#991020", 0.12, 0.10, "#660914", 0.25),
    "Mat_Emerald_Gem": ("#22b06c", "#0f6e40", 0.12, 0.10, "#084225", 0.20),
    "Mat_Canyon_Ochre": ("#b88454", "#8f6138", 0.82, 0.00, "#000000", 0.0),
    "Mat_Rock_Dark": ("#5e6470", "#454a54", 0.78, 0.00, "#000000", 0.0),
    "Mat_Sail_Canvas": ("#fbf6e8", "#ede3cc", 0.72, 0.00, "#000000", 0.0),
    "Mat_Sail_Seam": ("#ede2ca", "#d8cab0", 0.80, 0.00, "#000000", 0.0),
    "Mat_Hemp_Rope": ("#d8b77a", "#af8e54", 0.84, 0.00, "#000000", 0.0),
    "Mat_Rope_Hemp": ("#ba9765", "#98784a", 0.74, 0.00, "#000000", 0.0),
    "Mat_Sheep_Face": ("#3b3531", "#2b2623", 0.65, 0.00, "#000000", 0.0),
    "Mat_Slate_Roof": ("#454d59", "#343b45", 0.58, 0.00, "#000000", 0.0),
    "Mat_Snow_Cap": ("#f5f8fc", "#e3ebf5", 0.48, 0.00, "#000000", 0.0),
    "Mat_Stone_Trim": ("#a6a096", "#8c857a", 0.76, 0.00, "#000000", 0.0),
    "Mat_Stone_Warm": ("#b5a795", "#968775", 0.78, 0.00, "#000000", 0.0),
    "Mat_Marble_White": ("#f5f2eb", "#e3ddd1", 0.34, 0.00, "#000000", 0.0),
    "Mat_Marble_Cream": ("#e8dec9", "#cfc2aa", 0.52, 0.00, "#000000", 0.0),
    "Mat_Lapis_Mosaic": ("#2452b3", "#16357a", 0.38, 0.06, "#000000", 0.0),
    "Mat_Leather_Dark": ("#4f3222", "#382216", 0.52, 0.00, "#000000", 0.0),
    "Mat_Leather_Tan": ("#875838", "#643f26", 0.52, 0.00, "#000000", 0.0),
    "Mat_Wheat_Gold": ("#ebb93b", "#cf941f", 0.66, 0.00, "#000000", 0.0),
    "Mat_Wood_Bark": ("#5c3c26", "#452b1a", 0.82, 0.00, "#000000", 0.0),
    "Mat_Wood_Plank": ("#966843", "#784f30", 0.66, 0.00, "#000000", 0.0),
    "Mat_Wood_Teak": ("#805333", "#664025", 0.66, 0.00, "#000000", 0.0),
    "Mat_Wool_White": ("#f7f5ed", "#e6e1d3", 0.88, 0.00, "#000000", 0.0),
    "Mat_Pirate_Deck": ("#8d6341", "#6f4c30", 0.60, 0.00, "#000000", 0.0),
    "Mat_Pirate_Keel": ("#211d20", "#161316", 0.80, 0.00, "#000000", 0.0),
    "Mat_Pirate_Oak_Dark": ("#3b3539", "#2c272b", 0.46, 0.00, "#000000", 0.0),
    "Mat_Pirate_Oak_Mid": ("#4e433f", "#3a312e", 0.48, 0.00, "#000000", 0.0),
    "Mat_Pirate_Oak_Slate": ("#434651", "#32353e", 0.45, 0.00, "#000000", 0.0),
    "Mat_Pirate_Sail_Black": ("#3d3a43", "#2e2b34", 0.62, 0.00, "#000000", 0.0),
    "Mat_Pirate_Sail_Patch": ("#575055", "#443e43", 0.70, 0.00, "#000000", 0.0),
    "Mat_Pirate_Wale": ("#332d31", "#252024", 0.36, 0.00, "#000000", 0.0),
    # Warm Emissive Materials
    "Mat_Window_Warm": ("#ffd275", "#ffb340", 0.20, 0.00, "#ffaa33", 2.8),
    "Mat_Window_Ember": ("#8c3208", "#662004", 0.40, 0.00, "#d94b04", 1.2),
    "Mat_Glow_Chapel": ("#ffbc42", "#ff9914", 0.20, 0.00, "#ff6a08", 3.2),
    "Mat_Glow_Keep": ("#ffb538", "#ff9110", 0.20, 0.00, "#ff6206", 2.4),
    "Mat_Glow_Rose": ("#ffc44d", "#ffa31a", 0.18, 0.00, "#ff730a", 3.6),
    "Mat_Torch_Ember": ("#992205", "#661402", 0.70, 0.00, "#ff3300", 3.2),
    "Mat_Torch_Inner": ("#fff275", "#ffd633", 0.10, 0.00, "#ffc414", 6.8),
    "Mat_Torch_Outer": ("#ff5514", "#ff2a00", 0.25, 0.00, "#ff3300", 2.9),
    "Mat_Lantern_Glow": ("#ffe8b0", "#ffc157", 0.18, 0.00, "#ffb84d", 3.9),
    "Mat_Lantern_Glass": ("#ffecc2", "#ffc966", 0.10, 0.00, "#ffa028", 1.8),
    "Mat_Flame_Core": ("#fff7c9", "#ffd966", 0.15, 0.00, "#ffea8a", 8.0),
    "Mat_Flame_Outer": ("#ff801a", "#ff4000", 0.25, 0.00, "#ff6e0a", 5.0),
    "Mat_Flame_Core_0": ("#fff5c4", "#ffd966", 0.12, 0.00, "#ffeea8", 8.0),
    "Mat_Flame_Core_1": ("#fff5c4", "#ffd966", 0.12, 0.00, "#ffe4a0", 8.0),
    "Mat_Flame_Core_2": ("#fff5c4", "#ffd966", 0.12, 0.00, "#ffd694", 8.0),
    "Mat_Flame_Halo_0": ("#ff6a14", "#ff3d00", 0.18, 0.00, "#ff5508", 4.5),
    "Mat_Flame_Halo_1": ("#ff6a14", "#ff3d00", 0.18, 0.00, "#ff5508", 4.5),
    "Mat_Flame_Halo_2": ("#ff6a14", "#ff3d00", 0.18, 0.00, "#ff5508", 4.5),
    "Mat_Cabin_Win_0": ("#ffc466", "#ee8f28", 0.16, 0.00, "#ff9c28", 2.2),
    "Mat_Cabin_Win_1": ("#ffc466", "#ee8f28", 0.16, 0.00, "#ff9c28", 2.2),
    "Mat_Cabin_Win_2": ("#ffc466", "#ee8f28", 0.16, 0.00, "#ff9c28", 2.0),
    # 09-hills .. 17-harbor bespoke workshop materials
    "Mat_Brick_Fired_Dark": ("#a6482c", "#82351e", 0.68, 0.00, "#000000", 0.0),
    "Mat_Brick_Terracotta_Warm": ("#df7648", "#bd5930", 0.66, 0.00, "#000000", 0.0),
    "Mat_Clay_Ochre": ("#db7d42", "#b85e28", 0.74, 0.00, "#000000", 0.0),
    "Mat_Clay_Raw": ("#d2693e", "#ae4e28", 0.76, 0.00, "#000000", 0.0),
    "Mat_Clay_Wet": ("#9c4026", "#752c17", 0.45, 0.00, "#000000", 0.0),
    "Mat_Hills_Terracotta": ("#cc6b42", "#a8512e", 0.76, 0.00, "#000000", 0.0),
    "Mat_Kiln_Soot": ("#2b2523", "#1a1615", 0.90, 0.00, "#000000", 0.0),
    "Mat_Stone_Sandstone": ("#ba9b7c", "#99795b", 0.78, 0.00, "#000000", 0.0),
    "Mat_Kiln_Ember_Pulse": ("#ff7a24", "#ff4800", 0.25, 0.00, "#ff4800", 5.6),
    "Mat_Kiln_Ember_Wall": ("#cc440a", "#992804", 0.35, 0.00, "#ff4400", 2.4),
    "Mat_Kiln_Flame_Inner": ("#fff078", "#ffc424", 0.12, 0.00, "#ffba14", 9.5),
    "Mat_Kiln_Flame_Outer": ("#ff5514", "#d91800", 0.20, 0.00, "#ff3800", 4.8),
    "Mat_Fields_GoldenEarth": ("#dba23b", "#b88224", 0.76, 0.00, "#000000", 0.0),
    "Mat_Wheat_RipeGold": ("#ffd859", "#eab026", 0.44, 0.00, "#000000", 0.0),
    "Mat_Wheat_Stalk": ("#f0be46", "#cf9826", 0.52, 0.00, "#000000", 0.0),
    "Mat_Slate_Shingle": ("#525a66", "#3c434d", 0.58, 0.00, "#000000", 0.0),
    "Mat_Shingle_Warm": ("#6e6055", "#54483f", 0.62, 0.00, "#000000", 0.0),
    "Mat_Glow_CandleCore": ("#ffe074", "#ffb028", 0.14, 0.00, "#ff7b08", 6.8),
    "Mat_Forest_Moss": ("#52a844", "#3d8632", 0.78, 0.00, "#000000", 0.0),
    "Mat_Moss_Bright": ("#76c84e", "#5aa339", 0.74, 0.00, "#000000", 0.0),
    "Mat_Pine_Deep": ("#3a9450", "#2c763e", 0.66, 0.00, "#000000", 0.0),
    "Mat_Pine_Mid": ("#50b560", "#3d944b", 0.64, 0.00, "#000000", 0.0),
    "Mat_Pine_Fresh": ("#6ed66c", "#54b355", 0.62, 0.00, "#000000", 0.0),
    "Mat_Log_Heartwood": ("#d9a86c", "#b88349", 0.62, 0.00, "#000000", 0.0),
    "Mat_Log_RingDark": ("#8c5832", "#6e4324", 0.68, 0.00, "#000000", 0.0),
    "Mat_River_Rock": ("#565c63", "#3e434a", 0.58, 0.00, "#000000", 0.0),
    "Mat_Stream_Water": ("#248294", "#165c69", 0.10, 0.05, "#000000", 0.0),
    "Mat_Mushroom_Red": ("#cf2e25", "#a31e18", 0.42, 0.00, "#000000", 0.0),
    "Mat_Mushroom_Gold": ("#dba032", "#b57d1e", 0.48, 0.00, "#000000", 0.0),
    "Mat_Flame_Inner": ("#fff599", "#ffcb38", 0.08, 0.00, "#ffae00", 10.5),
    "Mat_Fire_Ember": ("#8f2408", "#5c1202", 0.72, 0.00, "#ff2a00", 3.3),
    "Mat_Meadow_Lush": ("#74b344", "#4b8429", 0.82, 0.00, "#000000", 0.0),
    "Mat_Grass_Tuft": ("#84c24e", "#56912e", 0.72, 0.00, "#000000", 0.0),
    "Mat_Cotswold_Stone": ("#c6b497", "#a49174", 0.74, 0.00, "#000000", 0.0),
    "Mat_Slate_Cottage": ("#4b5664", "#343d48", 0.58, 0.00, "#000000", 0.0),
    "Mat_Hay_Gold": ("#e3b548", "#b58325", 0.84, 0.00, "#000000", 0.0),
    "Mat_Flower_White": ("#fbf8f0", "#e6dfd0", 0.52, 0.00, "#000000", 0.0),
    "Mat_Flower_Yellow": ("#fad234", "#e0a414", 0.50, 0.00, "#000000", 0.0),
    "Mat_Wool_Cream": ("#f9f5ea", "#e4dac7", 0.86, 0.00, "#000000", 0.0),
    "Mat_Wool_Warm": ("#f0e6d2", "#d8c9b0", 0.87, 0.00, "#000000", 0.0),
    "Mat_Sheep_Dark": ("#302926", "#201b19", 0.64, 0.00, "#000000", 0.0),
    "Mat_Sheep_Hoof": ("#1d1918", "#120f0f", 0.40, 0.00, "#000000", 0.0),
    "Mat_Eye_Gloss": ("#121012", "#080708", 0.08, 0.00, "#000000", 0.0),
    "Mat_Copper_Vane": ("#e09244", "#b56924", 0.24, 0.90, "#000000", 0.0),
    "Mat_Trough_Water": ("#2ea2b8", "#1c7487", 0.08, 0.00, "#000000", 0.0),
    "Mat_Water_Ripple": ("#caf5fc", "#86dce8", 0.10, 0.00, "#6fd0e2", 0.22),
    "Mat_Lantern_Core": ("#ffca58", "#ff9924", 0.14, 0.00, "#ff6e0a", 4.8),
    "Mat_Lantern_Flame": ("#fff480", "#ffc424", 0.10, 0.00, "#ffaa00", 6.2),
    "Mat_Granite_Light": ("#85909e", "#697382", 0.68, 0.00, "#000000", 0.0),
    "Mat_Granite_Mid": ("#646f80", "#4b5463", 0.72, 0.00, "#000000", 0.0),
    "Mat_Slate_Dark": ("#404856", "#2b313c", 0.76, 0.00, "#000000", 0.0),
    "Mat_Alpine_Snow": ("#ebf2fc", "#cad9ed", 0.50, 0.00, "#000000", 0.0),
    "Mat_Ice_Glaze": ("#cce8fc", "#9bcaf0", 0.18, 0.00, "#000000", 0.0),
    "Mat_Tunnel_Abyss": ("#0c0f16", "#06080c", 0.96, 0.00, "#000000", 0.0),
    "Mat_Crystal_Outer": ("#2978ff", "#1452cc", 0.14, 0.12, "#0a44d6", 0.65),
    "Mat_Crystal_Core_0": ("#8cf5ff", "#42d4ff", 0.10, 0.00, "#1ec2ff", 4.9),
    "Mat_Crystal_Core_1": ("#8cf5ff", "#42d4ff", 0.10, 0.00, "#1ec2ff", 3.0),
    "Mat_Crystal_Core_2": ("#8cf5ff", "#42d4ff", 0.10, 0.00, "#1ec2ff", 5.5),
    "Mat_Crystal_Core_Cart": ("#9af8ff", "#4cd8ff", 0.10, 0.00, "#28ccff", 3.2),
    "Mat_Sand_Gold": ("#ebc075", "#ca9249", 0.76, 0.00, "#000000", 0.0),
    "Mat_Sand_Wet": ("#9c7440", "#7d5a2e", 0.42, 0.00, "#000000", 0.0),
    "Mat_Sandstone_Block": ("#dba96c", "#ba8449", 0.76, 0.00, "#000000", 0.0),
    "Mat_Sandstone_Warm": ("#c88f52", "#a36d37", 0.78, 0.00, "#000000", 0.0),
    "Mat_Sandstone_Ruin": ("#e2be88", "#c0965c", 0.72, 0.00, "#000000", 0.0),
    "Mat_Desert_Mortar": ("#6e5338", "#543d27", 0.92, 0.00, "#000000", 0.0),
    "Mat_Oasis_Deep": ("#10768a", "#0a5363", 0.12, 0.00, "#000000", 0.0),
    "Mat_Oasis_Pool": ("#22d0e0", "#1398ad", 0.08, 0.00, "#0d788a", 0.30),
    "Mat_Oasis_Ripple": ("#c4f9ff", "#7ee6f5", 0.08, 0.00, "#56dff2", 0.55),
    "Mat_Palm_Frond": ("#4c9139", "#336e24", 0.52, 0.00, "#000000", 0.0),
    "Mat_Palm_Trunk": ("#6e492e", "#4f321d", 0.84, 0.00, "#000000", 0.0),
    "Mat_Cactus_Rib": ("#3b7d3e", "#285e2b", 0.56, 0.00, "#000000", 0.0),
    "Mat_Date_Fruit": ("#9c4e1c", "#73340e", 0.38, 0.00, "#000000", 0.0),
    "Mat_Tent_Cream": ("#f2e3c6", "#d9c49e", 0.74, 0.00, "#000000", 0.0),
    "Mat_Tent_Fabric": ("#d96230", "#b3431b", 0.76, 0.00, "#000000", 0.0),
    "Mat_Copper_Brazier": ("#cf7640", "#994e24", 0.28, 0.88, "#000000", 0.0),
    "Mat_Fire_Inner": ("#fff066", "#ffc21f", 0.10, 0.00, "#ffb300", 6.6),
    "Mat_Fire_Outer": ("#ff4814", "#d91c00", 0.22, 0.00, "#ff2a00", 2.9),
    "Mat_Gold_Valley_Turf": ("#849648", "#607331", 0.82, 0.00, "#000000", 0.0),
    "Mat_Gold_Ore_Rich": ("#ffd438", "#e8a212", 0.16, 0.95, "#6b4200", 0.26),
    "Mat_Gold_Border_Inlay": ("#f5bd33", "#d49517", 0.24, 0.92, "#4a2e00", 0.14),
    "Mat_Gold_Glint": ("#ffed85", "#ffc629", 0.10, 0.85, "#ffa605", 1.8),
    "Mat_Cascade_Water": ("#1fa6bd", "#0a5162", 0.08, 0.08, "#0c5666", 0.08),
    "Mat_Creek_Water": ("#1791a6", "#0e6778", 0.08, 0.10, "#074854", 0.06),
    "Mat_Lacy_Foam": ("#f2fcff", "#cdeef8", 0.36, 0.00, "#b8eeff", 0.35),
    "Mat_Water_Foam": ("#f2fcff", "#c8eef8", 0.40, 0.00, "#b5ecff", 0.32),
    "Mat_Wet_Riverbed": ("#4d4132", "#28383b", 0.34, 0.00, "#000000", 0.0),
    "Mat_Wet_Pebble_Bank": ("#443c31", "#2c2720", 0.32, 0.00, "#000000", 0.0),
    "Mat_Wet_Moss_Rock": ("#35452c", "#222e1d", 0.42, 0.00, "#000000", 0.0),
    "Mat_River_Pebble": ("#6f685f", "#4f4a43", 0.42, 0.00, "#000000", 0.0),
    "Mat_Magnetite_Sand": ("#2c2b30", "#1c1b20", 0.36, 0.35, "#000000", 0.0),
    "Mat_Slate_Canyon": ("#4c535e", "#343942", 0.68, 0.00, "#000000", 0.0),
    "Mat_Granite_Ochre": ("#96836b", "#75634e", 0.75, 0.00, "#000000", 0.0),
    "Mat_Wood_Cedar": ("#a67246", "#845531", 0.60, 0.00, "#000000", 0.0),
    "Mat_Wood_Oak_Dark": ("#5c3c25", "#422918", 0.70, 0.00, "#000000", 0.0),
    "Mat_Alpine_Pine": ("#3f874e", "#2d683a", 0.68, 0.00, "#000000", 0.0),
    "Mat_Alpine_Massif": ("#ffffff", "#ffffff", 0.72, 0.00, "#000000", 0.0),
    "Mat_Beacon_Core": ("#fff59e", "#ffd24d", 0.12, 0.00, "#ffa014", 6.8),
    "Mat_Beacon_Ember": ("#b84814", "#802b06", 0.30, 0.00, "#ff5b00", 2.2),
    "Mat_Beacon_Halo": ("#ffc466", "#ff8c24", 0.18, 0.00, "#ff6608", 3.2),
    "Mat_Beacon_Beam": ("#ffe28a", "#ffb742", 0.20, 0.00, "#ffaa28", 1.8),
    "Mat_Buoy_Bronze": ("#8f5930", "#663c1d", 0.38, 0.72, "#000000", 0.0),
    "Mat_Compass_Brass": ("#d4a146", "#a87620", 0.28, 0.78, "#000000", 0.0),
    "Mat_Copper_Patina": ("#3f8c7e", "#2b665b", 0.52, 0.30, "#000000", 0.0),
    "Mat_Copper_Verdigris": ("#3f8c7d", "#296358", 0.50, 0.32, "#000000", 0.0),
    "Mat_Fog_Abyss": ("#143d59", "#0d2b40", 0.32, 0.00, "#000000", 0.0),
    "Mat_Fog_Cloud_Deep": ("#c2dbed", "#9fbdd8", 0.90, 0.00, "#000000", 0.0),
    "Mat_Fog_Cloud_High": ("#f2f7fc", "#dde9f5", 0.90, 0.00, "#000000", 0.0),
    "Mat_Fog_Cloud_Mid": ("#ddebf7", "#c0d6ea", 0.90, 0.00, "#000000", 0.0),
    "Mat_Fog_Veil": ("#e8f3fc", "#bdd4e8", 0.88, 0.00, "#000000", 0.0),
    "Mat_Sea_Spindrift": ("#eff9ff", "#c7e7f5", 0.55, 0.00, "#000000", 0.0),
    "Mat_Fog_Sea_Rich": ("#1d6180", "#144761", 0.32, 0.00, "#000000", 0.0),
    "Mat_Fog_Shall_Turq": ("#29859c", "#1d6578", 0.28, 0.00, "#000000", 0.0),
    "Mat_Fog_Vortex_Ocean": ("#1f6c87", "#082236", 0.14, 0.00, "#000000", 0.0),
    "Mat_Hex_SeaStone": ("#4c6270", "#374954", 0.72, 0.00, "#000000", 0.0),
    "Mat_Hex_SeaStone_Alt": ("#3a4e5c", "#263640", 0.72, 0.00, "#000000", 0.0),
    "Mat_Reef_Basalt": ("#3c4852", "#2a333b", 0.78, 0.00, "#000000", 0.0),
    "Mat_Reef_Wet": ("#29353d", "#1c252b", 0.42, 0.00, "#000000", 0.0),
    "Mat_Rune_Aqua": ("#8ef8ff", "#45d8f0", 0.16, 0.00, "#1ae0ff", 3.8),
    "Mat_Rune_StarGold": ("#ffe580", "#ffc130", 0.18, 0.00, "#ffaa18", 3.4),
    "Mat_Sea_Foam": ("#ebf7fc", "#c9e4f0", 0.65, 0.00, "#000000", 0.0),
    "Mat_Harbor_Navy": ("#22568a", "#163b61", 0.64, 0.00, "#000000", 0.0),
    "Mat_Harbor_Water": ("#1b6a82", "#0f4759", 0.14, 0.06, "#000000", 0.0),
    "Mat_Grain_Gold": ("#e5b43c", "#bd8a1e", 0.72, 0.00, "#000000", 0.0),
    "Mat_Crate_Pine": ("#cfa46e", "#ad824d", 0.68, 0.00, "#000000", 0.0),
    "Mat_Sea_Moss_Stone": ("#5d6a52", "#45503b", 0.84, 0.00, "#000000", 0.0),
    "Mat_Win_WarmGlow": ("#ffd275", "#ffb23f", 0.18, 0.00, "#ff9924", 3.2),
    # 18-camel .. 22-fish-shoal expansion materials
    "Mat_Camel_Sandstone": ("#9e7950", "#785836", 0.84, 0.00, "#000000", 0.0),
    "Mat_Camel_DuneSand": ("#dfba78", "#c49852", 0.86, 0.00, "#000000", 0.0),
    "Mat_Camel_Coat": ("#c98e46", "#a66c2b", 0.76, 0.00, "#000000", 0.0),
    "Mat_Camel_Cream": ("#e5c18a", "#cba168", 0.74, 0.00, "#000000", 0.0),
    "Mat_Camel_Mane": ("#663b1c", "#44250f", 0.85, 0.00, "#000000", 0.0),
    "Mat_Camel_Pad": ("#4e3f34", "#382c24", 0.82, 0.00, "#000000", 0.0),
    "Mat_Camel_Nail": ("#261e18", "#16110d", 0.40, 0.00, "#000000", 0.0),
    "Mat_Camel_Eye": ("#120e0c", "#080605", 0.06, 0.00, "#000000", 0.0),
    "Mat_Camel_Brass": ("#ebb83c", "#c48b1a", 0.22, 0.90, "#000000", 0.0),
    "Mat_Persian_Crimson": ("#a81c25", "#781018", 0.66, 0.00, "#000000", 0.0),
    "Mat_Persian_Gold": ("#f4c346", "#ce961c", 0.32, 0.75, "#000000", 0.0),
    "Mat_Persian_Lapis": ("#1b4f91", "#103260", 0.52, 0.00, "#000000", 0.0),
    "Mat_Rattan_Woven": ("#b88646", "#8e6029", 0.74, 0.00, "#000000", 0.0),
    "Mat_Silk_Jade": ("#1d8c79", "#116354", 0.32, 0.00, "#000000", 0.0),
    "Mat_Silk_Saffron": ("#f29e24", "#c97610", 0.34, 0.00, "#000000", 0.0),
    "Mat_Silk_Amethyst": ("#712ea8", "#4c1b78", 0.34, 0.00, "#000000", 0.0),
    "Mat_Porcelain_White": ("#f6f8fa", "#e4ebf2", 0.11, 0.00, "#000000", 0.0),
    "Mat_Porcelain_Cobalt": ("#174796", "#0e2f69", 0.14, 0.00, "#000000", 0.0),
    "Mat_Spice_Purple": ("#5e1d70", "#3e104d", 0.18, 0.20, "#000000", 0.0),
    "Mat_Waterskin_Tan": ("#7d4c29", "#5c351a", 0.56, 0.00, "#000000", 0.0),
    "Mat_Camel_LanternGlass": ("#ffc864", "#ff9e2c", 0.14, 0.00, "#ff7a14", 2.4),
    "Mat_Camel_FlameOuter": ("#ff540a", "#d92b00", 0.18, 0.00, "#ff3300", 6.5),
    "Mat_Camel_FlameInner": ("#fff8b4", "#ffd24d", 0.08, 0.00, "#ffbe14", 14.0),
    "Mat_River_Water": ("#197f8f", "#105968", 0.08, 0.00, "#0b3c47", 0.14),
    "Mat_River_Foam": ("#f2fbff", "#d4f0ff", 0.34, 0.00, "#d4f0ff", 0.30),
    "Mat_Basalt_Core": ("#17191e", "#101216", 0.92, 0.00, "#000000", 0.0),
    "Mat_Basalt_Dark": ("#3b424f", "#2c323d", 0.56, 0.06, "#000000", 0.0),
    "Mat_Basalt_Slate": ("#515a69", "#3e4653", 0.53, 0.06, "#000000", 0.0),
    "Mat_Basalt_Warm": ("#4e4845", "#3b3634", 0.58, 0.05, "#000000", 0.0),
    "Mat_Basalt_Trim": ("#707987", "#59616e", 0.50, 0.07, "#000000", 0.0),
    "Mat_Reef_Obsidian": ("#2f3642", "#202630", 0.38, 0.08, "#000000", 0.0),
    "Mat_Barnacle_Rock": ("#878379", "#69655c", 0.78, 0.00, "#000000", 0.0),
    "Mat_Sea_Moss": ("#465c3f", "#31422c", 0.82, 0.00, "#000000", 0.0),
    "Mat_Lair_Water": ("#134e5e", "#0b3340", 0.14, 0.00, "#000000", 0.0),
    "Mat_Lair_Ocean": ("#ffffff", "#ffffff", 0.12, 0.04, "#000000", 0.0),
    "Mat_Lair_Seabed": ("#ffffff", "#ffffff", 0.82, 0.00, "#000000", 0.0),
    "Mat_Lair_Spindrift": ("#f2f9fc", "#d0eaf2", 0.36, 0.00, "#000000", 0.0),
    "Mat_Lair_Foam": ("#f2f8fa", "#cfe4ea", 0.68, 0.00, "#d8f0f5", 0.08),
    "Mat_Pirate_Black": ("#242129", "#17151b", 0.66, 0.00, "#000000", 0.0),
    "Mat_Bone_Ivory": ("#f1ead9", "#d8ceb8", 0.54, 0.00, "#000000", 0.0),
    "Mat_Casemate_Fire": ("#ff6a00", "#d94200", 0.28, 0.00, "#ff7b00", 2.15),
    "Mat_Coal_Ember": ("#8c2908", "#5c1602", 0.72, 0.00, "#ff5500", 2.4),
    "Mat_Sandstone_Gold": ("#d8b47c", "#ba935a", 0.76, 0.00, "#000000", 0.0),
    "Mat_Terracotta_Inlay": ("#b85635", "#8f3c20", 0.68, 0.00, "#000000", 0.0),
    "Mat_Cedar_Carved": ("#6e3b20", "#4d2612", 0.58, 0.00, "#000000", 0.0),
    "Mat_Carpet_Crimson": ("#9e1b2e", "#73101f", 0.84, 0.00, "#000000", 0.0),
    "Mat_Carpet_Indigo": ("#1f2b6c", "#131b47", 0.84, 0.00, "#000000", 0.0),
    "Mat_Silk_Violet": ("#5c248c", "#3f1566", 0.34, 0.08, "#000000", 0.0),
    "Mat_Silk_Plum": ("#8c2268", "#631448", 0.36, 0.08, "#000000", 0.0),
    "Mat_Turquoise_Glaze": ("#1b9aaa", "#116d7a", 0.18, 0.00, "#000000", 0.0),
    "Mat_Celadon_Glaze": ("#6fb398", "#4e8c74", 0.16, 0.00, "#000000", 0.0),
    "Mat_Brass_Hammered": ("#e5b548", "#c28e24", 0.26, 0.88, "#000000", 0.0),
    "Mat_Copper_Burnished": ("#d67449", "#a84e29", 0.28, 0.86, "#000000", 0.0),
    "Mat_Spice_Saffron": ("#e83318", "#b81b0c", 0.78, 0.00, "#380800", 0.12),
    "Mat_Spice_Turmeric": ("#f7b212", "#d48b06", 0.80, 0.00, "#362200", 0.10),
    "Mat_Spice_Cinnamon": ("#914522", "#692d12", 0.74, 0.00, "#000000", 0.0),
    "Mat_Spice_Cardamom": ("#42a84e", "#2a7834", 0.66, 0.00, "#000000", 0.0),
    "Mat_Spice_Clove": ("#5c234c", "#3b1230", 0.76, 0.00, "#000000", 0.0),
    "Mat_Lantern_Glass_Warm": ("#ffa826", "#e85d12", 0.18, 0.00, "#ff9419", 2.6),
    "Mat_Ember_Glow": ("#ff6214", "#c42508", 0.55, 0.00, "#ff550a", 2.8),
    "Mat_Shoal_AbyssTeal": ("#0c4f63", "#073545", 0.15, 0.00, "#000000", 0.0),
    "Mat_Shoal_EmeraldLagoon": ("#15989b", "#0d6f7a", 0.12, 0.00, "#0e737d", 0.07),
    "Mat_Shoal_JadeShallows": ("#3ed4c2", "#22a89c", 0.14, 0.00, "#2cc2b0", 0.09),
    "Mat_Shoal_CrystalFoam": ("#f4fcfd", "#d2eff5", 0.32, 0.00, "#e8f9fc", 0.06),
    "Mat_Shoal_ReefRock": ("#706b60", "#524d44", 0.84, 0.00, "#000000", 0.0),
    "Mat_Coral_Rose": ("#f46358", "#c83b36", 0.50, 0.00, "#000000", 0.0),
    "Mat_Coral_SunAmber": ("#f5a635", "#cf7818", 0.46, 0.00, "#000000", 0.0),
    "Mat_Coral_Violet": ("#9e6ee6", "#6f40b8", 0.48, 0.00, "#000000", 0.0),
    "Mat_Starfish_Ochre": ("#e84f2c", "#b53216", 0.56, 0.00, "#000000", 0.0),
    "Mat_Seaweed_Kelp": ("#2b824c", "#195932", 0.28, 0.00, "#000000", 0.0),
    "Mat_Pearl_Shell": ("#faf2e8", "#dfd0bc", 0.26, 0.16, "#000000", 0.0),
    "Mat_Pearl_Luster": ("#fffcf7", "#e8e0f5", 0.08, 0.35, "#fff8eb", 0.10),
    "Mat_Cork_Float": ("#c9945b", "#a3703b", 0.82, 0.00, "#000000", 0.0),
    "Mat_Brass_Lantern": ("#e0a93a", "#b37f1c", 0.22, 0.88, "#000000", 0.0),
    "Mat_Buoy_WarmGlass": ("#ffca58", "#ff9b24", 0.12, 0.00, "#ff7e14", 2.65),
    "Mat_Buoy_FlameCore": ("#fff7ad", "#ffd248", 0.06, 0.00, "#ffaa14", 9.8),
    "Mat_Fish_CobaltBack": ("#145285", "#0b3459", 0.17, 0.74, "#000000", 0.0),
    "Mat_Fish_CeruleanMid": ("#4ca4d4", "#2f7ca8", 0.16, 0.80, "#000000", 0.0),
    "Mat_Fish_SilverFlank": ("#e4eff7", "#b8cfdf", 0.14, 0.88, "#000000", 0.0),
    "Mat_Fish_IceFin": ("#9adff2", "#5cb0ca", 0.20, 0.46, "#000000", 0.0),
    "Mat_GoldFish_BronzeBack": ("#cf5510", "#963506", 0.17, 0.78, "#000000", 0.0),
    "Mat_GoldFish_AmberMid": ("#f59d2a", "#d47612", 0.16, 0.84, "#000000", 0.0),
    "Mat_GoldFish_ChampagneBelly": ("#fef0ca", "#ebc275", 0.14, 0.88, "#000000", 0.0),
    "Mat_GoldFish_RegalFin": ("#ffc436", "#e08410", 0.18, 0.80, "#000000", 0.0),
    "Mat_Fish_GillRose": ("#c74646", "#8f2929", 0.34, 0.25, "#000000", 0.0),
    "Mat_Fish_PupilObsidian": ("#10141c", "#080a0f", 0.05, 0.10, "#000000", 0.0),
    "Mat_Fish_PelagicGold": ("#ffffff", "#ffffff", 0.15, 0.74, "#000000", 0.0),
    "Mat_Fish_PelagicSilver": ("#ffffff", "#ffffff", 0.16, 0.70, "#000000", 0.0),
    "Mat_Shoal_SplashWater": ("#92e8f2", "#5cd3e2", 0.08, 0.00, "#48bfd0", 0.12),
    "Mat_Shoal_WaveFoam": ("#e8fafd", "#c4f0f8", 0.18, 0.00, "#c4f0f8", 0.10),
    # 23-barbarian-ship .. 26-resource-bundles ritual & high-tier assets
    "Mat_Charred_Oak_A": ("#312a27", "#201b19", 0.48, 0.04, "#000000", 0.0),
    "Mat_Charred_Oak_B": ("#40352f", "#2b231f", 0.52, 0.03, "#000000", 0.0),
    "Mat_Deck_Weathered_Oak": ("#5c4635", "#423124", 0.62, 0.00, "#000000", 0.0),
    "Mat_Barbarian_Iron": ("#4b525d", "#31363f", 0.30, 0.87, "#000000", 0.0),
    "Mat_Rivet_Steel": ("#d8e1ea", "#aab5c2", 0.20, 0.93, "#000000", 0.0),
    "Mat_Siege_Bronze": ("#c2914a", "#8c622a", 0.25, 0.89, "#000000", 0.0),
    "Mat_Blood_Crimson": ("#bc262c", "#85171b", 0.46, 0.00, "#000000", 0.0),
    "Mat_Black_WarSail": ("#2b2730", "#1c1920", 0.64, 0.00, "#000000", 0.0),
    "Mat_Rawhide_Drum": ("#d8c1a2", "#b29673", 0.66, 0.00, "#000000", 0.0),
    "Mat_Wolf_Pelt": ("#6b625a", "#453e38", 0.86, 0.00, "#000000", 0.0),
    "Mat_Horn_Bone": ("#efe5d0", "#cabca1", 0.44, 0.00, "#000000", 0.0),
    "Mat_Hemp_Rigging": ("#c6a168", "#9c7944", 0.78, 0.00, "#000000", 0.0),
    "Mat_Dragon_Ember": ("#ff2a08", "#cc0c00", 0.14, 0.00, "#ff3808", 6.2),
    "Mat_Coal_Bed": ("#8c2908", "#5c1402", 0.90, 0.00, "#ff4800", 2.1),
    "Mat_Fire_Spark": ("#ffd454", "#ff9e18", 1.00, 0.00, "#ffb824", 3.4),
    "Mat_Siege_Flame_Out": ("#e03008", "#a81400", 1.00, 0.00, "#ff3800", 1.75),
    "Mat_Siege_Flame_In": ("#fff070", "#ffb820", 1.00, 0.00, "#ffb800", 2.45),
    "Mat_Rune_Slate": ("#1e2536", "#121724", 0.42, 0.22, "#000000", 0.0),
    "Mat_Silver_Mirror": ("#dceafa", "#b4cbe6", 0.11, 0.97, "#000000", 0.0),
    "Mat_Silver_Plate": ("#9eb6d4", "#7289a8", 0.19, 0.94, "#000000", 0.0),
    "Mat_Blued_Steel": ("#24354c", "#141f2e", 0.27, 0.89, "#000000", 0.0),
    "Mat_Forged_Pewter": ("#4a5b70", "#334152", 0.28, 0.88, "#000000", 0.0),
    "Mat_Pale_Electrum": ("#ebd488", "#c29c40", 0.16, 0.95, "#000000", 0.0),
    "Mat_Cobalt_Silk": ("#193c7a", "#0f2652", 0.42, 0.18, "#000000", 0.0),
    "Mat_Sapphire_Rune": ("#1064f2", "#073496", 0.09, 0.18, "#1472ff", 1.75),
    "Mat_Sapphire_Core": ("#6ad4ff", "#2896f5", 0.06, 0.10, "#52c8ff", 2.80),
    "Mat_HolyFlame_Gold": ("#228dff", "#0c4ecc", 0.16, 0.00, "#2694ff", 2.35),
    "Mat_HolyFlame_Core": ("#dcf8ff", "#8ae2ff", 0.08, 0.00, "#c8f4ff", 3.85),
    "Mat_Holy_Veil": ("#b8e0ff", "#78b8ff", 0.12, 0.20, "#88ccff", 0.85),
    "Mat_Ivory_Warm": ("#f6eedc", "#e6d7ba", 0.26, 0.00, "#000000", 0.0),
    "Mat_Obsidian_Pip": ("#18171d", "#0d0c11", 0.15, 0.10, "#000000", 0.0),
    "Mat_Cinnabar_Pip": ("#cf2029", "#991118", 0.25, 0.00, "#000000", 0.0),
    "Mat_Crimson_Rosewood": ("#8c141d", "#540a10", 0.36, 0.00, "#000000", 0.0),
    "Mat_Brass_Inlay": ("#ecc04b", "#c6901e", 0.20, 0.92, "#000000", 0.0),
    "Mat_Obsidian_Frame": ("#26242d", "#16141b", 0.32, 0.58, "#000000", 0.0),
    "Mat_Sapphire_Enamel": ("#1d5ec4", "#10387e", 0.22, 0.18, "#000000", 0.0),
    "Mat_Emerald_Enamel": ("#1a915b", "#0e5b37", 0.22, 0.15, "#000000", 0.0),
    "Mat_Terracotta_Rich": ("#c94e2e", "#a83b20", 0.68, 0.00, "#000000", 0.0),
    "Mat_Terracotta_Warm": ("#dc6540", "#ba4c2b", 0.66, 0.00, "#000000", 0.0),
    "Mat_Terracotta_Kiln": ("#9e3820", "#7d2915", 0.72, 0.00, "#000000", 0.0),
    "Mat_Brass_Warm": ("#e5b542", "#be8920", 0.23, 0.90, "#000000", 0.0),
    "Mat_Pine_Bark": ("#5e3b24", "#402615", 0.82, 0.00, "#000000", 0.0),
    "Mat_Pine_HeartLight": ("#f2d7a4", "#dcba7e", 0.62, 0.00, "#000000", 0.0),
    "Mat_Pine_RingDark": ("#b8783c", "#945c28", 0.66, 0.00, "#000000", 0.0),
    "Mat_Pine_NeedleBright": ("#4eb85f", "#389147", 0.56, 0.00, "#000000", 0.0),
    "Mat_Pine_NeedleDeep": ("#388c4a", "#286d37", 0.60, 0.00, "#000000", 0.0),
    "Mat_Rattan_Gold": ("#cca055", "#a87c36", 0.72, 0.00, "#000000", 0.0),
    "Mat_Rattan_Dark": ("#9e7030", "#7a531e", 0.76, 0.00, "#000000", 0.0),
    "Mat_Pasture_Grass": ("#4e9936", "#377323", 0.78, 0.00, "#000000", 0.0),
    "Mat_Pasture_Clover": ("#6cb848", "#4f9430", 0.74, 0.00, "#000000", 0.0),
    "Mat_Merino_Cream": ("#fbf4e4", "#eadcc4", 0.86, 0.00, "#000000", 0.0),
    "Mat_Merino_Warm": ("#efe2ca", "#dac8aa", 0.88, 0.00, "#000000", 0.0),
    "Mat_Sheep_Muzzle": ("#59463e", "#45352f", 0.58, 0.00, "#000000", 0.0),
    "Mat_Horn_Amber": ("#c99348", "#966626", 0.48, 0.00, "#000000", 0.0),
    "Mat_Ribbon_Crimson": ("#d12634", "#9e1622", 0.38, 0.00, "#000000", 0.0),
    "Mat_Ribbon_RoyalBlue": ("#1f58b0", "#143b7a", 0.38, 0.00, "#000000", 0.0),
    "Mat_Willow_Dark": ("#855a2b", "#66421c", 0.76, 0.00, "#000000", 0.0),
    "Mat_Willow_Warm": ("#bd8946", "#996a2e", 0.72, 0.00, "#000000", 0.0),
    "Mat_Willow_Light": ("#d6a764", "#b58544", 0.70, 0.00, "#000000", 0.0),
    "Mat_Wheat_Straw": ("#dcb044", "#b88924", 0.64, 0.00, "#000000", 0.0),
    "Mat_Wheat_GoldRich": ("#f6c434", "#d89c18", 0.54, 0.00, "#000000", 0.0),
    "Mat_Wheat_Amber": ("#d48e1a", "#ab6b0e", 0.58, 0.00, "#000000", 0.0),
    "Mat_Oak_Charred": ("#4c3220", "#342014", 0.76, 0.00, "#000000", 0.0),
    "Mat_Basalt_Matrix": ("#353c48", "#232832", 0.70, 0.00, "#000000", 0.0),
    "Mat_Ore_Granite": ("#6e7a8a", "#505a68", 0.58, 0.06, "#000000", 0.0),
    "Mat_Ore_SlateDark": ("#3b4452", "#282f3a", 0.44, 0.42, "#000000", 0.0),
    "Mat_Ore_Silver": ("#d8e2ee", "#a6b4c6", 0.18, 0.92, "#000000", 0.0),
    "Mat_Ore_Sapphire3D": ("#1e62d0", "#103c8a", 0.09, 0.24, "#000000", 0.0),
    "Mat_Sea_Epoxy_Ocean": ("#ffffff", "#ffffff", 0.14, 0.04, "#000000", 0.0),
    "Mat_Sea_Seabed": ("#ffffff", "#ffffff", 0.84, 0.00, "#000000", 0.0),
    "Mat_Hex_SeaStone": ("#3a5468", "#273a4a", 0.64, 0.00, "#000000", 0.0),
    "Mat_Hex_SeaStone_Alt": ("#2d4557", "#1e303e", 0.66, 0.00, "#000000", 0.0),
    "Mat_Sea_Moss_Stone": ("#3e5c3b", "#2a4028", 0.76, 0.00, "#000000", 0.0),
    "Mat_Reef_Wet": ("#243542", "#16222b", 0.22, 0.05, "#000000", 0.0),
    "Mat_Reef_Basalt": ("#364654", "#24303a", 0.64, 0.00, "#000000", 0.0),
    "Mat_Coral_Rose": ("#ec5b78", "#c23450", 0.46, 0.00, "#000000", 0.0),
    "Mat_Coral_SunAmber": ("#f29b38", "#c96e18", 0.44, 0.00, "#000000", 0.0),
    "Mat_Coral_Violet": ("#9b5de5", "#6c35b5", 0.46, 0.00, "#000000", 0.0),
    "Mat_Pearl_Shell": ("#f4ede2", "#d8ccba", 0.26, 0.16, "#000000", 0.0),
    "Mat_Pearl_Luster": ("#fffaf2", "#e8eef8", 0.08, 0.35, "#ffffff", 0.15),
    "Mat_Starfish_Ochre": ("#e87a32", "#ba5216", 0.52, 0.00, "#000000", 0.0),
    "Mat_Seaweed_Kelp": ("#28885c", "#185c3d", 0.32, 0.00, "#000000", 0.0),
    "Mat_Compass_Brass": ("#e4b242", "#b8841e", 0.22, 0.90, "#000000", 0.0),
    "Mat_Buoy_Bronze": ("#c98c42", "#966122", 0.28, 0.86, "#000000", 0.0),
    "Mat_Brass_Lantern": ("#eab848", "#be8a22", 0.20, 0.90, "#000000", 0.0),
    "Mat_Copper_Patina": ("#48a892", "#2e7d6b", 0.42, 0.56, "#000000", 0.0),
    "Mat_Cork_Float": ("#c89662", "#9e6e3e", 0.80, 0.00, "#000000", 0.0),
    "Mat_Ruby_Core": ("#ff2b4a", "#d90b28", 0.08, 0.05, "#ff1a3c", 3.4),
    "Mat_Dragon_Ember": ("#ff4814", "#b81404", 0.22, 0.00, "#ff2a00", 3.8),
    "Mat_Coal_Bed": ("#8f2408", "#3d0c02", 0.85, 0.00, "#ff3300", 2.8),
    "Mat_Fire_Spark": ("#ffd866", "#ff8418", 0.15, 0.00, "#ffa424", 6.5),
    "Mat_Siege_Flame_Out": ("#ff6e14", "#ff3800", 0.20, 0.00, "#ff5508", 5.2),
    "Mat_Siege_Flame_In": ("#fff494", "#ffc838", 0.12, 0.00, "#ffbe18", 8.5),
}

GLOW_MATERIALS = {
    "Mat_Window_Warm",
    "Mat_Window_Ember",
    "Mat_Glow_Chapel",
    "Mat_Glow_Keep",
    "Mat_Glow_Rose",
    "Mat_Glow_CandleCore",
    "Mat_Torch_Ember",
    "Mat_Torch_Inner",
    "Mat_Torch_Outer",
    "Mat_Lantern_Glow",
    "Mat_Lantern_Glass",
    "Mat_Lantern_Core",
    "Mat_Lantern_Flame",
    "Mat_Flame_Core",
    "Mat_Flame_Inner",
    "Mat_Flame_Outer",
    "Mat_Flame_Core_0",
    "Mat_Flame_Core_1",
    "Mat_Flame_Core_2",
    "Mat_Flame_Halo_0",
    "Mat_Flame_Halo_1",
    "Mat_Flame_Halo_2",
    "Mat_Fire_Ember",
    "Mat_Fire_Inner",
    "Mat_Fire_Outer",
    "Mat_Cabin_Win_0",
    "Mat_Cabin_Win_1",
    "Mat_Cabin_Win_2",
    "Mat_Kiln_Glow",
    "Mat_Kiln_Ember_Pulse",
    "Mat_Kiln_Ember_Wall",
    "Mat_Kiln_Flame_Inner",
    "Mat_Kiln_Flame_Outer",
    "Mat_Beacon_Core",
    "Mat_Beacon_Ember",
    "Mat_Beacon_Halo",
    "Mat_Gold_Glint",
    "Mat_Rune_StarGold",
    "Mat_Robber_Eye",
    "Mat_Win_WarmGlow",
    "Mat_Camel_LanternGlass",
    "Mat_Camel_FlameOuter",
    "Mat_Camel_FlameInner",
    "Mat_Casemate_Fire",
    "Mat_Coal_Ember",
    "Mat_Lantern_Glass_Warm",
    "Mat_Ember_Glow",
    "Mat_Buoy_WarmGlass",
    "Mat_Buoy_FlameCore",
    "Mat_Dragon_Ember",
    "Mat_Coal_Bed",
    "Mat_Fire_Spark",
    "Mat_Siege_Flame_Out",
    "Mat_Siege_Flame_In",
    "Mat_Ruby_Core",
}

COOL_GLOW_MATERIALS = {
    "Mat_Crystal_Core_0",
    "Mat_Crystal_Core_1",
    "Mat_Crystal_Core_2",
    "Mat_Crystal_Core_Cart",
    "Mat_Rune_Aqua",
    "Mat_Sapphire_Rune",
    "Mat_Sapphire_Core",
    "Mat_HolyFlame_Gold",
    "Mat_HolyFlame_Core",
}

FACETED_MATERIALS = {
    "Mat_Ore_Sapphire3D",
    "Mat_Ore_Granite",
    "Mat_Ore_SlateDark",
    "Mat_Crystal_Outer",
    "Mat_Sapphire_Rune",
}

FOLIAGE_MATERIALS = {
    "Mat_Pine_Deep",
    "Mat_Pine_Mid",
    "Mat_Pine_Fresh",
    "Mat_Pine_Dark",
    "Mat_Pine_Light",
    "Mat_Alpine_Pine",
    "Mat_Alpine_Pine_Dark",
    "Mat_Alpine_Moss",
    "Mat_Pine_NeedleBright",
    "Mat_Pine_NeedleDeep",
    "Mat_Forest_Moss",
    "Mat_Moss_Bright",
    "Mat_Forest_Base",
    "Mat_Palm_Leaf",
    "Mat_Palm_Frond",
}

FINE_DETAIL_ASSETS = {
    "Prop_ResourceBundles",
    "Prop_KnightBanner",
    "Prop_DiceSet",
    "Prop_BoardFrame",
    "Prop_NumberTokens",
    "Prop_TabletopRitual",
}

VEIL_MATERIALS = {
    "Mat_Fog_Veil",
    "Mat_Sea_Spindrift",
    "Mat_Sea_Epoxy_Ocean",
    "Mat_Lair_Ocean",
    "Mat_Lair_Spindrift",
    "Mat_Crystal_Outer",
    "Mat_Lantern_Glass",
    "Mat_Lantern_Glass_Warm",
    "Mat_Buoy_WarmGlass",
    "Mat_Camel_LanternGlass",
    "Mat_Oasis_Water",
    "Mat_River_Water",
    "Mat_River_Foam",
    "Mat_Lacy_Foam",
    "Mat_Shoal_SplashWater",
    "Mat_Shoal_WaveFoam",
}

SURF_TOP_VEIL_MATERIALS = {
    "Mat_Sea_Spindrift",
    "Mat_Lair_Spindrift",
    "Mat_River_Foam",
    "Mat_Lacy_Foam",
    "Mat_Shoal_WaveFoam",
}

LANTERN_GLASS_MATERIALS = {
    "Mat_Lantern_Glass",
    "Mat_Lantern_Glass_Warm",
    "Mat_Buoy_WarmGlass",
    "Mat_Camel_LanternGlass",
}

BEAM_MATERIALS = {
    "Mat_Beacon_Beam",
    "Mat_Holy_Veil",
}

RESOURCE_CENTER_CLEAR_TILES = {
    "Tile_Hills",
    "Tile_Fields",
    "Tile_Forest",
    "Tile_Pasture",
    "Tile_Mountains",
    "Tile_Gold",
}


def hex_to_linear_rgb(h):
    h = h.lstrip("#")
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0
    s2l = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (s2l(r), s2l(g), s2l(b))


def lin_to_hex(rgb):
    l2s = lambda c: max(0.0, min(1.0, c * 12.92 if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055))
    r, g, b = [int(round(l2s(c) * 255)) for c in rgb[:3]]
    return f"#{r:02x}{g:02x}{b:02x}"


def learn_materials_from_blend(blend_path):
    """Dynamically enriches MATERIAL_PALETTE & GLOW_MATERIALS if a new workshop.blend adds materials."""
    if not blend_path or not os.path.exists(blend_path):
        return
    try:
        with bpy.data.libraries.load(blend_path, link=False) as (data_from, data_to):
            missing = [m for m in data_from.materials if m not in MATERIAL_PALETTE and not m.startswith("Studio_")]
            if not missing:
                return
            data_to.materials = missing
        for m in data_to.materials:
            if not m:
                continue
            main_hex = lin_to_hex(m.diffuse_color)
            alt_hex = None
            rough = 0.72
            metal = 0.0
            em_hex = "#000000"
            emi = 0.0
            if m.node_tree:
                for nd in m.node_tree.nodes:
                    if nd.type == 'BSDF_PRINCIPLED':
                        rough = float(nd.inputs["Roughness"].default_value)
                        metal = float(nd.inputs["Metallic"].default_value)
                        bc_in = nd.inputs["Base Color"]
                        if not bc_in.is_linked:
                            main_hex = lin_to_hex(bc_in.default_value)
                        else:
                            fn = bc_in.links[0].from_node
                            if fn.type == 'MIX':
                                main_hex = lin_to_hex(fn.inputs[6].default_value)
                                alt_hex = lin_to_hex(fn.inputs[7].default_value)
                        if "Emission Color" in nd.inputs:
                            em_hex = lin_to_hex(nd.inputs["Emission Color"].default_value)
                        if "Emission Strength" in nd.inputs:
                            emi = float(nd.inputs["Emission Strength"].default_value)
            MATERIAL_PALETTE[m.name] = (main_hex, alt_hex or main_hex, rough, metal, em_hex, emi)
            if emi >= 1.2 and "Rune" not in m.name and "Crystal" not in m.name:
                GLOW_MATERIALS.add(m.name)
            elif any(k in m.name for k in ("Window", "Flame", "Torch", "Lantern", "Beacon", "Ember", "Kiln_Glow")):
                GLOW_MATERIALS.add(m.name)
            bpy.data.materials.remove(m)
    except Exception as exc:
        print(f"WARN: could not inspect materials in {blend_path}: {exc}")


def resolve_material_spec(mat):
    """Returns (main_lin, alt_lin, rough, metal, em_lin, emi, is_glow) for a Blender material."""
    if mat is None:
        c = (0.75, 0.72, 0.68)
        return (c, c, 0.75, 0.0, (0.0, 0.0, 0.0), 0.0, False)
    base_name = mat.name.split(".")[0]
    if base_name in MATERIAL_PALETTE:
        mh, ah, r, m, eh, emi = MATERIAL_PALETTE[base_name]
        return (
            hex_to_linear_rgb(mh),
            hex_to_linear_rgb(ah or mh),
            r,
            m,
            hex_to_linear_rgb(eh),
            emi,
            base_name in GLOW_MATERIALS,
        )
    # Inspect imported glTF Principled BSDF if a brand-new material has explicit non-white color
    bc = (0.78, 0.75, 0.70)
    em = (0.0, 0.0, 0.0)
    emi = 0.0
    rough = 0.72
    metal = 0.0
    if mat.node_tree:
        for nd in mat.node_tree.nodes:
            if nd.type == 'BSDF_PRINCIPLED':
                bc_in = nd.inputs["Base Color"]
                if bc_in.is_linked:
                    bc = (1.0, 1.0, 1.0)
                else:
                    raw_bc = tuple(bc_in.default_value[:3])
                    if any(abs(x - 1.0) > 1e-3 for x in raw_bc):
                        bc = raw_bc
                rough = float(nd.inputs["Roughness"].default_value)
                metal = float(nd.inputs["Metallic"].default_value)
                if "Emission Color" in nd.inputs:
                    em = tuple(nd.inputs["Emission Color"].default_value[:3])
                if "Emission Strength" in nd.inputs:
                    emi = float(nd.inputs["Emission Strength"].default_value)
    is_glow = emi >= 1.1 or any(k in base_name for k in ("Glow", "Window", "Flame", "Torch", "Lantern", "Beacon", "Rune"))
    return (bc, bc, rough, metal, em, emi, is_glow)


def layer_for_material(asset_name, mat_name):
    base = (mat_name or "").split(".")[0]
    if base == "Mat_Piece_Tintable":
        return "tint"
    if asset_name == "Piece_Metropolis":
        if base == "Mat_Lapis_Mosaic":
            return "tint"
        if base == "Mat_Ore_Crystal":
            return "track"
    if base in VEIL_MATERIALS:
        return "veil"
    if base in BEAM_MATERIALS:
        return "beam"
    if base in COOL_GLOW_MATERIALS:
        return "coolglow"
    if base in GLOW_MATERIALS:
        return "glow"
    return "static"


def make_export_material(
    name,
    roughness=0.68,
    metallic=0.06,
    emissive=(0.0, 0.0, 0.0),
    emissive_strength=0.0,
    use_alpha=False,
):
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name=name)
    mat.node_tree.nodes.clear()
    out = mat.node_tree.nodes.new("ShaderNodeOutputMaterial")
    bsdf = mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
    vcol = mat.node_tree.nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "Col"
    bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emissive_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = (emissive[0], emissive[1], emissive[2], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    mat.node_tree.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    if use_alpha:
        mat.surface_render_method = 'BLENDED'
        mat.node_tree.links.new(vcol.outputs["Alpha"], bsdf.inputs["Alpha"])
    mat.node_tree.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def compute_pca_smallest_axis(coords):
    """Finds the unit normal of the best-fit plane through 3D points via power iteration / Jacobi on 3x3 covariance."""
    n = len(coords)
    if n < 3:
        return Vector((-1.0, 0.0, 0.0))
    mean = sum(coords, Vector((0.0, 0.0, 0.0))) / n
    c = [[0.0, 0.0, 0.0] for _ in range(3)]
    for p in coords:
        d = p - mean
        c[0][0] += d.x * d.x
        c[0][1] += d.x * d.y
        c[0][2] += d.x * d.z
        c[1][1] += d.y * d.y
        c[1][2] += d.y * d.z
        c[2][2] += d.z * d.z
    c[1][0] = c[0][1]
    c[2][0] = c[0][2]
    c[2][1] = c[1][2]

    # Symmetric 3x3 Jacobi eigensolver
    v = [[1.0 if i == j else 0.0 for j in range(3)] for i in range(3)]
    for _ in range(25):
        p, q = 0, 1
        max_off = abs(c[0][1])
        for i, j in ((0, 2), (1, 2)):
            if abs(c[i][j]) > max_off:
                max_off = abs(c[i][j])
                p, q = i, j
        if max_off < 1e-11:
            break
        diff = c[q][q] - c[p][p]
        if abs(c[p][q]) < abs(diff) * 1e-18:
            t = c[p][q] / diff
        else:
            phi = diff / (2.0 * c[p][q])
            t = 1.0 / (abs(phi) + math.sqrt(phi * phi + 1.0))
            if phi < 0.0:
                t = -t
        cs = 1.0 / math.sqrt(1.0 + t * t)
        sn = t * cs
        tau = sn / (1.0 + cs)
        h = t * c[p][q]
        c[p][p] -= h
        c[q][q] += h
        c[p][q] = c[q][p] = 0.0
        for r in range(3):
            if r != p and r != q:
                g_rp = c[r][p]
                g_rq = c[r][q]
                c[r][p] = c[p][r] = g_rp - sn * (g_rq + g_rp * tau)
                c[r][q] = c[q][r] = g_rq + sn * (g_rp - g_rq * tau)
        for r in range(3):
            vp = v[r][p]
            vq = v[r][q]
            v[r][p] = vp - sn * (vq + vp * tau)
            v[r][q] = vq + sn * (vp - vq * tau)

    min_idx = min(range(3), key=lambda k: c[k][k])
    axis = Vector((v[0][min_idx], v[1][min_idx], v[2][min_idx])).normalized()
    # Point outward from the windmill tower center (0.47, 0.14) toward the sails
    if axis.dot(mean - Vector((0.47, 0.14, mean.z))) < 0:
        axis = -axis
    return axis


def smoothstep01(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / max(1e-6, e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def pasture_meadow_z(x, y):
    """Exact ground height function matching `12-pasture/pasture_terrain.py`."""
    r = math.hypot(x, y)
    if r <= 0.258:
        return 0.214
    ang = math.atan2(y, x)
    rel = ((ang + math.pi / 6.0) % (math.pi / 3.0)) - math.pi / 6.0
    rmax = (0.885 * math.cos(math.pi / 6.0)) / max(0.5, math.cos(rel))
    blend_in = smoothstep01(0.258, 0.345, r)
    blend_out = 1.0 - smoothstep01(rmax - 0.125, rmax - 0.015, r)
    env = blend_in * blend_out
    knoll_nw = 0.082 * math.exp(-((x + 0.26) ** 2 + (y - 0.46) ** 2) / 0.115)
    swell_e = 0.044 * math.exp(-((x - 0.38) ** 2 + (y - 0.14) ** 2) / 0.140)
    swell_sw = 0.038 * math.exp(-((x + 0.28) ** 2 + (y + 0.34) ** 2) / 0.150)
    micro = 0.012 * noise.noise(Vector((x * 3.8 + 2.1, y * 3.8 - 1.4, 0.5)))
    return 0.205 + env * (0.028 + knoll_nw + swell_e + swell_sw + micro)


PASTURE_SHEEP_SPECS = [
    # (deg_a, deg_b, r_a, r_b, scale_s, phase_off, strides, hop_h, bound_mix)
    (-112.0,  -64.0, 0.522, 0.515, 1.06, 0.00, 4, 0.022, 0.84),
    (-170.0, -126.0, 0.515, 0.525, 1.00, 0.21, 4, 0.018, 0.45),
    (-146.0,  -82.0, 0.362, 0.370, 0.80, 0.43, 5, 0.030, 0.95),
    ( -46.0,   -8.0, 0.485, 0.495, 0.98, 0.63, 4, 0.020, 0.68),
    (  53.0,   84.0, 0.418, 0.440, 1.02, 0.82, 3, 0.020, 0.74),
]


def build_pasture_sheep_arcs_metadata():
    """Pre-samples meadow height along each of the 5 sheep arcs for zero-float hoof tracking in Three.js."""
    arcs = []
    for deg_a, deg_b, r_a, r_b, sc, ph, strides, hop_h, bmix in PASTURE_SHEEP_SPECS:
        zs = []
        for si in range(5):
            u = si / 4.0
            ang = math.radians(deg_a + (deg_b - deg_a) * u)
            rr = r_a + (r_b - r_a) * u
            zs.append(round(pasture_meadow_z(rr * math.cos(ang), rr * math.sin(ang)), 5))
        arcs.append({
            "degA": deg_a,
            "degB": deg_b,
            "rA": r_a,
            "rB": r_b,
            "scale": sc,
            "phase": ph,
            "strides": strides,
            "hop": hop_h,
            "boundMix": bmix,
            "heights": zs,
        })
    return arcs


AUTHORED_RGBA_MATERIALS = {
    "Mat_Alpine_Massif",
    "Mat_Fog_Veil",
    "Mat_Sea_Spindrift",
    "Mat_Sea_Epoxy_Ocean",
    "Mat_Sea_Seabed",
    "Mat_Lair_Ocean",
    "Mat_Lair_Spindrift",
    "Mat_Lair_Seabed",
    "Mat_Beacon_Beam",
    "Mat_Holy_Veil",
}

WATER_MASK_MATERIALS = {
    "Mat_Cascade_Water",
    "Mat_Creek_Water",
}


def srgb_to_lin(c):
    c = max(0.0, min(1.0, float(c)))
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def find_base_color_image_node(mat):
    """Finds an Image Texture node connected to Principled BSDF Base Color or Emission Color."""
    if mat is None or not mat.node_tree:
        return None
    for nd in mat.node_tree.nodes:
        if nd.type == 'BSDF_PRINCIPLED':
            for sock_name in ("Base Color", "Emission Color"):
                sock_in = nd.inputs.get(sock_name)
                if not sock_in or not sock_in.is_linked:
                    continue
                stack = [sock_in.links[0].from_node]
                visited = set()
                while stack:
                    cur = stack.pop()
                    if cur in visited:
                        continue
                    visited.add(cur)
                    if cur.type == 'TEX_IMAGE' and cur.image is not None and cur.image.size[0] > 0 and cur.image.size[1] > 0:
                        return cur.image
                    for inp in cur.inputs:
                        if inp.is_linked:
                            stack.append(inp.links[0].from_node)
    return None


def build_image_sampler(img, cache):
    if img is None:
        return None
    if img.name in cache:
        return cache[img.name]
    w, h = int(img.size[0]), int(img.size[1])
    if w <= 0 or h <= 0:
        return None
    is_srgb = img.colorspace_settings.name.lower() == "srgb"
    px = list(img.pixels[:])
    if len(px) < w * h * 4:
        return None
    entry = (w, h, is_srgb, px)
    cache[img.name] = entry
    return entry


def sample_cached_image_linear(entry, u, v):
    w, h, is_srgb, px = entry
    uu = (float(u) % 1.0) * (w - 1)
    vv = (float(v) % 1.0) * (h - 1)
    x0 = int(uu)
    y0 = int(vv)
    x1 = min(w - 1, x0 + 1)
    y1 = min(h - 1, y0 + 1)
    fx = uu - x0
    fy = vv - y0
    i00 = (y0 * w + x0) * 4
    i10 = (y0 * w + x1) * 4
    i01 = (y1 * w + x0) * 4
    i11 = (y1 * w + x1) * 4
    w00 = (1.0 - fx) * (1.0 - fy)
    w10 = fx * (1.0 - fy)
    w01 = (1.0 - fx) * fy
    w11 = fx * fy
    r = px[i00] * w00 + px[i10] * w10 + px[i01] * w01 + px[i11] * w11
    g = px[i00 + 1] * w00 + px[i10 + 1] * w10 + px[i01 + 1] * w01 + px[i11 + 1] * w11
    b = px[i00 + 2] * w00 + px[i10 + 2] * w10 + px[i01 + 2] * w01 + px[i11 + 2] * w11
    a = px[i00 + 3] * w00 + px[i10 + 3] * w10 + px[i01 + 3] * w01 + px[i11 + 3] * w11
    if is_srgb:
        return (srgb_to_lin(r), srgb_to_lin(g), srgb_to_lin(b), max(0.0, min(1.0, a)))
    return (max(0.0, min(1.0, r)), max(0.0, min(1.0, g)), max(0.0, min(1.0, b)), max(0.0, min(1.0, a)))


def inspect_mesh_color_source(me):
    """
    Detects authored display vertex-color attributes on an imported glTF mesh
    (ignoring internal shader-mask `Color` attributes on Hills/Fields/Fog sea base):
      - Returns ('water_mask', attr) when `15-gold` `Color.001` (`Col_Water`: R=foam, G=depth) is present
      - Returns ('rgba', attr) when `me` uses `AUTHORED_RGBA_MATERIALS` (`Mountains_Massif`, `Fog_Cloud_*`, `Fog_Beacon_Beam`)
      - Returns (None, None) otherwise so `MATERIAL_PALETTE` bakes true material colors cleanly
    """
    if not hasattr(me, "color_attributes") or len(me.color_attributes) == 0:
        return None, None

    mat_names = {m.name.split(".")[0] for m in me.materials if m is not None}
    if (mat_names & WATER_MASK_MATERIALS) and "Color.001" in me.color_attributes:
        return "water_mask", me.color_attributes["Color.001"]

    if not (mat_names & AUTHORED_RGBA_MATERIALS):
        return None, None

    attr = me.color_attributes.get("Color") or me.color_attributes.get("Col")
    if attr is None or len(attr.data) == 0:
        return None, None
    return "rgba", attr


def extract_bmesh_slices_from_objects(mesh_objs, flatten_center=False, root_inv_matrix=None):
    """
    Collects transformed faces grouped by material object, preserving authored `COLOR_0`
    (`Mountains_Massif`, `Fog_Cloud_*`, `Fog_Beacon_Beam`, `Banner_HolyVeil_*`, `Gold_*_Water`)
    AND sampling UV-mapped Base Color `Image Texture` pixels (`Prop_FishShoal`) into `SrcCol`.
    """
    shallow_w = hex_to_linear_rgb("#22b4c9")
    deep_w = hex_to_linear_rgb("#074454")
    foam_w = hex_to_linear_rgb("#f4fdff")
    img_cache = {}

    slices = {}
    for obj in mesh_objs:
        me = obj.data
        if len(me.polygons) == 0:
            continue
        if me.shape_keys:
            obj.shape_key_clear()

        vcol_kind, vcol_attr = inspect_mesh_color_source(me)
        vcol_domain = vcol_attr.domain if vcol_attr is not None else None
        uv_layer = me.uv_layers.active if hasattr(me, "uv_layers") and me.uv_layers else None

        mats = list(me.materials)
        mat_samplers = {}
        if uv_layer is not None:
            for m in mats:
                if m is None:
                    continue
                mkey = m.name.split(".")[0]
                if mkey not in mat_samplers:
                    img = find_base_color_image_node(m)
                    mat_samplers[mkey] = build_image_sampler(img, img_cache) if img is not None else None

        xw = (root_inv_matrix @ obj.matrix_world) if root_inv_matrix is not None else obj.matrix_world.copy()
        bm_src = bmesh.new()
        bm_src.from_mesh(me)
        bmesh.ops.transform(bm_src, matrix=xw, verts=bm_src.verts)
        if flatten_center:
            for v in bm_src.verts:
                r = math.hypot(v.co.x, v.co.y)
                if r < 0.34 and 0.214 < v.co.z < 0.36:
                    t = 0.0 if r <= 0.265 else (r - 0.265) / (0.34 - 0.265)
                    t = t * t * (3.0 - 2.0 * t)
                    v.co.z = 0.214 * (1.0 - t) + v.co.z * t
        bm_src.faces.ensure_lookup_table()
        bm_src.verts.ensure_lookup_table()

        obj_slices = {}
        loop_cursor = 0
        for fi, f in enumerate(bm_src.faces):
            n_loops = len(f.verts)
            poly_loop_start = me.polygons[fi].loop_start if fi < len(me.polygons) else loop_cursor
            loop_cursor += n_loops

            mat_ref = mats[f.material_index] if 0 <= f.material_index < len(mats) else None
            if mat_ref is None and obj.name.startswith("Icosphere"):
                continue
            key = mat_ref.name.split(".")[0] if mat_ref else "__default__"
            if key not in obj_slices:
                obj_slices[key] = (mat_ref, bmesh.new())
            bm_sub = obj_slices[key][1]

            tex_sampler = mat_samplers.get(key) if uv_layer is not None else None
            key_uses_vcol = (
                (vcol_kind == "water_mask" and key in WATER_MASK_MATERIALS)
                or (vcol_kind == "rgba" and key in AUTHORED_RGBA_MATERIALS)
            )
            needs_src_col = key_uses_vcol or (tex_sampler is not None)
            src_layer = bm_sub.loops.layers.color.get("SrcCol")
            if needs_src_col and src_layer is None:
                src_layer = bm_sub.loops.layers.color.new("SrcCol")
                for pf in bm_sub.faces:
                    for pl in pf.loops:
                        pl[src_layer] = (1.0, 1.0, 1.0, 1.0)

            new_vs = [bm_sub.verts.new(v.co) for v in f.verts]
            try:
                nf = bm_sub.faces.new(new_vs)
                nf.smooth = f.smooth
                if src_layer is not None:
                    if tex_sampler is not None and uv_layer is not None:
                        for li, dl in enumerate(nf.loops):
                            uv = uv_layer.data[poly_loop_start + li].uv
                            dl[src_layer] = sample_cached_image_linear(tex_sampler, uv[0], uv[1])
                    elif not key_uses_vcol:
                        for dl in nf.loops:
                            dl[src_layer] = (1.0, 1.0, 1.0, 1.0)
                    else:
                        is_cascade = (key == "Mat_Cascade_Water")
                        for li, (sv, dl) in enumerate(zip(f.verts, nf.loops)):
                            idx = (poly_loop_start + li) if vcol_domain == 'CORNER' else sv.index
                            raw = vcol_attr.data[idx].color
                            if vcol_kind == "water_mask":
                                foam_m = float(raw[0])
                                depth_m = max(0.0, min(1.0, float(raw[1])))
                                f_mix = smoothstep01(0.26, 0.74, foam_m)
                                if is_cascade:
                                    f_mix = min(1.0, f_mix + 0.18 * smoothstep01(0.08, 0.52, foam_m))
                                d_mix = depth_m * 0.78
                                wr = shallow_w[0] * (1.0 - d_mix) + deep_w[0] * d_mix
                                wg = shallow_w[1] * (1.0 - d_mix) + deep_w[1] * d_mix
                                wb = shallow_w[2] * (1.0 - d_mix) + deep_w[2] * d_mix
                                dl[src_layer] = (
                                    wr * (1.0 - f_mix) + foam_w[0] * f_mix,
                                    wg * (1.0 - f_mix) + foam_w[1] * f_mix,
                                    wb * (1.0 - f_mix) + foam_w[2] * f_mix,
                                    1.0,
                                )
                            else:
                                dl[src_layer] = (
                                    max(0.0, min(1.0, float(raw[0]))),
                                    max(0.0, min(1.0, float(raw[1]))),
                                    max(0.0, min(1.0, float(raw[2]))),
                                    max(0.0, min(1.0, float(raw[3]))),
                                )
            except ValueError:
                pass
        bm_src.free()

        # Weld exact coincident corners strictly WITHIN this single object (`8e-5` = 0.08mm)
        # so multi-shell clouds (`Fog_Cloud_0..5`) never merge with each other while each
        # cloud/water/masonry shell becomes a clean connected manifold!
        for key, (mat_ref, bm_sub) in obj_slices.items():
            bmesh.ops.remove_doubles(bm_sub, verts=bm_sub.verts, dist=8e-5)
            if key not in slices:
                slices[key] = (mat_ref, bm_sub)
            else:
                bm_dst = slices[key][1]
                sub_col = bm_sub.loops.layers.color.get("SrcCol")
                dst_col = bm_dst.loops.layers.color.get("SrcCol")
                if sub_col is not None and dst_col is None:
                    dst_col = bm_dst.loops.layers.color.new("SrcCol")
                    for pf in bm_dst.faces:
                        for pl in pf.loops:
                            pl[dst_col] = (1.0, 1.0, 1.0, 1.0)
                vmap = [bm_dst.verts.new(v.co) for v in bm_sub.verts]
                for sf in bm_sub.faces:
                    try:
                        df = bm_dst.faces.new([vmap[v.index] for v in sf.verts])
                        df.smooth = sf.smooth
                        if dst_col is not None:
                            for dl, sl in zip(df.loops, sf.loops):
                                dl[dst_col] = sl[sub_col] if sub_col is not None else (1.0, 1.0, 1.0, 1.0)
                    except ValueError:
                        pass
                bm_sub.free()

    return slices


def collect_bmesh_islands(bm):
    """Partitions `bm` into connected components `(verts_list, faces_list, has_boundary)`."""
    bm.verts.ensure_lookup_table()
    bm.verts.index_update()
    bm.faces.ensure_lookup_table()
    bm.faces.index_update()
    visited = set()
    islands = []
    for v in bm.verts:
        if v.index in visited:
            continue
        comp_v = []
        stack = [v]
        visited.add(v.index)
        has_bnd = False
        while stack:
            cur = stack.pop()
            comp_v.append(cur)
            for e in cur.link_edges:
                if e.is_boundary:
                    has_bnd = True
                nv = e.other_vert(cur)
                if nv.index not in visited:
                    visited.add(nv.index)
                    stack.append(nv)
        comp_f = list({f for cv in comp_v for f in cv.link_faces})
        islands.append((comp_v, comp_f, has_bnd))
    return islands


def dechamfer_beveled_boxes(bm):
    """
    Losslessly reconstructs discrete beveled rectangular blocks (`add_beveled_box`: 44–168 tris)
    into crisp 8-vertex, 12-triangle oriented cuboids, AND curved cylindrical turret/arch stones
    (`voussoirs`: 40–108 tris) into crisp 8- or 12-vertex curved masonry blocks with zero drift
    and zero cross-brick welding.
    """
    bmesh.ops.triangulate(bm, faces=bm.faces)
    islands = collect_bmesh_islands(bm)
    to_del_verts = []
    new_boxes = []
    new_arcs = []

    for comp_v, comp_f, has_bnd in islands:
        nf = len(comp_f)
        if has_bnd or nf < 24 or nf > 168:
            continue
        f_areas = sorted(((f.calc_area(), f.normal.copy()) for f in comp_f), key=lambda x: -x[0])
        if not f_areas or f_areas[0][0] < 1e-9:
            continue
        tot_area = sum(a for a, _ in f_areas)
        e1 = f_areas[0][1]
        e2 = None
        for _, nrm in f_areas[1:]:
            if abs(nrm.dot(e1)) < 0.06:
                e2 = (nrm - nrm.dot(e1) * e1).normalized()
                break
        matched_box = False
        if e2 is not None:
            e3 = e1.cross(e2).normalized()
            dirs = (e1, -e1, e2, -e2, e3, -e3)
            if all(any(nrm.dot(d) > 0.996 for _, nrm in f_areas) for d in dirs):
                flat_area = sum(a for a, nrm in f_areas if max(abs(nrm.dot(e1)), abs(nrm.dot(e2)), abs(nrm.dot(e3))) > 0.996)
                us = [cv.co.dot(e1) for cv in comp_v]
                vs = [cv.co.dot(e2) for cv in comp_v]
                ws = [cv.co.dot(e3) for cv in comp_v]
                u0, u1 = min(us), max(us)
                v0, v1 = min(vs), max(vs)
                w0, w1 = min(ws), max(ws)
                du, dv, dw = u1 - u0, v1 - v0, w1 - w0
                if flat_area >= 0.28 * tot_area and min(du, dv, dw) >= 1e-4 and max(du, dv, dw) <= 0.48:
                    max_inset = 0.505 * min(du, dv, dw) + 2e-4
                    if not any(
                        min(u - u0, u1 - u, v - v0, v1 - v, w - w0, w1 - w) > max_inset
                        for u, v, w in zip(us, vs, ws)
                    ):
                        to_del_verts.extend(comp_v)
                        new_boxes.append((e1, e2, e3, u0, u1, v0, v1, w0, w1))
                        matched_box = True
        if matched_box:
            continue

        # Check curved cylindrical turret stone / arch voussoir (parallel flat caps + uniform radial thickness)
        ez = next((n for _, n in f_areas[:12] if any(n2.dot(-n) > 0.992 for _, n2 in f_areas)), None)
        if ez is not None:
            ws = [cv.co.dot(ez) for cv in comp_v]
            w0, w1 = min(ws), max(ws)
            ref = Vector((1.0, 0.0, 0.0)) if abs(ez.x) < 0.9 else Vector((0.0, 1.0, 0.0))
            ax = (ref - ref.dot(ez) * ez).normalized()
            ay = ez.cross(ax).normalized()
            pts = [(cv.co.dot(ax), cv.co.dot(ay)) for cv in comp_v]
            mx = sum(p[0] for p in pts) / len(pts)
            my = sum(p[1] for p in pts) / len(pts)
            cxx = sum((p[0] - mx) ** 2 for p in pts)
            cyy = sum((p[1] - my) ** 2 for p in pts)
            cxy = sum((p[0] - mx) * (p[1] - my) for p in pts)
            ang = 0.5 * math.atan2(2.0 * cxy, cxx - cyy)
            et = (ax * math.cos(ang) + ay * math.sin(ang)).normalized()
            er = ez.cross(et).normalized()
            us = [cv.co.dot(et) for cv in comp_v]
            vs = [cv.co.dot(er) for cv in comp_v]
            u0, u1 = min(us), max(us)
            du = u1 - u0
            if 0.004 < max(du, max(vs) - min(vs), w1 - w0) <= 0.052 and du > 0.006 and (w1 - w0) > 0.003:
                s0 = [vv for uu, vv in zip(us, vs) if uu <= u0 + 0.30 * du]
                s1 = [vv for uu, vv in zip(us, vs) if abs(uu - 0.5 * (u0 + u1)) <= 0.28 * du]
                s2 = [vv for uu, vv in zip(us, vs) if uu >= u1 - 0.30 * du]
                if s0 and s1 and s2:
                    ts = (max(s0) - min(s0), max(s1) - min(s1), max(s2) - min(s2))
                    if max(ts) > 1e-4 and min(ts) >= 0.52 * max(ts):
                        to_del_verts.extend(comp_v)
                        sag_lo = min(s1) - 0.5 * (min(s0) + min(s2))
                        sag_hi = max(s1) - 0.5 * (max(s0) + max(s2))
                        if max(abs(sag_lo), abs(sag_hi)) <= 0.0045:
                            # 8-vert tapered trapezoid shifted outward by 65% of arc sagitta so mortar core never pokes through
                            sh_lo = 0.65 * sag_lo
                            sh_hi = 0.65 * sag_hi
                            new_arcs.append((
                                et, er, ez,
                                (u0, u1),
                                ((min(s0) + sh_lo, max(s0) + sh_hi), (min(s2) + sh_lo, max(s2) + sh_hi)),
                                (w0, w1),
                            ))
                        else:
                            new_arcs.append((
                                et, er, ez,
                                (u0, 0.5 * (u0 + u1), u1),
                                ((min(s0), max(s0)), (min(s1), max(s1)), (min(s2), max(s2))),
                                (w0, w1),
                            ))

    if to_del_verts:
        bmesh.ops.delete(bm, geom=to_del_verts, context='VERTS')
        quads = (
            (0, 1, 3, 2),
            (4, 6, 7, 5),
            (0, 4, 5, 1),
            (2, 3, 7, 6),
            (0, 2, 6, 4),
            (1, 5, 7, 3),
        )
        for e1, e2, e3, u0, u1, v0, v1, w0, w1 in new_boxes:
            corners = [
                bm.verts.new(e1 * u + e2 * v + e3 * w)
                for u in (u0, u1)
                for v in (v0, v1)
                for w in (w0, w1)
            ]
            for a, b, c, d in quads:
                bm.faces.new((corners[a], corners[b], corners[c]))
                bm.faces.new((corners[a], corners[c], corners[d]))

        arc_quads = (
            (0, 1, 3, 2),
            (8, 10, 11, 9),
            (0, 4, 5, 1), (4, 8, 9, 5),
            (2, 3, 7, 6), (6, 7, 11, 10),
            (0, 2, 6, 4), (4, 6, 10, 8),
            (1, 5, 7, 3), (5, 9, 11, 7),
        )
        for et, er, ez, u_sts, v_sts, (w0, w1) in new_arcs:
            pts_arc = [
                bm.verts.new(et * u_s + er * v_s + ez * w_s)
                for u_s, (v_lo, v_hi) in zip(u_sts, v_sts)
                for v_s in (v_lo, v_hi)
                for w_s in (w0, w1)
            ]
            q_list = quads if len(u_sts) == 2 else arc_quads
            for a, b, c, d in q_list:
                bm.faces.new((pts_arc[a], pts_arc[b], pts_arc[c]))
                bm.faces.new((pts_arc[a], pts_arc[c], pts_arc[d]))
        bm.verts.ensure_lookup_table()
        bm.verts.index_update()
        bm.faces.ensure_lookup_table()
        bm.faces.index_update()


def preclean_and_count_tris(slices, high_poly, fine_detail=False):
    """Losslessly dechamfers beveled masonry/shingle blocks without welding across separate shells."""
    tri_counts = {}
    skip_dechamfer = VEIL_MATERIALS | BEAM_MATERIALS | FACETED_MATERIALS | {
        "Mat_Mortar_Dark",
        "Mat_Desert_Mortar",
        "Mat_Soil_Rich",
        "Mat_Kiln_Soot",
        "Mat_Window_Ember",
    }
    for key, (_, bm) in slices.items():
        has_src_vcol = bm.loops.layers.color.get("SrcCol") is not None
        if not has_src_vcol and key not in skip_dechamfer:
            dechamfer_beveled_boxes(bm)
        else:
            bmesh.ops.triangulate(bm, faces=bm.faces)
        tri_counts[key] = len(bm.faces)
    return tri_counts


def decimate_and_bake_slice(
    key,
    mat_ref,
    bm,
    target_tris,
    layer_role,
    z_bounds,
    fine_detail=False,
    allow_seam_decimate=False,
    name_hint="",
):
    """
    Decimates only heavy curved islands while pinning 100% of discrete bricks/shingles (`<= 20` tris),
    open boundary loops (center medallions, water rims, sails, banners), and thin cloth pouches,
    then bakes shared per-vertex linear->sRGB `Col` colors.
    """
    cur_tris = len(bm.faces)
    if cur_tris == 0:
        bm.free()
        return None

    islands = collect_bmesh_islands(bm)
    allow_vert_indices = []
    decimatable_tris = 0
    dense_micro = cur_tris > target_tris * 1.35
    extreme_micro = cur_tris > 14000 and cur_tris > target_tris * 2.8
    for comp_v, comp_f, _ in islands:
        nf = len(comp_f)
        xs = [v.co.x for v in comp_v]
        ys = [v.co.y for v in comp_v]
        zs = [v.co.z for v in comp_v]
        span_sorted = sorted((max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)))
        # Never decimate structural hex bases/rings (`span > 0.72m`, `nf <= 520`) or building mortar cores (`<= 1200` tris)!
        if (nf <= 520 and span_sorted[2] > 0.72) or (key == "Mat_Mortar_Dark" and cur_tris <= 1200):
            continue
        # Lock every reconstructed 12-tri brick & 20-tri curved turret/arch stone (excluding tiny grass/wheat tufts)
        min_w = 0.011 if extreme_micro else 0.0080
        min_l = 0.023 if extreme_micro else 0.0135
        is_tuft = key.startswith(("Mat_Wheat_", "Mat_Grass_", "Mat_Hay_"))
        if not is_tuft and nf <= 20 and (not dense_micro or (span_sorted[1] >= min_w and span_sorted[2] >= min_l)):
            continue
        # Protect thin wide double-sided sailcloth/banners (`thickness < 8mm`, width > 32mm, length > 65mm)
        if span_sorted[0] < 0.008 and span_sorted[1] > 0.032 and span_sorted[2] > 0.065 and nf <= 700:
            continue
        # Always pin open boundary edges on medallions (`nf <= 450`), full terrain sheets (`span > 0.65m`), and buildings;
        # allow seam/tip decimation on dense sculpted 3D sub-shells (`nf > 450`, `span <= 0.65m`) and grass/wheat tufts!
        can_seam_dec = allow_seam_decimate or (nf > 450 and span_sorted[2] <= 0.65)
        if is_tuft or (can_seam_dec and nf > 280 and span_sorted[0] >= 0.010 and layer_role not in ("veil", "beam")):
            inner_vs = [v.index for v in comp_v]
        else:
            inner_vs = [v.index for v in comp_v if not any(e.is_boundary for e in v.link_edges)]
        if len(inner_vs) >= 3:
            allow_vert_indices.extend(inner_vs)
            decimatable_tris += nf

    tmp_me = bpy.data.meshes.new(f"_tmp_{key}")
    bm.to_mesh(tmp_me)
    bm.free()

    tmp_obj = bpy.data.objects.new(f"_tmp_{key}", tmp_me)
    bpy.context.scene.collection.objects.link(tmp_obj)

    locked_tris = cur_tris - decimatable_tris
    if cur_tris > target_tris and decimatable_tris > 18 and allow_vert_indices:
        vg = tmp_obj.vertex_groups.new(name="DecimateAllow")
        vg.add(allow_vert_indices, 1.0, 'REPLACE')
        # In Blender's DECIMATE modifier, `mod.ratio` targets `cur_tris * ratio` TOTAL faces!
        min_keep_dec = max(18, int(round(0.08 * decimatable_tris)))
        desired_total = max(locked_tris + min_keep_dec, target_tris)
        ratio = max(0.04, min(1.0, desired_total / float(cur_tris)))
        if ratio < 0.97:
            bpy.context.view_layer.objects.active = tmp_obj
            mod = tmp_obj.modifiers.new(name="Dec", type='DECIMATE')
            mod.decimate_type = 'COLLAPSE'
            mod.vertex_group = vg.name
            mod.ratio = ratio
            mod.use_collapse_triangulate = True
            bpy.ops.object.modifier_apply(modifier=mod.name)

    bm_out = bmesh.new()
    bm_out.from_mesh(tmp_obj.data)
    bmesh.ops.triangulate(bm_out, faces=bm_out.faces)

    # Recalculate outward normals on closed watertight islands, and fix inverted `-Z` horizontal open medallions (`pad_rings`)
    out_islands = collect_bmesh_islands(bm_out)
    closed_faces = []
    inverted_open_faces = []
    split_candidate_edges = set()
    for comp_v, comp_f, has_bnd in out_islands:
        xs = [v.co.x for v in comp_v]
        ys = [v.co.y for v in comp_v]
        zs = [v.co.z for v in comp_v]
        dx, dy, dz = max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)
        if not has_bnd:
            closed_faces.extend(comp_f)
        elif dz < 0.045 and max(dx, dy) > 0.16 and min(zs) > 0.04:
            avg_nz = sum(f.normal.z for f in comp_f) / max(1, len(comp_f))
            if avg_nz < -0.35:
                inverted_open_faces.extend(comp_f)
        # Split sharp creases on large structural shells (`span >= 145mm` or `nf > 20`) & faceted gems, while
        # keeping individual 12/20-tri bricks/shingles/rim-stones cushion-shaded with shared vertices!
        if key in FACETED_MATERIALS or len(comp_f) > 20:
            for cv in comp_v:
                for e in cv.link_edges:
                    split_candidate_edges.add(e)
        elif max(dx, dy, dz) >= 0.145:
            for cv in comp_v:
                for e in cv.link_edges:
                    split_candidate_edges.add(e)

    if inverted_open_faces:
        bmesh.ops.reverse_faces(bm_out, faces=inverted_open_faces)
    if closed_faces and layer_role not in ("veil", "beam"):
        bmesh.ops.recalc_face_normals(bm_out, faces=closed_faces)

    # Cull unseen flat underside faces (`z <= 0.0025`, `normal.z < -0.985`) on grounded static tiles/buildings
    if not allow_seam_decimate and layer_role in ("static", "tint") and z_bounds[0] >= -0.02:
        bm_out.normal_update()
        under_faces = [
            f for f in bm_out.faces
            if f.normal.z < -0.985 and all(v.co.z <= 0.0025 for v in f.verts)
        ]
        if under_faces and len(under_faces) < len(bm_out.faces):
            bmesh.ops.delete(bm_out, geom=under_faces, context='FACES')
            dead_vs = [v for v in bm_out.verts if not v.link_faces]
            if dead_vs:
                bmesh.ops.delete(bm_out, geom=dead_vs, context='VERTS')

    if layer_role not in ("veil", "beam") and split_candidate_edges:
        sharp_deg = 24.0 if key in FACETED_MATERIALS else 50.0
        sharp_edges = [
            e for e in split_candidate_edges
            if e.is_valid and len(e.link_faces) == 2 and e.calc_face_angle(0.0) > math.radians(sharp_deg)
        ]
        if sharp_edges:
            bmesh.ops.split_edges(bm_out, edges=sharp_edges)
    for f in bm_out.faces:
        f.smooth = True
    bm_out.normal_update()

    main_lin, alt_lin, rough, metal, em_lin, emi, _ = resolve_material_spec(mat_ref)
    z_min, z_max = z_bounds
    z_span = max(0.05, z_max - z_min)
    key_light_dir = Vector((0.52, -0.45, 0.72)).normalized()
    lin_to_srgb = lambda c: max(
        0.0,
        min(1.0, c * 12.92 if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055),
    )

    src_col_layer = bm_out.loops.layers.color.get("SrcCol")
    col_layer = bm_out.loops.layers.color.new("Col")

    def eval_procedural_srgb_rgba(co, nrm):
        fnz = nrm.z
        ndotl = max(0.0, nrm.dot(key_light_dir))
        nval = max(0.0, min(1.0, 0.5 + 0.5 * noise.noise(co * 18.0 + Vector((3.7, 9.1, 5.3)))))
        ao = 0.89 + 0.13 * max(0.0, min(1.0, (co.z - z_min) / z_span))
        top_lift = 0.95 + 0.08 * max(0.0, fnz)
        alpha = 1.0

        if layer_role == "veil":
            if key == "Mat_Crystal_Outer":
                r = main_lin[0] * (1.0 - nval * 0.40) + alt_lin[0] * (nval * 0.40)
                g = main_lin[1] * (1.0 - nval * 0.40) + alt_lin[1] * (nval * 0.40)
                b = main_lin[2] * (1.0 - nval * 0.40) + alt_lin[2] * (nval * 0.40)
                shade = 0.75 + 0.55 * ndotl + 0.15 * max(0.0, fnz)
                spec = (ndotl ** 4.0) * 0.28
                r = min(1.0, r * shade + spec * 0.45)
                g = min(1.0, g * shade + spec * 0.80)
                b = min(1.0, b * shade + spec)
                alpha = 0.56
            elif key in LANTERN_GLASS_MATERIALS:
                r = min(1.0, main_lin[0] * 0.72 + em_lin[0] * 0.45)
                g = min(1.0, main_lin[1] * 0.72 + em_lin[1] * 0.40)
                b = min(1.0, main_lin[2] * 0.72 + em_lin[2] * 0.35)
                alpha = 0.44
            elif key in ("Mat_Oasis_Water", "Mat_River_Water"):
                r = (main_lin[0] * (1.0 - nval * 0.45) + alt_lin[0] * (nval * 0.45)) * top_lift
                g = (main_lin[1] * (1.0 - nval * 0.45) + alt_lin[1] * (nval * 0.45)) * top_lift
                b = (main_lin[2] * (1.0 - nval * 0.45) + alt_lin[2] * (nval * 0.45)) * top_lift
                alpha = 0.76
            elif key in ("Mat_River_Foam", "Mat_Lacy_Foam", "Mat_Shoal_SplashWater", "Mat_Shoal_WaveFoam"):
                r = min(1.0, main_lin[0] * (1.0 - nval * 0.35) + alt_lin[0] * (nval * 0.35))
                g = min(1.0, main_lin[1] * (1.0 - nval * 0.35) + alt_lin[1] * (nval * 0.35))
                b = min(1.0, main_lin[2] * (1.0 - nval * 0.35) + alt_lin[2] * (nval * 0.35))
                alpha = 0.78
            else:
                r, g, b, alpha = main_lin[0], main_lin[1], main_lin[2], 0.72
        elif layer_role in ("tint", "track"):
            lum = max(0.84, min(1.0, (0.90 + 0.10 * nval) * top_lift))
            r, g, b = lum, lum, lum
        elif layer_role in ("glow", "coolglow"):
            r = min(1.0, main_lin[0] * 0.58 + em_lin[0] * 0.62)
            g = min(1.0, main_lin[1] * 0.58 + em_lin[1] * 0.58)
            b = min(1.0, main_lin[2] * 0.58 + em_lin[2] * 0.58)
        elif key == "Mat_Fog_Vortex_Ocean":
            rv = math.hypot(co.x + 0.025, co.y + 0.015)
            u_rad = max(0.0, min(1.0, (rv - 0.05) / 0.66))
            swirl = 0.5 + 0.5 * math.sin(5.0 * math.atan2(co.y + 0.015, co.x + 0.025) - 9.0 * math.log(rv + 0.14))
            mix_f = max(0.0, min(1.0, u_rad * 0.82 + swirl * 0.18 * u_rad))
            r = alt_lin[0] * (1.0 - mix_f) + main_lin[0] * mix_f
            g = alt_lin[1] * (1.0 - mix_f) + main_lin[1] * mix_f
            b = alt_lin[2] * (1.0 - mix_f) + main_lin[2] * mix_f
        elif key == "Mat_Ore_Sapphire3D":
            r = main_lin[0] * (1.0 - nval * 0.45) + alt_lin[0] * (nval * 0.45)
            g = main_lin[1] * (1.0 - nval * 0.45) + alt_lin[1] * (nval * 0.45)
            b = main_lin[2] * (1.0 - nval * 0.45) + alt_lin[2] * (nval * 0.45)
            facet_shade = 0.62 + 0.68 * ndotl + 0.14 * max(0.0, fnz)
            spec = (ndotl ** 5.0) * 0.34
            r = min(1.0, r * facet_shade + spec * 0.45)
            g = min(1.0, g * facet_shade + spec * 0.78)
            b = min(1.0, b * facet_shade + spec)
        elif key in FOLIAGE_MATERIALS:
            mix_f = nval * 0.50
            r = main_lin[0] * (1.0 - mix_f) + alt_lin[0] * mix_f
            g = main_lin[1] * (1.0 - mix_f) + alt_lin[1] * mix_f
            b = main_lin[2] * (1.0 - mix_f) + alt_lin[2] * mix_f
            crown_u = max(0.0, min(1.0, (co.z - 0.23) / 0.42))
            foliage_lift = (0.98 + 0.16 * crown_u) * (1.02 + 0.10 * max(0.0, fnz) + 0.14 * max(0.0, -fnz))
            sun_rim = 0.04 * ndotl * crown_u
            r = min(1.0, r * foliage_lift + sun_rim * 0.85)
            g = min(1.0, g * foliage_lift + sun_rim * 1.15)
            b = min(1.0, b * foliage_lift + sun_rim * 0.35)
        else:
            r = main_lin[0] * (1.0 - nval * 0.65) + alt_lin[0] * (nval * 0.65)
            g = main_lin[1] * (1.0 - nval * 0.65) + alt_lin[1] * (nval * 0.65)
            b = main_lin[2] * (1.0 - nval * 0.65) + alt_lin[2] * (nval * 0.65)
            if metal >= 0.5:
                nmm_shade = (0.68 + 0.40 * ndotl + 0.08 * max(0.0, fnz)) * ao
                spec = (ndotl ** 7.0) * (0.18 if rough < 0.22 else 0.08)
                r = min(1.0, r * nmm_shade + spec)
                g = min(1.0, g * nmm_shade + spec)
                b = min(1.0, b * nmm_shade + spec)
            else:
                r, g, b = r * ao * top_lift, g * ao * top_lift, b * ao * top_lift
        return (lin_to_srgb(min(1.0, r)), lin_to_srgb(min(1.0, g)), lin_to_srgb(min(1.0, b)), alpha)

    if src_col_layer is None:
        # Bake strictly per-vertex (`v.normal`) so smooth vertices share 100% identical `Col` bytes in glTF!
        bm_out.verts.ensure_lookup_table()
        for v in bm_out.verts:
            rgba = eval_procedural_srgb_rgba(v.co, v.normal)
            for loop in v.link_loops:
                loop[col_layer] = rgba
    else:
        for f in bm_out.faces:
            for loop in f.loops:
                co = loop.vert.co
                fnz = loop.vert.normal.z
                top_lift = 0.95 + 0.08 * max(0.0, fnz)
                sc = loop[src_col_layer]
                sr = max(0.0, min(1.0, float(sc[0])))
                sg = max(0.0, min(1.0, float(sc[1])))
                sb = max(0.0, min(1.0, float(sc[2])))
                sa = max(0.0, min(1.0, float(sc[3])))
                alpha = 1.0
                if layer_role in ("veil", "beam"):
                    if key == "Mat_Holy_Veil":
                        r, g, b = sr, sg, sb
                        alpha = 0.0 if sa <= 0.004 else min(0.86, (sa ** 0.76) * 1.55)
                    elif layer_role == "beam":
                        r = min(1.0, 0.52 + 0.48 * (sr ** 0.70))
                        g = min(1.0, 0.36 + 0.50 * (sg ** 0.75))
                        b = min(1.0, 0.12 + 0.34 * (sb ** 0.80))
                        alpha = 0.0 if sa <= 0.004 else min(0.92, (sa ** 0.72) * 2.15)
                    elif key == "Mat_Fog_Veil":
                        r = min(1.0, 0.28 + 0.72 * (sr ** 0.74))
                        g = min(1.0, 0.33 + 0.67 * (sg ** 0.74))
                        b = min(1.0, 0.39 + 0.61 * (sb ** 0.74))
                        alpha = 0.0 if sa <= 0.004 else min(0.88, (sa ** 0.68) * 1.48)
                    elif key in ("Mat_Sea_Epoxy_Ocean", "Mat_Lair_Ocean"):
                        sheen = 0.96 + 0.12 * max(0.0, fnz)
                        r = min(1.0, (0.010 + (sr ** 0.82) * 0.95) * sheen)
                        g = min(1.0, (0.145 + (sg ** 0.78) * 0.82) * sheen)
                        b = min(1.0, (0.245 + (sb ** 0.78) * 0.80) * sheen)
                        alpha = min(0.78, max(0.38, sa * 0.86))
                    else:
                        r, g, b = sr, sg, sb
                        alpha = 0.0 if sa <= 0.004 else min(0.92, (sa ** 0.75) * 1.25)
                elif layer_role in ("glow", "coolglow"):
                    boost = 1.12 if key == "Mat_Siege_Flame_In" else 1.0
                    r = min(1.0, sr * boost)
                    g = min(1.0, sg * (1.06 if key == "Mat_Siege_Flame_In" else 0.94))
                    b = min(1.0, sb * (1.0 if key == "Mat_Siege_Flame_In" else 0.86))
                elif key == "Mat_Alpine_Massif":
                    r = min(1.0, (sr ** 0.86) * top_lift)
                    g = min(1.0, (sg ** 0.86) * top_lift)
                    b = min(1.0, (sb ** 0.86) * top_lift)
                elif key in ("Mat_Cascade_Water", "Mat_Creek_Water"):
                    sheen = 0.98 + 0.10 * max(0.0, fnz)
                    r = min(1.0, sr * sheen)
                    g = min(1.0, sg * sheen)
                    b = min(1.0, sb * sheen)
                elif key in ("Mat_Sea_Seabed", "Mat_Lair_Seabed"):
                    r = min(1.0, (0.014 + (sr ** 0.82) * 0.92) * top_lift)
                    g = min(1.0, (0.105 + (sg ** 0.78) * 0.84) * top_lift)
                    b = min(1.0, (0.165 + (sb ** 0.78) * 0.82) * top_lift)
                elif key in ("Mat_Fish_PelagicGold", "Mat_Fish_PelagicSilver"):
                    sheen = 1.05 + 0.18 * max(0.0, fnz)
                    r = min(1.0, sr * sheen)
                    g = min(1.0, sg * sheen)
                    b = min(1.0, sb * sheen)
                else:
                    r = min(1.0, sr * main_lin[0] * top_lift)
                    g = min(1.0, sg * main_lin[1] * top_lift)
                    b = min(1.0, sb * main_lin[2] * top_lift)
                loop[col_layer] = (lin_to_srgb(r), lin_to_srgb(g), lin_to_srgb(b), alpha)

    if src_col_layer is not None:
        bm_out.loops.layers.color.remove(src_col_layer)

    bpy.data.objects.remove(tmp_obj, do_unlink=True)
    bpy.data.meshes.remove(tmp_me)
    return bm_out


def build_layer_mesh_object(obj_name, bms, export_mat, parent_obj, pivot_bl=None, extras=None):
    """Combines multiple baked bmeshes into one single-material Blender Mesh object."""
    merged = bmesh.new()
    dst_col = merged.loops.layers.color.new("Col")
    for bm in bms:
        if bm is None:
            continue
        src_col = bm.loops.layers.color.get("Col")
        vmap = [merged.verts.new(v.co - pivot_bl if pivot_bl else v.co) for v in bm.verts]
        for f in bm.faces:
            try:
                nf = merged.faces.new([vmap[v.index] for v in f.verts])
                nf.smooth = True
                if src_col:
                    for ld, ls in zip(nf.loops, f.loops):
                        ld[dst_col] = ls[src_col]
            except ValueError:
                pass
        bm.free()

    if len(merged.faces) == 0:
        merged.free()
        return None, 0

    me = bpy.data.meshes.new(obj_name)
    merged.to_mesh(me)
    tris = len(merged.faces)
    merged.free()
    me.materials.append(export_mat)

    obj = bpy.data.objects.new(obj_name, me)
    if pivot_bl is not None:
        obj.location = pivot_bl
        # Preserve exact Three.js Y-up pivot in extras so meshopt quantization bbox transforms never mask it
        extras = dict(extras or {})
        extras["pivot"] = [round(pivot_bl.x, 5), round(pivot_bl.z, 5), round(-pivot_bl.y, 5)]
    if extras:
        for k, val in extras.items():
            obj[k] = val
    obj.parent = parent_obj
    bpy.context.scene.collection.objects.link(obj)
    return obj, tris


def separate_windmill_rotor_from_fields(mesh_objs):
    """
    Splits `Tile_Fields` into (static_tile_bms_dict, rotor_bms_dict, hub_pivot_bl, axis_three).
    """
    slices = extract_bmesh_slices_from_objects(mesh_objs, flatten_center=True)
    rotor_slices = {}

    if "Mat_Sail_Canvas" in slices:
        rotor_slices["Mat_Sail_Canvas"] = slices.pop("Mat_Sail_Canvas")

    # Also pull any Mat_Wood_Bark connected island that rises above z=0.60 (the 4 wooden sail spars!)
    if "Mat_Wood_Bark" in slices:
        mat_ref, bm_wood = slices["Mat_Wood_Bark"]
        bm_wood.verts.ensure_lookup_table()
        visited = set()
        rotor_verts = set()
        for v in bm_wood.verts:
            if v.index in visited:
                continue
            comp = []
            stack = [v]
            visited.add(v.index)
            while stack:
                cur = stack.pop()
                comp.append(cur)
                for e in cur.link_edges:
                    nv = e.other_vert(cur)
                    if nv.index not in visited:
                        visited.add(nv.index)
                        stack.append(nv)
            max_z = max(cv.co.z for cv in comp)
            max_x = max(cv.co.x for cv in comp)
            if max_z > 0.60 and max_x > 0.16:
                for cv in comp:
                    rotor_verts.add(cv.index)

        if rotor_verts:
            bm_spar = bmesh.new()
            bm_keep = bmesh.new()
            for f in bm_wood.faces:
                dst = bm_spar if any(v.index in rotor_verts for v in f.verts) else bm_keep
                try:
                    nf = dst.faces.new([dst.verts.new(v.co) for v in f.verts])
                    nf.smooth = f.smooth
                except ValueError:
                    pass
            bm_wood.free()
            bmesh.ops.remove_doubles(bm_spar, verts=bm_spar.verts, dist=1e-4)
            bmesh.ops.remove_doubles(bm_keep, verts=bm_keep.verts, dist=1e-4)
            rotor_slices["Mat_Wood_Bark"] = (mat_ref, bm_spar)
            slices["Mat_Wood_Bark"] = (mat_ref, bm_keep)

    # Compute exact hub pivot & rotor shaft axis from sail vertices
    sail_coords = []
    for _, (_, bm_r) in rotor_slices.items():
        sail_coords.extend([v.co.copy() for v in bm_r.verts])

    if sail_coords:
        hub_bl = sum(sail_coords, Vector((0.0, 0.0, 0.0))) / len(sail_coords)
        axis_bl = compute_pca_smallest_axis(sail_coords)
        # Convert Blender Z-up vector (x, y, z) to Three.js Y-up vector (x, z, -y)
        axis_three = [round(axis_bl.x, 5), round(axis_bl.z, 5), round(-axis_bl.y, 5)]
    else:
        hub_bl = Vector((0.35, 0.084, 0.655))
        axis_three = [-0.894, 0.0, -0.447]

    return slices, rotor_slices, hub_bl, axis_three


def process_pack(pack_name, assets, kit_glb_path, out_glb_path):
    """Builds one combined raw `.glb` (`raw_pieces.glb` or `raw_tiles.glb`) and returns stats."""
    # First learn any custom materials from sibling workshop `.blend` files
    for a in assets:
        learn_materials_from_blend(a.get("blendPath"))

    # Stage each asset in isolation, then merge into one clean export scene
    staged_blend_paths = []
    stats = {}

    for asset in assets:
        name = asset["name"]
        src_glb = asset["sourceGlb"]
        from_kit = asset["fromKit"]
        target_tris = int(asset["targetTris"])

        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=src_glb)
        bpy.context.view_layer.update()

        # Collect candidate mesh objects & animated sub-assemblies for this asset
        all_meshes = []
        flag_meshes = []
        flag_pivot_override = None
        flag_yaw_override = None
        crown_meshes = []
        crown_pivot_override = None
        explicit_rotor_meshes = []
        explicit_rotor_hub = None
        explicit_rotor_axis_three = None
        explicit_rotor_speed = 1.1

        beacon_meshes = []
        beacon_pivot_bl = None
        beacon_speed = 0.95
        beam_meshes = []
        skiff_meshes = []
        skiff_pivot_bl = None
        sheep_meshes = []
        sheep_inv_mat = None
        cart_meshes = []
        cart_mid_bl = None
        cart_tan_bl = None
        cart_delta_bl = None
        bridge_flag_inv_mat = None
        bridge_flag_mounts = None
        fish_gold_meshes = []
        fish_gold_inv_mat = None
        fish_silver_meshes = []
        fish_silver_inv_mat = None
        oar_meshes = []
        oar_inv_mat = None
        oar_mounts = []
        fore_flag_meshes = []
        fore_flag_pivot_bl = None
        sea_buoy_meshes = []
        sea_buoy_pivot_bl = None
        multi_children = []
        prefix_group_buckets = {}

        PREFIX_GROUP_SPECS = {
            "Prop_BoardFrame": [
                ("Frame_CompassNeedle", "needle", (-0.05, 0.16)),
                ("Frame_Compass", "compass", (-0.12, 0.24)),
                ("Frame_Straight", "straight", (-0.12, 0.24)),
                ("Frame_Joint", "joint", (-0.12, 0.24)),
            ],
            "Prop_NumberTokens": [
                ("Token_Standard", "std", (0.0, 0.08)),
                ("Token_HighProb", "high", (0.0, 0.08)),
            ],
            "Prop_TabletopRitual": [
                ("Ritual_DiceTray", "tray", (0.0, 0.16)),
                ("Ritual_RaidBuoy", "buoy", (-0.08, 0.55)),
            ],
        }

        if name in ("Prop_Harbor", "Prop_PirateLair", "Piece_BarbarianShip", "Prop_KnightBanner"):
            rig_map = {
                "Prop_Harbor": "Harbor_Flag_Rig",
                "Prop_PirateLair": "Lair_Flag_Rig",
                "Piece_BarbarianShip": "BarbShip_Flag_Rig",
                "Prop_KnightBanner": "Banner_Rig",
            }
            flag_rig = bpy.data.objects.get(rig_map[name])
            if flag_rig is not None:
                flag_pivot_override = flag_rig.matrix_world.to_translation().copy()
                flag_yaw_override = round(float(flag_rig.matrix_world.to_euler().z), 5)

        if name == "Piece_Bridge":
            rig_l = bpy.data.objects.get("Bridge_FlagRig_L")
            rig_r = bpy.data.objects.get("Bridge_FlagRig_R")
            if rig_l is not None and rig_r is not None:
                loc_l = rig_l.matrix_world.to_translation()
                loc_r = rig_r.matrix_world.to_translation()
                rot_l = rig_l.matrix_world.to_euler()
                rot_r = rig_r.matrix_world.to_euler()
                bridge_flag_mounts = [
                    {"pivot": [round(loc_l.x, 5), round(loc_l.z, 5), round(-loc_l.y, 5)], "yaw": round(rot_l.z, 5)},
                    {"pivot": [round(loc_r.x, 5), round(loc_r.z, 5), round(-loc_r.y, 5)], "yaw": round(rot_r.z, 5)},
                ]

        if name == "Tile_Pasture":
            sheep_ref = bpy.data.objects.get("Pasture_Sheep_0_Body") or bpy.data.objects.get("Pasture_Sheep_1_Body")
            if sheep_ref is not None:
                sheep_inv_mat = sheep_ref.matrix_world.inverted()

        if name == "Tile_Mountains":
            cart_ref = bpy.data.objects.get("Mountains_Cart_Body")
            if cart_ref is not None:
                cart_loc = cart_ref.matrix_world.to_translation().copy()
                cart_tan_bl = (cart_ref.matrix_world.to_3x3() @ Vector((1.0, 0.0, 0.0))).normalized()
                # Imported frame 0 sits at ds = -0.088 along TRACK_TAN; shift +0.088 to exact rail midpoint S_CART_MID
                cart_delta_bl = cart_tan_bl * 0.088
                cart_mid_bl = cart_loc + cart_delta_bl

        DICE_SUFFIX_MAP = {
            "Die_Ivory": "ivory",
            "Die_Crimson": "crimson",
            "Die_Event": "event",
        }
        RES_SUFFIX_MAP = {
            "Res_Brick": "res_0",
            "Res_Lumber": "res_1",
            "Res_Wool": "res_2",
            "Res_Grain": "res_3",
            "Res_Ore": "res_4",
        }

        for o in sorted(bpy.data.objects, key=lambda x: x.name):
            if o.type != 'MESH':
                continue
            oname = o.name
            if oname.startswith("Icosphere") and len(o.data.materials) == 0:
                continue
            if "Smoke" in oname:
                continue
            if from_kit:
                if oname.split(".")[0] != name:
                    continue
            # Skip keyframe-collapsed (0.0005 scale) splash/ripple/jet instances
            if ("Crown_" in oname or "Ripple" in oname or "Jet_" in oname) and len(o.data.vertices) > 0:
                nv = len(o.data.vertices)
                step_v = max(1, nv // 16)
                wvs = [o.matrix_world @ o.data.vertices[vi].co for vi in range(0, nv, step_v)]
                span = max(
                    max(p.x for p in wvs) - min(p.x for p in wvs),
                    max(p.y for p in wvs) - min(p.y for p in wvs),
                    max(p.z for p in wvs) - min(p.z for p in wvs),
                )
                if span < 0.008:
                    continue
            if name == "Prop_DiceSet" and oname.split(".")[0] in DICE_SUFFIX_MAP:
                multi_children.append((DICE_SUFFIX_MAP[oname.split(".")[0]], o, (-0.11, 0.11)))
                continue
            if name == "Prop_ResourceBundles" and oname.split(".")[0] in RES_SUFFIX_MAP:
                multi_children.append((RES_SUFFIX_MAP[oname.split(".")[0]], o, (0.0, 0.22)))
                continue
            if name in PREFIX_GROUP_SPECS:
                matched_spec = None
                for pfx, sfx, dzb in PREFIX_GROUP_SPECS[name]:
                    if oname.startswith(pfx):
                        matched_spec = (pfx, sfx, dzb)
                        break
                if matched_spec is not None:
                    prefix_group_buckets.setdefault(matched_spec, []).append(o)
                    continue
            if name == "Tile_Sea" and oname.startswith("Sea_Buoy"):
                sea_buoy_meshes.append(o)
                continue
            if name == "Piece_BarbarianShip":
                if oname.startswith("BarbShip_WarPennant"):
                    flag_meshes.append(o)
                    continue
                if oname.startswith("BarbShip_ForePennant"):
                    fore_flag_meshes.append(o)
                    fore_flag_pivot_bl = o.matrix_world.to_translation().copy()
                    continue
                if oname.startswith("BarbShip_Oar_"):
                    loc = o.matrix_world.to_translation()
                    sgn = 1 if "Oar_L" in oname else -1
                    idx = int(oname[-1]) if oname[-1].isdigit() else 0
                    oy_lk = abs(loc.y)
                    ry_mid = round(math.atan2(loc.z - 0.016, max(0.01, 0.210 - oy_lk)) - 0.16, 5)
                    oar_mounts.append({
                        "pivot": [round(loc.x, 5), round(loc.z, 5), round(-loc.y, 5)],
                        "sgn": sgn,
                        "idx": idx,
                        "ryMid": ry_mid,
                    })
                    if oname == "BarbShip_Oar_L2":
                        oar_meshes.append(o)
                        oar_inv_mat = o.matrix_world.inverted()
                    continue
            if name == "Prop_KnightBanner":
                if oname.startswith("Banner_Cloth"):
                    flag_meshes.append(o)
                    continue
                if oname.startswith("Banner_GloryCrown") or oname.startswith("Banner_CrownCrystal"):
                    crown_meshes.append(o)
                    if oname.startswith("Banner_GloryCrown"):
                        crown_pivot_override = o.matrix_world.to_translation().copy()
                    continue
            if name == "Piece_City" and oname.startswith("City_Flag"):
                flag_meshes.append(o)
                continue
            if name == "Piece_Bridge" and oname.startswith("Bridge_Flag_"):
                if oname.startswith("Bridge_Flag_L"):
                    flag_meshes.append(o)
                    bridge_flag_inv_mat = o.matrix_world.inverted()
                continue
            if name == "Prop_PirateLair" and oname.startswith("Lair_PirateFlag"):
                flag_meshes.append(o)
                continue
            if name == "Prop_SpiceVillage" and oname.startswith("Spice_Finial"):
                explicit_rotor_meshes.append(o)
                explicit_rotor_hub = o.matrix_world.to_translation().copy()
                explicit_rotor_axis_three = [0.0, 1.0, 0.0]
                explicit_rotor_speed = 0.85
                continue
            if name == "Prop_FishShoal" and oname.startswith("Shoal_Fish_"):
                if oname.startswith("Shoal_Fish_0"):
                    fish_gold_meshes.append(o)
                    fish_gold_inv_mat = o.matrix_world.inverted()
                elif oname.startswith("Shoal_Fish_2"):
                    fish_silver_meshes.append(o)
                    fish_silver_inv_mat = o.matrix_world.inverted()
                continue
            if name == "Prop_Harbor":
                if oname.startswith("Harbor_Banner"):
                    flag_meshes.append(o)
                    continue
                if oname.startswith("Harbor_BeaconRotor"):
                    beacon_meshes.append(o)
                    beacon_pivot_bl = o.matrix_world.to_translation().copy()
                    beacon_speed = 1.15
                    continue
                if oname.startswith("Harbor_Rowboat"):
                    skiff_meshes.append(o)
                    skiff_pivot_bl = o.matrix_world.to_translation().copy()
                    continue
            if name == "Piece_Metropolis" and (
                oname.startswith("Metro_Astrolabe") or oname.startswith("Metro_Crown")
            ):
                crown_meshes.append(o)
                continue
            if name == "Tile_Fields" and oname.startswith("Fields_Windmill_Rotor"):
                explicit_rotor_meshes.append(o)
                mount = bpy.data.objects.get("Fields_Windmill_Mount") or o
                explicit_rotor_hub = mount.matrix_world.to_translation().copy()
                ax_bl = (mount.matrix_world.to_3x3() @ Vector((0.0, 1.0, 0.0))).normalized()
                explicit_rotor_axis_three = [round(ax_bl.x, 5), round(ax_bl.z, 5), round(-ax_bl.y, 5)]
                explicit_rotor_speed = 1.15
                continue
            if name == "Tile_Gold" and oname.startswith("Gold_Waterwheel"):
                explicit_rotor_meshes.append(o)
                explicit_rotor_hub = o.matrix_world.to_translation().copy()
                ax_bl = (o.matrix_world.to_3x3() @ Vector((1.0, 0.0, 0.0))).normalized()
                explicit_rotor_axis_three = [round(ax_bl.x, 5), round(ax_bl.z, 5), round(-ax_bl.y, 5)]
                explicit_rotor_speed = -1.65
                continue
            if name == "Tile_Fog":
                if oname.startswith("Fog_Cloud_") or oname.startswith("Fog_Mist_Veil_"):
                    explicit_rotor_meshes.append(o)
                    explicit_rotor_hub = Vector((-0.025, -0.015, 0.30))
                    explicit_rotor_axis_three = [0.0, 1.0, 0.0]
                    explicit_rotor_speed = 0.14
                    continue
                if oname.startswith("Fog_Beacon_Rotor"):
                    beacon_meshes.append(o)
                    beacon_pivot_bl = o.matrix_world.to_translation().copy()
                    beacon_speed = 0.92
                    continue
                if oname.startswith("Fog_Beacon_Beam"):
                    beam_meshes.append(o)
                    if beacon_pivot_bl is None:
                        beacon_pivot_bl = o.matrix_world.to_translation().copy()
                    continue
            if name == "Tile_Pasture" and oname.startswith("Pasture_Sheep_"):
                if sheep_inv_mat is not None and oname.startswith("Pasture_Sheep_0_"):
                    sheep_meshes.append(o)
                continue
            if name == "Tile_Mountains" and cart_mid_bl is not None and (
                oname.startswith("Mountains_Cart_") or oname.startswith("Mountains_Wheel_")
            ):
                cart_meshes.append(o)
                continue
            all_meshes.append(o)

        sea_buoy_inv_mat = None
        if name == "Tile_Sea" and sea_buoy_meshes:
            buoy_rig = (
                bpy.data.objects.get("Sea_Buoy_Rig")
                or bpy.data.objects.get("Sea_Buoy")
                or bpy.data.objects.get("Sea_Buoy_Body")
                or sea_buoy_meshes[0]
            )
            sea_buoy_pivot_bl = buoy_rig.matrix_world.to_translation().copy()
            sea_buoy_inv_mat = buoy_rig.matrix_world.inverted()

        prefix_group_objs = [o for grp in prefix_group_buckets.values() for o in grp]
        tracked_objs = (
            all_meshes
            + flag_meshes
            + fore_flag_meshes
            + crown_meshes
            + explicit_rotor_meshes
            + beacon_meshes
            + beam_meshes
            + skiff_meshes
            + sheep_meshes
            + cart_meshes
            + fish_gold_meshes
            + fish_silver_meshes
            + oar_meshes
            + sea_buoy_meshes
            + prefix_group_objs
            + [mc[1] for mc in multi_children]
        )
        raw_tris = 0
        for o in tracked_objs:
            o.data.calc_loop_triangles()
            raw_tris += len(o.data.loop_triangles)

        # Compute overall Z bounds for vertical AO gradient
        zs = [
            (o.matrix_world @ v.co).z
            for o in (all_meshes + flag_meshes + fore_flag_meshes + crown_meshes + explicit_rotor_meshes + beacon_meshes + skiff_meshes)
            for v in o.data.vertices
        ]
        z_bounds = (min(zs), max(zs)) if zs else (0.0, 0.6)

        rotor_slices = {}
        rotor_hub = explicit_rotor_hub
        rotor_axis_three = explicit_rotor_axis_three
        rotor_speed = explicit_rotor_speed

        if name == "Tile_Fields" and not explicit_rotor_meshes:
            main_slices, rotor_slices, rotor_hub, rotor_axis_three = separate_windmill_rotor_from_fields(all_meshes)
        else:
            main_slices = extract_bmesh_slices_from_objects(
                all_meshes,
                flatten_center=(from_kit and name in RESOURCE_CENTER_CLEAR_TILES),
            )
            if explicit_rotor_meshes:
                rotor_slices = extract_bmesh_slices_from_objects(explicit_rotor_meshes, flatten_center=False)

        flag_slices = (
            extract_bmesh_slices_from_objects(flag_meshes, root_inv_matrix=bridge_flag_inv_mat)
            if flag_meshes
            else {}
        )
        fore_flag_slices = extract_bmesh_slices_from_objects(fore_flag_meshes) if fore_flag_meshes else {}
        crown_slices = extract_bmesh_slices_from_objects(crown_meshes) if crown_meshes else {}
        beacon_slices = extract_bmesh_slices_from_objects(beacon_meshes) if beacon_meshes else {}
        beam_slices = extract_bmesh_slices_from_objects(beam_meshes) if beam_meshes else {}
        skiff_slices = extract_bmesh_slices_from_objects(skiff_meshes) if skiff_meshes else {}
        sheep_slices = (
            extract_bmesh_slices_from_objects(sheep_meshes, root_inv_matrix=sheep_inv_mat)
            if sheep_meshes and sheep_inv_mat is not None
            else {}
        )
        cart_slices = extract_bmesh_slices_from_objects(cart_meshes) if cart_meshes else {}
        if cart_slices and cart_delta_bl is not None:
            for _, bm_c in cart_slices.values():
                for v in bm_c.verts:
                    v.co += cart_delta_bl
        fish_gold_slices = (
            extract_bmesh_slices_from_objects(fish_gold_meshes, root_inv_matrix=fish_gold_inv_mat)
            if fish_gold_meshes and fish_gold_inv_mat is not None
            else {}
        )
        fish_silver_slices = (
            extract_bmesh_slices_from_objects(fish_silver_meshes, root_inv_matrix=fish_silver_inv_mat)
            if fish_silver_meshes and fish_silver_inv_mat is not None
            else {}
        )
        # Re-center snout-at-0 pelagic fish along local X so body midpoint sits at (0, 0, 0)
        for f_slices in (fish_gold_slices, fish_silver_slices):
            if f_slices:
                all_fx = [v.co.x for _, bm_f in f_slices.values() for v in bm_f.verts]
                if all_fx:
                    mid_fx = 0.5 * (min(all_fx) + max(all_fx))
                    for _, bm_f in f_slices.values():
                        for v in bm_f.verts:
                            v.co.x -= mid_fx

        oar_slices = (
            extract_bmesh_slices_from_objects(oar_meshes, root_inv_matrix=oar_inv_mat)
            if oar_meshes and oar_inv_mat is not None
            else {}
        )
        sea_buoy_slices = (
            extract_bmesh_slices_from_objects(sea_buoy_meshes, root_inv_matrix=sea_buoy_inv_mat)
            if sea_buoy_meshes and sea_buoy_inv_mat is not None
            else {}
        )

        is_fine = name in FINE_DETAIL_ASSETS
        high_poly = raw_tris > int(target_tris * 1.6)
        main_counts = preclean_and_count_tris(main_slices, high_poly, fine_detail=is_fine)
        flag_counts = preclean_and_count_tris(flag_slices, high_poly, fine_detail=is_fine)
        fore_flag_counts = preclean_and_count_tris(fore_flag_slices, high_poly, fine_detail=True)
        crown_counts = preclean_and_count_tris(crown_slices, high_poly, fine_detail=is_fine)
        rotor_counts = preclean_and_count_tris(rotor_slices, high_poly)
        beacon_counts = preclean_and_count_tris(beacon_slices, high_poly)
        beam_counts = preclean_and_count_tris(beam_slices, False)
        skiff_counts = preclean_and_count_tris(skiff_slices, high_poly)
        sheep_counts = preclean_and_count_tris(sheep_slices, high_poly, fine_detail=True)
        cart_counts = preclean_and_count_tris(cart_slices, high_poly)
        fish_gold_counts = preclean_and_count_tris(fish_gold_slices, high_poly, fine_detail=True)
        fish_silver_counts = preclean_and_count_tris(fish_silver_slices, high_poly, fine_detail=True)
        oar_counts = preclean_and_count_tris(oar_slices, high_poly, fine_detail=True)
        sea_buoy_counts = preclean_and_count_tris(sea_buoy_slices, high_poly, fine_detail=True)

        # Reserve generous triangle budgets for animated sub-parts (windmill sails, banners, crowns)
        rotor_cap = 1400 if name == "Tile_Fog" else (1150 if name == "Tile_Fields" else 720)
        flag_cap = 750 if name in ("Piece_BarbarianShip", "Prop_KnightBanner") else 480
        sub_budget = 0
        if flag_counts:
            sub_budget += min(flag_cap, sum(flag_counts.values()))
        if fore_flag_counts:
            sub_budget += min(240, sum(fore_flag_counts.values()))
        if crown_counts:
            sub_budget += min(680, sum(crown_counts.values()))
        if rotor_counts:
            sub_budget += min(rotor_cap, sum(rotor_counts.values()))
        if beacon_counts:
            sub_budget += min(280, sum(beacon_counts.values()))
        if beam_counts:
            sub_budget += min(420, sum(beam_counts.values()))
        if skiff_counts:
            sub_budget += min(460, sum(skiff_counts.values()))
        if sheep_counts:
            sub_budget += min(680, sum(sheep_counts.values()))
        if cart_counts:
            sub_budget += min(480, sum(cart_counts.values()))
        if fish_gold_counts:
            sub_budget += min(520, sum(fish_gold_counts.values()))
        if fish_silver_counts:
            sub_budget += min(520, sum(fish_silver_counts.values()))
        if oar_counts:
            sub_budget += min(220, sum(oar_counts.values()))
        if sea_buoy_counts:
            sub_budget += min(480, sum(sea_buoy_counts.values()))

        main_budget = max(1200, target_tris - sub_budget)

        def bake_group(slices_dict, counts_dict, group_budget, z_b=z_bounds, fd=is_fine):
            by_layer = {"static": [], "tint": [], "glow": [], "coolglow": [], "track": [], "veil": [], "beam": []}
            weights = {k: (cnt ** 0.88) for k, cnt in counts_dict.items() if cnt > 0}
            w_sum = sum(weights.values()) or 1.0
            total_cur = sum(counts_dict.values())
            ordered_items = sorted(
                slices_dict.items(),
                key=lambda kv: (1 if kv[0] in SURF_TOP_VEIL_MATERIALS else 0, kv[0]),
            )
            for k, (mat_ref, bm) in ordered_items:
                cnt = counts_dict.get(k, 0)
                if cnt == 0:
                    bm.free()
                    continue
                role = layer_for_material(name, k)
                min_floor = 96 if role in ("veil", "beam") else (48 if role in ("glow", "coolglow", "track") else 36)
                slot_target = cnt if total_cur <= group_budget else max(min_floor, int(round(group_budget * (weights[k] / w_sum))))
                allow_seams = name in (
                    "Prop_DiceSet",
                    "Prop_NumberTokens",
                    "Prop_TabletopRitual",
                    "Prop_ResourceBundles",
                    "Prop_BoardFrame",
                )
                if name == "Prop_NumberTokens":
                    # Cull completely unseen underside cavity (`z <= 0.014`, `normal.z < -0.45`) pressed flat onto hex tiles
                    bm.normal_update()
                    bot_fs = [f for f in bm.faces if f.normal.z < -0.45 and all(v.co.z <= 0.014 for v in f.verts)]
                    if bot_fs and len(bot_fs) < len(bm.faces):
                        bmesh.ops.delete(bm, geom=bot_fs, context='FACES')
                        d_vs = [v for v in bm.verts if not v.link_faces]
                        if d_vs:
                            bmesh.ops.delete(bm, geom=d_vs, context='VERTS')
                baked_bm = decimate_and_bake_slice(
                    k,
                    mat_ref,
                    bm,
                    slot_target,
                    role,
                    z_b,
                    fine_detail=fd,
                    allow_seam_decimate=allow_seams,
                    name_hint=name,
                )
                if baked_bm is not None:
                    by_layer[role].append(baked_bm)
            return by_layer

        main_baked = bake_group(main_slices, main_counts, main_budget) if main_counts else {
            "static": [], "tint": [], "glow": [], "coolglow": [], "track": [], "veil": [], "beam": []
        }
        flag_baked = bake_group(flag_slices, flag_counts, flag_cap, fd=True) if flag_counts else None
        fore_flag_baked = bake_group(fore_flag_slices, fore_flag_counts, 240, fd=True) if fore_flag_counts else None
        crown_baked = bake_group(crown_slices, crown_counts, 680, fd=True) if crown_counts else None
        rotor_baked = bake_group(rotor_slices, rotor_counts, rotor_cap, fd=(name == "Tile_Fields")) if rotor_counts else None
        beacon_baked = bake_group(beacon_slices, beacon_counts, 280) if beacon_counts else None
        beam_baked = bake_group(beam_slices, beam_counts, 420) if beam_counts else None
        skiff_baked = bake_group(skiff_slices, skiff_counts, 460) if skiff_counts else None
        sheep_baked = bake_group(sheep_slices, sheep_counts, 680, z_b=(0.0, 0.14), fd=True) if sheep_counts else None
        cart_baked = bake_group(cart_slices, cart_counts, 480) if cart_counts else None
        fish_gold_baked = bake_group(fish_gold_slices, fish_gold_counts, 520, z_b=(-0.05, 0.05), fd=True) if fish_gold_counts else None
        fish_silver_baked = bake_group(fish_silver_slices, fish_silver_counts, 520, z_b=(-0.05, 0.05), fd=True) if fish_silver_counts else None
        oar_baked = bake_group(oar_slices, oar_counts, 220, z_b=(-0.02, 0.02), fd=True) if oar_counts else None
        sea_buoy_baked = bake_group(sea_buoy_slices, sea_buoy_counts, 480, fd=True) if sea_buoy_counts else None

        multi_baked = []
        if multi_children:
            per_child_budget = max(480, target_tris // len(multi_children))
            for suffix_tag, child_obj, child_zb in multi_children:
                ch_slices = extract_bmesh_slices_from_objects([child_obj], root_inv_matrix=child_obj.matrix_world.inverted())
                ch_counts = preclean_and_count_tris(ch_slices, True, fine_detail=True)
                multi_baked.append((suffix_tag, bake_group(ch_slices, ch_counts, per_child_budget, z_b=child_zb, fd=True), None))

        if prefix_group_buckets:
            compass_anchor = None
            if name == "Prop_BoardFrame":
                compass_anchor = bpy.data.objects.get("Frame_Compass")
                if compass_anchor is None:
                    for (pfx, _, _), gobjs in prefix_group_buckets.items():
                        if pfx == "Frame_Compass" and gobjs:
                            compass_anchor = gobjs[0]
                            break

            prepared_groups = []
            for (pfx, suffix_tag, default_zb), gobjs in prefix_group_buckets.items():
                anchor = bpy.data.objects.get(pfx) or gobjs[0]
                inv_mat = anchor.matrix_world.inverted()
                grp_slices = extract_bmesh_slices_from_objects(gobjs, root_inv_matrix=inv_mat)
                grp_counts = preclean_and_count_tris(grp_slices, True, fine_detail=True)
                local_zs = [v.co.z for _, bm_g in grp_slices.values() for v in bm_g.verts]
                grp_zb = (min(local_zs), max(local_zs)) if local_zs else default_zb
                grp_extras = None
                if name == "Prop_BoardFrame" and suffix_tag == "needle" and compass_anchor is not None:
                    rel_bl = (compass_anchor.matrix_world.inverted() @ anchor.matrix_world).to_translation()
                    grp_extras = {
                        "needleOffset": [round(rel_bl.x, 5), round(rel_bl.z, 5), round(-rel_bl.y, 5)]
                    }
                prepared_groups.append((suffix_tag, grp_slices, grp_counts, grp_zb, grp_extras))

            weights_grp = [max(1.0, sum(gc.values()) ** 0.85) for _, _, gc, _, _ in prepared_groups]
            w_total = sum(weights_grp) or 1.0
            for (suffix_tag, grp_slices, grp_counts, grp_zb, grp_extras), wg in zip(prepared_groups, weights_grp):
                raw_grp = sum(grp_counts.values())
                grp_budget = min(raw_grp, max(96, int(round(target_tris * (wg / w_total)))))
                multi_baked.append(
                    (suffix_tag, bake_group(grp_slices, grp_counts, grp_budget, z_b=grp_zb, fd=True), grp_extras)
                )

        # Clear scene objects and construct clean export hierarchy for this asset
        for o in list(bpy.data.objects):
            bpy.data.objects.remove(o, do_unlink=True)

        mat_static = make_export_material("Mat_Export_Static", roughness=0.68, metallic=0.10)
        mat_tint = make_export_material("Mat_Export_Tint", roughness=0.42, metallic=0.04)
        mat_track = make_export_material("Mat_Export_Track", roughness=0.22, metallic=0.30, emissive=(0.12, 0.12, 0.12), emissive_strength=0.35)
        mat_glow = make_export_material("Mat_Export_Glow", roughness=0.20, metallic=0.00, emissive=(1.0, 0.62, 0.18), emissive_strength=2.2)
        mat_coolglow = make_export_material("Mat_Export_CoolGlow", roughness=0.16, metallic=0.05, emissive=(0.16, 0.78, 1.0), emissive_strength=2.0)
        mat_veil = make_export_material("Mat_Export_Veil", roughness=0.86, metallic=0.00, use_alpha=True)
        mat_beam = make_export_material(
            "Mat_Export_Beam",
            roughness=0.15,
            metallic=0.00,
            emissive=(1.0, 0.72, 0.24),
            emissive_strength=1.8,
            use_alpha=True,
        )

        root_empty = bpy.data.objects.new(name, None)
        bpy.context.scene.collection.objects.link(root_empty)

        out_tris = 0
        layer_mats = {
            "static": mat_static,
            "tint": mat_tint,
            "glow": mat_glow,
            "coolglow": mat_coolglow,
            "track": mat_track,
            "veil": mat_veil,
            "beam": mat_beam,
        }
        for role, bms in main_baked.items():
            if bms:
                _, t = build_layer_mesh_object(f"{name}__{role}", bms, layer_mats[role], root_empty)
                out_tris += t

        if flag_baked:
            if name == "Piece_Bridge":
                for role, bms in flag_baked.items():
                    if bms:
                        _, t = build_layer_mesh_object(
                            f"{name}__flag_{role}",
                            bms,
                            layer_mats[role],
                            root_empty,
                            pivot_bl=None,
                            extras={"flagMounts": bridge_flag_mounts} if bridge_flag_mounts else None,
                        )
                        out_tris += t
            else:
                flag_pivot = (
                    flag_pivot_override
                    if flag_pivot_override is not None
                    else (
                        Vector((0.2189, 0.1061, 0.7960))
                        if name == "Prop_Harbor"
                        else (
                            Vector((0.0610, -0.00905, 0.74255))
                            if name == "Prop_PirateLair"
                            else Vector((-0.1050, 0.0100, 0.6715))
                        )
                    )
                )
                flag_extras = {"flagYaw": flag_yaw_override} if flag_yaw_override is not None else None
                for role, bms in flag_baked.items():
                    if bms:
                        _, t = build_layer_mesh_object(
                            f"{name}__flag_{role}",
                            bms,
                            layer_mats[role],
                            root_empty,
                            pivot_bl=flag_pivot,
                            extras=flag_extras,
                        )
                        out_tris += t

        if fore_flag_baked:
            fore_piv = fore_flag_pivot_bl if fore_flag_pivot_bl is not None else Vector((0.1614, 0.0, 0.5210))
            for role, bms in fore_flag_baked.items():
                if bms:
                    _, t = build_layer_mesh_object(
                        f"{name}__fore_flag_{role}",
                        bms,
                        layer_mats[role],
                        root_empty,
                        pivot_bl=fore_piv,
                    )
                    out_tris += t

        if crown_baked:
            crown_pivot = (
                crown_pivot_override
                if crown_pivot_override is not None
                else (Vector((0.0, 0.0, 0.6080)) if name == "Prop_KnightBanner" else Vector((0.0, 0.0, 0.8320)))
            )
            for role, bms in crown_baked.items():
                if bms:
                    _, t = build_layer_mesh_object(f"{name}__crown_{role}", bms, layer_mats[role], root_empty, pivot_bl=crown_pivot)
                    out_tris += t

        if rotor_baked:
            if rotor_baked["veil"]:
                _, t = build_layer_mesh_object(
                    f"{name}__veil_rotor",
                    rotor_baked["veil"],
                    mat_veil,
                    root_empty,
                    pivot_bl=rotor_hub,
                    extras={"rotorAxis": rotor_axis_three, "rotorSpeed": rotor_speed},
                )
                out_tris += t
            solid_rotor_bms = []
            for role, bms in rotor_baked.items():
                if role != "veil":
                    solid_rotor_bms.extend(bms)
            if solid_rotor_bms:
                _, t = build_layer_mesh_object(
                    f"{name}__rotor",
                    solid_rotor_bms,
                    mat_static,
                    root_empty,
                    pivot_bl=rotor_hub,
                    extras={"rotorAxis": rotor_axis_three, "rotorSpeed": rotor_speed},
                )
                out_tris += t

        if beacon_baked and beacon_pivot_bl is not None:
            for role in ("static", "glow"):
                if beacon_baked[role]:
                    _, t = build_layer_mesh_object(
                        f"{name}__beacon_{role}",
                        beacon_baked[role],
                        layer_mats[role],
                        root_empty,
                        pivot_bl=beacon_pivot_bl,
                        extras={"rotorAxis": [0.0, 1.0, 0.0], "rotorSpeed": beacon_speed},
                    )
                    out_tris += t

        if beam_baked and beacon_pivot_bl is not None and beam_baked["beam"]:
            _, t = build_layer_mesh_object(
                f"{name}__beam_rotor",
                beam_baked["beam"],
                mat_beam,
                root_empty,
                pivot_bl=beacon_pivot_bl,
                extras={"rotorAxis": [0.0, 1.0, 0.0], "rotorSpeed": beacon_speed},
            )
            out_tris += t

        if skiff_baked and skiff_pivot_bl is not None:
            skiff_bms = []
            for bms in skiff_baked.values():
                skiff_bms.extend(bms)
            if skiff_bms:
                _, t = build_layer_mesh_object(
                    f"{name}__skiff_static",
                    skiff_bms,
                    mat_static,
                    root_empty,
                    pivot_bl=skiff_pivot_bl,
                )
                out_tris += t

        if sheep_baked:
            sheep_bms = []
            for bms in sheep_baked.values():
                sheep_bms.extend(bms)
            if sheep_bms:
                _, t = build_layer_mesh_object(
                    f"{name}__sheep",
                    sheep_bms,
                    mat_static,
                    root_empty,
                    extras={"sheepArcs": build_pasture_sheep_arcs_metadata()},
                )
                out_tris += t

        if cart_baked and cart_mid_bl is not None and cart_tan_bl is not None:
            slide_axis_three = [round(cart_tan_bl.x, 5), round(cart_tan_bl.z, 5), round(-cart_tan_bl.y, 5)]
            for role in ("static", "coolglow", "veil"):
                if cart_baked[role]:
                    _, t = build_layer_mesh_object(
                        f"{name}__cart_{role}",
                        cart_baked[role],
                        layer_mats[role],
                        root_empty,
                        pivot_bl=cart_mid_bl,
                        extras={"slideAxis": slide_axis_three, "slideAmp": 0.092},
                    )
                    out_tris += t

        if fish_gold_baked:
            fg_bms = []
            for bms in fish_gold_baked.values():
                fg_bms.extend(bms)
            if fg_bms:
                _, t = build_layer_mesh_object(f"{name}__fish_gold", fg_bms, mat_static, root_empty)
                out_tris += t

        if fish_silver_baked:
            fs_bms = []
            for bms in fish_silver_baked.values():
                fs_bms.extend(bms)
            if fs_bms:
                _, t = build_layer_mesh_object(f"{name}__fish_silver", fs_bms, mat_static, root_empty)
                out_tris += t

        if oar_baked:
            oar_bms = []
            for bms in oar_baked.values():
                oar_bms.extend(bms)
            if oar_bms:
                _, t = build_layer_mesh_object(
                    f"{name}__oar",
                    oar_bms,
                    mat_static,
                    root_empty,
                    extras={"oarMounts": oar_mounts} if oar_mounts else None,
                )
                out_tris += t

        if sea_buoy_baked and sea_buoy_pivot_bl is not None:
            buoy_piv_three = [
                round(sea_buoy_pivot_bl.x, 5),
                round(sea_buoy_pivot_bl.z, 5),
                round(-sea_buoy_pivot_bl.y, 5),
            ]
            for role in ("static", "glow", "coolglow", "veil"):
                if sea_buoy_baked[role]:
                    b_obj, t = build_layer_mesh_object(
                        f"{name}__buoy_{role}",
                        sea_buoy_baked[role],
                        layer_mats[role],
                        root_empty,
                        pivot_bl=None,
                        extras={"pivot": buoy_piv_three},
                    )
                    if b_obj is not None:
                        b_obj.location = sea_buoy_pivot_bl
                    out_tris += t

        for suffix_tag, ch_baked, ch_extras in multi_baked:
            for role, bms in ch_baked.items():
                if bms:
                    _, t = build_layer_mesh_object(
                        f"{name}__{suffix_tag}_{role}",
                        bms,
                        layer_mats[role],
                        root_empty,
                        extras=ch_extras,
                    )
                    out_tris += t

        tmp_blend = os.path.join(os.path.dirname(out_glb_path), f"_stage_{name}.blend")
        bpy.ops.wm.save_as_mainfile(filepath=tmp_blend)
        staged_blend_paths.append((name, tmp_blend))
        stats[name] = {
            "source": os.path.basename(src_glb) + (" [kit]" if from_kit else ""),
            "rawTris": raw_tris,
            "finalTris": out_tris,
        }
        print(f"  [{pack_name}] {name}: {raw_tris:,} -> {out_tris:,} tris ({stats[name]['source']})")

    # Assemble all staged root hierarchies into one clean scene and export `.glb`
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for name, bp in staged_blend_paths:
        with bpy.data.libraries.load(bp, link=False) as (data_from, data_to):
            data_to.objects = list(data_from.objects)
        for obj in data_to.objects:
            if obj is not None:
                bpy.context.scene.collection.objects.link(obj)

    bpy.ops.export_scene.gltf(
        filepath=out_glb_path,
        export_format='GLB',
        export_yup=True,
        export_apply=False,
        export_texcoords=False,
        export_normals=True,
        export_tangents=False,
        export_materials='EXPORT',
        export_attributes=True,
        export_extras=True,
        export_animations=False,
        export_lights=False,
        export_cameras=False,
    )

    for _, bp in staged_blend_paths:
        try:
            os.remove(bp)
        except OSError:
            pass

    return stats


def main():
    argv = sys.argv
    if "--" not in argv:
        raise SystemExit("Usage: blender --background --python blender_decimate.py -- --config <config.json>")
    tail = argv[argv.index("--") + 1:]
    cfg_path = tail[tail.index("--config") + 1]
    with open(cfg_path, "r", encoding="utf-8") as f:
        cfg = json.load(f)

    all_stats = {}
    for pack in cfg["packs"]:
        st = process_pack(pack["name"], pack["assets"], cfg["kitGlb"], pack["rawOutGlb"])
        all_stats.update(st)

    with open(cfg["statsOutJson"], "w", encoding="utf-8") as f:
        json.dump(all_stats, f, indent=2, ensure_ascii=False)


if __name__ == "__main__":
    main()
