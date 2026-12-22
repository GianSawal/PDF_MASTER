"""OCRmyPDF plugin: writes how far the text recognition is, in percent, to `progress` in the job's folder."""
from pathlib import Path

from ocrmypdf import hookimpl


class Progress:
    def __init__(self, *, total=None, desc=None, disable=False, **_):
        self.total = total if desc == 'OCR' and not disable else None
        self.done = 0

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def update(self, n=1, *, completed=None):
        self.done = self.done + n if completed is None else completed
        if self.total:
            Path('progress').write_text(str(min(99, int(self.done / self.total * 100))))


@hookimpl
def get_progressbar_class():
    return Progress
