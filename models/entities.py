"""Find which drivers and teams a comment mentions (rule-based entity linking).

Each canonical name (the same names used in the annotation guide) has a list
of surface forms: surnames, first names, nicknames and common misspellings.
Matching is case-insensitive on word boundaries, with a few rules for
ambiguous forms:

  * "Kimi" = Antonelli (2025 season; the guide says the same).
  * "Max" only counts when not followed by a unit-like word ("max speed").
  * "Red Bull" never matches inside "Racing Bulls" / "RB" never as a word
    inside other team names.
  * Team principals count as their team (Horner, Zak Brown, Toto, Vasseur).
  * Teams named only through a driver are NOT added: a comment about Norris
    is not a comment about McLaren.

The 2025 grid only (plus Perez, who appears in comments). Accuracy against
the labelled targets is reported by models/run_targets.py.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

DRIVERS: dict[str, list[str]] = {
    "Verstappen": ["verstappen", "verstapen", "max", "maxy", "mad max", "super max", "maxie", "versatppen"],
    "Tsunoda": ["tsunoda", "yuki", "yukinator", "角田"],
    "Lawson": ["lawson", "liam"],
    "Norris": ["norris", "lando", "landoo", "nooris"],
    "Piastri": ["piastri", "oscar", "oscar piastri", "piastry"],
    "Leclerc": ["leclerc", "leclerk", "lecler", "lerclerc", "charles", "charlie", "sharl"],
    "Hamilton": ["hamilton", "lewis", "hammy", "sir lewis", "lewis hamilton", "ham"],
    "Russell": ["russell", "russel", "george", "rusell"],
    "Antonelli": ["antonelli", "kimi", "kimmi", "kimi antonelli", "andrea kimi"],
    "Alonso": ["alonso", "fernando", "nando", "el plan", "magic alonso"],
    "Stroll": ["stroll", "lance"],
    "Gasly": ["gasly", "pierre", "gasley"],
    "Doohan": ["doohan", "jack doohan"],
    "Colapinto": ["colapinto", "franco", "colapint"],
    "Ocon": ["ocon", "esteban"],
    "Bearman": ["bearman", "ollie", "ollie bearman", "oliver bearman"],
    "Albon": ["albon", "alex albon", "albono"],
    "Sainz": ["sainz", "carlos", "smooth operator", "sainzz", "carlito"],
    "Hulkenberg": ["hulkenberg", "hülkenberg", "hilkenberg", "hulk", "nicoo", "hulky", "hulkie", "nico hulkenberg"],
    "Bortoleto": ["bortoleto", "gabriel bortoleto", "gabi", "bortoletto"],
    "Hadjar": ["hadjar", "isack"],
    "Perez": ["perez", "pérez", "checo"],
}

TEAMS: dict[str, list[str]] = {
    "Red Bull": ["red bull", "redbull", "rbr", "red bull racing", "horner"],
    "McLaren": ["mclaren", "mc laren", "papaya", "macca", "zak brown", "zak"],
    "Ferrari": ["ferrari", "scuderia", "ferari", "vasseur"],
    "Mercedes": ["mercedes", "merc", "mercs", "toto", "wolff"],
    "Aston Martin": ["aston martin", "aston", "amr"],
    "Alpine": ["alpine"],
    "Haas": ["haas"],
    "Williams": ["williams"],
    "Sauber": ["sauber", "kick sauber", "audi"],
    "Racing Bulls": ["racing bulls", "vcarb", "visa cash app", "rb team", "racing bull"],
    "FIA/Stewards": ["fia", "stewards", "steward", "race control", "stewarding"],
}

CANONICAL: dict[str, list[str]] = {**DRIVERS, **TEAMS}
KIND = {**{k: "driver" for k in DRIVERS}, **{k: "team" for k in TEAMS}}

# "max" followed by these is a quantity, not Verstappen.
_MAX_NOT = r"(?!\s+(?:speed|power|points?|level|volume|downforce|attack|push|\d))"


def _pattern(form: str) -> str:
    p = r"\s+".join(map(re.escape, form.split()))
    if form == "max":
        return r"\bmax\b" + _MAX_NOT
    if form == "nicoo":
        return r"\bnicoo+\b"
    if form == "smooth operator":
        return r"\bsmo+th\s+operato+r\b"
    if not form.isascii():
        return re.escape(form)              # CJK: no word boundaries
    if form == "red bull":
        return r"(?<!racing\s)\bred\s*bull\b(?!s)"
    # possessive without apostrophe ("Hamiltons pole lap"), and "Zaks"
    return rf"\b{p}(?:'?s)?\b"


_PATTERNS = {name: re.compile("|".join(_pattern(f) for f in sorted(forms, key=len, reverse=True)),
                              re.IGNORECASE)
             for name, forms in CANONICAL.items()}


@dataclass(frozen=True)
class Mention:
    target: str
    start: int
    end: int
    surface: str


def find_mentions(text: str) -> list[Mention]:
    if not isinstance(text, str) or not text:
        return []
    out = []
    for name, pat in _PATTERNS.items():
        for m in pat.finditer(text):
            out.append(Mention(name, m.start(), m.end(), m.group(0)))
    return sorted(out, key=lambda m: m.start)


def targets(text: str) -> list[str]:
    """Distinct canonical targets, in order of first mention."""
    seen: list[str] = []
    for m in find_mentions(text):
        if m.target not in seen:
            seen.append(m.target)
    return seen


_SPLIT = re.compile(r"(?<=[.!?])\s+|\n+|\s+(?:but|however|whereas|while|although|though)\s+", re.IGNORECASE)


def sentences(text: str) -> list[str]:
    """Split into sentences and contrast clauses ("Max was great but Lando ...")."""
    parts = [p.strip() for p in _SPLIT.split(text or "") if p and p.strip()]
    return parts or [text or ""]


def target_context(text: str, target: str) -> str:
    """The sentences/clauses that mention the target; the whole comment if none do
    (e.g. the comment refers to the driver by pronoun only)."""
    pat = _PATTERNS[target]
    keep = [s for s in sentences(text) if pat.search(s)]
    return " ".join(keep) if keep else text


def surface_form(text: str, target: str) -> str:
    """First way the comment names the target, for aspect-based models."""
    m = _PATTERNS[target].search(text or "")
    return m.group(0) if m else target
