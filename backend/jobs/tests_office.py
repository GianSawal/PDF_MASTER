import contextlib
import http.server
import io
import tempfile
import threading
import zipfile
from pathlib import Path
from unittest import skipUnless

import pikepdf
from django.conf import settings
from django.test import override_settings
from pdfminer.high_level import extract_text

from . import office_file, services
from .tests import Base, S, pdf

R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
M = 'application/vnd.openxmlformats-officedocument.'
NS = f'xmlns:r="{R}" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'


def package(main, kind, content, links=(), more=(), extra_type=''):
    """A small Office file. `links`: (id, type, target, outside); `more`: (path, content type, data)."""
    types = ''.join(f'<Override PartName="/{path}" ContentType="{kind}"/>' for path, kind, _ in [(main, kind, ''), *more])
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        def relations(items):
            rows = ''.join(f'<Relationship Id="{i}" Type="{R}/{t}" Target="{target}"{" TargetMode=\"External\"" if outside else ""}/>' for i, t, target, outside in items)
            return f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{rows}</Relationships>'

        z.writestr('[Content_Types].xml', f'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>{types}{extra_type}</Types>')
        z.writestr('_rels/.rels', relations([('rId1', 'officeDocument', main, False)]))
        z.writestr(main, content)
        folder, name = main.split('/')
        z.writestr(f'{folder}/_rels/{name}.rels', relations(links))
        for path, _, data in more:
            z.writestr(path, data)
    return out.getvalue()


def docx(*paragraphs, body='', links=(), **more):
    text = ''.join(f'<w:p><w:r><w:t>{t}</w:t></w:r></w:p>' for t in paragraphs)
    return package('word/document.xml', M + 'wordprocessingml.document.main+xml', f'<w:document {NS}><w:body>{text}{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>', links, **more)


def xlsx(*rows, links=()):
    cells = ''.join(f'<row r="{i}">' + ''.join(f'<c r="{"ABCDEF"[j]}{i}" t="str"><v>{c}</v></c>' for j, c in enumerate(row)) + '</row>' for i, row in enumerate(rows, 1))
    sheet = f'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{cells}</sheetData></worksheet>'
    book = f'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{R}"><sheets><sheet name="Payroll" sheetId="1" r:id="rId1"/></sheets></workbook>'
    return package('xl/workbook.xml', M + 'spreadsheetml.sheet.main+xml', book, [('rId1', 'worksheet', 'worksheets/sheet1.xml', False), *links], [('xl/worksheets/sheet1.xml', M + 'spreadsheetml.worksheet+xml', sheet)])


def pptx(*slides):
    tree = '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{}</p:spTree></p:cSld>'
    box = '<p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="900000" y="900000"/><a:ext cx="8000000" cy="1000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="3200"/><a:t>{}</a:t></a:r></a:p></p:txBody></p:sp>'
    parts = [(f'ppt/slides/slide{i}.xml', M + 'presentationml.slide+xml', f'<p:sld {NS}>{tree.format(box.format(t))}</p:sld>') for i, t in enumerate(slides, 1)]
    ids = ''.join(f'<p:sldId id="{255 + i}" r:id="rId{i}"/>' for i in range(1, len(slides) + 1))
    return package('ppt/presentation.xml', M + 'presentationml.presentation.main+xml', f'<p:presentation {NS}><p:sldIdLst>{ids}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
        [(f'rId{i}', 'slide', f'slides/slide{i}.xml', False) for i in range(1, len(slides) + 1)], parts)


def field(code, result):
    """`code`: the pieces a field's instruction is split into."""
    pieces = ''.join(f'<w:r><w:instrText xml:space="preserve">{c}</w:instrText></w:r>' for c in code)
    return f'<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r>{pieces}<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>{result}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>'


def linked_picture(link):
    return f'<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="2000000" cy="2000000"/><wp:docPr id="1" name="x"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="x"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:link="{link}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2000000" cy="2000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'


@contextlib.contextmanager
def listener():
    """A web server on this computer that notes every request and answers with a picture."""
    from PIL import Image

    seen, picture = [], io.BytesIO()
    Image.new('RGB', (50, 50), 'red').save(picture, 'PNG')

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            seen.append(self.path)
            self.send_response(200)
            self.send_header('Content-Type', 'image/png')
            self.end_headers()
            self.wfile.write(picture.getvalue())

        do_HEAD = do_OPTIONS = do_PROPFIND = do_GET

        def log_message(self, *_):
            pass

    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f'http://127.0.0.1:{server.server_port}', seen
    finally:
        server.shutdown()


@skipUnless(settings.SOFFICE, 'LibreOffice is not installed')
class Office(Base):
    def convert(self, data, name):
        self.queued(data=data, kind='office', name=name)
        return self.work()

    def text(self, job):
        return ' '.join(extract_text(services.output_path(job)).split())

    def test_word_excel_powerpoint(self):
        for name, data, pages, words in [
            ('Memo ñ.docx', docx('Para kay Gng. Peña', 'Amount: ₱12,500.00'), 1, ['Para kay Gng. Peña', '₱12,500.00']),
            ('Payroll.xlsx', xlsx(['Name', 'Total'], ['Niño', '₱900']), 1, ['Niño', '₱900']),
            ('Deck.pptx', pptx('First slide', 'Second slide'), 2, ['First slide', 'Second slide']),
        ]:
            job = self.convert(data, name)
            self.assertEqual((job.state, job.message), (S.SUCCEEDED, f"Converted to {pages} page{'s' * (pages > 1)}."), name)
            for word in words:
                self.assertIn(word, self.text(job))
            with contextlib.closing(self.client.get(f'/api/v1/jobs/{job.id}/download/')) as r:
                self.assertRegex(r['Content-Disposition'], r'\.pdf')
                self.assertNotIn('compressed', r['Content-Disposition'])
            self.client.delete(f'/api/v1/jobs/{job.id}/')
            self.assertFalse(services.folder(job.id).exists())

    def test_nothing_is_fetched(self):
        with listener() as (web, seen), tempfile.TemporaryDirectory() as folder:
            from PIL import Image

            local = Path(folder) / 'private.png'
            Image.new('RGB', (50, 50), 'red').save(local)
            for target in (f'{web}/picture.png', local.as_uri()):
                data = docx('Visible text', links=[('rId9', 'image', target, True), ('rId8', 'attachedTemplate', f'{web}/t.dotx', True)], body=linked_picture('rId9')
                    + field([f' INCLUDEPICTURE "{target}" \\d '], 'old1') + field([' INCLUDE', f'PICTURE "{target}" \\d '], 'old2') + field([f' INCLUDETEXT "{target}" '], 'old3') + field([f' LINK Excel.Sheet.12 "{target}" '], 'old4'))
                job = self.convert(data, 'a.docx')
                self.assertEqual(job.state, S.SUCCEEDED)
                self.assertIn('Visible text', self.text(job))
                with pikepdf.open(services.output_path(job)) as out:
                    self.assertEqual([len(p.images) for p in out.pages], [0], target)
        self.assertEqual(seen, [])

    def test_the_text_is_not_changed_by_cleaning(self):
        text = 'Please LINK the &quot;annex&quot; and INCLUDE &quot;Form 5&quot;'
        self.assertIn('LINK the "annex" and INCLUDE "Form 5"', self.text(self.convert(docx(text), 'a.docx')))

    def test_warns_about_tracked_changes(self):
        for body, warns in [('<w:p><w:del w:id="1" w:author="X"><w:r><w:delText>Old secret</w:delText></w:r></w:del></w:p>', True), ('<w:p><w:r><w:t>w:del</w:t></w:r></w:p>', False)]:
            job = self.convert(docx('New', body=body), 'a.docx')
            self.assertEqual('tracked changes' in job.message, warns)

    def test_links_people_click_stay(self):
        body = '<w:p><w:hyperlink r:id="rId5"><w:r><w:t>DOLE website</w:t></w:r></w:hyperlink></w:p>'
        job = self.convert(docx(body=body, links=[('rId5', 'hyperlink', 'https://example.org/page', True)]), 'a.docx')
        with pikepdf.open(services.output_path(job)) as out:
            self.assertEqual([str(a.A.URI) for a in out.pages[0].Annots], ['https://example.org/page'])

    def test_refused_files(self):
        self.assertError(self.upload(pdf(), kind='office'), 422, 'not_office')
        self.assertError(self.upload(b'\xd0\xcf\x11\xe0' + b'x' * 600, kind='office'), 422, 'old_or_locked')
        macros = '<Override PartName="/word/vbaProject.bin" ContentType="application/vnd.ms-office.vbaProject"/>'
        for data, text in [(docx('x', extra_type=macros), 'macros'), (b'PK\x03\x04' + b'junk' * 200, 'damaged'), (package('a/b.xml', 'application/zip', ''), "isn't a Word")]:
            job = self.convert(data, 'a.docx')
            self.assertEqual(job.state, S.FAILED)
            self.assertIn(text, job.message)
            self.assertFalse(services.folder(job.id).exists())
        with override_settings(SOFFICE=None):
            self.assertError(self.upload(docx('x'), kind='office'), 503, 'not_installed')

    def test_a_file_that_unpacks_to_too_much(self):
        original, office_file.MAX_UNPACKED = office_file.MAX_UNPACKED, 1000
        self.addCleanup(setattr, office_file, 'MAX_UNPACKED', original)
        source = self.dir / 'bomb'
        source.write_bytes(docx('x' * 5000))
        with self.assertRaisesRegex(ValueError, 'too large'):
            office_file.clean_copy(source, self.dir, ValueError)
