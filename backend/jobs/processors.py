"""
Runs in its own process, one job at a time: python -I processors.py <kind> <input> <output> <result.json> <pages>
Uploaded PDFs are only ever parsed here: no Django or database in this process, and none of the service's own passwords.
The password for protect and unlock, and the new words for change-text, arrive on standard input.
"""
import io
import json
import os
import re
import shutil
import sys
import traceback
from contextlib import contextmanager
from pathlib import Path

import pikepdf

MAX_PAGES = 5000
PICTURE_DPI = 150  # readable on screen and in print
JPEG_QUALITY = 75


class Refused(Exception):
    """A message for the user."""


def shrink_pictures(pdf):
    """
    Saves colour and grey pictures as JPEG, at 150 DPI if they are larger. Text and drawings are not touched.
    Pictures of other kinds (black-and-white scans, masks, CMYK, colour tables) stay as they are.
    """
    # ponytail: a picture's DPI is worked out as if it filled the longest page; small pictures on a page keep more detail than needed.
    long_side = max(max(abs(float(p.mediabox[2]) - float(p.mediabox[0])), abs(float(p.mediabox[3]) - float(p.mediabox[1]))) for p in pdf.pages)
    limit = max(1000, round(long_side / 72 * PICTURE_DPI))
    pictures = [o for o in pdf.objects if isinstance(o, pikepdf.Stream) and o.get('/Subtype') == '/Image']
    masks = {o.SMask.objgen for o in pictures if '/SMask' in o}  # transparency: JPEG would leave halos
    for o in pictures:
        if o.objgen in masks or o.get('/ImageMask') or '/Decode' in o or isinstance(o.get('/Mask'), pikepdf.Array) or o.get('/BitsPerComponent') != 8:
            continue
        before = len(o.read_raw_bytes())
        if before < 10_000:
            continue
        space = o.get('/ColorSpace')
        channels = {'/DeviceRGB': 3, '/DeviceGray': 1}.get(str(space)) if isinstance(space, pikepdf.Name) else None
        if isinstance(space, pikepdf.Array) and space[0] == '/ICCBased':
            channels = int(space[1].N)
        try:
            image = pikepdf.PdfImage(o).as_pil_image(apply_mask=False)
        except (pikepdf.PdfError, NotImplementedError, ValueError, OSError):  # a format that can't be read here
            continue
        if {3: 'RGB', 1: 'L'}.get(channels) != image.mode:
            continue
        image.thumbnail((limit, limit))
        data = io.BytesIO()
        image.save(data, 'JPEG', quality=JPEG_QUALITY, optimize=True)
        if data.tell() < before * 0.9:
            o.write(data.getvalue(), filter=pikepdf.Name.DCTDecode)
            o.Width, o.Height = image.size


@contextmanager
def opened(source):
    try:
        with pikepdf.open(source) as pdf:
            if pdf.is_encrypted:
                raise Refused('This PDF is password-protected. Remove the password first.')
            if not len(pdf.pages):
                raise Refused('This PDF has no pages.')
            if len(pdf.pages) > MAX_PAGES:
                raise Refused(f'This PDF has more than {MAX_PAGES} pages. Split it first.')
            yield pdf
    except pikepdf.PasswordError:
        raise Refused('This PDF is password-protected. Remove the password first.') from None
    except pikepdf.PdfError:
        raise Refused("This PDF is damaged and can't be read.") from None


def check_pages(target, count, password=''):
    with pikepdf.open(target, password=password) as check:
        if len(check.pages) != count:
            raise RuntimeError('page count changed')


def shrink(source, target, _pages):
    return compress(source, target, change=shrink_pictures)


def compress(source, target, _pages='', change=lambda pdf: None):
    """Lossless unless `change` is given: repacks the file's data. Pictures, text and quality stay the same."""
    with opened(source) as pdf:
        count = len(pdf.pages)
        change(pdf)
        pdf.remove_unreferenced_resources()
        pikepdf.settings.set_flate_compression_level(9)
        pdf.save(target, compress_streams=True, recompress_flate=True, object_stream_mode=pikepdf.ObjectStreamMode.generate)
    check_pages(target, count)
    if Path(target).stat().st_size >= Path(source).stat().st_size:
        shutil.copyfile(source, target)
        return "This PDF is already as small as this option can make it."
    return ''


def listed(numbers):
    return f"{len(numbers)} page{'' if len(numbers) == 1 else 's'}"


def ocr(source, target, pages):
    """Adds invisible text over the pages that have none. How the pages look doesn't change. `pages`: like 1-3,5; empty for all."""
    import ocrmypdf  # slow to load, and only needed here

    with opened(source) as pdf:
        count = len(pdf.pages)
    chosen = set()
    for part in (pages or f'1-{count}').split(','):
        first, last = (int(n) for n in (part.split('-') * 2)[:2])
        if not 1 <= first <= last <= count:
            raise Refused(f'“{part}” is not in this PDF, which has {listed(range(count))}.')
        chosen.update(range(first, last + 1))

    text = Path('text.txt')
    # Spanish first reads ñ (Peña, Parañaque) best. Tested on English and Filipino pages: the Filipino data made results slightly worse.
    ocrmypdf.ocr(
        source, target, language=['spa', 'eng'], pages=pages or None, mode='skip', output_type='pdf', optimize=0, sidecar=text,
        jobs=min(4, os.cpu_count() or 1), use_threads=True, max_ocr_image_mpixels=40, tesseract_timeout=180, invalidate_digital_signatures=True,
        plugins=[Path(__file__).with_name('ocr_progress.py')],
    )
    check_pages(target, count)

    # The text file has one part per page, or a line in place of a run of pages that were left alone.
    skipped, blank, number = set(), set(), 1
    for part in text.read_text(encoding='utf-8').split('\f'):
        run = re.fullmatch(r'\[OCR skipped on page\(s\) (\d+)(?:-(\d+))?\]', part.strip())
        if run:
            last = int(run[2] or run[1])
            skipped.update(range(int(run[1]), last + 1))
            number = last + 1
        else:
            if not part.strip():
                blank.add(number)
            number += 1
    had_text = chosen & skipped
    read = chosen - skipped - blank
    if had_text == chosen:
        raise Refused('The chosen pages already have text you can search, so there is nothing to do.')
    if not read:
        raise Refused('No readable text was found on these pages.')
    message = f'Text recognized on {listed(read)}.'
    if had_text:
        message += f' {listed(had_text)} already had text and stayed as before.'
    if chosen & blank:
        message += f' No text was found on {listed(chosen & blank)}.'
    return message



def office(source, target, _pages):
    import office_file  # next to this file

    return office_file.to_pdf(source, target, Refused)


def protect(source, target, _pages):
    import password_file

    return password_file.protect(source, target, opened, check_pages)


def unlock(source, target, _pages):
    import password_file

    return password_file.unlock(source, target, Refused, check_pages)


def read_text(source, target, _pages):
    import text_file

    return text_file.read(source, target, opened)


def change_text(source, target, _pages):
    import text_file

    return text_file.change(source, target, opened, Refused)


KINDS = {'compress': compress, 'shrink': shrink, 'ocr': ocr, 'office': office, 'protect': protect, 'unlock': unlock, 'read-text': read_text, 'change-text': change_text}

if __name__ == '__main__':
    sys.path.append(str(Path(__file__).parent))  # left out by -I
    kind, source, target, result, pages = sys.argv[1:]
    try:
        out = {'ok': True, 'message': KINDS[kind](source, target, pages)}
    except Refused as e:
        out = {'ok': False, 'message': str(e)}
    except Exception as e:  # the type and place only: the text of an error could quote the document
        place = traceback.extract_tb(e.__traceback__)[-1]
        out = {'ok': False, 'message': '', 'error': f'{type(e).__name__} in {Path(place.filename).name}, line {place.lineno}'}
    Path(result).write_text(json.dumps(out), encoding='utf-8')
