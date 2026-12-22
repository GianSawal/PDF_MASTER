"""Runs the whole toolkit on this computer: the app, the API and the worker. Opened by "Start PDF Toolkit.cmd".

Only this computer can reach it (127.0.0.1). Closing the window stops everything.
"""
import argparse
import json
import logging
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

HERE = Path(__file__).resolve().parent
FRONTEND = HERE.parent / 'frontend'
HOST = '127.0.0.1'


def already_running(url):
    """True: this toolkit answers. False: another program does. None: nothing answers."""
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f'{url}/api/v1/info/', timeout=5) as r:
            return 'retention_hours' in json.load(r)
    except urllib.error.HTTPError:
        return False
    except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
        return None if isinstance(getattr(e, 'reason', e), (ConnectionRefusedError, TimeoutError)) else False
    except Exception:  # not HTTP or not JSON
        return False


def reserve(port):
    """The port, for this program alone, or None. Windows would otherwise let two programs share it."""
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    if hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
        s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
    try:
        s.bind((HOST, port))
        return s
    except OSError:
        s.close()
        return None


def build_app():
    """Builds the app's pages if they are missing or older than their source."""
    index = FRONTEND / 'dist' / 'index.html'
    sources = [FRONTEND / n for n in ('index.html', 'package-lock.json', 'vite.config.ts')]
    sources += [p for d in ('src', 'public') for p in (FRONTEND / d).rglob('*') if p.is_file()]
    if index.exists() and index.stat().st_mtime >= max(p.stat().st_mtime for p in sources if p.exists()):
        return
    print('Preparing the app. This happens only after a change...', flush=True)
    npm = shutil.which('npm')
    if npm and subprocess.run([npm, 'run', 'build'], cwd=FRONTEND).returncode == 0:
        return
    why = 'The app could not be built (see above).' if npm else 'Node.js was not found.'
    if not index.exists():
        sys.exit(f'{why} Run "npm install" in the frontend folder, then try again.')
    print(f'{why} Opening the previous version instead.', flush=True)


def run_worker(closing):
    """Prepares the database, then keeps one worker running. The other tools don't wait for this."""
    from django.core.management import call_command
    from django.db import DatabaseError, connection

    from jobs import runner

    warned = False
    while not closing.is_set():
        try:
            call_command('migrate', interactive=False, verbosity=0)
            break
        except DatabaseError as e:
            if not warned:
                print(f'MySQL is not ready (error {e.args[0]}). Compress PDF will work once it is; the other tools work now.', flush=True)
                warned = True
            closing.wait(5)
        finally:
            connection.close()
    while not closing.is_set():
        worker = subprocess.Popen([sys.executable, str(HERE / 'manage.py'), 'runworker', '--parent', str(os.getpid())], stdin=subprocess.DEVNULL)
        try:
            while worker.poll() is None and not closing.wait(0.5):
                pass
        finally:
            runner.stop(worker)
        closing.wait(5)  # it ended by itself: try again shortly


def main():
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument('--port', type=int, default=8321)
    options.add_argument('--no-browser', action='store_true')
    args = options.parse_args()
    url = f'http://{HOST}:{args.port}'

    def show():
        if not args.no_browser:
            webbrowser.open(url)

    sock = reserve(args.port)
    if not sock:
        # Another copy may still be starting: it holds the port before it answers.
        deadline = time.monotonic() + 60
        while (state := already_running(url)) is None and time.monotonic() < deadline:
            time.sleep(1)
        if not state:
            sys.exit(f'Another program is using port {args.port}. Close it, then try again.')
        print('PDF Toolkit is already running. Opening it in your browser.')
        return show()

    if not (HERE / '.env').exists():
        sys.exit('backend\\.env is missing. See backend\\README.md for the one-time setup.')
    build_app()

    os.environ['DJANGO_SETTINGS_MODULE'] = 'config.settings'
    import waitress

    from config.wsgi import application
    from django.conf import settings

    logging.getLogger('waitress.queue').setLevel(logging.ERROR)  # a browser opening many files at once is normal
    # Browsers hold about 6 connections per tab. At the limit new pages hang, so idle ones are closed soon; Windows allows at most 512.
    server = waitress.create_server(
        application, sockets=[sock], threads=8, connection_limit=400, channel_timeout=15, cleanup_interval=5, ident=None, max_request_body_size=settings.MAX_FILE_BYTES + 1024**2,
    )
    closing = threading.Event()
    worker = threading.Thread(target=run_worker, args=[closing])
    worker.start()
    print(f'\nPDF Toolkit is running at {url}\nOnly this computer can open it. Keep this window open; close it to stop.\n', flush=True)
    show()
    try:
        server.run()
    finally:
        closing.set()
        worker.join()


if __name__ == '__main__':
    main()
