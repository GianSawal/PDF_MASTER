import contextlib
import io
import shutil
import tempfile
from pathlib import Path
from unittest import mock

import pikepdf
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, override_settings

from . import runner, services
from .tests import pdf, scan_pdf

KEY = 'Peña’s long pass 2026'


def locked(user='', owner='owner-key', **kw):
    return pdf(encryption=pikepdf.Encryption(user=user, owner=owner, **kw))


# SimpleTestCase refuses every database query, so these tests also show that passwords can't reach the database.
class Passwords(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.dir = Path(tempfile.mkdtemp())
        (self.dir / 'uploads').mkdir()
        change = override_settings(DATA_DIR=self.dir, FILE_UPLOAD_TEMP_DIR=self.dir / 'uploads')
        change.enable()
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        self.addCleanup(change.disable)

    def send(self, kind, data, password, **headers):
        """(status, file or error message). Checks every time that nothing is left behind."""
        with contextlib.closing(self.client.post('/api/v1/passwords/', {'kind': kind, 'password': password, 'file': SimpleUploadedFile('a.pdf', data)}, headers=headers or {'X-Toolkit': '1'})) as r:
            out = r.status_code, b''.join(r.streaming_content) if r.streaming else r.json()['error']['message']
        self.assertEqual(r['Cache-Control'], 'private, no-store')
        self.assertEqual(list((self.dir / 'uploads').iterdir()), [])
        return out

    def test_protect_then_unlock(self):
        original = scan_pdf(None)
        status, data = self.send('protect', original, KEY)
        self.assertEqual(status, 200)
        self.assertNotIn(b'Typed on a computer', data)
        for wrong in ('', 'wrong', KEY.lower()):
            with self.assertRaises(pikepdf.PasswordError):
                pikepdf.open(io.BytesIO(data), password=wrong)
        with pikepdf.open(io.BytesIO(data), password=KEY) as out:
            e = out.encryption
            self.assertEqual((e.R, e.bits, str(e.stream_method), str(e.string_method)), (6, 256, 'EncryptionMethod.aesv3', 'EncryptionMethod.aesv3'))
        status, data = self.send('unlock', data, KEY)
        with pikepdf.open(io.BytesIO(data)) as out, pikepdf.open(io.BytesIO(original)) as before:
            self.assertFalse(out.is_encrypted)
            self.assertEqual(out.pages[0].Contents.read_bytes(), before.pages[0].Contents.read_bytes())

    def test_letters_typed_in_two_ways_match(self):
        _, data = self.send('protect', pdf(), 'Pen\u0303a-12345')  # n + separate tilde, as some keyboards type it
        self.assertEqual(self.send('unlock', data, 'Pe\u00f1a-12345')[0], 200)
        self.assertEqual(self.send('unlock', data, 'Pen\u0303a-12345')[0], 200)

    def test_unlock_older_kinds(self):
        for kind in ({'R': 6}, {'R': 4}, {'R': 3, 'aes': False, 'metadata': False}, {'R': 2, 'aes': False, 'metadata': False}):
            data = locked(user='open-me', **kind)
            for key in ('open-me', 'owner-key'):
                self.assertEqual(self.send('unlock', data, key)[0], 200, kind)

    def test_unlock_refuses(self):
        for data, key, text in [
            (locked(user='right-one'), 'wrong-one', "isn't right"),
            (locked(), 'wrong-one', "Only the owner's password"),
            (pdf(), 'anything', 'has no password'),
            (b'%PDF-1.7\n' + b'garbage' * 50, 'anything', 'damaged'),
            (b'plain text', 'anything', "isn't a PDF"),
        ]:
            status, message = self.send('unlock', data, key)
            self.assertEqual(status, 422)
            self.assertIn(text, message)
        self.assertEqual(self.send('unlock', locked(), 'owner-key')[0], 200)

    def test_protect_refuses(self):
        self.assertIn('password-protected', self.send('protect', locked(user='x'), KEY)[1])
        for key in ('', 'short', ' spaces-around ', 'x' * 128, 'ñ' * 64, 'control\x07char'):
            self.assertEqual(self.send('protect', pdf(), key)[0], 422, key)
        self.assertEqual(self.send('compress', pdf(), KEY)[0], 422)
        self.assertEqual(self.send('protect', pdf(), KEY, accept='*/*')[0], 403)
        with override_settings(MAX_FILE_BYTES=1000):
            self.assertEqual(self.send('protect', pdf(), KEY)[0], 413)

    def test_the_password_is_not_in_the_command_or_the_log(self):
        with mock.patch('jobs.runner.subprocess.Popen', wraps=runner.subprocess.Popen) as popen, self.assertLogs(level='DEBUG') as logs:
            self.send('unlock', locked(user='right-one'), 'zebra-crossing')
            with mock.patch('jobs.runner.outcome', side_effect=RuntimeError):
                self.client.raise_request_exception = False
                self.assertEqual(self.send('protect', pdf(), 'zebra-crossing')[0], 500)
        self.assertNotIn('zebra', repr(popen.call_args_list) + '\n'.join(logs.output))

    def test_limits(self):
        for limit, text in [({'JOB_SECONDS': {'protect': 0}}, 'too long'), ({'JOB_MEMORY_BYTES': 1}, 'memory')]:
            with override_settings(**limit):
                self.assertIn(text, self.send('protect', pdf(), KEY)[1])
        with mock.patch.object(services.at_once, 'acquire', return_value=False):
            self.assertEqual(self.send('protect', pdf(), KEY)[0], 503)
