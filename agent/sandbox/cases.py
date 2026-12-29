"""One test in Python or SQL, run inside the page. worker.js calls one() and gets JSON back."""
import ast
import cmath
import io
import json
import re
import sqlite3
import sys
import time
import traceback
import types
from collections.abc import Iterator, MappingView, Sequence, Set
from enum import Enum
from itertools import islice
from numbers import Number


class Printed(io.StringIO):
    """What their code prints, kept short so a loop that prints for ever cannot fill the memory."""

    def write(self, text):
        return super().write(text[:max(0, 2000 - self.tell())]) and len(text)


def listed(thing):
    """`return d.values()`, a range or a deque is a list to whoever asked for one."""
    return isinstance(thing, (Sequence, MappingView)) and not isinstance(thing, (str, bytes, bytearray, memoryview))


def whole(thing):
    """So is a generator. It is read here, because their code runs while it is read."""
    if isinstance(thing, Iterator):
        thing = list(islice(thing, 1_000_000))
    return [whole(one) for one in thing] if type(thing) is list and thing and isinstance(thing[0], Iterator) else thing


def held(thing):
    """What an object of their own class holds, also one with __slots__."""
    if isinstance(thing, Enum):
        return thing.name
    state = object.__getstate__(thing)
    return {key: value for part in (state if isinstance(state, tuple) else (state,)) for key, value in (part or {}).items()}


def counts(number):
    return isinstance(number, int) or isinstance(number, float) and number.is_integer() and abs(number) < 2 ** 53


def same(a, b):
    """Step by step, and no pair twice: a list of nodes can be long, or lead back to its start."""
    todo, seen = [(a, b)], {}
    while todo:
        a, b = todo.pop()
        if (id(a), id(b)) in seen:
            continue
        seen[id(a), id(b)] = a, b  # kept, so that no other object gets its id
        if isinstance(a, int) and isinstance(b, int):  # a count that is one too high is wrong, however large it is. 1 is True, as everywhere in Python
            alike = a == b
        elif isinstance(a, Number) and isinstance(b, Number):  # Decimal and Fraction too
            alike = a == b or cmath.isclose(a, b, rel_tol=1e-6, abs_tol=1e-9) and not (counts(a) and counts(b)) and not (isinstance(b, int) and abs(a - b) > 0.01) or (a != a and b != b)
        elif isinstance(a, Set) and isinstance(b, Set):
            alike = a == b or isinstance(a, (set, frozenset)) and isinstance(b, (set, frozenset)) and same_rows(a - b, b - a)
        elif isinstance(b, Set) and listed(a):  # whoever asks for a set does not ask for an order
            alike = same_rows(a, b)
        elif listed(a) and listed(b):
            alike = len(a) == len(b)
            todo += zip(a, b)
        elif isinstance(a, dict) and isinstance(b, dict):
            alike = a.keys() == b.keys()
            todo += [(a[key], b[key]) for key in a if alike]
        elif type(a) is not type(b) and type(a).__name__ == type(b).__name__:  # a class of theirs, and the solution's own of that name
            todo.append((held(a), held(b)))
            alike = True
        else:
            alike = a == b
        if not alike:
            return False
    return True


def same_rows(a, b):
    """The same rows in any order. Sorted first only for speed, because 10 and 10.0 do not sort alike."""
    rest = sorted(b, key=repr, reverse=True)
    for row in sorted(a, key=repr):
        at = next((i for i in reversed(range(len(rest))) if same(row, rest[i])), None)
        if at is None:
            return False
        del rest[at]
    return not rest


def python(source, run):
    """Run their code, then the test after it. The value of the test's last line is the answer."""
    module = sys.modules['answer'] = types.ModuleType('answer')
    exec(compile(source, 'code.py', 'exec'), module.__dict__)
    tree = ast.parse(run)
    last = tree.body.pop() if tree.body and isinstance(tree.body[-1], ast.Expr) else None
    exec(compile(tree, 'test.py', 'exec'), module.__dict__)
    return eval(compile(ast.Expression(last.value), 'test.py', 'eval'), module.__dict__) if last else None


def table(source, tables):
    """What the last statement gives that gives any: the names of its columns, and its rows."""
    base = sqlite3.connect(':memory:')
    base.executescript(tables)
    names, rows, statement, last = [], None, '', '\n;'  # on its own line, because the query can end in a comment
    for piece in [*re.split(r'(?<=;)', source), last]:
        statement += piece
        if sqlite3.complete_statement(statement) or piece is last:  # what is not complete even now has a mistake, and SQLite says which
            cursor = base.execute(statement)
            if cursor.description:
                names = [column[0].lower() for column in cursor.description]
                rows = [list(row) for row in cursor]
            statement = ''
    return names, rows


def sorted_as(source):
    """The last query in four parts: up to its FROM, up to its ORDER BY, up to its LIMIT, and the terms it is sorted by. None when it promises no order: one inside brackets, a comment or quotes does not count."""
    blank = lambda found: ' ' * len(found[0])  # so that every place stays the same
    source = re.sub(r"'[^']*'|\"[^\"]*\"|--.*|/\*[\s\S]*?\*/", lambda found: found[0] if found[0][0] in '\'"' else blank(found), source)
    flat = re.sub(r"'[^']*'|\"[^\"]*\"", blank, source)
    while (flatter := re.sub(r'\([^()]*\)', blank, flat)) != flat:
        flat = flatter
    begin = max((at.end() for at in re.finditer(r';(?=\s*\S)', flat)), default=0)
    *_, order = [None, *re.compile(r'\border\s+by\b', re.I).finditer(flat, begin)]
    if not order:
        return None
    end = re.compile(r'\blimit\b|;|$', re.I).search(flat, order.end()).start()
    commas = [order.end() - 1, *(at.start() for at in re.compile(',').finditer(flat, order.end(), end)), end]
    terms = [re.sub(r'(\s+(asc|desc|nulls\s+(first|last)))+\s*$', '', source[a + 1:b], flags=re.I).strip() for a, b in zip(commas, commas[1:])]
    *_, start = [order.start(), *(at.start() for at in re.compile(r'\bfrom\b', re.I).finditer(flat, begin, order.start()))]
    return source[:start], source[start:order.start()], source[order.start():end], source[end:], terms


def tied(got, solution, tables):
    """Rows that tie in the ORDER BY of the solution may come in any order, and any of them may be the last one that LIMIT lets in."""
    first, middle, order, limit, terms = sorted_as(solution)
    names, _ = table(solution, tables)
    # What it is sorted by is a column of the answer, by its number or its name, or goes along as one more column.
    places = [int(term) - 1 if term.isdigit() else names.index(name) if (name := term.strip('"`[]').lower()) in names else None for term in terms]
    more = ''.join(f', ({term})' for term, place in zip(terms, places) if place is None)
    if more:
        added = iter(range(len(names), len(names) + len(terms)))
        places = [next(added) if place is None else place for place in places]
    split = lambda rows: [(numbers([row[:len(names)]])[0], [row[place] for place in places]) for row in rows]
    try:
        wanted, rest = (split(table(first + more + ' ' + middle + order + end, tables)[1]) for end in (limit, ''))
    except sqlite3.Error:  # such as a term made of a name that the query itself gives
        return False
    if len(got) != len(wanted):
        return False
    for row, (_, key) in zip(got, wanted):
        at = next((i for i, (other, its) in enumerate(rest) if its == key and same(row, other)), None)
        if at is None:
            return False
        del rest[at]
    return True


def numbers(rows):
    """A year is the same as text and as a number: on their screen nobody could tell the two apart. A zip code that lost its first 0 is not."""
    return [[float(cell) if isinstance(cell, str) and re.fullmatch(r'-?(0|[1-9]\d*)(\.\d+)?', cell) else cell for cell in row] for row in rows]


def loose(thing):
    """The same whatever the order in it, also in a list of groups."""
    if isinstance(thing, dict):
        return {key: loose(value) for key, value in sorted(thing.items(), key=repr)}
    return sorted(map(loose, thing), key=repr) if listed(thing) or isinstance(thing, Set) else thing


def show(value, language):
    try:
        text = json.dumps(value, ensure_ascii=False) if language == 'SQL' else repr(value)
    except RecursionError:  # a list of 900 nodes that each write out the next one
        return f'a long {type(value).__name__}'
    return text if len(text) <= 300 else text[:300] + ' …'


def attempt(source, run, language):
    printed, out = Printed(), sys.stdout
    sys.stdout, sys.stdin = printed, io.StringIO()  # nobody types here, and that is all input() may say
    started = time.perf_counter()
    try:
        value = table(source, run)[1] if language == 'SQL' else whole(python(source, run))
        return {'value': value, 'ms': round((time.perf_counter() - started) * 1000), 'printed': printed.getvalue()}
    except BaseException as error:  # SystemExit too: exit() in their code must not end the page
        lines = [frame.lineno for frame in traceback.extract_tb(error.__traceback__) if frame.filename == 'code.py']
        line = error.lineno if isinstance(error, SyntaxError) and error.filename == 'code.py' else lines[-1] if lines else None
        said = error.msg if isinstance(error, SyntaxError) else str(error)
        return {'error': f'{type(error).__name__}: {said}'.removesuffix(': ')[:300], 'line': line, 'printed': printed.getvalue()}
    finally:
        sys.stdout = out


def one(language, code, solution, run, expect, any_order, started):
    if solution is None:
        try:
            wanted = {'value': None if expect is None else json.loads(expect) if language == 'SQL' else eval(expect, {})}
        except Exception as error:
            return json.dumps({'ok': False, 'broken': f'`expect` cannot be read: {error}'})
    else:
        wanted = attempt(solution, run, language)
        if 'error' in wanted:
            return json.dumps({'ok': False, 'broken': wanted['error']})
    started(wanted.get('ms', 0))
    got = attempt(code, run, language)
    anything = solution is None and expect is None
    result = {key: got[key] for key in ('error', 'line', 'ms', 'printed') if got.get(key)}
    if not anything:
        result['should'] = show(wanted['value'], language)
    if 'error' in got:
        return json.dumps({**result, 'ok': False})
    a, b = got['value'], wanted['value']
    rows = language == 'SQL' and bool(a and b)
    if rows:
        a, b = numbers(a), numbers(b)
    free = any_order or rows and not sorted_as(solution or code)
    ok = anything or same(a, b) or free and (listed(a) or isinstance(a, Set)) and listed(b) and same_rows(a, b) or rows and bool(solution and sorted_as(solution)) and tied(a, solution, run)
    # Whether an order matters is for the problem to say. I only say that nothing else is different.
    mixed = not ok and (not hasattr(a, '__len__') or len(a) <= 10_000) and (same_rows(a, b) if rows else same(loose(a), loose(b)))
    return json.dumps({**result, 'got': show(got['value'], language), 'ok': ok, **({'mixed': True} if mixed else {})})
