# The riders

Every game shares four riders. Blender builds them offline from open MakeHuman bodies, and the browser loads the results from `apps/games/public/people`, which are committed. The site build and CI need neither Blender nor these sources.

| File | What it does |
| --- | --- |
| `cast.py` | Who each rider is: body, face shapes, skin photograph, clothes |
| `human.py` | Mixes MakeHuman's shape targets and fits the result to `src/rider/skeleton.ts`, so poses and scores never change |
| `dress.py` | Cuts clothes from the body and drapes them with Blender's cloth solver |
| `groom.py` | Grows hair, brows and lashes strand by strand |
| `bake.py`, `build.py` | Paint the picture and relief, then write the files |

Colours and overall height come from `src/rider/cast.ts`. The skin and clothes take their colour in the browser, so most colour changes need no rebuild. Hair colour does, because the scalp is painted to match.

## Sources

Everything used here is CC0.

| Unpack into `<sources>/` | From |
| --- | --- |
| `mpfbsrc/` | `mpfb` from the [MPFB 2.0.18 add-on](https://extensions.blender.org/add-ons/mpfb/): base mesh, weights and shape targets in `data/`. Its code is GPL and is not used |
| `data/` | [MakeHuman system assets](https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip) |
| `skins/` | [skins01](https://files.makehumancommunity.org/asset_packs/skins01/skins01_cc0.zip) and [skins02](https://files.makehumancommunity.org/asset_packs/skins02/skins02_cc0.zip), the CC0 versions |

## Building

Blender 5.2 or later. The first build of a rider takes three minutes or so, most of it cloth. Drapes are kept in `<sources>/cloth`, and a rebuild that leaves the clothes alone takes 40 seconds.

```sh
blender -b --factory-startup --python-exit-code 1 --python libraries/engine/people/build.py -- <sources> woman man kai ines
```

Add `-snow` to a name, as in `woman-snow`, for the same rider in a padded jacket, trousers and gloves. It is a model of its own, so only the snow loads it. Outfits are listed in `build.py`, and boots, helmet and goggles are drawn by `apps/games/src/snow/kit.ts`. Winter cloth is thicker, and its first drape takes about ten minutes when four riders build at once.
