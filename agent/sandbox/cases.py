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
from collections import deque
from collections.abc import MappingView, Set
from enum import Enum
from numbers import Number


class Printed(io.StringIO):
    """What their code prints, kept short so a loop that prints for ever cannot fill the memory."""

    def write(self, text):
        return super().write(text[:max(0, 2000 - self.tell())]) and len(text)


LISTS = (list, tuple, deque, MappingView)  # `return d.values()` is a list to whoever asked for one


def held(thing):
    """What an object of their own class holds, also one with __slots__."""
    if isinstance(thing, Enum):
        return thing.name
    state = object.__getstate__(thing)
    return {key: value for part in (state if isinstance(state, tuple) else (state,)) for key, value in (part or {}).items()}


def same(a, b):
    """Step by step, and no pair twice: a list of nodes can be long, or lead back to its start."""
    todo, seen = [(a, b)], {}
    while todo:
        a, b = todo.pop()
        if (id(a), id(b)) in seen:
            continue
        seen[id(a), id(b)] = a, b  # kept, so that no other object gets its id
        if isinstance(a, bool) or isinstance(b, bool):
            alike = a is b
        elif isinstance(a, int) and isinstance(b, int):  # a count that is one too high is wrong, however large it is
            alike = a == b
        elif isinstance(a, Number) and isinstance(b, Number):  # Decimal and Fraction too
            alike = a == b or cmath.isclose(a, b, rel_tol=1e-6, abs_tol=1e-9) or (a != a and b != b)
        elif isinstance(a, Set) and isinstance(b, Set):
            alike = a == b or isinstance(a, (set, frozenset)) and isinstance(b, (set, frozenset)) and same_rows(a - b, b - a)
        elif isinstance(a, LISTS) and isinstance(b, LISTS):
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
    rest = sorted(b, key=repr)
    for row in sorted(a, key=repr):
        at = next((i for i, other in enumerate(rest) if same(row, other)), None)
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


def sql(source, tables):
    """The rows of the last statement that gives any."""
    base = sqlite3.connect(':memory:')
    base.executescript(tables)
    rows, statement, last = None, '', '\n;'  # on its own line, because the query can end in a comment
    for piece in [*re.split(r'(?<=;)', source), last]:
        statement += piece
        if sqlite3.complete_statement(statement) or piece is last:  # what is not complete even now has a mistake, and SQLite says which
            cursor = base.execute(statement)
            rows = [list(row) for row in cursor] if cursor.description else rows
            statement = ''
    return rows


def in_order(source):
    """Does the query itself promise an order? One inside brackets, a comment or quotes does not count."""
    source = re.sub(r"'[^']*'|--.*|/\*[\s\S]*?\*/", '', source)
    while (flat := re.sub(r'\([^()]*\)', '', source)) != source:
        source = flat
    return bool(re.search(r'\border\s+by\b', source, re.I))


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
        value = (sql if language == 'SQL' else python)(source, run)
        return {'value': value, 'ms': round((time.perf_counter() - started) * 1000), 'printed': printed.getvalue()}
    except BaseException as error:  # SystemExit too: exit() in their code must not end the page
        lines = [frame.lineno for frame in traceback.extract_tb(error.__traceback__) if frame.filename == 'code.py']
        line = error.lineno if isinstance(error, SyntaxError) and error.filename == 'code.py' else lines[-1] if lines else None
        said = error.msg if isinstance(error, SyntaxError) else str(error)
        return {'error': f'{type(error).__name__}: {said}'.removesuffix(': ')[:300], 'line': line, 'printed': printed.getvalue()}
    finally:
        sys.stdout = out


def one(language, code, solution, run, expect, started):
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
    alike = same_rows if language == 'SQL' and a and b and not in_order(solution or code) else same
    return json.dumps({**result, 'got': show(got['value'], language), 'ok': anything or alike(a, b)})
