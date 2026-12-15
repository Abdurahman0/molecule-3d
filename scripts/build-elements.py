"""Regenerate src/data/elements.json from Bowserinator/Periodic-Table-JSON (CC BY-SA 3.0).
Usage: python3 scripts/build-elements.py path/to/PeriodicTableJSON.json"""
import json, sys

src = json.load(open(sys.argv[1]))["elements"]
out = []
for e in src:
    if e["number"] > 118:
        continue
    assert sum(e["shells"]) == e["number"], e["symbol"]
    cov = (e.get("atomic_radii") or {}).get("covalent_single") or [None]
    out.append({
        "z": e["number"], "symbol": e["symbol"], "name": e["name"],
        "mass": e["atomic_mass"], "period": e["period"], "group": e["group"],
        "category": e["category"], "block": e["block"], "shells": e["shells"],
        "config": e["electron_configuration"].lstrip("*"),
        "configShort": e["electron_configuration_semantic"].lstrip("*"),
        "en": e.get("electronegativity_pauling"), "cpk": e.get("cpk-hex"),
        "covalentPm": cov[0] if isinstance(cov, list) and cov else None,
        "phase": e.get("phase"),
    })
assert len(out) == 118
json.dump(out, open("src/data/elements.json", "w"), separators=(",", ":"))
print("wrote", len(out))
