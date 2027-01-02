"""Makes barlow-screen-*.woff2, the Barlow of the app and the website, from the files of the CV beside it. On a screen it
is read at 11 to 17 pixels, so it is 4% larger, with more room between words. Its capitals stand in the middle of a line,
and its numbers can line up. It also has the "₹" that Barlow lacks. Needs fonttools and brotli: python3 screen.py"""
from pathlib import Path
from fontTools.otlLib.builder import buildLookup, buildSingleSubstSubtable
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import otTables

ROUND = 0.5523  # how far a cubic curve reaches for a quarter of a circle

def rupee(upright, flat):
    """The two bars, the bowl that hangs from the upper one, and the leg. `upright` and `flat` are how thick this weight draws the two directions."""
    left, right, top, low, edge = 42, 490, 700, 270, 418
    pen = TTGlyphPen(None)
    draw = Cu2QuPen(pen, 1, reverse_direction=True)
    def shape(*points):
        draw.moveTo(points[0])
        for point in points[1:]: draw.curveTo(*point) if isinstance(point[0], tuple) else draw.lineTo(point)
        draw.closePath()
    def bend(x, start, out, end):
        """From (x, start) round to the far side at `out`, and back to (x, end)."""
        middle, reach = (start + end) / 2, abs(start - end) / 2
        turn = reach if start > end else -reach
        return [((x + (out - x) * ROUND, start), (out, middle + turn * ROUND), (out, middle)), ((out, middle - turn * ROUND), (x + (out - x) * ROUND, end), (x, end))]
    shape((left, low), (edge - 208, low), *bend(edge - 208, low, edge, top), (left, top), (left, top - flat), (edge - 208, top - flat), *bend(edge - 208, top - flat, edge - upright, low + flat), (left, low + flat))
    shape((left, top - flat), (right, top - flat), (right, top), (left, top))
    middle = (top + low) / 2
    shape((left, middle - flat / 2), (right, middle - flat / 2), (right, middle + flat / 2), (left, middle + flat / 2))
    wide = upright * 1.22
    shape((left, low + flat * 0.5), (left, low), (452 - wide, 0), (452, 0), (left + wide, low + flat * 0.5))
    return pen.glyph(), 528

for weight in (400, 500, 600):
    font = TTFont(Path(__file__).with_name(f"barlow-{weight}.woff2"), recalcTimestamp=False)
    cmap, glyf, hmtx = font.getBestCmap(), font["glyf"], font["hmtx"]
    stem, bar = glyf["I"], glyf["minus"]
    made = {"uni20B9": rupee(stem.xMax - stem.xMin, (bar.yMax - bar.yMin) * (1.4 - weight / 1000))} # as in "€", the bars of a heavy one are thinner than its stem

    # Each number in the middle of the same room, used where the page asks for `tabular-nums`.
    numbers = [cmap[ord(number)] for number in "0123456789"]
    room = max(hmtx[name][0] for name in numbers)
    for name in numbers:
        pen = TTGlyphPen(font.getGlyphSet())
        pen.addComponent(name, (1, 0, 0, 1, round((room - hmtx[name][0]) / 2), 0))
        made[f"{name}.tf"] = (pen.glyph(), room)
    for name, (glyph, width) in made.items():
        glyf[name] = glyph
        glyph.recalcBounds(glyf)
        hmtx[name] = (width, glyph.xMin)
    for table in font["cmap"].tables:
        if table.isUnicode(): table.cmap[0x20B9] = "uni20B9"
    table = font["GSUB"].table
    table.LookupList.Lookup.append(buildLookup([buildSingleSubstSubtable({name: f"{name}.tf" for name in numbers})]))
    record = otTables.FeatureRecord()
    record.FeatureTag, record.Feature = "tnum", otTables.Feature()
    record.Feature.FeatureParams, record.Feature.LookupListIndex = None, [len(table.LookupList.Lookup) - 1]
    table.FeatureList.FeatureRecord.append(record) # the last one: "tnum" comes after "ccmp" and "locl"
    for script in table.ScriptList.ScriptRecord:
        for language in [script.Script.DefaultLangSys, *(one.LangSys for one in script.Script.LangSysRecord)]:
            if language: language.FeatureIndex.append(len(table.FeatureList.FeatureRecord) - 1)

    for letter in " \u00a0": hmtx[cmap[ord(letter)]] = (236, 0) # it is 200, and "1 application" reads as one word
    font["head"].unitsPerEm = 960
    up, down = 926, 226 # the middle between them is the middle of a capital, 700 high
    font["hhea"].ascent, font["hhea"].descent = up, -down
    font["OS/2"].sTypoAscender, font["OS/2"].sTypoDescender = up, -down
    for name in font["name"].names:
        if name.nameID in (1, 3, 4, 16): name.string = str(name).replace("Barlow", "Barlow Screen", 1)
        if name.nameID == 6: name.string = str(name).replace("Barlow", "BarlowScreen", 1)
    file = Path(__file__).with_name(f"barlow-screen-{weight}.woff2")
    font.save(file)
    print(file.name, file.stat().st_size)
