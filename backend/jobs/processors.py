"""
Runs in its own process, one job at a time: python -I processors.py <kind> <input> <output> <result.json>
Uploaded PDFs are only ever parsed here: no Django, database or passwords in this process.
"""
import io
import json
import shutil
import sys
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


def shrink(source, target):
    return compress(source, target, shrink_pictures)


def compress(source, target, change=lambda pdf: None):
    """Lossless unless `change` is given: repacks the file's data. Pictures, text and quality stay the same."""
    try:
        with pikepdf.open(source) as pdf:
            if pdf.is_encrypted:
                raise Refused('This PDF is password-protected. Remove the password first.')
            pages = len(pdf.pages)
            if not pages:
                raise Refused('This PDF has no pages.')
            if pages > MAX_PAGES:
                raise Refused(f'This PDF has more than {MAX_PAGES} pages. Split it first.')
            change(pdf)
            pdf.remove_unreferenced_resources()
            pikepdf.settings.set_flate_compression_level(9)
            pdf.save(target, compress_streams=True, recompress_flate=True, object_stream_mode=pikepdf.ObjectStreamMode.generate)
    except pikepdf.PasswordError:
        raise Refused('This PDF is password-protected. Remove the password first.') from None
    except pikepdf.PdfError:
        raise Refused("This PDF is damaged and can't be read.") from None
    with pikepdf.open(target) as check:
        if len(check.pages) != pages:
            raise RuntimeError('page count changed')
    if Path(target).stat().st_size >= Path(source).stat().st_size:
        shutil.copyfile(source, target)
        return "This PDF is already as small as this option can make it."
    return ''


KINDS = {'compress': compress, 'shrink': shrink}

if __name__ == '__main__':
    kind, source, target, result = sys.argv[1:]
    try:
        out = {'ok': True, 'message': KINDS[kind](source, target)}
    except Refused as e:
        out = {'ok': False, 'message': str(e)}
    Path(result).write_text(json.dumps(out), encoding='utf-8')
