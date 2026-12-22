"""
Runs in its own process, one job at a time: python -I processors.py <kind> <input> <output> <result.json>
Uploaded PDFs are only ever parsed here: no Django, database or passwords in this process.
"""
import json
import shutil
import sys
from pathlib import Path

import pikepdf

MAX_PAGES = 5000


class Refused(Exception):
    """A message for the user."""


def compress(source, target):
    """Lossless: repacks the file's data. Pictures, text and quality stay the same."""
    try:
        with pikepdf.open(source) as pdf:
            if pdf.is_encrypted:
                raise Refused('This PDF is password-protected. Remove the password first.')
            pages = len(pdf.pages)
            if not pages:
                raise Refused('This PDF has no pages.')
            if pages > MAX_PAGES:
                raise Refused(f'This PDF has more than {MAX_PAGES} pages. Split it first.')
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
        return "This PDF is already as small as it can get without losing quality."
    return ''


KINDS = {'compress': compress}

if __name__ == '__main__':
    kind, source, target, result = sys.argv[1:]
    try:
        out = {'ok': True, 'message': KINDS[kind](source, target)}
    except Refused as e:
        out = {'ok': False, 'message': str(e)}
    Path(result).write_text(json.dumps(out), encoding='utf-8')
