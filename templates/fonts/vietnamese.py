"""Adds the Vietnamese letters that Barlow 1.408 lacks to the five files here, each made of shapes that the same file has: "ế" is its "ê" with its acute accent.
Needs fonttools and brotli. A file that has the letters already stays as it is: python3 vietnamese.py"""
from pathlib import Path
from unicodedata import decomposition, normalize
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

LOWER = "ạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữự"
GRAVE, ACUTE, TILDE, HOOK, DOT = "\u0300", "\u0301", "\u0303", "\u0309", "\u0323"
# A letter whose last part is the accent.
SOURCE = {GRAVE: "à", ACUTE: "á", TILDE: "ã", HOOK: "ỷ", DOT: "ỵ"}

for file in sorted(Path(__file__).parent.glob("barlow-*.woff2")):
    font = TTFont(file, recalcTimestamp=False)
    cmap, glyf, hmtx = font.getBestCmap(), font["glyf"], font["hmtx"]
    if ord("ế") in cmap:
        continue
    glyphs = font.getGlyphSet()
    parts = lambda name: [(part.glyphName, part.x, part.y) for part in glyf[name].components] if glyf[name].isComposite() else [(name, 0, 0)]
    accent = {mark: parts(cmap[ord(letter)])[-1][0] for mark, letter in SOURCE.items()}
    made = {}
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
        pen = TTGlyphPen(glyphs)
        for part, dx, dy in [*parts(name), (accent[mark], round(x), round(y))]:
            pen.addComponent(part, (1, 0, 0, 1, dx, dy))
        made[letter] = (f"uni{ord(letter):04X}", name, pen.glyph())
    for letter, (new, base, glyph) in made.items():
        glyf[new] = glyph
        for table in font["cmap"].tables:
            if table.isUnicode():
                table.cmap[ord(letter)] = new
        glyph.recalcBounds(glyf)
        hmtx[new] = (hmtx[base][0], glyph.xMin)
    font.save(file)
    print(file.name, len(made), "letters")
