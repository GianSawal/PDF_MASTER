"""Finds the lines of text in a PDF, changes them and adds new ones. Runs inside processors.py, which gets the changes through a pipe.

PDFium only reads here. Letting it write a page back mixed up fonts with the same name and damaged text nobody had changed.
Instead, the piece that shows the old words is replaced in the page's own instructions, and all others stay as they are.
"""
import ctypes
import io
import json
import math
import os
import sys
from decimal import Decimal
from pathlib import Path

import pikepdf
import pypdfium2
import pypdfium2.raw as c
from pikepdf import Array, Dictionary, Matrix, Name, Operator

SHOW = {'Tj', 'TJ', "'", '"'}
MOVE = {'Td', 'TD', 'Tm', 'T*', 'BT', 'ET', "'", '"'}
HIDDEN = {3, 7}  # text that isn't drawn, such as the words OCR adds to a scan
ALIASES = {
    'Helvetica': 'ArialMT', 'Helvetica-Bold': 'Arial-BoldMT', 'Helvetica-Oblique': 'Arial-ItalicMT', 'Helvetica-BoldOblique': 'Arial-BoldItalicMT',
    'Times-Roman': 'TimesNewRomanPSMT', 'Times-Bold': 'TimesNewRomanPS-BoldMT', 'Times-Italic': 'TimesNewRomanPS-ItalicMT', 'Times-BoldItalic': 'TimesNewRomanPS-BoldItalicMT',
    'Courier': 'CourierNewPSMT', 'Courier-Bold': 'CourierNewPS-BoldMT', 'Courier-Oblique': 'CourierNewPS-ItalicMT', 'Courier-BoldOblique': 'CourierNewPS-BoldItalicMT',
}  # fmt: skip

FAMILIES = {'arial': ('ArialMT', 'Arial-BoldMT'), 'times': ('TimesNewRomanPSMT', 'TimesNewRomanPS-BoldMT'), 'calibri': ('Calibri', 'Calibri-Bold'), 'courier': ('CourierNewPSMT', 'CourierNewPS-BoldMT')}


class Unsafe(Exception):
    """This page's text can't be matched with its instructions, so it is left alone."""


# --- Reading ---


def filled(call, kind=ctypes.c_float, n=4):
    values = [kind() for _ in range(n)]
    call(*values)
    return [v.value for v in values]


def text_of(o, textpage):
    size = c.FPDFTextObj_GetText(o, textpage, None, 0)
    buffer = ctypes.create_string_buffer(size)
    c.FPDFTextObj_GetText(o, textpage, ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ushort)), size)
    return buffer.raw[:size].decode('utf-16-le', 'replace').rstrip('\0')


def font_of(o):
    font = c.FPDFTextObj_GetFont(o)
    size = c.FPDFFont_GetBaseFontName(font, None, 0)
    buffer = ctypes.create_string_buffer(size)
    c.FPDFFont_GetBaseFontName(font, buffer, size)
    return buffer.value.decode('utf-8', 'replace').split('+')[-1], c.FPDFFont_GetFlags(font)


def objects(page, of=None):
    count, get = (c.FPDFPage_CountObjects, c.FPDFPage_GetObject) if of is None else (c.FPDFFormObj_CountObjects, c.FPDFFormObj_GetObject)
    return [get(of or page, i) for i in range(count(of or page))]


class Piece:
    """One text object: what a single instruction shows."""

    def __init__(self, o, textpage):
        self.text = text_of(o, textpage).replace('\u00a0', ' ')
        m = c.FS_MATRIX()
        c.FPDFPageObj_GetMatrix(o, m)
        self.matrix = (m.a, m.b, m.c, m.d, m.e, m.f)
        self.x, self.y = m.e, m.f
        self.angle = math.atan2(m.b, m.a)
        size = ctypes.c_float()
        c.FPDFTextObj_GetFontSize(o, size)
        self.size = abs(size.value) * math.hypot(m.c, m.d)
        self.box = filled(lambda *v: c.FPDFPageObj_GetBounds(o, *v))
        self.font, self.flags = font_of(o)
        self.color = tuple(filled(lambda *v: c.FPDFPageObj_GetFillColor(o, *v), ctypes.c_uint))
        self.shown = c.FPDFTextObj_GetTextRenderMode(o) not in HIDDEN
        self.left, self.right, self.low, _ = turned(self.box, self.angle)
        self.start, self.base = turn(self.x, self.y, self.angle)
        self.usable = self.shown and self.size > 0.5 and bool(self.text.strip()) and self.text.isprintable() and not any('\ue000' <= x <= '\uf8ff' or x == '\ufffd' for x in self.text)


def turn(x, y, angle):
    """Coordinates along and across text that runs at this angle."""
    return x * math.cos(angle) + y * math.sin(angle), y * math.cos(angle) - x * math.sin(angle)


def turned(box, angle):
    corners = [turn(x, y, angle) for x in box[::2] for y in box[1::2]]
    along, across = zip(*corners)
    return min(along), max(along), min(across), max(across)


class Line:
    """Pieces that read as one line: same font, size, colour and baseline, with normal gaps."""

    def __init__(self, piece, index):
        self.first, self.indexes, self.text = piece, [index], piece.text
        self.box, self.left, self.right = list(piece.box), piece.left, piece.right

    def takes(self, p):
        f = self.first
        gap = p.start - self.right
        return (
            (p.font, p.color) == (f.font, f.color) and abs(p.size - f.size) < 0.02 * f.size and abs(p.angle - f.angle) < 0.01
            and abs(p.base - f.base) < 0.1 * f.size and -0.3 * f.size < gap < 0.9 * f.size
        )  # fmt: skip

    def add(self, p, index):
        # A space that was made by moving, not typed
        if p.start - self.right > 0.15 * self.first.size and not self.text.endswith(' ') and not p.text.startswith(' '):
            self.text += ' '
        self.text += p.text
        self.indexes.append(index)
        self.box = [min(self.box[0], p.box[0]), min(self.box[1], p.box[1]), max(self.box[2], p.box[2]), max(self.box[3], p.box[3])]
        self.right = max(self.right, p.right)

    @property
    def shown_text(self):
        return self.text.strip()


def lines_of(pieces):
    lines = []
    open_lines = {}  # by baseline, so a page of single letters stays quick
    for index, p in sorted(enumerate(pieces), key=lambda x: x[1].start):
        if not p.usable:
            continue
        row = round(p.base / 2)
        line = next((x for r in (row, row - 1, row + 1) for x in reversed(open_lines.get(r, [])) if x.takes(p)), None)
        if line:
            line.add(p, index)
        else:
            line = Line(p, index)
            lines.append(line)
            open_lines.setdefault(row, []).append(line)
    return sorted(lines, key=lambda x: min(x.indexes))


def shows_text(name, operands):
    if name == 'TJ':
        return any(isinstance(x, pikepdf.String) and len(bytes(x)) for x in operands[0])
    return name in SHOW and len(bytes(operands[-1])) > 0


class Page:
    def __init__(self, view, pdf_page):
        self.view = view
        textpage = view.get_textpage()
        found = objects(view)
        kinds = [c.FPDFPageObj_GetType(o) for o in found]
        self.pieces = [Piece(o, textpage) for o, k in zip(found, kinds) if k == c.FPDF_PAGEOBJ_TEXT]
        self.paths = [o for o, k in zip(found, kinds) if k in (c.FPDF_PAGEOBJ_PATH, c.FPDF_PAGEOBJ_IMAGE)]
        self.fields = [[float(x) for x in a.Rect] for a in pdf_page.obj.get('/Annots', []) if a.get('/Subtype') == '/Widget' and '/Rect' in a]
        # Text inside a reusable block is drawn from outside the page, maybe in several places: not changed here.
        self.left_out = any(k == c.FPDF_PAGEOBJ_FORM and any(c.FPDFPageObj_GetType(x) == c.FPDF_PAGEOBJ_TEXT for x in objects(None, o)) for o, k in zip(found, kinds))
        self.steps = None
        try:
            steps = [(i, [], 'INLINE') if isinstance(i, pikepdf.ContentStreamInlineImage) else (i, list(i.operands), str(i.operator)) for i in pikepdf.parse_content_stream(pdf_page)]
            if sum(shows_text(name, operands) for _, operands, name in steps) == len(self.pieces):
                self.steps = steps
        except pikepdf.PdfError:
            pass
        self.lines = lines_of(self.pieces) if self.steps is not None else []
        self.left_out |= self.steps is None and any(p.usable for p in self.pieces)

    def align(self, line):
        """How the line seems to be placed, from the lines that share an edge with it."""
        others = [x for x in self.lines if x is not line and abs(x.first.angle - line.first.angle) < 0.01]
        near = lambda a, b: abs(a - b) < 1  # noqa: E731
        middle = lambda x: (x.left + x.right) / 2  # noqa: E731
        left = sum(near(x.left, line.left) for x in others)
        right = sum(near(x.right, line.right) for x in others)
        a, b, _, _ = turned(self.view.get_cropbox(), line.first.angle)
        centre = sum(near(middle(x), middle(line)) for x in others) + (near(middle(line), (a + b) / 2) and line.left - a > 0.15 * (b - a))
        return 'left' if left >= max(right, centre) else 'right' if right >= centre else 'centre'

    def style(self, line):
        """New text nearby starts out looking like this line."""
        name = line.first.font.lower()
        family = 'calibri' if 'calibri' in name or 'carlito' in name else kind_of(line.first.font, line.first.flags)
        return {'size': round(line.first.size * 2) / 2, 'family': family, 'bold': is_bold(name), 'color': '#%02x%02x%02x' % line.first.color[:3]}

    def room(self, line, align):
        """How long the line can be before it meets other text, a table line, a form field, a picture or the margin."""
        f = line.first
        a, b, _, _ = turned(self.view.get_cropbox(), f.angle)
        alike = [x for x in self.lines if abs(x.first.angle - f.angle) < 0.01]
        margin = max(0, min(min(x.left for x in alike) - a, b - max(x.right for x in alike)))
        low, high = a + margin, b - margin
        mine = turned(line.box, f.angle)
        edges = [turned(p.box, f.angle) for i, p in enumerate(self.pieces) if i not in line.indexes and p.shown and p.text.strip()]
        edges += [turned(filled(lambda *v, o=o: c.FPDFPageObj_GetBounds(o, *v)), f.angle) for o in self.paths]
        edges += [turned(box, f.angle) for box in self.fields]
        for x0, x1, y0, y1 in edges:
            if min(y1, mine[3]) - max(y0, mine[2]) < 0.2 * (mine[3] - mine[2]):
                continue  # above or below
            for x in (x0, x1):
                if x >= line.right - 1:
                    high = min(high, x - 1)
                if x <= line.left + 1:
                    low = max(low, x + 1)
        before, after = max(0, line.left - low), max(0, high - line.right)
        width = line.right - line.left
        return width + {'left': after, 'right': before, 'centre': 2 * min(before, after)}[align]


def read(source, target, opened):
    with opened(source) as pdf:
        view = pypdfium2.PdfDocument(source)
        try:
            pages = []
            for i, pdf_page in enumerate(pdf.pages):
                page = Page(view[i], pdf_page)
                pages.append({
                    'lines': [{'id': x.indexes[0], 'text': x.shown_text, 'box': [round(v, 2) for v in x.box], 'align': page.align(x), 'style': page.style(x)} for x in page.lines],
                    'left_out': page.left_out,
                })  # fmt: skip
                page.view.close()
        finally:
            view.close()
    Path(target).write_text(json.dumps({'pages': pages}), encoding='utf-8')
    return ''


# --- Fonts ---


def installed():
    """Fonts on this computer that may be put in documents: exact name → (file, number inside the file)."""
    from fontTools.ttLib import TTCollection, TTFont

    fonts = {}
    for file in sorted((Path(os.environ.get('SYSTEMROOT', r'C:\Windows')) / 'Fonts').glob('*.tt[fc]')):
        try:
            for i, font in enumerate(TTCollection(file, lazy=True).fonts if file.suffix.lower() == '.ttc' else [TTFont(file, lazy=True)]):
                if not font['OS/2'].fsType & 2 and 'glyf' in font:
                    fonts.setdefault(font['name'].getDebugName(6), (file, i))
        except Exception:  # noqa: S112 - a font that can't be read isn't offered
            continue
    return fonts


def is_bold(low):
    return 'bold' in low or 'black' in low


def kind_of(name, flags):
    low = name.lower()
    if flags & 1 or 'courier' in low:
        return 'courier'
    return 'times' if (flags & 2 or any(x in low for x in ('times', 'serif', 'georgia', 'garamond', 'cambria', 'bookman'))) and 'sans' not in low else 'arial'


def pick(name, flags, text, fonts):
    """The same font if it is here and has every letter, or else a similar one. Returns (font name, same)."""
    from fontTools.ttLib import TTFont

    plain = name.replace(' ', '').replace(',', '-')
    low = plain.lower()
    bold, italic = is_bold(low), 'italic' in low or 'oblique' in low or bool(flags & 64)
    family = {'courier': 'Courier', 'times': 'Times', 'arial': 'Helvetica'}[kind_of(name, flags)]
    style = ('Bold' if bold else '') + (('Italic' if family == 'Times' else 'Oblique') if italic else '')
    similar = ALIASES[f'{family}-{style}' if style else 'Times-Roman' if family == 'Times' else family]
    same = [ALIASES.get(plain, plain), {'Arial': 'ArialMT', 'Arial-Bold': 'Arial-BoldMT', 'Arial-Italic': 'Arial-ItalicMT', 'Arial-BoldItalic': 'Arial-BoldItalicMT',
            'TimesNewRoman': 'TimesNewRomanPSMT', 'TimesNewRoman-Bold': 'TimesNewRomanPS-BoldMT', 'TimesNewRoman-Italic': 'TimesNewRomanPS-ItalicMT', 'TimesNewRoman-BoldItalic': 'TimesNewRomanPS-BoldItalicMT'}.get(plain)]  # fmt: skip
    missing = set(text)
    for candidate in dict.fromkeys([*same, similar, 'ArialMT', 'SegoeUISymbol']):
        if candidate not in fonts:
            continue
        file, number = fonts[candidate]
        letters = TTFont(file, fontNumber=number, lazy=True).getBestCmap() or {}  # symbol fonts have none
        lacks = {x for x in text if ord(x) not in letters}
        if not lacks:
            return candidate, candidate in same
        missing = min(missing, lacks, key=len)
    raise LookupError(' '.join(sorted(missing)))


def embed(pdf, texts, fonts):
    """Puts the letters needed from each font into the PDF. {font: {text}} → {(font, text): (font object, codes, width at size 1)}"""
    from fontTools.ttLib import TTFont
    from fpdf import FPDF

    out = {}
    for name, wanted in texts.items():
        file, number = fonts[name]
        maker = FPDF(unit='pt')
        maker.add_page()
        maker.add_font('f', '', str(file), collection_font_number=number)
        maker.set_font('f', size=10)
        wanted = sorted(wanted)
        for text in wanted:
            maker.text(0, 100, text)
        made = pikepdf.open(io.BytesIO(maker.output()))
        font = pdf.copy_foreign(next(iter(made.pages[0].Resources.Font.values())))
        codes = [i.operands[0] for i in pikepdf.parse_content_stream(made.pages[0]) if str(i.operator) == 'Tj']
        if len(codes) != len(wanted):
            raise RuntimeError('text was split')
        source = TTFont(file, fontNumber=number, lazy=True)
        cmap, widths, em = source.getBestCmap(), source['hmtx'], source['head'].unitsPerEm
        for text, code in zip(wanted, codes):
            out[name, text] = font, bytes(code), sum(widths[cmap[ord(x)]][0] for x in text) / em
    return out


# --- Changing ---


def states(steps):
    """For every instruction that shows text: (its place, font, size, letter spacing, stretch, direction of the text)."""
    now = {'font': None, 'size': 0.0, 'space': 0.0, 'stretch': 1.0, 'page': Matrix()}
    saved, text = [], Matrix()
    out = []
    for i, (_, v, name) in enumerate(steps):
        if name == 'q':
            saved.append(dict(now))
        elif name == 'Q' and saved:
            now = saved.pop()
        elif name == 'cm':
            now['page'] = Matrix(*map(float, v)) @ now['page']
        elif name == 'BT':
            text = Matrix()
        elif name == 'Tm':
            text = Matrix(*map(float, v))
        elif name == 'Tf':
            now['font'], now['size'] = v[0], float(v[1])
        elif name == 'Tc':
            now['space'] = float(v[0])
        elif name == 'Tz':
            now['stretch'] = float(v[0]) / 100
        elif name == '"':
            now['space'] = float(v[1])
        if shows_text(name, v):
            m = text @ now['page']
            out.append({'at': i, **now, 'along': (m.a, m.b)})
    return out


def drop_hidden_copy(pdf, page, steps, at, old):
    """Tagged PDFs can keep the words a second time, for screen readers."""
    depth = 0
    for i in range(at, -1, -1):
        _, v, name = steps[i]
        if name == 'EMC':
            depth += 1
        elif name in ('BDC', 'BMC'):
            if depth:
                depth -= 1
            elif name == 'BDC':
                marks = v[1] if isinstance(v[1], Dictionary) else page.obj.get('/Resources', {}).get('/Properties', {}).get(str(v[1]), {})
                for key in ('/ActualText', '/Alt', '/E'):
                    if key in marks:
                        del marks[key]
                if isinstance(v[1], Dictionary):
                    steps[i] = (None, v, name)
    words = old.strip()
    for o in pdf.objects:
        if isinstance(o, Dictionary):
            for key in ('/ActualText', '/Alt', '/E'):
                if key in o and isinstance(o[key], pikepdf.String) and words in str(o[key]):
                    del o[key]


def number(x):
    return Decimal(str(round(x, 4)))


def change_page(pdf, page, seen, edits, inserts):
    """Rewrites the instructions of the changed lines."""
    steps, state = list(seen.steps), states(seen.steps)
    new_steps = {}
    dropped = set()
    for line, edit, plan in edits:
        for k, index in enumerate(sorted(line.indexes, key=lambda i: (i != line.indexes[0], i))):
            s = state[index]
            unit = math.hypot(*s['along'])
            if s['font'] is None or s['size'] <= 0 or s['stretch'] <= 0 or not unit:
                raise Unsafe
            # Text after this one may start where this one ended: keep that place.
            end = None
            for j in range(s['at'] + 1, len(steps)):
                _, v, name = steps[j]
                if name in MOVE:
                    break
                if shows_text(name, v):
                    a, b = seen.pieces[index], seen.pieces[index + 1]
                    end = ((b.x - a.x) * s['along'][0] + (b.y - a.y) * s['along'][1]) / unit / unit
                    dropped.update(x for x in range(s['at'] + 1, j) if steps[x][2] == 'TJ')
                    break
            _, v, name = steps[s['at']]
            out = []
            if name == '"':
                out += [([v[0]], 'Tw'), ([v[1]], 'Tc')]
            if name in ('\'', '"'):
                out.append(([], 'T*'))
            size, pen, parts = s['size'], 0.0, []
            if k == 0 and edit['text']:
                font, codes, width = inserts[plan['font'], plan['text']]
                size *= plan['scale']
                pen = plan['shift'] / unit
                resource = plan['resources'].setdefault(plan['font'], None) or page.add_resource(font, Name.Font, prefix='EditText')
                plan['resources'][plan['font']] = resource
                out.append(([resource, number(size)], 'Tf'))
                per = size * s['stretch'] / 1000
                parts = [number(-pen / per), pikepdf.String(codes)]
                pen += width * size * s['stretch'] + s['space'] * len(plan['text']) * s['stretch']
            per = size * s['stretch'] / 1000
            if end is not None:
                parts.append(number((pen - end) / per))
            out.append(([Array(parts)], 'TJ'))
            if k == 0 and edit['text']:
                out.append(([s['font'], number(s['size'])], 'Tf'))
            new_steps[s['at']] = out
            drop_hidden_copy(pdf, page, steps, s['at'], line.text)
    result = []
    for i, (original, v, name) in enumerate(steps):
        if i in new_steps:
            result += [(a, Operator(b)) for a, b in new_steps[i]]
        elif i not in dropped:
            result.append(original if original is not None else (v, Operator(name)))
    page.obj.Contents = pdf.make_stream(pikepdf.unparse_content_stream(result))
    for key in ('/Thumb', '/PieceInfo'):  # a small picture of the old page, and other programs' own copies of it
        if key in page.obj:
            del page.obj[key]


def add_text(pdf, page, turned_by, added, inserts):
    """Draws new lines over the page, upright as people see it."""
    a, b = round(math.cos(math.radians(turned_by))), round(math.sin(math.radians(turned_by)))
    fonts, steps = {}, []
    for new, name in added:
        font, codes, _ = inserts[name, new['text']]
        if name not in fonts:
            fonts[name] = page.add_resource(font, Name.Font, prefix='EditText')
        steps += [(v, Operator(o)) for v, o in [
            ([], 'q'), ([number(int(new['color'][i : i + 2], 16) / 255) for i in (1, 3, 5)], 'rg'), ([], 'BT'), ([fonts[name], number(new['size'])], 'Tf'),
            ([a, b, -b, a, number(new['x']), number(new['y'])], 'Tm'), ([pikepdf.String(codes)], 'Tj'), ([], 'ET'), ([], 'Q'),
        ]]  # fmt: skip
    # The page's own instructions may leave the drawing moved or scaled: q and Q undo that.
    page.contents_add(pdf.make_stream(b'q'), prepend=True)
    page.contents_add(pdf.make_stream(b'Q\n' + pikepdf.unparse_content_stream(steps)))


def own_resources(page):
    """Resources can come from a parent, or be shared with other pages."""
    node = page.obj
    while '/Resources' not in node and '/Parent' in node:
        node = node.Parent
    resources = Dictionary(dict(node.get('/Resources', Dictionary()).items()))
    if '/Font' in resources:
        resources.Font = Dictionary(dict(resources.Font.items()))
    page.obj.Resources = resources


def change(source, target, opened, Refused):
    work = json.loads(sys.stdin.buffer.read())
    wanted, added = work['changes'], work['added']
    cannot = Refused("This line can't be changed safely, because of how this PDF was made. Undo that change and try another line.")
    with opened(source) as pdf:
        count = len(pdf.pages)
        view = pypdfium2.PdfDocument(source)
        seen, plans, texts = {}, {}, {}
        fonts = installed() if added or any(e['text'] for e in wanted) else {}
        notes = []
        def font_for(name, flags, text):
            try:
                found = pick(name, flags, text, fonts)
            except LookupError as e:
                raise Refused(f'No font on this computer can show: {e}') from None
            texts.setdefault(found[0], set()).add(text)
            return found

        for edit in wanted:
            i = edit['page']
            if i >= count:
                raise cannot
            page = seen.get(i) or seen.setdefault(i, Page(view[i], pdf.pages[i]))
            line = next((x for x in page.lines if x.indexes[0] == edit['line'] and x.shown_text == edit['was']), None)
            if line is None or any(e is line for e, _, _ in plans.get(i, [])):
                raise cannot
            text = edit['text'] = edit['text'].strip()
            plan = {'text': text, 'scale': 1.0, 'shift': 0.0}
            if text:
                plan['font'], same = font_for(line.first.font, line.first.flags, text)
                notes.append({'page': i, 'line': edit['line'], 'font': None if same else plan['font']})
            plans.setdefault(i, []).append((line, edit, plan))
        extra = {}
        for new in added:
            i = new['page']
            if i >= count:
                raise cannot
            seen.get(i) or seen.setdefault(i, Page(view[i], pdf.pages[i]))
            plans.setdefault(i, [])
            new['text'] = new['text'].strip()
            name, same = font_for(FAMILIES[new['family']][new['bold']], 0, new['text'])
            extra.setdefault(i, []).append((new, name))
            notes.append({'id': new['id'], 'font': None if same else name})
        inserts = embed(pdf, texts, fonts)
        for (new, name), n in zip([(new, name) for new in added for x, name in extra[new['page']] if x is new], notes[len(notes) - len(added) :]):
            n['width'] = round(inserts[name, new['text']][2] * new['size'], 2)

        note = iter(notes)
        for edit in wanted:
            line, _, plan = next(x for x in plans[edit['page']] if x[0].indexes[0] == edit['line'])
            if not edit['text']:
                continue
            page, n = seen[edit['page']], next(note)
            state = states(page.steps)[line.indexes[0]]
            unit = math.hypot(*state['along'])
            width = (inserts[plan['font'], plan['text']][2] * state['size'] + state['space'] * len(plan['text'])) * state['stretch'] * unit
            room = page.room(line, edit['align'])
            n['over'] = round(width / room, 2) if width > room * 1.01 + 0.5 else None
            if n['over'] and edit['fit']:
                plan['scale'] = max(0.5, room / width)
                n['over'] = round(width * 0.5 / room, 2) if plan['scale'] == 0.5 and width * 0.5 > room * 1.01 else None
                n['size'] = round(plan['scale'] * 100)
            width *= plan['scale']
            f = line.first
            lead = max(0.0, line.left - f.start) if f.text.startswith(' ') else 0.0
            plan['shift'] = {'left': lead, 'right': line.right - f.start - width, 'centre': (line.left + line.right) / 2 - f.start - width / 2}[edit['align']]
        try:
            for i, edits in plans.items():
                page = pdf.pages[i]
                own_resources(page)
                shared = {}
                for _, _, plan in edits:
                    plan['resources'] = shared
                if edits:
                    change_page(pdf, page, seen[i], edits, inserts)
                if i in extra:
                    add_text(pdf, page, seen[i].view.get_rotation(), extra[i], inserts)
        except Unsafe:
            raise cannot from None
        pdf.remove_unreferenced_resources()
        pdf.save(target)

        after = pypdfium2.PdfDocument(target)
        try:
            if len(after) != count or any(not unchanged(seen[i], after[i], edits, extra.get(i, [])) for i, edits in plans.items()):
                raise cannot
        finally:
            after.close()
            for page in seen.values():
                page.view.close()
            view.close()
    return json.dumps(notes)


def unchanged(before, view, edits, extra):
    """The new words are there, and all other text says the same in the same place."""
    textpage = view.get_textpage()
    now = [Piece(o, textpage) for o in objects(view) if c.FPDFPageObj_GetType(o) == c.FPDF_PAGEOBJ_TEXT]
    gone = {i for line, _, _ in edits for i in line.indexes}
    new = {line.indexes[0]: edit['text'] for line, edit, _ in edits if edit['text']}
    rest = iter(now)
    for i, old in enumerate(before.pieces):
        if i in gone and i not in new:
            continue
        piece = next(rest, None)
        if piece is None:
            return False
        if i in new:
            if piece.text.split() != new[i].split():
                return False
        elif piece.text.split() != old.text.split() or any(abs(a - b) > 0.1 for a, b in zip(piece.matrix, old.matrix)):
            return False
    for new, _ in extra:
        piece = next(rest, None)
        if piece is None or piece.text.split() != new['text'].split() or abs(piece.x - new['x']) > 0.1 or abs(piece.y - new['y']) > 0.1:
            return False
    return next(rest, None) is None
