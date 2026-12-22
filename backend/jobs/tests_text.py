import contextlib
import io
import json
import shutil
import tempfile
from pathlib import Path

import pikepdf
import pypdfium2
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, override_settings
from pikepdf import Dictionary, Name

from .tests import pdf


def page(content, *more, box=(400, 300), rotate=0):
    """A PDF whose pages have these instructions. F is Helvetica Bold, T is Times."""
    out = pikepdf.new()
    for text in (content, *more):
        out.add_blank_page(page_size=box)
        p = out.pages[-1]
        font = lambda name: Dictionary(Type=Name.Font, Subtype=Name.Type1, BaseFont=Name(name), Encoding=Name.WinAnsiEncoding)  # noqa: E731
        block = out.make_stream(b'BT /F 12 Tf 20 20 Td (In a block) Tj ET', Type=Name.XObject, Subtype=Name.Form, BBox=[0, 0, 400, 300], Resources=Dictionary(Font=Dictionary(F=font('/Helvetica'))))
        p.Resources = Dictionary(Font=Dictionary(F=font('/Helvetica-Bold'), T=font('/Times-Roman')), XObject=Dictionary(B=block))
        p.Rotate = rotate
        p.Contents = out.make_stream(text.encode('cp1252'))
    data = io.BytesIO()
    out.save(data)
    return data.getvalue()


def words(data, number=0):
    with contextlib.closing(pypdfium2.PdfDocument(data)) as d:
        return d[number].get_textpage().get_text_range()


# SimpleTestCase refuses every database query: words from a PDF can't reach the database.
class Text(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.dir = Path(tempfile.mkdtemp())
        (self.dir / 'uploads').mkdir()
        change = override_settings(DATA_DIR=self.dir, FILE_UPLOAD_TEMP_DIR=self.dir / 'uploads')
        change.enable()
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        self.addCleanup(change.disable)

    def post(self, data, changes=None, headers=None, added=None):
        body = {'file': SimpleUploadedFile('a.pdf', data)} | ({} if changes is None else {'changes': json.dumps(changes)}) | ({} if added is None else {'added': json.dumps(added)})
        with contextlib.closing(self.client.post('/api/v1/text/', body, headers={'X-Toolkit': '1'} if headers is None else headers)) as r:
            out = r.status_code, b''.join(r.streaming_content) if r.streaming else r.json()['error']['message'], json.loads(r.get('X-Notes', '[]'))
        self.assertEqual(list((self.dir / 'uploads').iterdir()), [])
        return out

    def lines(self, data, number=0):
        status, body, _ = self.post(data)
        self.assertEqual(status, 200, body)
        return json.loads(body)['pages'][number]['lines']

    def edit(self, data, *changes, number=0, expect=200, **more):
        """changes: (part of the old line, new line)"""
        found = self.lines(data, number)
        wanted = []
        for old, new in changes:
            line = next(x for x in found if old in x['text'])
            wanted.append({'page': number, 'line': line['id'], 'was': line['text'], 'text': new, 'align': line['align'], 'fit': False} | more)
        status, body, notes = self.post(data, wanted)
        self.assertEqual(status, expect, body)
        return body, notes

    def test_every_way_to_show_text(self):
        data = page('BT /F 14 Tf 16 TL 1 Tc 80 Tz 1 0 0 rg 40 250 Td (Alpha) Tj /T 14 Tf ( Bravo) Tj /F 14 Tf [(Char) -20 (lie)] TJ (Delta) \' 2 1 (Echo) " /T 14 Tf (Fox) Tj ET '
                    'q 0.7 0.7 -0.7 0.7 200 100 cm BT /F 12 Tf (Slanted) Tj /T 12 Tf (tail) Tj ET Q')  # fmt: skip
        everything = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Fox', 'Slanted', 'tail']
        self.assertEqual([x['text'] for x in self.lines(data)], everything)
        for old in everything:
            for new in ('Peña ₱12', ''):
                out, _ = self.edit(data, (old, new))
                text = words(out)
                self.assertNotIn(old, text)
                self.assertIn(new, text)
                self.assertTrue(all(x in text for x in everything if x != old), text)
        # All at once, and the result can be changed again
        out, _ = self.edit(data, *[(x, x[::-1]) for x in everything])
        self.assertEqual({x['text'] for x in self.lines(out)}, {x[::-1] for x in everything})
        self.assertIn('Again', words(self.edit(out, ('ahplA', 'Again'))[0]))

    def test_a_line_in_pieces_is_one_line(self):
        letters = ''.join(f'1 0 0 1 {x} 200 Tm ({t}) Tj ' for t, x in zip('Total', (40, 48.6, 57.1, 61.8, 69.6)))
        data = page(f'BT /F 14 Tf {letters} 1 0 0 1 77.4 200 Tm (amount) Tj 1 0 0 1 300 200 Tm (Far) Tj 1 0 0 1 40 180 Tm (Below) Tj ET')
        self.assertEqual([x['text'] for x in self.lines(data)], ['Total amount', 'Far', 'Below'])
        out, _ = self.edit(data, ('Total amount', 'Grand total'))
        self.assertEqual([x['text'] for x in self.lines(out)], ['Grand total', 'Far', 'Below'])

    def test_old_words_are_nowhere_in_the_file(self):
        data = page('/Span <</MCID 0 /ActualText (Secret name)>> BDC BT /F 14 Tf 40 200 Td (Secret name) Tj ET EMC BT /F 14 Tf 40 100 Td (Rest) Tj ET')
        with pikepdf.open(io.BytesIO(data)) as d:
            d.Root.StructTreeRoot = d.make_indirect(Dictionary(Type=Name.StructTreeRoot, K=d.make_indirect(Dictionary(S=Name.P, ActualText='A Secret name here'))))
            d.pages[0].Thumb = d.make_stream(b'x')
            made = io.BytesIO()
            d.save(made)
        out, _ = self.edit(made.getvalue(), ('Secret', 'Public'))
        with pikepdf.open(io.BytesIO(out)) as d:
            everything = b''.join(o.read_bytes() if isinstance(o, pikepdf.Stream) else o.unparse(resolved=True) for o in d.objects if isinstance(o, (pikepdf.Stream, Dictionary)))
            self.assertNotIn(b'Secret', everything)
            self.assertNotIn('/Thumb', d.pages[0])

    def test_alignment_and_long_text(self):
        rows = ''.join(f'BT /F 12 Tf 1 0 0 1 {x} {y} Tm ({t}) Tj ET ' for t, x, y in [('10,000.00', 146.6, 200), ('250.00', 163.3, 180), ('5.00', 176.7, 160)])
        data = page(f'BT /F 12 Tf 30 250 Td (Margin) Tj ET {rows} 100 150 m 100 220 l S 210 150 m 210 220 l S')
        found = self.lines(data)
        self.assertEqual([x['align'] for x in found], ['left', 'right', 'right', 'right'])
        out, notes = self.edit(data, ('250.00', '1,250.00'))
        new = next(x for x in self.lines(out) if x['text'] == '1,250.00')
        self.assertAlmostEqual(new['box'][2], found[2]['box'][2], delta=1)
        self.assertIsNone(notes[0]['over'])
        long = 'Rather too long for here'
        self.assertGreater(self.edit(data, ('250.00', long))[1][0]['over'], 1.2)
        out, notes = self.edit(data, ('250.00', long), fit=True)
        new = next(x for x in self.lines(out) if x['text'] == long)
        self.assertIsNone(notes[0]['over'])
        self.assertGreater(new['box'][0], 99)
        self.assertLess(new['box'][2], 211)

    def test_rotated_pages(self):
        for turn in (90, 180, 270):
            out, _ = self.edit(page('BT /T 12 Tf 0 1 -1 0 200 50 Tm (Sideways) Tj ET', rotate=turn), ('Sideways', 'Changed'))
            self.assertIn('Changed', words(out))

    NEW = {'id': 'a', 'page': 0, 'x': 50, 'y': 60, 'text': 'Peña ₱5', 'size': 12, 'family': 'arial', 'bold': False, 'color': '#ff0000'}

    def test_adds_text(self):
        # The page's own instructions leave the drawing moved and scaled
        for turn in (0, 90, 180, 270):
            data = page('q 2 0 0 2 30 30 cm BT /F 14 Tf 40 40 Td (One) Tj ET 0.5 0 0 0.5 9 9 cm', rotate=turn)
            status, out, notes = self.post(data, added=[self.NEW, self.NEW | {'id': 'b', 'x': 200, 'text': 'Two', 'family': 'times', 'bold': True}])
            self.assertEqual(status, 200, out)
            self.assertEqual([(n['id'], n['font']) for n in notes], [('a', None), ('b', None)])
            one, new, two = self.lines(out)
            self.assertEqual((one['text'], new['text'], two['text']), ('One', 'Peña ₱5', 'Two'))
            self.assertEqual(new['style'], {'size': 12, 'family': 'arial', 'bold': False, 'color': '#ff0000'})
            self.assertEqual((two['style']['family'], two['style']['bold']), ('times', True))
            x0, y0, x1, y1 = new['box']
            wide = {0: x1 - 50, 90: y1 - 60, 180: 50 - x0, 270: 60 - y0}[turn]  # upright as people see the page
            self.assertAlmostEqual(wide, notes[0]['width'], delta=2)

    def test_adds_and_changes_together_and_on_a_blank_page(self):
        data = page('BT /F 14 Tf 40 200 Td (One) Tj ET', '')
        line = {'page': 0, 'line': 0, 'was': 'One', 'text': 'First', 'align': 'left', 'fit': False}
        status, out, notes = self.post(data, [line], added=[self.NEW, self.NEW | {'id': 'b', 'page': 1}])
        self.assertEqual((status, len(notes)), (200, 3))
        self.assertEqual([x['text'] for x in self.lines(out)], ['First', 'Peña ₱5'])
        self.assertEqual([x['text'] for x in self.lines(out, 1)], ['Peña ₱5'])
        for bad in ({'page': 9}, {'text': '  '}, {'size': 0}, {'color': 'red'}, {'family': 'x'}, {'x': 'nan'}, {'id': '<'}):
            self.assertEqual(self.post(data, added=[self.NEW | bad])[0], 422, bad)
        self.assertEqual(self.post(data, added=[])[0], 422)

    def test_only_the_changed_page_changes(self):
        data = page('BT /F 14 Tf 40 200 Td (One) Tj ET', 'BT /F 14 Tf 40 200 Td (Two) Tj ET')
        out, _ = self.edit(data, ('Two', 'Second'), number=1)
        self.assertEqual((words(out, 0), words(out, 1)), ('One', 'Second'))
        with pikepdf.open(io.BytesIO(data)) as a, pikepdf.open(io.BytesIO(out)) as b:
            self.assertEqual(a.pages[0].Contents.read_bytes(), b.pages[0].Contents.read_bytes())

    def test_text_that_cannot_be_changed(self):
        # Invisible text over a scan, and text inside a reusable block
        data = page('BT 3 Tr /F 14 Tf 40 200 Td (From OCR) Tj ET', '/B Do')
        pages = json.loads(self.post(data)[1])['pages']
        self.assertEqual([(p['lines'], p['left_out']) for p in pages], [([], False), ([], True)])
        self.assertEqual(self.edit(page('BT /F 14 Tf 40 200 Td (One) Tj ET'), ('One', '\U00013000'), expect=422)[0], 'No font on this computer can show: \U00013000')

    def test_refuses(self):
        data = page('BT /F 14 Tf 40 200 Td (One) Tj ET')
        good = {'page': 0, 'line': 0, 'was': 'One', 'text': 'Two', 'align': 'left', 'fit': False}
        self.assertEqual(self.post(data, [good])[0], 200)
        for bad in ({'was': 'Other'}, {'page': 1}, {'line': 5}, {'text': 'a\nb'}, {'text': 'x' * 1001}, {'align': 'top'}, {'page': -1}):
            self.assertEqual(self.post(data, [good | bad])[0], 422, bad)
        for bad in ([], [good, good], {}, 'x', [1]):
            self.assertEqual(self.post(data, bad)[0], 422, bad)
        self.assertEqual(self.post(data, headers={'Accept': '*/*'})[0], 403)
        self.assertEqual(self.post(b'plain text')[0], 422)
        self.assertIn('password-protected', self.post(pdf(encryption=pikepdf.Encryption(user='x', owner='y')))[1])
