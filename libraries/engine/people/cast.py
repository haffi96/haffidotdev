"""The four riders, as mixtures of MakeHuman's shape targets and its CC0 skins."""
MORPHS = {
    "blink": {"expression/units/~/eye-left-closure": 1, "expression/units/~/eye-right-closure": 1},
    # A grin with the lips together, because there are no teeth behind them, and narrowed eyes.
    "smile": {"expression/units/~/mouth-corner-puller": 0.85, "expression/units/~/mouth-open": -0.2,
              "expression/units/~/eye-left-slit": 0.25, "expression/units/~/eye-right-slit": 0.25},
}
CAST = {
    "woman": {
        "figure": "female", "wears": ["suit"], "race": {"caucasian": 1.0}, "body": {("max", "average"): 0.45, ("average", "average"): 0.35, ("average", "min"): 0.2},
        "head": 0.95, "neck": 0.97, "arms": 1.0, "legs": 1.0, "hands": 1.0, "morphs": MORPHS,
        "skin": "skins/skins/toigo_light_skin_female_ginger/young_lightskinned_female_diffuse_ginger.png",
        "shape": {"head/head-oval": 0.5, "cheek/*-cheek-bones-incr": 0.35, "nose/nose-scale-horiz-decr": 0.25, "nose/nose-point-up": 0.25,
                  "mouth/mouth-lowerlip-volume-incr": 0.3, "eyes/*-eye-scale-incr": 0.15, "chin/chin-width-decr": 0.2, "eyebrows/eyebrows-angle-down": 0.5},
    },
    "man": {
        "figure": "male", "wears": ["shorts", "vest"], "race": {"african": 0.65, "caucasian": 0.35}, "body": {("max", "average"): 0.8, ("average", "average"): 0.2},
        "head": 0.945, "neck": 1.0, "stubble": 0.4, "pale": 0.2, "arms": 1.12, "legs": 1.0, "hands": 1.0, "morphs": MORPHS,
        "skin": "data/skins/young_african_male/young_darkskinned_male_diffuse.png",
        "shape": {"head/head-square": 0.4, "chin/chin-width-incr": 0.3, "chin/chin-prominent-incr": 0.2, "eyebrows/eyebrows-trans-down": 0.2, "eyebrows/eyebrows-angle-down": 0.5},
    },
    "kai": {
        "figure": "male", "wears": ["shorts", "vest"], "race": {"asian": 0.6, "caucasian": 0.4}, "body": {("max", "min"): 0.55, ("max", "average"): 0.45},
        "head": 0.94, "neck": 0.9, "stubble": 0.45, "pale": 0.85, "arms": 1.06, "legs": 1.0, "hands": 1.0, "morphs": MORPHS,
        "skin": "skins/skins/toigo_light_skin_male_bronze/young_lightskinned_male_diffuse_Bronze.png",
        "shape": {"head/head-rectangular": 0.5, "head/head-scale-horiz-decr": 0.35, "cheek/*-cheek-bones-incr": 0.6, "cheek/*-cheek-volume-decr": 0.7, "chin/chin-width-decr": 0.3, "chin/chin-prominent-incr": 0.3, "nose/nose-hump-incr": 0.2, "eyebrows/eyebrows-trans-down": 0.35, "eyebrows/eyebrows-angle-down": 0.6},
    },
    "ines": {
        "figure": "female", "wears": ["suit"], "race": {"african": 0.7, "caucasian": 0.3}, "body": {("max", "average"): 0.7, ("average", "average"): 0.3},
        "head": 0.95, "neck": 1.0, "arms": 1.0, "legs": 1.0, "hands": 1.0, "morphs": MORPHS,
        "skin": "data/skins/young_african_female/young_darkskinned_female_diffuse.png",
        "shape": {"head/head-round": 0.35, "cheek/*-cheek-volume-incr": 0.3, "mouth/mouth-angles-up": 0.2, "eyebrows/eyebrows-angle-down": 0.5},
    },
}
