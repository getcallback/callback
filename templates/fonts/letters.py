"""Adds letters and signs that Barlow 1.408 lacks to the five files here, each made of shapes that the same file has: "ế" is its "ê" with its acute accent, "≥" its ">" over its "−".
Needs fonttools and brotli. What a file has already stays as it is: python3 letters.py"""
from pathlib import Path
from unicodedata import decomposition, normalize
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

LOWER = "ạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữự"
GRAVE, ACUTE, TILDE, HOOK, DOT = "\u0300", "\u0301", "\u0303", "\u0309", "\u0323"
# A letter whose last part is the accent.
SOURCE = {GRAVE: "à", ACUTE: "á", TILDE: "ã", HOOK: "ỷ", DOT: "ỵ"}
# Another number for a shape that is there: the Greek mu of "μs", the hyphen that Word keeps in its line, two more dashes.
SAME = {"\u03bc": "µ", "\u2011": "\u2010", "\u2012": "–", "\u2015": "—"}

for file in sorted(Path(__file__).parent.glob("barlow-*.woff2")):
    font = TTFont(file, recalcTimestamp=False)
    cmap, glyf, hmtx = font.getBestCmap(), font["glyf"], font["hmtx"]
    glyphs = font.getGlyphSet()
    parts = lambda name: [(part.glyphName, part.x, part.y) for part in glyf[name].components] if glyf[name].isComposite() else [(name, 0, 0)]
    accent = {mark: parts(cmap[ord(letter)])[-1][0] for mark, letter in SOURCE.items()}
    made = {}
    # Each part is a shape, how wide and high it is drawn, and how far it is moved.
    def add(letter, width_of, pieces):
        pen = TTGlyphPen(glyphs)
        for part, dx, dy, *(wide, high) in [(*piece, 1, 1)[:5] for piece in pieces]:
            pen.addComponent(part, (wide, 0, 0, high, round(dx), round(dy)))
        made[letter] = (f"uni{ord(letter):04X}", width_of, pen.glyph())

    for letter in LOWER + LOWER.upper():
        whole = normalize("NFD", letter)
        # Unicode reads "ậ" as "ạ" with a circumflex. Here it is "â" with a dot.
        base, mark = (normalize("NFC", whole.replace(DOT, "")), DOT) if DOT in whole else (chr(int(code, 16)) for code in decomposition(letter).split())
        base = "ı" if letter == "ỉ" else base
        plain = normalize("NFD", base)[0]
        name, body, shape = cmap[ord(base)], glyf[cmap[ord(plain)]], glyf[accent[mark]]
        middle = (body.xMin + body.xMax) / 2
        stacked = base in "âăêôÂĂÊÔ"
        x, y = middle - (shape.xMin + shape.xMax) / 2, 0
        if mark != DOT:
            # As high over a capital as Barlow puts its acute, and a second accent stands on the first.
            y = glyf[name].yMax - shape.yMin + 22 if stacked else parts(cmap[ord("Á")])[-1][2] if plain.isupper() else 0
        add(letter, name, [*parts(name), (accent[mark], x, y)])

    bar, sign, wave = glyf["minus"], glyf["less"], glyf["asciitilde"]
    thick = bar.yMax - bar.yMin
    for letter, name in {"≤": "less", "≥": "greater"}.items():
        add(letter, name, [(name, 0, thick * 1.9 - sign.yMin), ("minus", 0, -bar.yMin)])
    apart = (wave.yMax - wave.yMin) / 2 + thick * 0.55
    add("≈", "asciitilde", [("asciitilde", 0, apart), ("asciitilde", 0, -apart)])
    slash, equal = glyf["slash"], glyf["equal"]
    add("≠", "equal", [*parts("equal"), ("slash", (equal.xMin + equal.xMax) / 2 - (slash.xMin + slash.xMax) / 2 * 0.9, (equal.yMin + equal.yMax) / 2 - 350 * 0.7, 0.9, 0.7)])
    # Barlow's "²" is its small 2 moved up, so the 2 of "CO₂" is the same one moved down. It has a small 0 and 4 too, in "‰" and "¼".
    # The others are its own numbers at 0.6, out of a heavier file, so that they are as black as the small 2.
    heavier = TTFont(file.with_name(f"barlow-{min(800, int(file.stem[-3:]) + 100)}.woff2"))
    for number, (high, low) in enumerate(zip("⁰¹²³⁴⁵⁶⁷⁸⁹", "₀₁₂₃₄₅₆₇₈₉")):
        there = {0: lambda: parts(cmap[ord("‰")])[-1][0], 4: lambda: parts(cmap[ord("¼")])[-1][0]}.get(number, lambda: parts(cmap[ord(high)])[0][0] if ord(high) in cmap else None)()
        for small, up in {high: 442, low: -130}.items():
            if there:
                add(small, there, [(there, 0, up)])
            else:
                pen = TTGlyphPen(None)
                heavier.getGlyphSet()[heavier.getBestCmap()[ord(str(number))]].draw(TransformPen(pen, (0.6, 0, 0, 0.6, 0, up)))
                made[small] = (f"uni{ord(small):04X}", round(heavier["hmtx"][heavier.getBestCmap()[ord(str(number))]][0] * 0.6), pen.glyph())

    made = {letter: new for letter, new in made.items() if ord(letter) not in cmap}
    same = {letter: cmap[ord(there)] for letter, there in SAME.items() if ord(letter) not in cmap}
    if not made and not same:
        continue
    for letter, (new, base, glyph) in made.items():
        glyf[new] = glyph
        glyph.recalcBounds(glyf)
        hmtx[new] = (base if isinstance(base, int) else hmtx[base][0], glyph.xMin)
        same[letter] = new
    for table in font["cmap"].tables:
        if table.isUnicode():
            table.cmap.update({ord(letter): name for letter, name in same.items()})
    font.save(file)
    print(file.name, len(same), "letters")
